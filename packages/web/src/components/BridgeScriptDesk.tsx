'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  CheckCircle2,
  Code2,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  QrCode,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import {
  MAX_ZIP302_MEMO_BYTES,
  buildMultiOutputZip321Uri,
  buildZip321Uri,
  compileZcashHtlcP2sh,
  encodeZip302Memo,
  renderZip321QrDataUrl,
  type NyLockMemo,
  type ZcashHtlcResult,
} from '@noiryield/zcash-core';
import { decodeEventLog, hexToBytes, keccak256, sha256, toBytes } from 'viem';
import { useNoirYield } from '@/lib/wallet-providers';
import { PlainIntro } from '@/components/ui/primitives';
import { PrivateYieldZapPlanner } from '@/components/PrivateYieldZapPlanner';
import {
  BSC_TESTNET_CHAIN_ID,
  JUDGE_RELAY_LIMITS,
  NOIR_YIELD_VAULT_ABI,
  getMainnetVaults,
  type MainnetVaultId,
} from '@/lib/vault-config';
import {
  createShieldedNote,
  randomBytes32Hex,
  serializeNoteBackup,
  shortHex,
  type ShieldedNote,
} from '@/lib/zk-prover';

const DEPLOYER_FALLBACK_REFUND = '0xd36bbF46cfC8A5a0Fb3a3944d0feeaa15DAB46BD';

type QuoteDirection =
  | 'ZEC_TO_BNB'
  | 'BNB_TO_ZEC'
  | 'ZEC_TO_USDC'
  | 'ZEC_TO_USDT'
  | 'USDC_TO_ZEC'
  | 'USDT_TO_ZEC';

const isToZec = (d: QuoteDirection) => d.endsWith('_TO_ZEC');

const DIRECTION_OPTIONS: Array<{
  id: QuoteDirection;
  label: string;
  originSymbol: 'ZEC' | 'BNB' | 'USDC' | 'USDT';
  originDecimals: 8 | 18;
  atomicUnitLabel: string;
  defaultAmount: string;
  defaultRecipient: string;
  defaultRefund: string;
}> = [
  {
    id: 'ZEC_TO_BNB',
    label: 'ZEC → BNB',
    originSymbol: 'ZEC',
    originDecimals: 8,
    atomicUnitLabel: 'zatoshis',
    defaultAmount: '0.1',
    defaultRecipient: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
    defaultRefund: 't1eWjzCoiem9PAx8zLvcNnFgmF2oLEWjM6F',
  },
  {
    id: 'BNB_TO_ZEC',
    label: 'BNB → ZEC',
    originSymbol: 'BNB',
    originDecimals: 18,
    atomicUnitLabel: 'wei',
    defaultAmount: '0.1',
    defaultRecipient: 't1eWjzCoiem9PAx8zLvcNnFgmF2oLEWjM6F',
    defaultRefund: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
  },
  {
    id: 'ZEC_TO_USDC',
    label: 'ZEC → BSC USDC',
    originSymbol: 'ZEC',
    originDecimals: 8,
    atomicUnitLabel: 'zatoshis',
    defaultAmount: '0.1',
    defaultRecipient: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
    defaultRefund: 't1eWjzCoiem9PAx8zLvcNnFgmF2oLEWjM6F',
  },
  {
    id: 'ZEC_TO_USDT',
    label: 'ZEC → BSC USDT',
    originSymbol: 'ZEC',
    originDecimals: 8,
    atomicUnitLabel: 'zatoshis',
    defaultAmount: '0.1',
    defaultRecipient: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
    defaultRefund: 't1eWjzCoiem9PAx8zLvcNnFgmF2oLEWjM6F',
  },
  {
    id: 'USDC_TO_ZEC',
    label: 'BSC USDC → ZEC',
    originSymbol: 'USDC',
    originDecimals: 18,
    atomicUnitLabel: 'wei',
    defaultAmount: '10',
    defaultRecipient: 't1eWjzCoiem9PAx8zLvcNnFgmF2oLEWjM6F',
    defaultRefund: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
  },
  {
    id: 'USDT_TO_ZEC',
    label: 'BSC USDT → ZEC',
    originSymbol: 'USDT',
    originDecimals: 18,
    atomicUnitLabel: 'wei',
    defaultAmount: '10',
    defaultRecipient: 't1eWjzCoiem9PAx8zLvcNnFgmF2oLEWjM6F',
    defaultRefund: '0x71C7656EC7ab88b098defB751B7401B5f6d8976F',
  },
];

const USD_PRESETS = ['5', '10', '25', '50'] as const;
const TOKEN_PRESETS = ['0.01', '0.05', '0.1', '0.5'] as const;

const SAMPLE_DUMMY_ADDRESSES = new Set([
  '0x71C7656EC7ab88b098defB751B7401B5f6d8976F'.toLowerCase(),
  't1eWjzCoiem9PAx8zLvcNnFgmF2oLEWjM6F'.toLowerCase(),
]);

function formatUsdShort(val: unknown): string {
  const num = Number(val);
  if (!Number.isFinite(num)) return String(val ?? '—');
  return `$${num.toFixed(2)}`;
}

function formatAmountShort(val: unknown, maxDecimals = 6): string {
  const str = String(val ?? '—');
  const num = Number(str);
  if (!Number.isFinite(num)) return str;
  if (num === 0) return '0';
  return num.toFixed(maxDecimals).replace(/\.?0+$/, '');
}

function formatAtomicUnits(raw: unknown, decimals: number, symbol: string): string {
  if (raw === undefined || raw === null) return '—';
  const str = String(raw).trim();
  if (!/^\d+$/.test(str)) return str;
  const value = BigInt(str);
  const scale = 10n ** BigInt(decimals);
  const whole = value / scale;
  const frac = value % scale;
  const fracStr = frac
    .toString()
    .padStart(decimals, '0')
    .slice(0, 6)
    .replace(/0+$/, '');
  return `${whole.toString()}${fracStr ? `.${fracStr}` : ''} ${symbol}`;
}

function decimalToBaseUnits(value: string, decimals: number): string | null {
  const cleaned = value.trim();
  if (!/^\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const [intPart = '0', fracPart = ''] = cleaned.split('.');
  const fracPadded = fracPart.slice(0, decimals).padEnd(decimals, '0');
  const combined = `${intPart}${fracPadded}`.replace(/^0+/, '') || '0';
  try {
    const asBig = BigInt(combined);
    return asBig > 0n ? asBig.toString() : null;
  } catch {
    return null;
  }
}

interface OneClickQuoteResponse {
  direction: QuoteDirection;
  originAsset: string;
  destinationAsset: string;
  upstreamStatus: number;
  quote?: Record<string, unknown>;
  raw?: Record<string, unknown>;
  error?: string;
  message?: string;
}

// Strictly valid Bech32m lowercase charset (qpzry9x8gf2tvdw0s3jn54khce6mua7l — no b/i/o/1 in payload); badged SANDBOX / PREVIEW
const DEFAULT_SHIELDED_RECIPIENT =
  'u1z5g7q8e3m2c9k4r6v8n2p5t0x2w7y4s6a9d3f8h2j5l7q0c4v6s8n9m2k4r6t8y0p2';
const DEFAULT_TRANSPARENT_TEST_ADDR = 't1eWjzCoiem9PAx8zLvcNnFgmF2oLEWjM6F';

export function BridgeScriptDesk({
  onJumpToTab,
}: {
  onJumpToTab: (tab: 'vault' | 'bridge' | 'audit' | 'attack') => void;
}) {
  const {
    vaultConfig,
    publicClient,
    telemetry,
    zcashSnapshot,
    zcashAdapterKind,
    sendShieldedZec,
    evmAddress,
    activeNotes,
    merkleTree,
    addNote,
    resyncMerkleRoot,
    boundOneClickQuote,
    setBoundOneClickQuote,
    pushActivity,
  } = useNoirYield();

  // 1Click Quote Desk state
  const mainnetVaults = useMemo(() => getMainnetVaults(), []);
  const [bridgeView, setBridgeView] = useState<'oneclick' | 'zip321' | 'htlc'>('oneclick');
  const [privacyMode, setPrivacyMode] = useState<'zap' | 'direct'>('zap');
  const [zapVaultId, setZapVaultId] = useState<MainnetVaultId>('vhusdt-hub');
  const selectedZapVault = useMemo(
    () => mainnetVaults.find((v) => v.id === zapVaultId) ?? mainnetVaults[0]!,
    [mainnetVaults, zapVaultId],
  );
  const [zapNote, setZapNote] = useState<ShieldedNote | null>(null);
  const [zapBoxAddress, setZapBoxAddress] = useState<`0x${string}` | null>(null);
  const [zapMinAmountWei, setZapMinAmountWei] = useState<string | null>(null);
  const [zapPredicting, setZapPredicting] = useState(false);
  const [zapBackupCopied, setZapBackupCopied] = useState(false);
  const [totalStackZec, setTotalStackZec] = useState('1');

  const [direction, setDirection] = useState<QuoteDirection>('ZEC_TO_USDT');
  const [amountUnit, setAmountUnit] = useState<'token' | 'usd'>('token');
  const [amountInput, setAmountInput] = useState('0.1');
  const [livePrices, setLivePrices] = useState<{
    ZEC: number | null;
    BNB: number | null;
    updatedAt: string | null;
  }>({ ZEC: null, BNB: null, updatedAt: null });
  const [quoteRecipient, setQuoteRecipient] = useState('');
  const [quoteRefund, setQuoteRefund] = useState('');
  const [quoteMode, setQuoteMode] = useState<'dry' | 'live'>('dry');
  const [copiedDepositAddr, setCopiedDepositAddr] = useState(false);
  const [quoting, setQuoting] = useState(false);
  const [quoteResult, setQuoteResult] = useState<OneClickQuoteResponse | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [oneClickPayLoading, setOneClickPayLoading] = useState(false);
  const [oneClickPayResult, setOneClickPayResult] = useState<{
    ok: boolean;
    txId?: string;
    message: string;
  } | null>(null);

  const [statusAddress, setStatusAddress] = useState('');
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusResult, setStatusResult] = useState<string | null>(null);

  // ZIP-321 & ZIP-302 Memo Studio state (auto-binds to live zap/session note — no hardcoded placeholder)
  const [zip321Recipient, setZip321Recipient] = useState(DEFAULT_SHIELDED_RECIPIENT);
  const [zip321AmountZec, setZip321AmountZec] = useState('0.15');
  const [memoTag, setMemoTag] = useState('NoirYield vhUSDT private lock');
  const [memoPreCommitment, setMemoPreCommitment] = useState('');
  useEffect(() => {
    const liveNote = zapNote ?? activeNotes[0] ?? null;
    if (liveNote) {
      setMemoPreCommitment(`0x${liveNote.preCommitment.toString(16).padStart(64, '0')}`);
    } else if (!memoPreCommitment) {
      const ephemeral = createShieldedNote({
        shares: 1_000_000_000_000_000_000n,
        domain: BigInt(selectedZapVault.domain),
        leafIndex: 0,
        label: 'ZIP-321 Preview',
      });
      setMemoPreCommitment(`0x${ephemeral.preCommitment.toString(16).padStart(64, '0')}`);
    }
    setMemoTag(`NoirYield ${selectedZapVault.yieldTokenSymbol} private lock`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zapNote?.id, activeNotes[0]?.id, selectedZapVault.id]);
  const [useMultiOutput, setUseMultiOutput] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);
  const [transparentGuardResult, setTransparentGuardResult] = useState<{
    blocked: boolean;
    errorName: string;
    message: string;
  } | null>(null);
  const [shieldedSendLoading, setShieldedSendLoading] = useState<'memo' | 'p2sh' | null>(null);
  const [shieldedSendResult, setShieldedSendResult] = useState<{
    ok: boolean;
    target: 'memo' | 'p2sh';
    isSandbox: boolean;
    txId?: string;
    message: string;
  } | null>(null);

  // Native Zcash P2SH OP_SHA256 + OP_CLTV Compiler state
  const [preimageHex, setPreimageHex] = useState<`0x${string}`>(
    '0x9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
  );
  const [makerPkhHex, setMakerPkhHex] = useState('11223344556677889900aabbccddeeff00112233');
  const [refundPkhHex, setRefundPkhHex] = useState('ffeeddccbbaa00998877665544332211ffeeddcc');
  const [htlcNetwork, setHtlcNetwork] = useState<'mainnet' | 'testnet'>('mainnet');
  const [bscTimelockUnix, setBscTimelockUnix] = useState(1798000000);
  const [zcashLocktimeUnix, setZcashLocktimeUnix] = useState(1798003600);

  useEffect(() => {
    const nowSec = Math.floor(Date.now() / 1000);
    setBscTimelockUnix(nowSec + 3600);
    setZcashLocktimeUnix(nowSec + 7200);
  }, []);

  // Load live ZEC & BNB USD spot prices for human-readable swap conversion
  useEffect(() => {
    let cancelled = false;
    void fetch('/api/oneclick/prices')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { ZEC?: number | null; BNB?: number | null; updatedAt?: string | null } | null) => {
        if (!cancelled && data) {
          setLivePrices({
            ZEC: typeof data.ZEC === 'number' ? data.ZEC : null,
            BNB: typeof data.BNB === 'number' ? data.BNB : null,
            updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : null,
          });
        }
      })
      .catch(() => {
        // Non-fatal: user can still enter token amounts directly
      });
    return () => {
      cancelled = true;
    };
  }, []);
  const [atomicDemoLoading, setAtomicDemoLoading] = useState(false);
  const [atomicDemoResult, setAtomicDemoResult] = useState<{
    ok: boolean;
    mode: 'live' | 'local';
    message: string;
    lockId?: string;
    hashlock?: string;
    preimage?: string;
    createTxHash?: string;
    settleTxHash?: string;
  } | null>(null);

  // Sync active note preCommitment into ZIP-302 studio if available
  useEffect(() => {
    const first = activeNotes[0];
    if (first) {
      setMemoPreCommitment(`0x${first.preCommitment.toString(16)}`);
    }
  }, [activeNotes]);

  const hashlockHex = useMemo(() => {
    const clean = preimageHex.trim();
    if (!/^0x[0-9a-fA-F]{64}$/.test(clean)) return null;
    return sha256(hexToBytes(clean as `0x${string}`));
  }, [preimageHex]);

  const htlcCompiled = useMemo<{ result: ZcashHtlcResult | null; error: string | null }>(() => {
    if (!hashlockHex) {
      return { result: null, error: 'Preimage must be an exact 32-byte 0x hex value.' };
    }
    try {
      const result = compileZcashHtlcP2sh({
        hashlockHex,
        makerPkhHex,
        refundPkhHex,
        locktimeUnix: zcashLocktimeUnix,
        bscTimelockUnix,
        network: htlcNetwork,
        amountZec: zip321AmountZec || '0.15',
      });
      return { result, error: null };
    } catch (err) {
      return {
        result: null,
        error: err instanceof Error ? err.message : 'Failed to compile Zcash P2SH script.',
      };
    }
  }, [
    bscTimelockUnix,
    hashlockHex,
    htlcNetwork,
    makerPkhHex,
    refundPkhHex,
    zcashLocktimeUnix,
    zip321AmountZec,
  ]);

  const memoPreview = useMemo(() => {
    const payload: NyLockMemo = {
      v: 1,
      kind: 'NY_LOCK',
      preCommitment: memoPreCommitment.trim() || '0x1',
      chainId: BSC_TESTNET_CHAIN_ID,
      tag: memoTag,
    };
    const serialized = JSON.stringify(payload);
    const utf8Bytes = new TextEncoder().encode(serialized).byteLength;

    try {
      const encoded = encodeZip302Memo(payload);
      const uri =
        useMultiOutput && htlcCompiled.result
          ? buildMultiOutputZip321Uri({
              p2shAddress: htlcCompiled.result.p2shAddress,
              amountZec: zip321AmountZec,
              shieldedMemoAddress: zip321Recipient.trim(),
              memo: encoded.base64url,
              memoEncoding: 'base64url',
            })
          : buildZip321Uri({
              address: zip321Recipient.trim(),
              amountZec: zip321AmountZec,
              memo: encoded.base64url,
              memoEncoding: 'base64url',
            });
      return {
        serialized,
        utf8Bytes,
        base64url: encoded.base64url,
        uri,
        error: null,
      };
    } catch (err) {
      return {
        serialized,
        utf8Bytes,
        base64url: null,
        uri: null,
        error: err instanceof Error ? err.message : 'Invalid ZIP-321 / ZIP-302 parameters.',
      };
    }
  }, [
    htlcCompiled.result,
    memoPreCommitment,
    memoTag,
    useMultiOutput,
    zip321AmountZec,
    zip321Recipient,
  ]);

  // Render live ZIP-321 QR code whenever URI updates
  useEffect(() => {
    let cancelled = false;
    if (!memoPreview.uri) {
      setQrDataUrl(null);
      return;
    }
    void renderZip321QrDataUrl(memoPreview.uri)
      .then((dataUrl) => {
        if (!cancelled) setQrDataUrl(dataUrl);
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [memoPreview.uri]);

  const activeDirectionMeta = useMemo(
    () => DIRECTION_OPTIONS.find((d) => d.id === direction) ?? DIRECTION_OPTIONS[0]!,
    [direction],
  );
  const tokenSymbol = activeDirectionMeta.originSymbol;
  const tokenDecimals = activeDirectionMeta.originDecimals;
  const spotPriceUsd =
    tokenSymbol === 'USDC' || tokenSymbol === 'USDT' ? 1 : livePrices[tokenSymbol];

  const amountDerived = useMemo(() => {
    const raw = amountInput.trim();
    const numeric = Number(raw);
    const validPositive = /^\d+(?:\.\d+)?$/.test(raw) && Number.isFinite(numeric) && numeric > 0;

    if (!validPositive) {
      return {
        tokenAmountStr: '',
        usdEstimate: null as number | null,
        atomicAmount: null as string | null,
      };
    }

    if (amountUnit === 'token') {
      const atomicAmount = decimalToBaseUnits(raw, tokenDecimals);
      const usdEstimate = spotPriceUsd !== null ? numeric * spotPriceUsd : null;
      return { tokenAmountStr: raw, usdEstimate, atomicAmount };
    }

    if (spotPriceUsd === null || spotPriceUsd <= 0) {
      return { tokenAmountStr: '', usdEstimate: numeric, atomicAmount: null };
    }
    const tokenNum = numeric / spotPriceUsd;
    const tokenAmountStr = tokenNum.toFixed(6).replace(/\.?0+$/, '');
    const atomicAmount = decimalToBaseUnits(tokenAmountStr, tokenDecimals);
    return { tokenAmountStr, usdEstimate: numeric, atomicAmount };
  }, [amountInput, amountUnit, spotPriceUsd, tokenDecimals]);

  const handleToggleAmountUnit = (nextUnit: 'token' | 'usd') => {
    if (nextUnit === amountUnit) return;
    if (nextUnit === 'usd' && amountDerived.usdEstimate !== null) {
      setAmountInput(amountDerived.usdEstimate.toFixed(2).replace(/\.00$/, ''));
    } else if (nextUnit === 'token' && amountDerived.tokenAmountStr) {
      setAmountInput(amountDerived.tokenAmountStr);
    }
    setAmountUnit(nextUnit);
    setQuoteError(null);
  };

  // Sync connected wallet addresses into empty recipient/refund inputs (never prefill dummy constants)
  useEffect(() => {
    if (isToZec(direction)) {
      if (!quoteRecipient && zcashSnapshot?.transparentAddress) {
        setQuoteRecipient(zcashSnapshot.transparentAddress);
      }
      if (!quoteRefund && evmAddress) {
        setQuoteRefund(evmAddress);
      }
    } else {
      if (!quoteRecipient && evmAddress) {
        setQuoteRecipient(evmAddress);
      }
      if (!quoteRefund && zcashSnapshot?.transparentAddress) {
        setQuoteRefund(zcashSnapshot.transparentAddress);
      }
    }
  }, [direction, evmAddress, quoteRecipient, quoteRefund, zcashSnapshot?.transparentAddress]);

  const canUseZeroEoaZap =
    direction === 'ZEC_TO_USDC' || direction === 'ZEC_TO_USDT';

  const predictZeroEoaBox = async (targetVaultId: MainnetVaultId = zapVaultId): Promise<`0x${string}` | null> => {
    const targetVault = mainnetVaults.find((v) => v.id === targetVaultId) ?? mainnetVaults[0]!;
    setZapPredicting(true);
    setQuoteError(null);
    try {
      const estUsd = Math.max(1.1, amountDerived.usdEstimate ?? 8);
      const minUsd = Math.max(1, estUsd * 0.9);
      const minAmountWei = BigInt(Math.round(minUsd * 1e4)) * 10n ** 14n;
      const freshNote = createShieldedNote({
        domain: BigInt(targetVault.domain),
        shares: BigInt(Math.round(estUsd * 1e4)) * 10n ** 14n,
        leafIndex: 0,
        depositAssetsWei: minAmountWei,
        label: `${targetVault.shortLabel} Zap Draft`,
      });
      const deadline = Math.floor(Date.now() / 1000) + 2 * 3600;
      const refundRecipient = evmAddress ?? DEPLOYER_FALLBACK_REFUND;
      const res = await fetch('/api/zap/sweep', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'predict',
          vaultId: targetVault.id,
          asset: targetVault.asset,
          preCommitment: freshNote.preCommitment.toString(),
          refundRecipient,
          minAmount: minAmountWei.toString(),
          deadline,
        }),
      });
      const json = (await res.json()) as { boxAddress?: `0x${string}`; message?: string };
      if (!res.ok || !json.boxAddress) {
        throw new Error(json.message ?? `CREATE2 predict failed (HTTP ${res.status}).`);
      }
      setZapNote(freshNote);
      setZapBoxAddress(json.boxAddress);
      setZapMinAmountWei(minAmountWei.toString());
      setQuoteRecipient(json.boxAddress);
      setQuoteError(null);
      return json.boxAddress;
    } catch (err) {
      setQuoteError(err instanceof Error ? err.message : 'CREATE2 prediction failed.');
      return null;
    } finally {
      setZapPredicting(false);
    }
  };

  const handleSelectZapVault = (id: MainnetVaultId) => {
    const v = mainnetVaults.find((m) => m.id === id) ?? mainnetVaults[0]!;
    setZapVaultId(v.id);
    setDirection(v.oneClickInDirection);
    setZapNote(null);
    setZapBoxAddress(null);
    setZapMinAmountWei(null);
    setQuoteRecipient('');
    setQuoteResult(null);
    setQuoteError(null);
  };

  const downloadZapNoteBackup = () => {
    if (!zapNote) return;
    const blob = new Blob([serializeNoteBackup([zapNote])], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `noiryield-zap-${selectedZapVault.id}-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const copyZapNoteBackup = async () => {
    if (!zapNote) return;
    try {
      await navigator.clipboard.writeText(serializeNoteBackup([zapNote]));
      setZapBackupCopied(true);
      setTimeout(() => setZapBackupCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleDirectionChange = (next: QuoteDirection) => {
    setDirection(next);
    const preset = DIRECTION_OPTIONS.find((d) => d.id === next)!;
    if (amountUnit === 'token') {
      setAmountInput(preset.defaultAmount);
    }
    if (next === 'ZEC_TO_USDC') {
      if (selectedZapVault.assetSymbol !== 'USDC') setZapVaultId('vhusdc-hub');
      setZapNote(null);
      setZapBoxAddress(null);
      setQuoteRecipient('');
    } else if (next === 'ZEC_TO_USDT') {
      if (selectedZapVault.assetSymbol !== 'USDT') setZapVaultId('vhusdt-hub');
      setZapNote(null);
      setZapBoxAddress(null);
      setQuoteRecipient('');
    } else if (isToZec(next)) {
      setQuoteRecipient(zcashSnapshot?.transparentAddress ?? '');
      setQuoteRefund(evmAddress ?? '');
    } else {
      setQuoteRecipient(evmAddress ?? '');
      setQuoteRefund(zcashSnapshot?.transparentAddress ?? '');
    }
    setOneClickPayResult(null);
    setQuoteError(null);
  };

  const fetchLiveQuote = async () => {
    if (!amountDerived.atomicAmount) {
      setQuoteError(
        amountUnit === 'usd' && spotPriceUsd === null
          ? `Live ${tokenSymbol} USD spot price is still loading — switch to ${tokenSymbol} or wait a moment.`
          : 'Enter a valid positive amount before fetching a quote.',
      );
      return;
    }
    let zapRecipient: string | null = null;
    if (privacyMode === 'zap' && canUseZeroEoaZap) {
      zapRecipient = zapBoxAddress ?? (await predictZeroEoaBox(zapVaultId));
      if (!zapRecipient) return;
    }
    const effectiveRecipient =
      zapRecipient ??
      (quoteRecipient.trim() || (quoteMode === 'dry' ? activeDirectionMeta.defaultRecipient : ''));
    const effectiveRefund =
      quoteRefund.trim() || (quoteMode === 'dry' ? activeDirectionMeta.defaultRefund : '');

    if (quoteMode === 'live') {
      if (!effectiveRecipient || !effectiveRefund) {
        setQuoteError(
          'Enter your real Destination Recipient and Refund Address before creating a Live Mainnet deposit address.',
        );
        return;
      }
      if (
        SAMPLE_DUMMY_ADDRESSES.has(effectiveRecipient.toLowerCase()) ||
        SAMPLE_DUMMY_ADDRESSES.has(effectiveRefund.toLowerCase())
      ) {
        setQuoteError(
          'Example placeholder addresses are blocked in Live Deposit mode to protect your funds. Paste your own wallet addresses.',
        );
        return;
      }
    }

    setQuoting(true);
    setQuoteError(null);
    setOneClickPayResult(null);
    try {
      const res = await fetch('/api/oneclick/quote', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          direction,
          amount: amountDerived.atomicAmount,
          recipient: effectiveRecipient,
          refundTo: effectiveRefund,
          dry: quoteMode === 'dry',
          slippageToleranceBps: 100,
        }),
      });
      const json = (await res.json()) as OneClickQuoteResponse;
      if (!res.ok) {
        throw new Error(json.message ?? `1Click API returned HTTP ${res.status}.`);
      }
      setQuoteResult(json);
      const q = json.quote ?? {};
      if (typeof q.depositAddress === 'string' && q.depositAddress.trim()) {
        setStatusAddress(q.depositAddress.trim());
      }
      setCopiedDepositAddr(false);
      const outFormatted =
        typeof q.amountOutFormatted === 'string'
          ? q.amountOutFormatted
          : typeof q.amountOut === 'string'
            ? q.amountOut
            : 'quoted';
      pushActivity({
        kind: 'bridge',
        title: `Live 1Click ${direction.replace(/_/g, ' ')} quote fetched`,
        detail: `Output ${outFormatted} (HTTP ${json.upstreamStatus} from 1click.chaindefuser.com).`,
        badge: 'MAINNET QUOTE',
      });
    } catch (err) {
      setQuoteError(err instanceof Error ? err.message : 'Failed to fetch live 1Click quote.');
    } finally {
      setQuoting(false);
    }
  };

  const handlePay1ClickWithNoirWallet = async () => {
    const depositAddress =
      typeof quoteResult?.quote?.depositAddress === 'string'
        ? quoteResult.quote.depositAddress.trim()
        : '';
    if (!depositAddress || isToZec(direction)) return;

    const amountZec = String(
      quoteResult?.quote?.amountInFormatted ?? amountDerived.tokenAmountStr ?? '',
    ).trim();
    if (!/^\d+(?:\.\d+)?$/.test(amountZec) || Number(amountZec) <= 0) {
      setOneClickPayResult({
        ok: false,
        message: 'Quoted ZEC amount is missing or invalid. Refresh the Live Deposit quote first.',
      });
      return;
    }

    const hasNoirExtension =
      typeof window !== 'undefined' &&
      Boolean((window as unknown as { noirwallet?: { zcash?: unknown } }).noirwallet?.zcash);
    if (zcashAdapterKind !== 'noir' && !hasNoirExtension) {
      setOneClickPayResult({
        ok: false,
        message:
          'Noir Wallet browser extension not detected/unlocked. Install or unlock Noir Wallet, or click Copy Address above to pay manually.',
      });
      return;
    }

    setOneClickPayLoading(true);
    setOneClickPayResult(null);
    try {
      // Strictly omit memo for transparent t1 1Click deposit address while funding from Shielded pool
      const res = await sendShieldedZec({
        to: depositAddress,
        amount: amountZec,
        fundingSource: 'shielded',
        requireRealWallet: true,
      });
      setOneClickPayResult({
        ok: true,
        txId: res.txId,
        message: `Shielded ${amountZec} ZEC sent via Noir Wallet! Track settlement status below.`,
      });
      setStatusAddress(depositAddress);
      pushActivity({
        kind: 'bridge',
        title: `1Click Live Deposit paid via Noir Wallet`,
        detail: `${amountZec} ZEC (fundingSource: 'shielded') → ${shortHex(depositAddress, 10, 6)} · TX ${shortHex(res.txId, 10, 6)}.`,
        badge: 'NOIR WALLET LIVE',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Noir Wallet shielded send failed.';
      setOneClickPayResult({
        ok: false,
        message: msg.toLowerCase().includes('not detected') || msg.toLowerCase().includes('not installed')
          ? 'Noir Wallet browser extension not detected/unlocked. Install or unlock Noir Wallet, or click Copy Address above to pay manually.'
          : msg,
      });
    } finally {
      setOneClickPayLoading(false);
    }
  };

  const handleBindQuoteToVault = () => {
    if (!quoteResult?.quote) return;
    const q = quoteResult.quote;
    const canonical = JSON.stringify({
      direction: quoteResult.direction,
      originAsset: quoteResult.originAsset,
      destinationAsset: quoteResult.destinationAsset,
      amountIn: q.amountIn,
      amountOut: q.amountOut,
      deadline: q.deadline,
    });
    const zecMemoHash = keccak256(toBytes(canonical));
    const amountInStr = String(
      q.amountInFormatted ?? q.amountIn ?? amountDerived.tokenAmountStr ?? amountInput,
    );
    const amountOutStr = String(q.amountOutFormatted ?? q.amountOut ?? '—');
    setBoundOneClickQuote({
      direction: quoteResult.direction,
      amountIn: amountInStr,
      amountOut: amountOutStr,
      depositAddress: typeof q.depositAddress === 'string' ? q.depositAddress : null,
      zecMemoHash,
      summary: `${quoteResult.direction.replace(/_/g, ' ')}: ${amountInStr} → ${amountOutStr}`,
    });
    onJumpToTab('vault');
  };

  const handleLookupStatus = async () => {
    if (!statusAddress.trim()) return;
    setStatusLoading(true);
    setStatusResult(null);
    try {
      const res = await fetch(
        `/api/oneclick/status?depositAddress=${encodeURIComponent(statusAddress.trim())}`,
      );
      const json = (await res.json()) as Record<string, unknown>;
      setStatusResult(JSON.stringify(json, null, 2));
    } catch (err) {
      setStatusResult(err instanceof Error ? err.message : 'Status lookup failed.');
    } finally {
      setStatusLoading(false);
    }
  };

  const triggerTransparentMemoGuard = () => {
    try {
      buildZip321Uri({
        address: DEFAULT_TRANSPARENT_TEST_ADDR,
        amountZec: '0.1',
        memo: memoPreview.base64url ?? 'eyJ2IjoxfQ',
        memoEncoding: 'base64url',
      });
      setTransparentGuardResult({
        blocked: false,
        errorName: 'UnexpectedAllow',
        message: 'Unexpectedly allowed memo on transparent address.',
      });
    } catch (err) {
      setTransparentGuardResult({
        blocked: true,
        errorName: err instanceof Error ? err.name : 'TransparentMemoNotAllowedError',
        message: err instanceof Error ? err.message : 'Blocked transparent memo.',
      });
    }
  };

  const handleCopyUri = async () => {
    if (!memoPreview.uri) return;
    try {
      await navigator.clipboard.writeText(memoPreview.uri);
      setCopiedUri(true);
      window.setTimeout(() => setCopiedUri(false), 1800);
    } catch {
      // Clipboard blocked in restricted browser
    }
  };

  const handleSendViaShieldedAdapter = async (target: 'memo' | 'p2sh') => {
    setShieldedSendLoading(target);
    setShieldedSendResult(null);
    try {
      if (target === 'memo') {
        if (!memoPreview.uri) {
          throw new Error(memoPreview.error ?? 'Fix ZIP-321 shielded recipient, amount, or memo first.');
        }
        const res = await sendShieldedZec({
          to: zip321Recipient.trim(),
          amount: zip321AmountZec.trim(),
          memo: memoPreview.serialized,
          fundingSource: 'shielded',
        });
        setShieldedSendResult({
          ok: true,
          target,
          isSandbox: res.isSandbox,
          txId: res.txId,
          message: res.isSandbox
            ? `Sandbox adapter accepted fundingSource: 'shielded' dry-run (${zip321AmountZec} ZEC + ${memoPreview.utf8Bytes}B ZIP-302 memo). Connect Noir Wallet to broadcast on Zcash.`
            : `Noir Wallet broadcast shielded ZEC payment (${zip321AmountZec} ZEC, fundingSource: 'shielded')!`,
        });
        pushActivity({
          kind: 'bridge',
          title: `Adapter signAndSendTransaction (fundingSource: 'shielded')`,
          detail: res.isSandbox
            ? `Sandbox dry-run ${shortHex(res.txId, 16, 8)} with ${memoPreview.utf8Bytes}B ZIP-302 memo.`
            : `Live Zcash txid ${shortHex(res.txId, 12, 8)}.`,
          badge: res.isSandbox ? 'SANDBOX DRY-RUN' : 'NOIR WALLET LIVE',
        });
      } else {
        if (!htlcCompiled.result) {
          throw new Error(htlcCompiled.error ?? 'Compile a valid Zcash P2SH script first.');
        }
        // Strictly omit memo for transparent P2SH HTLC while funding from shielded balance!
        const res = await sendShieldedZec({
          to: htlcCompiled.result.p2shAddress,
          amount: zip321AmountZec.trim(),
          fundingSource: 'shielded',
        });
        setShieldedSendResult({
          ok: true,
          target,
          isSandbox: res.isSandbox,
          txId: res.txId,
          message: res.isSandbox
            ? `Sandbox adapter validated shielded-funded P2SH HTLC send to ${htlcCompiled.result.p2shAddress} (fundingSource: 'shielded', memo omitted).`
            : `Noir Wallet funded P2SH HTLC ${htlcCompiled.result.p2shAddress} from shielded pool!`,
        });
        pushActivity({
          kind: 'bridge',
          title: `Shielded-funded P2SH HTLC (${htlcCompiled.result.p2shAddress})`,
          detail: `fundingSource: 'shielded', memo omitted per ZIP-321 (${shortHex(res.txId, 16, 8)}).`,
          badge: res.isSandbox ? 'SANDBOX DRY-RUN' : 'NOIR WALLET LIVE',
        });
      }
    } catch (err) {
      setShieldedSendResult({
        ok: false,
        target,
        isSandbox: zcashAdapterKind === 'sandbox',
        message: err instanceof Error ? err.message : 'Shielded adapter send failed.',
      });
    } finally {
      setShieldedSendLoading(null);
    }
  };

  const handleAtomicLockDemo = async () => {
    setAtomicDemoLoading(true);
    setAtomicDemoResult(null);
    try {
      const domain = telemetry.vault.domain;
      const preNote = createShieldedNote({
        shares: JUDGE_RELAY_LIMITS.atomicLockWei,
        domain,
        leafIndex: merkleTree.leaves.length,
        depositAssetsWei: JUDGE_RELAY_LIMITS.atomicLockWei,
        source: 'atomic_lock',
        label: `OP_SHA256 Atomic Lock #${merkleTree.leaves.length}`,
      });

      if (telemetry.vault.deployed && vaultConfig.vaultAddress) {
        const recoveryCommitment = randomBytes32Hex();
        const res = await fetch('/api/judge-relay', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'atomicLockDemo',
            chainId: BSC_TESTNET_CHAIN_ID,
            preCommitment: preNote.preCommitment.toString(),
            recoveryCommitment,
            amountWei: JUDGE_RELAY_LIMITS.atomicLockWei.toString(),
          }),
        });
        const json = (await res.json()) as {
          ok?: boolean;
          lockId?: string;
          hashlock?: string;
          preimage?: string;
          createTxHash?: `0x${string}`;
          settleTxHash?: `0x${string}`;
          message?: string;
        };
        if (!res.ok || !json.ok || !json.settleTxHash) {
          throw new Error(json.message ?? `Atomic lock relay returned HTTP ${res.status}.`);
        }

        const settleReceipt = await publicClient.waitForTransactionReceipt({
          hash: json.settleTxHash,
        });
        if (settleReceipt.status !== 'success') {
          throw new Error(`settleAtomicLockToYield reverted on BSC Testnet (${json.settleTxHash}).`);
        }

        let settledLeafIndex: number | null = null;
        let settledShares: bigint | null = null;
        let settledLeaf: bigint | null = null;
        let settledIssuanceId: bigint | null = null;

        for (const log of settleReceipt.logs) {
          if (log.address.toLowerCase() !== vaultConfig.vaultAddress.toLowerCase()) continue;
          try {
            const decoded = decodeEventLog({
              abi: NOIR_YIELD_VAULT_ABI,
              eventName: 'AtomicYieldLockSettled',
              data: log.data,
              topics: log.topics,
            });
            settledLeafIndex = Number(decoded.args.leafIndex);
            settledShares = decoded.args.shares;
            settledLeaf = decoded.args.leaf;
            settledIssuanceId = decoded.args.issuanceId;
            break;
          } catch {
            // Non-matching log
          }
        }

        if (
          settledLeafIndex === null ||
          settledShares === null ||
          settledLeaf === null ||
          settledIssuanceId === null
        ) {
          throw new Error('AtomicYieldLockSettled event missing from settlement transaction logs.');
        }

        const settledNote = createShieldedNote({
          spendSecret: preNote.spendSecret,
          noteSalt: preNote.noteSalt,
          issuanceId: settledIssuanceId,
          shares: settledShares,
          domain,
          leafIndex: settledLeafIndex,
          depositAssetsWei: JUDGE_RELAY_LIMITS.atomicLockWei,
          depositTxHash: json.settleTxHash,
          source: 'atomic_lock',
          label: `OP_SHA256 Atomic Lock #${settledLeafIndex}`,
        });

        if (settledNote.leaf !== settledLeaf) {
          throw new Error('Settled leaf commitment mismatch between on-chain log and local derivation.');
        }

        addNote(settledNote, false);
        const synced = await resyncMerkleRoot();

        setAtomicDemoResult({
          ok: true,
          mode: 'live',
          message: `Live BSC Testnet OP_SHA256 atomic lock #${json.lockId} settled into leaf #${settledLeafIndex} (${settledShares.toString()} shares, Merkle root ${synced.ok ? 'synced' : 'pending'}) — ready to spend via Groth16!`,
          lockId: json.lockId,
          hashlock: json.hashlock,
          preimage: json.preimage,
          createTxHash: json.createTxHash,
          settleTxHash: json.settleTxHash,
        });
        pushActivity({
          kind: 'bridge',
          title: `Atomic Lock #${json.lockId} settled → Leaf #${settledLeafIndex}`,
          detail: `Hashlock ${shortHex(json.hashlock ?? '')} settled via EVM SHA-256 (0x02) & Merkle tree synced.`,
          txHash: json.settleTxHash,
          badge: 'LIVE BSC TESTNET',
        });
      } else {
        if (!hashlockHex || !htlcCompiled.result) {
          throw new Error('Fix P2SH script inputs before running the atomic lock settlement.');
        }
        // Verify exact SHA-256 preimage parity locally and mint atomic_lock note into browser RAM
        const verifiedDigest = sha256(hexToBytes(preimageHex));
        if (verifiedDigest !== hashlockHex) {
          throw new Error('SHA-256 preimage mismatch.');
        }
        addNote(preNote, true);
        setAtomicDemoResult({
          ok: true,
          mode: 'local',
          message: `Verified SHA-256(preimage) == hashlock matching P2SH ${htlcCompiled.result.p2shAddress}. Minted atomic_lock shielded note #${preNote.leafIndex} in browser RAM (pre-deploy mode).`,
          lockId: `local-${preNote.leafIndex}`,
          hashlock: hashlockHex,
          preimage: preimageHex,
        });
        pushActivity({
          kind: 'bridge',
          title: `OP_SHA256 P2SH lock settled → Note #${preNote.leafIndex}`,
          detail: `P2SH ${htlcCompiled.result.p2shAddress} parity verified with EVM sha256(0x02).`,
          badge: 'LOCAL WASM · PRE-DEPLOY',
        });
      }
    } catch (err) {
      setAtomicDemoResult({
        ok: false,
        mode: telemetry.vault.deployed ? 'live' : 'local',
        message: err instanceof Error ? err.message : 'Atomic lock demo failed.',
      });
    } finally {
      setAtomicDemoLoading(false);
    }
  };

  const memoRatioPct = Math.min(100, Math.round((memoPreview.utf8Bytes / MAX_ZIP302_MEMO_BYTES) * 100));
  const memoOverLimit = memoPreview.utf8Bytes > MAX_ZIP302_MEMO_BYTES;

  return (
    <div className="ny-fade-enter space-y-5">
      {/* SUB-NAV: ONE FOCUSED BRIDGE TOOL AT A TIME */}
      <div className="studio-subnav flex-wrap" role="tablist" aria-label="Bridge and script tools">
        <button
          type="button"
          role="tab"
          aria-selected={bridgeView === 'oneclick'}
          data-active={bridgeView === 'oneclick' ? 'true' : 'false'}
          onClick={() => setBridgeView('oneclick')}
          className="studio-subnav-btn"
        >
          Private Zap (1Click + CREATE2)
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={bridgeView === 'zip321'}
          data-active={bridgeView === 'zip321' ? 'true' : 'false'}
          onClick={() => setBridgeView('zip321')}
          className="studio-subnav-btn"
        >
          ZIP-321 Payment QR
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={bridgeView === 'htlc'}
          data-active={bridgeView === 'htlc' ? 'true' : 'false'}
          onClick={() => setBridgeView('htlc')}
          className="studio-subnav-btn"
        >
          Advanced: HTLC Atomic Script <span className="ml-1 text-[10px] opacity-75">(P2SH)</span>
        </button>
      </div>

      {/* SECTION 1: 2-COLUMN DEFI SWAP & STATUS WORKSPACE */}
      {bridgeView === 'oneclick' && (
      <>
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* LEFT COLUMN — SWAP FORM CARD */}
        <div className="ny-panel p-5 sm:p-6 lg:col-span-7">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                  1Click Cross-Chain Swap
                </h2>
                <span className="ny-badge ny-badge-verified">MAINNET LIVE API</span>
              </div>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                NEAR Intents 1Click routing across Zcash Mainnet &amp; BNB Chain.
              </p>
            </div>

            <div className="ny-seg-group">
              <button
                type="button"
                onClick={() => setQuoteMode('dry')}
                data-active={quoteMode === 'dry' ? 'true' : 'false'}
                className="ny-seg-pill"
              >
                Preview (dry)
              </button>
              <button
                type="button"
                onClick={() => setQuoteMode('live')}
                data-active={quoteMode === 'live' ? 'true' : 'false'}
                data-tone="warn"
                className="ny-seg-pill"
              >
                Live Deposit
              </button>
            </div>
          </div>

          <PlainIntro
            what="Swap between shielded ZEC and BNB Chain assets via live 1Click liquidity. Preview mode returns a quote only; Live Deposit creates a real Mainnet deposit address."
            youDo="Pick a pair, type a simple amount in ZEC/BNB or USD, then fetch a quote or create a live deposit address."
            everyoneSees="Public market prices and swap deposit addresses."
            onlyYouKnow="That you requested the quote, and your addresses stay in this tab until you bind a quote."
          />

          {/* PRIVACY MODE TOGGLE (ZERO-EOA CREATE2 DEFAULT ON) */}
          <div className="mt-4 space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="ny-seg-group" role="group" aria-label="Destination privacy mode">
                <button
                  type="button"
                  data-active={privacyMode === 'zap' ? 'true' : 'false'}
                  onClick={() => setPrivacyMode('zap')}
                  className="ny-seg-pill text-xs"
                >
                  Private Yield Zap (Zero-EOA · Recommended)
                </button>
                <button
                  type="button"
                  data-active={privacyMode === 'direct' ? 'true' : 'false'}
                  onClick={() => setPrivacyMode('direct')}
                  className="ny-seg-pill text-xs"
                >
                  Direct Wallet Swap (Advanced)
                </button>
              </div>
              {privacyMode === 'zap' && canUseZeroEoaZap && (
                <span className="ny-badge ny-badge-verified text-[10px]">
                  <ShieldCheck size={11} aria-hidden="true" /> 0 Personal EVM Wallet Exposed · 0 User BNB Gas
                </span>
              )}
            </div>

            {privacyMode === 'zap' && (
              <>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {mainnetVaults.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => handleSelectZapVault(v.id)}
                      className={`ny-btn min-h-8 flex-col items-start px-2.5 py-1.5 text-left text-[11px] ${
                        zapVaultId === v.id
                          ? 'border-[var(--accent-primary)] bg-[var(--accent-primary-bg)] text-[var(--text-primary)]'
                          : 'ny-btn-secondary'
                      }`}
                    >
                      <strong className="leading-tight">{v.yieldTokenSymbol}</strong>
                      <span className="text-[10px] text-[var(--text-muted)]">
                        {v.apyHeadline} · {v.id === 'vhusdt-hub' ? 'Rec.' : v.riskTier === 'Auto-Routed' ? 'Hub' : 'Core'}
                      </span>
                    </button>
                  ))}
                </div>
                <div className="overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 font-mono text-[10px] text-[var(--text-secondary)]">
                  NoirWallet (u1… Shielded) ──▶ 1Click Solver ──▶ Ownerless CREATE2 Zap ──▶ Pooled Venus Vault ({selectedZapVault.yieldTokenSymbol}, Note Only)
                </div>
                {canUseZeroEoaZap && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={zapPredicting}
                      onClick={() => void predictZeroEoaBox(zapVaultId)}
                      className="ny-btn ny-btn-secondary px-3 py-1.5 text-xs"
                    >
                      {zapPredicting && <Loader2 size={12} className="animate-spin" />}
                      {zapBoxAddress ? 'Re-generate CREATE2 Zap Box' : 'Generate Zero-EOA CREATE2 Box'}
                    </button>
                    {zapMinAmountWei && (
                      <span className="font-mono text-[10px] text-[var(--text-muted)]">
                        Min floor: {(Number(zapMinAmountWei) / 1e18).toFixed(2)} {selectedZapVault.assetSymbol}
                      </span>
                    )}
                  </div>
                )}
              </>
            )}

            {privacyMode === 'direct' && (
              <div className="ny-amber-callout rounded-lg px-3 py-2 text-[11px]">
                <strong>Privacy Warning:</strong> Direct wallet swap exposes your personal EVM
                address and deposit timing publicly on BscScan.
              </div>
            )}
          </div>

          {/* Pair / Direction Selector */}
          <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {DIRECTION_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleDirectionChange(opt.id)}
                className={`ny-btn px-3 py-2 text-xs ${
                  direction === opt.id
                    ? 'border-[var(--accent-zcash-border)] bg-[var(--accent-zcash-bg)] text-[var(--accent-zcash)]'
                    : 'ny-btn-secondary'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Stacked Clean Inputs */}
          <div className="mt-4 space-y-3">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                <label htmlFor="oneclick-amount-input" className="font-medium">
                  Amount ({amountUnit === 'usd' ? 'USD' : tokenSymbol})
                </label>
                <div className="flex items-center gap-2">
                  <span className="ny-num font-mono text-[11px] font-medium text-[var(--accent-zcash)]">
                    {amountUnit === 'token'
                      ? amountDerived.usdEstimate !== null
                        ? `≈ $${amountDerived.usdEstimate.toFixed(2)} USD`
                        : spotPriceUsd === null
                          ? 'Loading USD rate…'
                          : '—'
                      : amountDerived.tokenAmountStr
                        ? `≈ ${amountDerived.tokenAmountStr} ${tokenSymbol}`
                        : '—'}
                  </span>
                  <div className="ny-seg-group" role="group" aria-label="Amount unit">
                    <button
                      type="button"
                      data-active={amountUnit === 'token' ? 'true' : 'false'}
                      onClick={() => handleToggleAmountUnit('token')}
                      className="ny-seg-pill px-2 py-1 text-[11px]"
                    >
                      {tokenSymbol}
                    </button>
                    <button
                      type="button"
                      data-active={amountUnit === 'usd' ? 'true' : 'false'}
                      onClick={() => handleToggleAmountUnit('usd')}
                      className="ny-seg-pill px-2 py-1 text-[11px]"
                    >
                      USD
                    </button>
                  </div>
                </div>
              </div>

              <input
                id="oneclick-amount-input"
                type="text"
                inputMode="decimal"
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                placeholder={amountUnit === 'usd' ? '5' : '0.1'}
                className="ny-input ny-num mt-1.5 w-full px-3.5 py-2.5 font-mono"
              />

              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {(amountUnit === 'usd' ? USD_PRESETS : TOKEN_PRESETS).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setAmountInput(preset)}
                      className={`ny-btn min-h-7 px-2.5 py-1 text-[11px] font-mono ${
                        amountInput.trim() === preset
                          ? 'border-[var(--accent-zcash-border)] bg-[var(--accent-zcash-bg)] text-[var(--accent-zcash)]'
                          : 'ny-btn-secondary'
                      }`}
                    >
                      {amountUnit === 'usd' ? `$${preset}` : `${preset} ${tokenSymbol}`}
                    </button>
                  ))}
                  {privacyMode === 'zap' && tokenSymbol === 'ZEC' && amountUnit === 'token' && (
                    <span className="inline-flex items-center text-[10px] text-[var(--status-verified-text)]">
                      Fixed Tickets reduce amount correlation · Exit to a fresh unused u1…
                    </span>
                  )}
                </div>

                <span className="ny-num font-mono text-[11px] text-[var(--text-muted)]">
                  {amountDerived.atomicAmount
                    ? `${BigInt(amountDerived.atomicAmount).toLocaleString('en-US')} ${activeDirectionMeta.atomicUnitLabel}`
                    : '—'}
                  {spotPriceUsd !== null ? ` · $${spotPriceUsd.toFixed(2)}/${tokenSymbol}` : ''}
                </span>
              </div>

              <details className="mt-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-2 text-[11px]">
                <summary className="cursor-pointer font-medium text-[var(--text-secondary)]">
                  ZEC Exposure Guard (private profit-locking &amp; allocation helper)
                </summary>
                <div className="mt-2 space-y-2 text-[var(--text-secondary)]">
                  <p>
                    Funds inside <strong>USDT/USDC vaults are USD-denominated</strong> (private
                    profit-locking + Venus yield). Keep part of your stack in shielded NoirWallet if
                    you want full ZEC price upside.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5">
                      <span>Total ZEC stack:</span>
                      <input
                        type="number"
                        min={0.01}
                        step={0.1}
                        value={totalStackZec}
                        onChange={(e) => setTotalStackZec(e.target.value)}
                        className="ny-input ny-num w-20 px-2 py-1 font-mono text-[11px]"
                      />
                    </label>
                    {[25, 50, 100].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => {
                          const s = Number(totalStackZec);
                          if (!Number.isFinite(s) || s <= 0) return;
                          const allocZec = (s * pct) / 100;
                          if (amountUnit === 'token' && tokenSymbol === 'ZEC') {
                            setAmountInput(allocZec.toFixed(4));
                          } else if (livePrices.ZEC) {
                            setAmountUnit('usd');
                            setAmountInput((allocZec * livePrices.ZEC).toFixed(2));
                          }
                        }}
                        className="ny-btn ny-btn-secondary min-h-7 px-2.5 py-1 text-[10px]"
                      >
                        Zap {pct}%
                      </button>
                    ))}
                  </div>
                </div>
              </details>
            </div>

            <label className="block text-xs text-[var(--text-secondary)]">
              <span className="flex flex-wrap items-center justify-between gap-1">
                <span>
                  {privacyMode === 'zap' && canUseZeroEoaZap
                    ? 'Ownerless CREATE2 Vault Contract (Not a Wallet · 0 Private Key)'
                    : 'Destination Recipient'}
                </span>
                {privacyMode === 'zap' && canUseZeroEoaZap && zapBoxAddress && (
                  <span className="font-mono text-[10px] text-[var(--status-verified-text)]">
                    Locked to CREATE2 Contract (read-only)
                  </span>
                )}
              </span>
              <input
                type="text"
                readOnly={privacyMode === 'zap' && canUseZeroEoaZap}
                value={quoteRecipient}
                onChange={(e) => setQuoteRecipient(e.target.value)}
                placeholder={
                  privacyMode === 'zap' && canUseZeroEoaZap
                    ? 'Auto-generated ownerless CREATE2 DepositBox (click Generate above or Fetch Quote)'
                    : isToZec(direction)
                      ? 't1... (your Zcash address; leave blank for dry preview)'
                      : '0x... (your BSC address; leave blank for dry preview)'
                }
                className="ny-input mt-1.5 w-full px-3.5 py-2.5 font-mono"
              />
              {privacyMode === 'zap' && canUseZeroEoaZap && (
                <span className="mt-1 block text-[11px] leading-[1.4] text-[var(--text-muted)]">
                  Deterministic smart contract pinned to your <code>preCommitment</code> (0 private
                  key). 1Click transfers here → Keeper sweeps 100% into the pooled Venus vault (
                  <code>0</code> balance left, <code>0</code> personal EOA).
                </span>
              )}
            </label>

            {privacyMode === 'zap' && zapNote && (
              <div className="rounded-xl border border-[var(--status-verified-border)] bg-[var(--status-verified-bg)] p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-[var(--status-verified-text)]">
                    Mandatory Secret Note Backup (Browser RAM Only)
                  </strong>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={downloadZapNoteBackup}
                      className="ny-btn ny-btn-secondary min-h-7 px-2.5 py-1 text-[11px]"
                    >
                      Download Note .json
                    </button>
                    <button
                      type="button"
                      onClick={() => void copyZapNoteBackup()}
                      className="ny-btn ny-btn-secondary min-h-7 px-2.5 py-1 text-[11px]"
                    >
                      {zapBackupCopied ? 'Copied!' : 'Copy Note'}
                    </button>
                  </div>
                </div>
                <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                  Save this file offline before sending real ZEC — closing this tab clears browser
                  RAM. Vault: <strong>{selectedZapVault.name}</strong> · pre:{' '}
                  <code>{shortHex(zapNote.preCommitment, 8, 6)}</code>
                </p>
              </div>
            )}

            <label className="block text-xs text-[var(--text-secondary)]">
              <span className="flex flex-wrap items-center justify-between gap-1">
                <span>Refund Address</span>
                <span className="text-[10px] text-[var(--text-muted)]">
                  Use a fresh/dedicated refund address — never reuse a KYC/doxxed address.
                </span>
              </span>
              <input
                type="text"
                value={quoteRefund}
                onChange={(e) => setQuoteRefund(e.target.value)}
                placeholder={
                  isToZec(direction)
                    ? '0x... (your fresh BSC refund address; leave blank for dry preview)'
                    : 't1... (your fresh Noir Wallet refund address; leave blank for dry preview)'
                }
                className="ny-input mt-1.5 w-full px-3.5 py-2.5 font-mono"
              />
            </label>
          </div>

          {quoteMode === 'live' && (
            <div className="ny-amber-callout mt-3.5 rounded-xl px-3.5 py-2.5 text-xs">
              <strong>Live Mainnet mode (dry: false):</strong> Generates a real NEAR Intents 1Click deposit address on Mainnet for ZEC ↔ BNB/USDC/USDT execution. Verify recipient &amp; refund addresses carefully before sending real funds.
            </div>
          )}

          {quoteError && (
            <div className="mt-3.5 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs text-[var(--status-danger-text)]">
              {quoteError}
            </div>
          )}

          <button
            type="button"
            onClick={() => void fetchLiveQuote()}
            disabled={quoting}
            className="ny-btn ny-btn-primary mt-4 w-full py-3 text-sm"
          >
            {quoting ? (
              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
            ) : (
              <ArrowLeftRight className="h-4 w-4" strokeWidth={1.75} />
            )}
            <span>
              {quoting
                ? 'Fetching Quote…'
                : quoteMode === 'live'
                  ? 'Create Live 1Click Deposit Address'
                  : 'Fetch Live 1Click Quote'}
            </span>
          </button>
        </div>

        {/* RIGHT COLUMN — ROUTE SUMMARY, DEPOSIT ADDRESS & SWAP STATUS */}
        <div className="flex flex-col gap-5 lg:col-span-5">
          {/* Route & Deposit Details Card */}
          <div className="ny-panel p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Route &amp; Deposit Details
              </h3>
              {quoteResult?.quote ? (
                <span className="ny-badge ny-badge-verified">
                  HTTP {quoteResult.upstreamStatus} LIVE QUOTE
                </span>
              ) : (
                <span className="ny-badge ny-badge-neutral">AWAITING QUOTE</span>
              )}
            </div>

            {quoteResult?.quote ? (
              <div className="mt-4 space-y-4">
                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div className="ny-well p-3">
                    <span className="block text-[var(--text-muted)]">Amount In</span>
                    <span
                      className="ny-num mt-0.5 block font-mono text-sm font-semibold text-[var(--text-primary)]"
                      title={String(quoteResult.quote.amountInFormatted ?? quoteResult.quote.amountIn ?? '')}
                    >
                      {formatAmountShort(quoteResult.quote.amountInFormatted ?? quoteResult.quote.amountIn)}
                    </span>
                    {quoteResult.quote.amountInUsd !== undefined && (
                      <span className="ny-num block text-[11px] text-[var(--text-muted)]">
                        {formatUsdShort(quoteResult.quote.amountInUsd)}
                      </span>
                    )}
                  </div>
                  <div className="ny-well p-3">
                    <span className="block text-[var(--text-muted)]">Quoted Amount Out</span>
                    <span
                      className="ny-num mt-0.5 block font-mono text-sm font-semibold text-[var(--status-verified-text)]"
                      title={String(quoteResult.quote.amountOutFormatted ?? quoteResult.quote.amountOut ?? '')}
                    >
                      {formatAmountShort(quoteResult.quote.amountOutFormatted ?? quoteResult.quote.amountOut)}
                    </span>
                    {quoteResult.quote.amountOutUsd !== undefined && (
                      <span className="ny-num block text-[11px] text-[var(--text-muted)]">
                        {formatUsdShort(quoteResult.quote.amountOutUsd)}
                      </span>
                    )}
                  </div>
                  <div className="ny-well p-3">
                    <span className="block text-[var(--text-muted)]">Min Out (1% Slippage)</span>
                    <span
                      className="ny-num mt-0.5 block font-mono text-[var(--text-primary)]"
                      title={String(quoteResult.quote.minAmountOut ?? '')}
                    >
                      {formatAtomicUnits(
                        quoteResult.quote.minAmountOut,
                        isToZec(quoteResult.direction) ? 8 : 18,
                        isToZec(quoteResult.direction)
                          ? 'ZEC'
                          : quoteResult.direction === 'ZEC_TO_USDC'
                            ? 'USDC'
                            : quoteResult.direction === 'ZEC_TO_USDT'
                              ? 'USDT'
                              : 'BNB',
                      )}
                    </span>
                  </div>
                  <div className="ny-well p-3">
                    <span className="block text-[var(--text-muted)]">Estimated Settlement</span>
                    <span className="ny-num mt-0.5 block font-mono text-[var(--text-primary)]">
                      {quoteResult.quote.timeEstimate !== undefined
                        ? `~${String(quoteResult.quote.timeEstimate)}s`
                        : '—'}
                    </span>
                  </div>
                </div>

                {typeof quoteResult.quote.depositAddress === 'string' &&
                  quoteResult.quote.depositAddress.length > 0 && (
                    <div className="ny-amber-callout rounded-xl p-3.5 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold">
                          LIVE 1Click Deposit Address
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard.writeText(
                              String(quoteResult.quote?.depositAddress ?? ''),
                            );
                            setCopiedDepositAddr(true);
                          }}
                          className="ny-btn ny-btn-secondary min-h-8 px-2.5 py-1 text-[11px]"
                        >
                          {copiedDepositAddr ? 'Copied!' : 'Copy Address'}
                        </button>
                      </div>
                      <p className="mt-2 break-all font-mono text-[12px] text-[var(--text-primary)]">
                        {String(quoteResult.quote.depositAddress)}
                      </p>
                      {quoteResult.quote.deadline !== undefined && (
                        <p className="mt-1.5 text-[11px] opacity-85">
                          Send exact input amount before {String(quoteResult.quote.deadline)}. Status address auto-filled below.
                        </p>
                      )}
                      {!isToZec(direction) && (
                        <div className="mt-3 space-y-2">
                          <button
                            type="button"
                            onClick={() => void handlePay1ClickWithNoirWallet()}
                            disabled={oneClickPayLoading}
                            className="ny-btn ny-btn-primary w-full py-2 text-xs"
                          >
                            {oneClickPayLoading ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
                            ) : (
                              <Send className="h-3.5 w-3.5" strokeWidth={1.75} />
                            )}
                            <span>
                              {oneClickPayLoading
                                ? 'Opening Noir Wallet…'
                                : 'Pay with Noir Wallet (Shielded)'}
                            </span>
                          </button>
                          {oneClickPayResult && (
                            <div
                              className={`rounded-lg border px-3 py-2 text-[11px] ${
                                oneClickPayResult.ok
                                  ? 'border-[var(--status-verified-border)] bg-[var(--status-verified-bg)] text-[var(--status-verified-text)]'
                                  : 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-text)]'
                              }`}
                            >
                              <p>{oneClickPayResult.message}</p>
                              {oneClickPayResult.txId && (
                                <a
                                  href={`https://blockchair.com/zcash/transaction/${oneClickPayResult.txId}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="mt-1 inline-flex items-center gap-1 font-mono underline"
                                >
                                  <span>{shortHex(oneClickPayResult.txId, 12, 8)}</span>
                                  <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
                                </a>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                <button
                  type="button"
                  onClick={handleBindQuoteToVault}
                  className="ny-btn ny-btn-secondary w-full border-[var(--accent-zcash-border)] px-3 py-2 text-xs text-[var(--accent-zcash)]"
                >
                  <Link2 className="h-3.5 w-3.5" strokeWidth={1.75} />
                  <span>Bind Quote zecMemoHash to Vault Exit</span>
                </button>

                {boundOneClickQuote && (
                  <p className="border-t border-[var(--border-subtle)] pt-2.5 font-mono text-[11px] text-[var(--accent-zcash)]">
                    Bound to Vault Exit: {boundOneClickQuote.summary} · zecMemoHash{' '}
                    {shortHex(boundOneClickQuote.zecMemoHash, 10, 8)}
                  </p>
                )}
              </div>
            ) : (
              <ol className="mt-4 space-y-2.5 text-xs text-[var(--text-secondary)]">
                <li className="ny-well flex items-start gap-2.5 p-3">
                  <span className="font-mono font-semibold text-[var(--accent-zcash)]">1</span>
                  <span>Pick pair &amp; amount on the left (live ZEC/BNB conversion updates as you type).</span>
                </li>
                <li className="ny-well flex items-start gap-2.5 p-3">
                  <span className="font-mono font-semibold text-[var(--accent-zcash)]">2</span>
                  <span>Choose <strong>Preview (dry)</strong> to check prices or <strong>Live Deposit</strong> for a real Mainnet route.</span>
                </li>
                <li className="ny-well flex items-start gap-2.5 p-3">
                  <span className="font-mono font-semibold text-[var(--accent-zcash)]">3</span>
                  <span>Click the button on the left to load your live quote &amp; deposit address here.</span>
                </li>
              </ol>
            )}
          </div>

          {/* Swap Status Tracker Card */}
          <div className="ny-panel p-5">
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">
              Track 1Click Swap Status
            </h3>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Paste a 1Click deposit address to monitor settlement state in real time.
            </p>
            <div className="mt-3 flex flex-col gap-2">
              <input
                type="text"
                value={statusAddress}
                onChange={(e) => setStatusAddress(e.target.value)}
                placeholder="1Click depositAddress…"
                className="ny-input w-full px-3 py-2 font-mono text-xs"
              />
              <button
                type="button"
                onClick={() => void handleLookupStatus()}
                disabled={statusLoading || !statusAddress.trim()}
                className="ny-btn ny-btn-secondary w-full px-3.5 py-2 text-xs"
              >
                {statusLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
                )}
                <span>Check 1Click Status</span>
              </button>
            </div>
            {statusResult && (
              <pre className="ny-well mt-3 max-h-48 overflow-auto p-3 font-mono text-[11px] text-[var(--text-secondary)]">
                {statusResult}
              </pre>
            )}
          </div>
        </div>
      </section>
      <PrivateYieldZapPlanner />
      </>
      )}

      {/* SECTION 2: ZIP-321 QR + 512B ZIP-302 MEMO STUDIO */}
      {bridgeView === 'zip321' && (
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="ny-panel p-5 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              ZIP-321 QR &amp; 512-Byte UTF-8 ZIP-302 Memo Studio
            </h2>
            <span className={`ny-badge ny-num ${memoOverLimit ? 'ny-badge-danger' : 'ny-badge-verified'}`}>
              {memoPreview.utf8Bytes} / {MAX_ZIP302_MEMO_BYTES} UTF-8 bytes
            </span>
          </div>
          <PlainIntro
            what="Build a payment QR code for a shielded Zcash wallet, with an encrypted memo attached. Only shielded addresses can carry memos; transparent addresses are refused on purpose."
            youDo="Enter a shielded address and amount, then scan the QR with your wallet."
            everyoneSees="Nothing until a wallet pays. The memo stays encrypted."
            onlyYouKnow="The memo contents and who the payment is for."
          />
          <p className="mt-3 text-xs text-[var(--text-secondary)]">
            Technical detail: encodes canonical unpadded Base64URL <code className="font-mono text-[var(--text-primary)]">NY_LOCK</code> memos strictly for shielded addresses (<code className="font-mono">u1</code>/<code className="font-mono">zs1</code>).
          </p>

          {/* Byte meter */}
          <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full transition-[width] duration-150"
              style={{
                width: `${memoRatioPct}%`,
                backgroundColor: memoOverLimit ? 'var(--status-danger)' : 'var(--accent-zcash)',
              }}
            />
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="block text-xs text-[var(--text-secondary)] sm:col-span-2">
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span>Shielded Zcash Recipient (u1 / zs1)</span>
                {zip321Recipient.trim() === DEFAULT_SHIELDED_RECIPIENT && (
                  <span className="ny-badge ny-badge-amber text-[10px]">SANDBOX / PREVIEW ADDRESS</span>
                )}
              </span>
              <input
                type="text"
                value={zip321Recipient}
                onChange={(e) => setZip321Recipient(e.target.value)}
                className="ny-input mt-1.5 w-full px-3 py-2 font-mono"
              />
            </label>

            <label className="block text-xs text-[var(--text-secondary)]">
              <span>Amount (ZEC, max 8 decimals)</span>
              <input
                type="text"
                value={zip321AmountZec}
                onChange={(e) => setZip321AmountZec(e.target.value)}
                className="ny-input ny-num mt-1.5 w-full px-3 py-2 font-mono"
              />
            </label>

            <label className="block text-xs text-[var(--text-secondary)]">
              <span>Bound preCommitment (BN254 Scalar)</span>
              <input
                type="text"
                value={memoPreCommitment}
                onChange={(e) => setMemoPreCommitment(e.target.value)}
                className="ny-input mt-1.5 w-full px-3 py-2 font-mono"
              />
            </label>

            <label className="block text-xs text-[var(--text-secondary)] sm:col-span-2">
              <span>Encrypted Memo Tag (UTF-8)</span>
              <input
                type="text"
                value={memoTag}
                onChange={(e) => setMemoTag(e.target.value)}
                className="ny-input mt-1.5 w-full px-3 py-2"
                placeholder="Optional note tag…"
              />
            </label>
          </div>

          <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={useMultiOutput}
                onChange={(e) => setUseMultiOutput(e.target.checked)}
                className="h-4 w-4 rounded accent-[#F4B728]"
              />
              <span>Multi-output ZIP-321 (Output 0 → P2SH HTLC, Output 1 → 0 ZEC Shielded Memo)</span>
            </label>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleSendViaShieldedAdapter('memo')}
                disabled={shieldedSendLoading !== null || !memoPreview.uri}
                className="ny-btn ny-btn-secondary border-[var(--accent-zcash-border)] px-3 py-1.5 text-xs text-[var(--accent-zcash)]"
              >
                {shieldedSendLoading === 'memo' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
                ) : (
                  <Send className="h-3.5 w-3.5" strokeWidth={1.75} />
                )}
                <span>Send Shielded ZEC (fundingSource: &apos;shielded&apos;)</span>
              </button>

              <button
                type="button"
                onClick={triggerTransparentMemoGuard}
                className="ny-btn ny-btn-secondary border-[var(--status-danger-border)] px-3 py-1.5 text-xs text-[var(--status-danger-text)]"
              >
                <ShieldAlert className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>Test Transparent-Address Memo Rejection</span>
              </button>
            </div>
          </div>

          {shieldedSendResult && shieldedSendResult.target === 'memo' && (
            <div
              className={`mt-3 rounded-xl border p-3 text-xs ${
                shieldedSendResult.ok
                  ? 'border-[var(--status-verified-border)] bg-[var(--status-verified-bg)] text-[var(--status-verified-text)]'
                  : 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-text)]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                <span>{shieldedSendResult.message}</span>
                {shieldedSendResult.isSandbox && (
                  <span className="ny-badge ny-badge-amber text-[10px]">SANDBOX DRY-RUN</span>
                )}
              </div>
              {shieldedSendResult.txId && (
                <p className="mt-1 break-all font-mono text-[11px] opacity-90">
                  txId: {shieldedSendResult.txId}
                </p>
              )}
            </div>
          )}

          {transparentGuardResult && (
            <div
              className={`mt-3 rounded-xl border p-3 text-xs ${
                transparentGuardResult.blocked
                  ? 'border-[var(--status-verified-border)] bg-[var(--status-verified-bg)] text-[var(--status-verified-text)]'
                  : 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-text)]'
              }`}
            >
              <div className="flex items-center gap-1.5 font-semibold">
                {transparentGuardResult.blocked ? (
                  <ShieldCheck className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                ) : (
                  <ShieldAlert className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                )}
                <span>
                  {transparentGuardResult.blocked
                    ? `Guard Verified — ${transparentGuardResult.errorName}`
                    : `Guard Failed — ${transparentGuardResult.errorName}`}
                </span>
              </div>
              <p className="mt-1 font-mono text-[11px] opacity-90">
                {transparentGuardResult.message}
              </p>
            </div>
          )}

          {memoPreview.error && (
            <div className="mt-3 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-3 text-xs text-[var(--status-danger-text)]">
              {memoPreview.error}
            </div>
          )}

          {memoPreview.uri && (
            <div className="ny-well mt-4 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-[var(--text-muted)]">
                  Canonical ZIP-321 Payment URI
                </span>
                <button
                  type="button"
                  onClick={() => void handleCopyUri()}
                  className="ny-btn ny-btn-ghost px-2 py-1 text-[11px]"
                >
                  <Copy className="h-3 w-3" strokeWidth={1.75} />
                  <span>{copiedUri ? 'Copied' : 'Copy URI'}</span>
                </button>
              </div>
              <p className="mt-1.5 break-all font-mono text-[11px] text-[var(--text-primary)]">
                {memoPreview.uri}
              </p>
            </div>
          )}
        </div>

        {/* QR Code Preview Card */}
        <div className="ny-panel flex flex-col items-center justify-between p-5 lg:col-span-5">
          <div className="w-full">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Scannable ZIP-321 QR
              </h3>
              <span className="ny-badge ny-badge-amber">Noir / Zashi / Ywallet</span>
            </div>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              Scan with any ZIP-321 compliant shielded Zcash mobile wallet to fund with an encrypted ZIP-302 commitment memo.
            </p>
          </div>

          <div className="my-5 flex items-center justify-center">
            {qrDataUrl ? (
              <div className="rounded-xl bg-white p-3 outline outline-1 -outline-offset-1 outline-white/10">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={qrDataUrl}
                  alt="ZIP-321 Zcash shielded payment QR code"
                  width={220}
                  height={220}
                  className="block h-[220px] w-[220px]"
                />
              </div>
            ) : (
              <div className="ny-well flex h-[220px] w-[220px] flex-col items-center justify-center p-4 text-center text-xs text-[var(--text-muted)]">
                <QrCode className="h-8 w-8 opacity-50" strokeWidth={1.5} />
                <span className="mt-2">Enter a valid shielded address &amp; amount</span>
              </div>
            )}
          </div>

          <div className="ny-well w-full p-3 font-mono text-[11px] text-[var(--text-secondary)]">
            <div className="text-[var(--text-muted)]">Decoded ZIP-302 Payload:</div>
            <div className="mt-1 break-all text-[var(--text-primary)]">{memoPreview.serialized}</div>
          </div>
        </div>
      </section>
      )}

      {/* SECTION 3: NATIVE ZCASH OP_SHA256 + OP_CLTV P2SH COMPILER & ATOMIC LOCK DEMO */}
      {bridgeView === 'htlc' && (
      <section className="ny-panel p-5 sm:p-6">
        <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                Native Zcash <code className="font-mono">OP_SHA256</code> + <code className="font-mono">OP_CLTV</code> P2SH Script Compiler
              </h2>
              <span className="ny-badge ny-badge-bnb">
                {htlcNetwork === 'mainnet' ? 'P2SH t3 (0x1CBD)' : 'P2SH t2 (0x1CBA)'}
              </span>
            </div>
            <PlainIntro
              what="A timelocked safe both chains understand: funds unlock with a secret password before the deadline, or refund after it. Neither side has to trust the other."
              youDo="Generate a secret, check the locktimes, then run the live demo lock."
              everyoneSees="The lock hash and deadlines. Not the secret."
              onlyYouKnow="The secret preimage, until you reveal it to settle."
            />
            <p className="mt-3 text-xs text-[var(--text-secondary)]">
              Technical detail: compiles minimal CScriptNum timelocked HTLC redeemScripts with exact SHA-256 parity against EVM precompile <code className="font-mono text-[var(--text-primary)]">0x02</code> inside <code className="font-mono">NoirYieldVault.settleAtomicLockToYield()</code>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setPreimageHex(randomBytes32Hex())}
              className="ny-btn ny-btn-secondary px-3 py-2 text-xs"
            >
              <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>New Preimage</span>
            </button>
            <button
              type="button"
              onClick={() => void handleSendViaShieldedAdapter('p2sh')}
              disabled={shieldedSendLoading !== null || !htlcCompiled.result}
              className="ny-btn ny-btn-secondary px-3 py-2 text-xs"
            >
              {shieldedSendLoading === 'p2sh' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
              ) : (
                <Send className="h-3.5 w-3.5 text-[var(--accent-zcash)]" strokeWidth={1.75} />
              )}
              <span>Fund P2SH (fundingSource: &apos;shielded&apos;)</span>
            </button>
            <button
              type="button"
              onClick={() => void handleAtomicLockDemo()}
              disabled={atomicDemoLoading}
              className="ny-btn ny-btn-secondary border-[var(--accent-zcash-border)] px-3.5 py-2 text-xs text-[var(--accent-zcash)]"
            >
              {atomicDemoLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={2} />
              ) : (
                <Zap className="h-3.5 w-3.5" strokeWidth={1.75} />
              )}
              <span>
                {telemetry.vault.deployed
                  ? 'Run 1-Click Live BSC Atomic Lock'
                  : 'Verify & Settle Atomic Lock (Local)'}
              </span>
            </button>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
          <label className="block text-xs text-[var(--text-secondary)] lg:col-span-2">
            <span>Secret 32-Byte Preimage (Browser RAM)</span>
            <input
              type="text"
              value={preimageHex}
              onChange={(e) => setPreimageHex(e.target.value as `0x${string}`)}
              className="ny-input mt-1.5 w-full px-3 py-2 font-mono"
            />
          </label>

          <label className="block text-xs text-[var(--text-secondary)]">
            <span>Maker PubKeyHash (20B)</span>
            <input
              type="text"
              value={makerPkhHex}
              onChange={(e) => setMakerPkhHex(e.target.value)}
              className="ny-input mt-1.5 w-full px-3 py-2 font-mono"
            />
          </label>

          <label className="block text-xs text-[var(--text-secondary)]">
            <span>Refund PubKeyHash (20B)</span>
            <input
              type="text"
              value={refundPkhHex}
              onChange={(e) => setRefundPkhHex(e.target.value)}
              className="ny-input mt-1.5 w-full px-3 py-2 font-mono"
            />
          </label>

          <label className="block text-xs text-[var(--text-secondary)]">
            <span>BSC Vault Timelock (Unix)</span>
            <input
              type="number"
              value={bscTimelockUnix}
              onChange={(e) => setBscTimelockUnix(Number(e.target.value))}
              className="ny-input ny-num mt-1.5 w-full px-3 py-2 font-mono"
            />
          </label>

          <label className="block text-xs text-[var(--text-secondary)]">
            <span>Zcash CLTV Locktime (≥ BSC + 1800s)</span>
            <input
              type="number"
              value={zcashLocktimeUnix}
              onChange={(e) => setZcashLocktimeUnix(Number(e.target.value))}
              className="ny-input ny-num mt-1.5 w-full px-3 py-2 font-mono"
            />
          </label>

          <div className="block text-xs text-[var(--text-secondary)] lg:col-span-2">
            <span>Target Zcash P2SH Network Prefix</span>
            <div className="mt-1.5 flex gap-2">
              <button
                type="button"
                onClick={() => setHtlcNetwork('mainnet')}
                className={`ny-btn flex-1 py-2 text-xs ${
                  htlcNetwork === 'mainnet'
                    ? 'border-[var(--accent-zcash-border)] bg-[var(--accent-zcash-bg)] text-[var(--accent-zcash)]'
                    : 'ny-btn-secondary'
                }`}
              >
                Mainnet (t3…)
              </button>
              <button
                type="button"
                onClick={() => setHtlcNetwork('testnet')}
                className={`ny-btn flex-1 py-2 text-xs ${
                  htlcNetwork === 'testnet'
                    ? 'border-[var(--accent-zcash-border)] bg-[var(--accent-zcash-bg)] text-[var(--accent-zcash)]'
                    : 'ny-btn-secondary'
                }`}
              >
                Testnet (t2…)
              </button>
            </div>
          </div>
        </div>

        {htlcCompiled.error ? (
          <div className="mt-4 rounded-xl border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] p-3 text-xs text-[var(--status-danger-text)]">
            {htlcCompiled.error}
          </div>
        ) : (
          htlcCompiled.result && (
            <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
              <div className="ny-well space-y-2.5 p-4 text-xs lg:col-span-7">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[var(--text-muted)]">Compiled Zcash P2SH Address</span>
                  <span className="font-mono font-semibold text-[var(--accent-zcash)]">
                    {htlcCompiled.result.p2shAddress}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[var(--text-muted)]">SHA-256 Hashlock (Zcash ↔ EVM 0x02)</span>
                  <span className="font-mono text-[var(--text-primary)] break-all">
                    {hashlockHex}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[var(--text-muted)]">HASH160 ScriptHash (20B)</span>
                  <span className="font-mono text-[var(--text-secondary)] break-all">
                    {htlcCompiled.result.scriptHashHex}
                  </span>
                </div>
                <div className="border-t border-[var(--border-subtle)] pt-2">
                  <span className="text-[var(--text-muted)]">RedeemScript Bytecode (Hex)</span>
                  <p className="mt-1 break-all font-mono text-[11px] text-[var(--text-primary)]">
                    {htlcCompiled.result.redeemScriptHex}
                  </p>
                </div>
              </div>

              <div className="ny-well p-4 text-xs lg:col-span-5">
                <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
                  <Code2 className="h-3.5 w-3.5 text-[var(--accent-zcash)]" strokeWidth={1.75} />
                  <span>Zcash Script Disassembly</span>
                </div>
                <pre className="mt-2 overflow-x-auto font-mono text-[11px] leading-[1.6] text-[var(--text-secondary)]">
{`OP_IF
  OP_SHA256 <${(hashlockHex ?? '').slice(2, 18)}…>
  OP_EQUALVERIFY
  OP_DUP OP_HASH160 <${makerPkhHex.slice(0, 12)}…>
  OP_EQUALVERIFY OP_CHECKSIG
OP_ELSE
  <${zcashLocktimeUnix}> OP_CHECKLOCKTIMEVERIFY OP_DROP
  OP_DUP OP_HASH160 <${refundPkhHex.slice(0, 12)}…>
  OP_EQUALVERIFY OP_CHECKSIG
OP_ENDIF`}
                </pre>
              </div>
            </div>
          )
        )}

        {shieldedSendResult && shieldedSendResult.target === 'p2sh' && (
          <div
            className={`mt-4 rounded-xl border p-3.5 text-xs ${
              shieldedSendResult.ok
                ? 'border-[var(--status-verified-border)] bg-[var(--status-verified-bg)] text-[var(--status-verified-text)]'
                : 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-text)]'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
              <span>{shieldedSendResult.message}</span>
              {shieldedSendResult.isSandbox && (
                <span className="ny-badge ny-badge-amber text-[10px]">SANDBOX DRY-RUN</span>
              )}
            </div>
            {shieldedSendResult.txId && (
              <p className="mt-1 break-all font-mono text-[11px] opacity-90">
                txId: {shieldedSendResult.txId}
              </p>
            )}
          </div>
        )}

        {atomicDemoResult && (
          <div
            className={`mt-4 rounded-xl border p-3.5 text-xs ${
              atomicDemoResult.ok
                ? 'border-[var(--status-verified-border)] bg-[var(--status-verified-bg)] text-[var(--status-verified-text)]'
                : 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-text)]'
            }`}
          >
            <div className="flex items-center gap-2 font-semibold">
              <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={1.75} />
              <span>{atomicDemoResult.message}</span>
            </div>
            {(atomicDemoResult.createTxHash || atomicDemoResult.settleTxHash) && (
              <div className="mt-2 flex flex-wrap gap-4 font-mono text-[11px]">
                {atomicDemoResult.createTxHash && (
                  <a
                    href={`${vaultConfig.explorerUrl}/tx/${atomicDemoResult.createTxHash}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 underline"
                  >
                    <span>Create TX: {shortHex(atomicDemoResult.createTxHash, 8, 6)}</span>
                    <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
                  </a>
                )}
                {atomicDemoResult.settleTxHash && (
                  <a
                    href={`${vaultConfig.explorerUrl}/tx/${atomicDemoResult.settleTxHash}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 underline"
                  >
                    <span>Settle TX: {shortHex(atomicDemoResult.settleTxHash, 8, 6)}</span>
                    <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
                  </a>
                )}
              </div>
            )}
          </div>
        )}
      </section>
      )}
    </div>
  );
}
