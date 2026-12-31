'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Layers,
  Loader2,
  Lock,
  QrCode,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Upload,
  Wallet,
} from 'lucide-react';
import {
  buildZip321Uri,
  renderZip321QrDataUrl,
} from '@noiryield/zcash-core';
import {
  createPublicClient,
  createWalletClient,
  custom,
  decodeEventLog,
  fallback,
  formatEther,
  http,
  keccak256,
  parseEther,
  parseUnits,
  toBytes,
  zeroAddress,
} from 'viem';
import { bsc } from 'viem/chains';
import { useNoirYield } from '@/lib/wallet-providers';
import {
  BSC_MAINNET_CHAIN_ID,
  BSC_MAINNET_RPC_FALLBACKS,
  ERC20_MINIMAL_ABI,
  MAINNET_RELAYER_FEE_BPS,
  NOIR_YIELD_ERC20_VAULT_ABI,
  NOIR_YIELD_ZAP_FACTORY_ABI,
  VENUS_HUB_LENS_ABI,
  VENUS_MAINNET_HUB_LENS,
  getMainnetDualVaults,
  type MainnetVaultEntry,
  type MainnetVaultId,
} from '@/lib/vault-config';

interface HubLensTelemetry {
  spotApyPct: number;
  maxDepositFormatted: string;
  groups: Array<{ address: `0x${string}`; capacityFormatted: string }>;
}

interface PublicDepositRecord {
  leafIndex: number;
  leaf: string;
  preCommitment: string;
  issuanceId: string;
  assets: string;
  shares: string;
  txHash?: string;
}

function reconcileVaultNotes(
  currentNotes: ShieldedNote[],
  vault: MainnetVaultEntry,
  leaves: readonly bigint[],
  deposits: readonly PublicDepositRecord[],
): { notes: ShieldedNote[]; reconciledCount: number; reconciledIds: Map<string, string> } {
  let reconciledCount = 0;
  const reconciledIds = new Map<string, string>();
  const next = currentNotes.map((note) => {
    if (note.status !== 'active' || note.domain.toString() !== vault.domain) {
      return note;
    }
    if (leaves[note.leafIndex] === note.leaf) {
      return note;
    }
    const preStr = note.preCommitment.toString();
    const dep = deposits.find((d) => d.preCommitment === preStr);
    if (!dep) return note;
    try {
      const candidate = createShieldedNote({
        id: `ny-m56-${vault.id}-${dep.leafIndex}-${BigInt(dep.leaf).toString(16).slice(0, 6)}`,
        label: `${vault.shortLabel} #${dep.leafIndex}`,
        spendSecret: note.spendSecret,
        noteSalt: note.noteSalt,
        issuanceId: BigInt(dep.issuanceId),
        shares: BigInt(dep.shares),
        domain: BigInt(vault.domain),
        leafIndex: dep.leafIndex,
        source: 'judge_relay',
        depositAssetsWei: BigInt(dep.assets),
        depositTxHash: dep.txHash,
      });
      if (candidate.leaf.toString() !== dep.leaf) {
        return note;
      }
      reconciledCount += 1;
      reconciledIds.set(note.id, candidate.id);
      return candidate;
    } catch {
      return note;
    }
  });
  return { notes: next, reconciledCount, reconciledIds };
}
import {
  PoseidonMerkleTree,
  createShieldedNote,
  generateSpendProofInBrowser,
  parseNoteBackup,
  serializeNoteBackup,
  shortHex,
  type ShieldedNote,
  type WithdrawExtData,
} from '@/lib/zk-prover';

interface VaultLiveStats {
  totalManaged: string;
  totalShares: string;
  sharePriceX: string;
  nextLeafIndex: number;
  residueWei: string;
}

interface ZapParamsWire {
  vault: `0x${string}`;
  asset: `0x${string}`;
  preCommitment: string;
  refundRecipient: `0x${string}`;
  minAmount: string;
  minShares: string;
  deadline: string;
}

interface ZapPrediction {
  boxAddress: `0x${string}`;
  usdcBalanceWei: string;
  usdcBalanceFormatted: string;
  isDeployed: boolean;
  zapParams: ZapParamsWire;
}

interface OneClickQuoteState {
  depositAddress: string;
  amountInFormatted: string;
  amountOutFormatted: string;
  deadline?: string;
  status?: string;
  qrDataUrl?: string | null;
}

type InnerMode = 'zap' | 'direct' | 'exit';

const DEFAULT_DEPLOYER_REFUND = '0xd36bbF46cfC8A5a0Fb3a3944d0feeaa15DAB46BD';
const MAINNET_NOTES_STORAGE_KEY = 'noiryield_mainnet_notes_v1';

const mainnetPublicClient = createPublicClient({
  chain: bsc,
  batch: { multicall: true },
  transport: fallback(
    BSC_MAINNET_RPC_FALLBACKS.map((url) => http(url, { retryCount: 2, timeout: 10_000 })),
  ),
});

async function getMainnetWalletClient(): Promise<{
  walletClient: ReturnType<typeof createWalletClient>;
  account: `0x${string}`;
}> {
  const eth = (
    window as unknown as {
      ethereum?: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> };
      noirwallet?: { ethereum?: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> } };
    }
  ).ethereum ?? (
    window as unknown as {
      noirwallet?: { ethereum?: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> } };
    }
  ).noirwallet?.ethereum;

  if (!eth) {
    throw new Error('No BSC EVM wallet detected. Install or unlock MetaMask / Noir Wallet first.');
  }

  const accounts = (await eth.request({ method: 'eth_requestAccounts' })) as string[];
  const account = accounts[0] as `0x${string}` | undefined;
  if (!account) throw new Error('Wallet connection rejected.');

  const chainHex = (await eth.request({ method: 'eth_chainId' })) as string;
  if (Number.parseInt(chainHex, 16) !== BSC_MAINNET_CHAIN_ID) {
    try {
      await eth.request({
        method: 'wallet_switchEthereumChain',
        params: [{ chainId: '0x38' }],
      });
    } catch {
      await eth.request({
        method: 'wallet_addEthereumChain',
        params: [
          {
            chainId: '0x38',
            chainName: 'BNB Smart Chain Mainnet',
            nativeCurrency: { name: 'BNB', symbol: 'BNB', decimals: 18 },
            rpcUrls: ['https://bsc-dataseed.binance.org'],
            blockExplorerUrls: ['https://bscscan.com'],
          },
        ],
      });
    }
  }

  const walletClient = createWalletClient({
    account,
    chain: bsc,
    transport: custom(eth),
  });
  return { walletClient, account };
}

function decodeDepositEventFromLogs(
  logs: readonly { address: string; data: `0x${string}`; topics: readonly `0x${string}`[] }[],
  vaultAddress: `0x${string}`,
): { leaf: bigint; leafIndex: number; issuanceId: bigint; shares: bigint; assets: bigint } | null {
  for (const log of logs) {
    if (log.address.toLowerCase() !== vaultAddress.toLowerCase()) continue;
    try {
      const decoded = decodeEventLog({
        abi: NOIR_YIELD_ERC20_VAULT_ABI,
        data: log.data,
        topics: log.topics as [`0x${string}`, ...`0x${string}`[]],
      });
      if (decoded.eventName === 'PrivateYieldDeposit') {
        return {
          leaf: decoded.args.leaf,
          leafIndex: Number(decoded.args.leafIndex),
          issuanceId: decoded.args.issuanceId,
          shares: decoded.args.shares,
          assets: decoded.args.assets,
        };
      }
    } catch {
      // skip
    }
  }
  return null;
}

export function MainnetDualVaultPanel({
  initialVaultId = 'vhusdt-hub',
  onJumpToBridge,
}: {
  initialVaultId?: MainnetVaultId;
  onJumpToBridge: () => void;
}) {
  const { evmAddress, zcashSnapshot, zcashAdapterKind, sendShieldedZec, pushActivity } =
    useNoirYield();

  const allVaults = useMemo(() => getMainnetDualVaults(), []);
  const [assetFilter, setAssetFilter] = useState<'ALL' | 'USDC' | 'USDT'>('ALL');
  const visibleVaults = useMemo(
    () =>
      assetFilter === 'ALL'
        ? allVaults
        : allVaults.filter((v) => v.assetSymbol === assetFilter),
    [allVaults, assetFilter],
  );
  const [activeVaultId, setActiveVaultId] = useState<MainnetVaultId>(initialVaultId);
  const activeVault: MainnetVaultEntry = useMemo(
    () => allVaults.find((v) => v.id === activeVaultId) ?? allVaults[0]!,
    [allVaults, activeVaultId],
  );

  const [innerMode, setInnerMode] = useState<InnerMode>('zap');
  const [statsByVault, setStatsByVault] = useState<Partial<Record<MainnetVaultId, VaultLiveStats>>>({});
  const [statsLoading, setStatsLoading] = useState(false);
  const [keeperConfigured, setKeeperConfigured] = useState<boolean | null>(null);
  const [keeperAddress, setKeeperAddress] = useState<`0x${string}` | null>(null);
  const [hubLensByVault, setHubLensByVault] = useState<Partial<Record<MainnetVaultId, HubLensTelemetry>>>({});
  const [backupConfirmed, setBackupConfirmed] = useState(false);
  const [userTokenBalances, setUserTokenBalances] = useState<{ USDC: string | null; USDT: string | null }>({
    USDC: null,
    USDT: null,
  });
  const userTokenBalance = userTokenBalances[activeVault.assetSymbol];

  // Local Mainnet note store (strictly in browser RAM / optional user-triggered JSON backup)
  const [notes, setNotes] = useState<ShieldedNote[]>([]);
  const [draftNote, setDraftNote] = useState<ShieldedNote | null>(null);
  const [selectedExitNoteId, setSelectedExitNoteId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Zap inputs
  const [depositUsd, setDepositUsd] = useState('8');
  const [u1Address, setU1Address] = useState('');
  const [refundEvm, setRefundEvm] = useState(DEFAULT_DEPLOYER_REFUND);
  const [prediction, setPrediction] = useState<ZapPrediction | null>(null);
  const [quote, setQuote] = useState<OneClickQuoteState | null>(null);
  const [zecPriceUsd, setZecPriceUsd] = useState<number | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'warn' | 'error';
    text: string;
    txHash?: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Direct deposit inputs
  const [directAmount, setDirectAmount] = useState('5');

  // Exit / Harvest inputs
  const [harvestPct, setHarvestPct] = useState(30);
  const [exitRecipientType, setExitRecipientType] = useState<'evm' | 'zec'>('zec');
  const [exitEvmAddress, setExitEvmAddress] = useState('');
  const [exitZecU1, setExitZecU1] = useState('');
  const [exitQuote, setExitQuote] = useState<OneClickQuoteState | null>(null);
  const [merkleInfo, setMerkleInfo] = useState<{
    leaves: bigint[];
    root: bigint;
    synced: boolean;
  } | null>(null);

  useEffect(() => {
    setActiveVaultId(initialVaultId);
  }, [initialVaultId]);

  useEffect(() => {
    if (evmAddress) {
      setRefundEvm((prev) => (prev === DEFAULT_DEPLOYER_REFUND ? evmAddress : prev));
    }
  }, [evmAddress]);

  useEffect(() => {
    if (zcashSnapshot?.shieldedAddress && !u1Address) {
      setU1Address(zcashSnapshot.shieldedAddress);
      setExitZecU1(zcashSnapshot.shieldedAddress);
    }
  }, [zcashSnapshot?.shieldedAddress, u1Address]);

  // Restore non-sensitive session backup from sessionStorage only if user explicitly saved notes in this tab
  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(MAINNET_NOTES_STORAGE_KEY);
      if (saved) {
        const parsed = parseNoteBackup(saved);
        setNotes(parsed);
      }
    } catch {
      // ignore empty/invalid session cache
    }
  }, []);

  const persistSessionNotes = useCallback((next: ShieldedNote[]) => {
    setNotes(next);
    try {
      window.sessionStorage.setItem(MAINNET_NOTES_STORAGE_KEY, serializeNoteBackup(next));
    } catch {
      // ignore quota errors
    }
  }, []);

  const loadAllVaultStats = useCallback(async () => {
    setStatsLoading(true);
    try {
      // Server-side cached multicall endpoint avoids browser RPC CORS / rate-limits
      const res = await fetch('/api/vault/mainnet-stats', { cache: 'no-store' });
      if (res.ok) {
        const json = (await res.json()) as {
          ok?: boolean;
          statsByVault?: Partial<Record<MainnetVaultId, VaultLiveStats>>;
          hubLensByVault?: Partial<Record<MainnetVaultId, HubLensTelemetry>>;
        };
        if (json.statsByVault && Object.keys(json.statsByVault).length > 0) {
          setStatsByVault((prev) => ({ ...prev, ...json.statsByVault }));
        }
        if (json.hubLensByVault && Object.keys(json.hubLensByVault).length > 0) {
          setHubLensByVault((prev) => ({ ...prev, ...json.hubLensByVault }));
        }
      }

      if (evmAddress) {
        const usdcAddr = allVaults.find((v) => v.assetSymbol === 'USDC')?.asset;
        const usdtAddr = allVaults.find((v) => v.assetSymbol === 'USDT')?.asset;
        const [usdcBalR, usdtBalR] = await Promise.allSettled([
          usdcAddr
            ? mainnetPublicClient.readContract({
                address: usdcAddr,
                abi: ERC20_MINIMAL_ABI,
                functionName: 'balanceOf',
                args: [evmAddress],
              })
            : Promise.resolve(null),
          usdtAddr
            ? mainnetPublicClient.readContract({
                address: usdtAddr,
                abi: ERC20_MINIMAL_ABI,
                functionName: 'balanceOf',
                args: [evmAddress],
              })
            : Promise.resolve(null),
        ]);
        const usdcBal = usdcBalR.status === 'fulfilled' ? usdcBalR.value : null;
        const usdtBal = usdtBalR.status === 'fulfilled' ? usdtBalR.value : null;
        setUserTokenBalances({
          USDC: usdcBal !== null ? Number(formatEther(usdcBal)).toFixed(4) : null,
          USDT: usdtBal !== null ? Number(formatEther(usdtBal)).toFixed(4) : null,
        });
      }
    } catch {
      // preserve prior readings on transient RPC errors
    } finally {
      setStatsLoading(false);
    }
  }, [allVaults, evmAddress]);

  useEffect(() => {
    void loadAllVaultStats();
    fetch('/api/zap/sweep')
      .then((r) => r.json())
      .then((j: { keeperConfigured?: boolean; keeperAddress?: `0x${string}` | null }) => {
        if (typeof j.keeperConfigured === 'boolean') setKeeperConfigured(j.keeperConfigured);
        if (j.keeperAddress) setKeeperAddress(j.keeperAddress);
      })
      .catch(() => {});
    fetch('/api/oneclick/prices')
      .then((r) => r.json())
      .then((j: { ZEC?: number | null }) => {
        const p = j.ZEC ?? null;
        if (typeof p === 'number' && Number.isFinite(p) && p > 0) setZecPriceUsd(p);
      })
      .catch(() => {});
  }, [loadAllVaultStats]);

  // Reset vault-specific prediction when switching between vUSDC and vhUSDC
  const handleSelectVault = (id: MainnetVaultId) => {
    if (id === activeVaultId) return;
    setActiveVaultId(id);
    setDraftNote(null);
    setBackupConfirmed(false);
    setPrediction(null);
    setQuote(null);
    setMerkleInfo(null);
    setExitQuote(null);
    setFeedback(null);
  };

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const activeVaultNotes = useMemo(
    () =>
      notes.filter(
        (n) => n.status === 'active' && n.domain.toString() === activeVault.domain,
      ),
    [notes, activeVault.domain],
  );

  const selectedExitNote = useMemo(
    () => activeVaultNotes.find((n) => n.id === selectedExitNoteId) ?? activeVaultNotes[0] ?? null,
    [activeVaultNotes, selectedExitNoteId],
  );

  const handleGenerateDraftNote = () => {
    const nextIdx = statsByVault[activeVault.id]?.nextLeafIndex ?? 0;
    const usdNum = Number(depositUsd);
    const safeUsd = Number.isFinite(usdNum) && usdNum >= 1 ? usdNum : 5;
    const estWei = parseEther(safeUsd.toFixed(2));
    const note = createShieldedNote({
      domain: BigInt(activeVault.domain),
      shares: estWei,
      leafIndex: nextIdx,
      depositAssetsWei: estWei,
      label: `${activeVault.shortLabel} Zap Draft`,
    });
    setDraftNote(note);
    setPrediction(null);
    setQuote(null);
    setFeedback({
      type: 'ok',
      text: `Fresh Poseidon note created locally for ${activeVault.shortLabel}. Download a backup before sending real funds!`,
    });
  };

  const handleExportBackup = (extraNote?: ShieldedNote | null) => {
    const list = extraNote ? [...notes.filter((n) => n.id !== extraNote.id), extraNote] : notes;
    if (list.length === 0) {
      setFeedback({ type: 'warn', text: 'Create or import a Mainnet note first.' });
      return;
    }
    const blob = new Blob([serializeNoteBackup(list)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `noiryield-mainnet-${activeVault.id}-backup-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setFeedback({
      type: 'ok',
      text: `Exported ${list.length} note(s) to plaintext JSON backup. Store it offline securely.`,
    });
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const imported = parseNoteBackup(await file.text());
      const merged = new Map<string, ShieldedNote>();
      for (const n of notes) merged.set(n.id, n);
      for (const n of imported) merged.set(n.id, n);
      const mergedList = Array.from(merged.values());
      persistSessionNotes(mergedList);
      const matching = imported.find((n) => n.domain.toString() === activeVault.domain);
      if (matching) {
        setDraftNote(matching);
        setSelectedExitNoteId(matching.id);
      }
      setFeedback({
        type: 'ok',
        text: `Imported ${imported.length} note(s) into browser RAM (verified BN254 field bounds).${matching ? ' Checking on-chain Merkle...' : ''}`,
      });
      if (matching) {
        try {
          const syncRes = await syncMerkleAndReconcile(mergedList);
          if (syncRes.reconciledCount > 0) {
            const firstMatch = syncRes.resolvedNote;
            const amtLabel =
              firstMatch?.depositAssetsWei !== undefined
                ? ` (${Number(formatEther(firstMatch.depositAssetsWei)).toFixed(4)} ${activeVault.assetSymbol})`
                : '';
            setFeedback({
              type: 'ok',
              text: `Draft note reconciled with on-chain leaf #${firstMatch?.leafIndex ?? 0}${amtLabel} — ready to quote & prove Groth16!`,
            });
          }
        } catch {
          // User can retry via "Sync Chain 56 Merkle"
        }
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to parse backup JSON.',
      });
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handlePredictBox = async () => {
    if (!draftNote) {
      setFeedback({ type: 'warn', text: 'Step 1: Generate a fresh shielded note first.' });
      return;
    }
    const usdNum = Number(depositUsd);
    if (!Number.isFinite(usdNum) || usdNum < 1.05) {
      setFeedback({
        type: 'error',
        text: `Enter at least $1.05 USD (MIN_DEPOSIT is 1.00 ${activeVault.assetSymbol}).`,
      });
      return;
    }
    setBusy('predict');
    setFeedback(null);
    try {
      // Set minAmount slightly below target (90%, >= 1.0) to tolerate 1Click swap spread cleanly
      const minUsd = Math.max(1, usdNum * 0.9);
      const minAmount = parseEther(minUsd.toFixed(4)).toString();
      const deadline = Math.floor(Date.now() / 1000) + 2 * 3600;
      const res = await fetch('/api/zap/sweep', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'predict',
          vaultId: activeVault.id,
          asset: activeVault.asset,
          preCommitment: draftNote.preCommitment.toString(),
          refundRecipient: refundEvm.trim(),
          minAmount,
          deadline,
        }),
      });
      const json = (await res.json()) as Partial<ZapPrediction> & { message?: string };
      if (!res.ok || !json.boxAddress || !json.zapParams) {
        throw new Error(json.message ?? `Predict failed (HTTP ${res.status}).`);
      }
      setPrediction({
        boxAddress: json.boxAddress,
        usdcBalanceWei: json.usdcBalanceWei ?? '0',
        usdcBalanceFormatted: json.usdcBalanceFormatted ?? '0',
        isDeployed: Boolean(json.isDeployed),
        zapParams: json.zapParams,
      });
      setQuote(null);
      setFeedback({
        type: 'ok',
        text: `Deterministic CREATE2 box predicted (0 gas): ${shortHex(json.boxAddress, 10, 6)}. Min sweep floor: ${formatEther(BigInt(json.zapParams.minAmount))} ${activeVault.assetSymbol}.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Predict failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleCreateLiveQuote = async () => {
    if (!prediction) {
      setFeedback({ type: 'warn', text: 'Step 2: Predict your CREATE2 DepositBox first.' });
      return;
    }
    const cleanU1 = u1Address.trim();
    if (!cleanU1) {
      setFeedback({
        type: 'error',
        text: 'Enter your Zcash refund address (u1… or t1…) before creating a live 1Click quote.',
      });
      return;
    }
    const usdNum = Number(depositUsd);
    // Estimate ZEC atomic amount (fallback ~$40/ZEC? Better: require live price or allow user-friendly fetch)
    let price = zecPriceUsd;
    if (!price) {
      try {
        const pr = await fetch('/api/oneclick/prices');
        const pj = (await pr.json()) as { ZEC?: number | null };
        price = pj.ZEC ?? null;
        if (price && price > 0) setZecPriceUsd(price);
      } catch {
        price = null;
      }
    }
    if (!price || price <= 0) {
      setFeedback({
        type: 'error',
        text: 'Could not fetch live ZEC/USD price from 1Click. Please try again in a moment.',
      });
      return;
    }
    const zecEstimate = usdNum / price;
    const zats = Math.max(10_000, Math.round(zecEstimate * 1e8));

    setBusy('quote');
    setFeedback(null);
    try {
      const res = await fetch('/api/oneclick/quote', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          direction: activeVault.oneClickInDirection,
          amount: String(zats),
          recipient: prediction.boxAddress,
          refundTo: cleanU1,
          dry: false,
          slippageToleranceBps: 100,
        }),
      });
      const json = (await res.json()) as {
        message?: string;
        quote?: {
          depositAddress?: string;
          amountInFormatted?: string;
          amountOutFormatted?: string;
          deadline?: string;
        };
      };
      if (!res.ok || !json.quote?.depositAddress) {
        throw new Error(json.message ?? `1Click live quote failed (HTTP ${res.status}).`);
      }
      const depAddr = json.quote.depositAddress.trim();
      const amtIn = String(json.quote.amountInFormatted ?? (zats / 1e8).toFixed(8));
      const amtOut = String(json.quote.amountOutFormatted ?? 'quoted');
      let qrDataUrl: string | null = null;
      try {
        const uri = buildZip321Uri({ address: depAddr, amountZec: amtIn });
        qrDataUrl = await renderZip321QrDataUrl(uri);
      } catch {
        qrDataUrl = null;
      }
      setQuote({
        depositAddress: depAddr,
        amountInFormatted: amtIn,
        amountOutFormatted: amtOut,
        deadline: json.quote.deadline,
        status: 'PENDING_DEPOSIT',
        qrDataUrl,
      });
      const floorUsdc = Number(formatEther(BigInt(prediction.zapParams.minAmount)));
      const outNum = Number(amtOut);
      const belowFloor = Number.isFinite(outNum) && outNum < floorUsdc;
      setFeedback({
        type: belowFloor ? 'warn' : 'ok',
        text: belowFloor
          ? `Warning: quoted output (${amtOut} ${activeVault.assetSymbol}) is below your DepositBox floor (${floorUsdc.toFixed(4)} ${activeVault.assetSymbol}). Re-predict with a higher deposit amount or lower floor before sending ZEC.`
          : `Live 1Click quote ready! Send ${amtIn} ZEC from NoirWallet to ${shortHex(depAddr, 10, 6)} (estimated output: ${amtOut} ${activeVault.assetSymbol} → CREATE2 Box).`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to create 1Click quote.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handlePayWithNoirWallet = async () => {
    if (!quote) return;
    setBusy('noirpay');
    setFeedback(null);
    try {
      const res = await sendShieldedZec({
        to: quote.depositAddress,
        amount: quote.amountInFormatted,
        fundingSource: 'shielded',
        requireRealWallet: true,
      });
      setFeedback({
        type: 'ok',
        text: `Sent ${quote.amountInFormatted} shielded ZEC via NoirWallet (TX ${shortHex(res.txId, 10, 6)}). Click "Check USDC Arrival" in ~1–2 minutes.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'NoirWallet send failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleCheckArrival = async () => {
    if (!prediction) return;
    setBusy('status');
    try {
      const [boxRes, ocRes] = await Promise.all([
        fetch('/api/zap/sweep', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'status',
            boxAddress: prediction.boxAddress,
            vaultId: activeVault.id,
            asset: activeVault.asset,
          }),
        }).then((r) => r.json() as Promise<{ usdcBalanceWei?: string; usdcBalanceFormatted?: string; isDeployed?: boolean }>),
        quote?.depositAddress
          ? fetch(`/api/oneclick/status?depositAddress=${encodeURIComponent(quote.depositAddress)}`)
              .then((r) => r.json() as Promise<{ status?: string }>)
              .catch(() => ({ status: undefined }))
          : Promise.resolve({ status: undefined }),
      ]);
      const balWei = boxRes.usdcBalanceWei ?? '0';
      const balFmt = boxRes.usdcBalanceFormatted ?? '0';
      setPrediction((prev) =>
        prev
          ? {
              ...prev,
              usdcBalanceWei: balWei,
              usdcBalanceFormatted: balFmt,
              isDeployed: Boolean(boxRes.isDeployed),
            }
          : prev,
      );
      if (ocRes.status) {
        setQuote((prev) => (prev ? { ...prev, status: ocRes.status } : prev));
      }
      const funded = BigInt(balWei) >= BigInt(prediction.zapParams.minAmount);
      setFeedback({
        type: funded ? 'ok' : 'warn',
        text: funded
          ? `${activeVault.assetSymbol} arrived in CREATE2 box (${balFmt} ${activeVault.assetSymbol})! Ready to sweep into ${activeVault.shortLabel}.`
          : `Box balance: ${balFmt} ${activeVault.assetSymbol}${ocRes.status ? ` · 1Click status: ${ocRes.status}` : ''}. Waiting for settlement.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Status check failed.' });
    } finally {
      setBusy(null);
    }
  };

  const finalizeMintedNote = (
    baseNote: ShieldedNote,
    event: { leaf: bigint; leafIndex: number; issuanceId: bigint; shares: bigint; assets: bigint },
    txHash: string,
    source: 'wallet' | 'judge_relay',
  ) => {
    const finalized = createShieldedNote({
      id: `ny-m56-${activeVault.id}-${event.leafIndex}-${event.leaf.toString(16).slice(0, 6)}`,
      label: `${activeVault.shortLabel} #${event.leafIndex}`,
      spendSecret: baseNote.spendSecret,
      noteSalt: baseNote.noteSalt,
      issuanceId: event.issuanceId,
      shares: event.shares,
      domain: BigInt(activeVault.domain),
      leafIndex: event.leafIndex,
      source,
      depositAssetsWei: event.assets,
      depositTxHash: txHash,
    });
    const nextNotes = [...notes.filter((n) => n.id !== finalized.id), finalized];
    persistSessionNotes(nextNotes);
    setSelectedExitNoteId(finalized.id);
    setDraftNote(null);
    setBackupConfirmed(false);
    setPrediction(null);
    setQuote(null);
    pushActivity({
      kind: 'deposit',
      title: `Mainnet ${activeVault.shortLabel} deposit (#${event.leafIndex})`,
      detail: `${Number(formatEther(event.assets)).toFixed(4)} ${activeVault.assetSymbol} swept into ${activeVault.yieldTokenSymbol}.`,
      txHash,
      badge: 'BSC MAINNET',
    });
    void loadAllVaultStats();
    return finalized;
  };

  const handleKeeperSweep = async () => {
    if (!prediction || !draftNote) return;
    setBusy('keeper');
    setFeedback(null);
    try {
      const res = await fetch('/api/zap/sweep', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'sweep',
          vaultId: activeVault.id,
          ...prediction.zapParams,
        }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        txHash?: `0x${string}`;
        leaf?: string | null;
        leafIndex?: number | null;
        shares?: string | null;
        depositedAmount?: string | null;
        issuanceId?: string | null;
        message?: string;
        selfSweepHint?: boolean;
      };
      if (!res.ok || !json.ok || !json.txHash) {
        throw new Error(json.message ?? `Keeper sweep failed (HTTP ${res.status}).`);
      }
      if (
        json.leaf &&
        typeof json.leafIndex === 'number' &&
        json.shares &&
        json.depositedAmount &&
        json.issuanceId
      ) {
        finalizeMintedNote(
          draftNote,
          {
            leaf: BigInt(json.leaf),
            leafIndex: json.leafIndex,
            issuanceId: BigInt(json.issuanceId),
            shares: BigInt(json.shares),
            assets: BigInt(json.depositedAmount),
          },
          json.txHash,
          'judge_relay',
        );
      } else {
        await syncMerkleAndReconcile();
      }
      setFeedback({
        type: 'ok',
        text: `Swept via keeper into ${activeVault.shortLabel}! Download your updated note backup immediately.`,
        txHash: json.txHash,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Keeper sweep failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleSelfWalletSweep = async () => {
    if (!prediction || !draftNote) return;
    setBusy('selfsweep');
    setFeedback(null);
    try {
      const { walletClient, account } = await getMainnetWalletClient();
      const zp = prediction.zapParams;
      const hash = await walletClient.writeContract({
        address: activeVault.zapFactoryAddress,
        abi: NOIR_YIELD_ZAP_FACTORY_ABI,
        functionName: 'sweepAndDeposit',
        args: [
          {
            vault: zp.vault,
            asset: zp.asset,
            preCommitment: BigInt(zp.preCommitment),
            refundRecipient: zp.refundRecipient,
            minAmount: BigInt(zp.minAmount),
            minShares: BigInt(zp.minShares),
            deadline: BigInt(zp.deadline),
          },
        ],
        chain: bsc,
        account,
      });
      const receipt = await mainnetPublicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== 'success') throw new Error(`sweepAndDeposit reverted (${hash}).`);
      const ev = decodeDepositEventFromLogs(receipt.logs, activeVault.vaultAddress);
      if (ev) {
        finalizeMintedNote(draftNote, ev, hash, 'wallet');
      }
      setFeedback({
        type: 'ok',
        text: `Swept 100% into ${activeVault.shortLabel} (leaf #${ev?.leafIndex ?? '?'}). Export your updated JSON backup now!`,
        txHash: hash,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Wallet sweep failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleDirectDeposit = async () => {
    setBusy('direct');
    setFeedback(null);
    try {
      const amtWei = parseUnits(directAmount.trim() || '0', 18);
      if (amtWei < BigInt(activeVault.minDepositWei)) {
        throw new Error(
          `Minimum deposit is ${formatEther(BigInt(activeVault.minDepositWei))} ${activeVault.assetSymbol}.`,
        );
      }
      const { walletClient, account } = await getMainnetWalletClient();

      const approveHash = await walletClient.writeContract({
        address: activeVault.asset,
        abi: ERC20_MINIMAL_ABI,
        functionName: 'approve',
        args: [activeVault.vaultAddress, amtWei],
        chain: bsc,
        account,
      });
      await mainnetPublicClient.waitForTransactionReceipt({ hash: approveHash });

      const nextIdx = statsByVault[activeVault.id]?.nextLeafIndex ?? 0;
      const tempNote = createShieldedNote({
        domain: BigInt(activeVault.domain),
        shares: amtWei,
        leafIndex: nextIdx,
        depositAssetsWei: amtWei,
        label: `${activeVault.shortLabel} Direct`,
      });

      const depHash = await walletClient.writeContract({
        address: activeVault.vaultAddress,
        abi: NOIR_YIELD_ERC20_VAULT_ABI,
        functionName: 'depositToPrivateYield',
        args: [amtWei, tempNote.preCommitment],
        chain: bsc,
        account,
      });
      const receipt = await mainnetPublicClient.waitForTransactionReceipt({ hash: depHash });
      if (receipt.status !== 'success') throw new Error(`Deposit reverted (${depHash}).`);
      const ev = decodeDepositEventFromLogs(receipt.logs, activeVault.vaultAddress);
      if (!ev) throw new Error('Deposit confirmed but PrivateYieldDeposit event not found.');
      finalizeMintedNote(tempNote, ev, depHash, 'wallet');
      setFeedback({
        type: 'ok',
        text: `Deposited ${directAmount} ${activeVault.assetSymbol} directly into ${activeVault.shortLabel} (leaf #${ev.leafIndex}). Download your JSON backup!`,
        txHash: depHash,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Direct deposit failed.' });
    } finally {
      setBusy(null);
    }
  };

  const syncMerkleAndReconcile = useCallback(
    async (overrideNotes?: ShieldedNote[]) => {
      const res = await fetch(`/api/vault/merkle?vaultId=${encodeURIComponent(activeVault.id)}`);
      const json = (await res.json()) as {
        leaves?: string[];
        deposits?: PublicDepositRecord[];
        onChainRoot?: string;
        rootMatches?: boolean;
        message?: string;
      };
      if (!res.ok || !json.leaves || !json.onChainRoot) {
        throw new Error(json.message ?? `Merkle sync failed (HTTP ${res.status}).`);
      }
      const leaves = json.leaves.map((l) => BigInt(l));
      const deposits = Array.isArray(json.deposits) ? json.deposits : [];
      const sourceNotes = overrideNotes ?? notes;
      const { notes: reconciledNotes, reconciledCount, reconciledIds } = reconcileVaultNotes(
        sourceNotes,
        activeVault,
        leaves,
        deposits,
      );
      if (reconciledCount > 0) {
        persistSessionNotes(reconciledNotes);
      }
      const currentTargetId = selectedExitNoteId ?? selectedExitNote?.id ?? null;
      const mappedId =
        currentTargetId && reconciledIds.has(currentTargetId)
          ? reconciledIds.get(currentTargetId)!
          : currentTargetId;
      if (mappedId && mappedId !== selectedExitNoteId) {
        setSelectedExitNoteId(mappedId);
      }
      const activeAfter = reconciledNotes.filter(
        (n) => n.status === 'active' && n.domain.toString() === activeVault.domain,
      );
      const resolvedNote =
        activeAfter.find((n) => n.id === mappedId) ?? activeAfter[0] ?? null;
      setMerkleInfo({
        leaves,
        root: BigInt(json.onChainRoot),
        synced: Boolean(json.rootMatches),
      });
      return {
        leaves,
        root: BigInt(json.onChainRoot),
        synced: Boolean(json.rootMatches),
        notes: reconciledNotes,
        reconciledCount,
        resolvedNote,
      };
    },
    [activeVault, notes, persistSessionNotes, selectedExitNote?.id, selectedExitNoteId],
  );

  const handleSyncMerkle = async () => {
    setBusy('merkle');
    setFeedback(null);
    try {
      const syncRes = await syncMerkleAndReconcile();
      if (syncRes.reconciledCount > 0) {
        const resolved = syncRes.resolvedNote;
        const amtLabel =
          resolved?.depositAssetsWei !== undefined
            ? ` (${Number(formatEther(resolved.depositAssetsWei)).toFixed(4)} ${activeVault.assetSymbol})`
            : '';
        setFeedback({
          type: syncRes.synced ? 'ok' : 'warn',
          text: `Draft note reconciled with on-chain leaf #${resolved?.leafIndex ?? 0}${amtLabel} — ready to quote & prove Groth16!`,
        });
      } else {
        setFeedback({
          type: syncRes.synced ? 'ok' : 'warn',
          text: syncRes.synced
            ? `Chain 56 Merkle synced (${syncRes.leaves.length} leaves, root matches on-chain).`
            : `Merkle snapshot returned ${syncRes.leaves.length} leaves but root did not match on-chain yet.`,
        });
      }
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Merkle sync failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleCreateExitZecQuote = async () => {
    if (!selectedExitNote) {
      setFeedback({ type: 'warn', text: 'Select an active Mainnet note first.' });
      return;
    }
    const cleanU1 = exitZecU1.trim();
    if (!cleanU1) {
      setFeedback({
        type: 'error',
        text: 'Enter your destination Zcash t1… address (1Click requires t1… for ZEC payout).',
      });
      return;
    }
    setBusy('exitquote');
    setFeedback(null);
    try {
      let activeNote = selectedExitNote;
      if (!merkleInfo || merkleInfo.leaves[activeNote.leafIndex] !== activeNote.leaf) {
        const syncRes = await syncMerkleAndReconcile();
        if (syncRes.resolvedNote) activeNote = syncRes.resolvedNote;
      }
      const withdrawnShares =
        harvestPct >= 100
          ? activeNote.shares
          : (activeNote.shares * BigInt(harvestPct)) / 100n;
      const previewRes = await fetch('/api/zap/sweep', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'previewRedeem',
          vaultId: activeVault.id,
          shares: withdrawnShares.toString(),
        }),
      });
      const previewJson = (await previewRes.json()) as {
        ok?: boolean;
        assetsWei?: string;
        message?: string;
      };
      if (!previewRes.ok || !previewJson.ok || !previewJson.assetsWei) {
        throw new Error(
          previewJson.message ?? `previewRedeem failed (HTTP ${previewRes.status}).`,
        );
      }
      const assetsEst = BigInt(previewJson.assetsWei);
      const feeBps = keeperConfigured !== false ? BigInt(MAINNET_RELAYER_FEE_BPS) : 0n;
      const netAfterRelayer = assetsEst - (assetsEst * feeBps) / 10_000n;
      const safeQuoteAmount = (netAfterRelayer * 9_999n) / 10_000n;
      const res = await fetch('/api/oneclick/quote', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          direction: activeVault.oneClickOutDirection,
          amount: safeQuoteAmount.toString(),
          recipient: cleanU1,
          refundTo: evmAddress ?? DEFAULT_DEPLOYER_REFUND,
          dry: false,
          slippageToleranceBps: 100,
        }),
      });
      const json = (await res.json()) as {
        message?: string;
        quote?: {
          depositAddress?: string;
          amountInFormatted?: string;
          amountOutFormatted?: string;
          deadline?: string;
        };
      };
      if (!res.ok || !json.quote?.depositAddress) {
        throw new Error(json.message ?? `USDC→ZEC quote failed (HTTP ${res.status}).`);
      }
      setExitQuote({
        depositAddress: json.quote.depositAddress.trim(),
        amountInFormatted: String(json.quote.amountInFormatted ?? formatEther(safeQuoteAmount)),
        amountOutFormatted: String(json.quote.amountOutFormatted ?? 'quoted'),
        deadline: json.quote.deadline,
        status: 'PENDING_DEPOSIT',
      });
      setFeedback({
        type: 'ok',
        text: `1Click return leg quoted (net of ${feeBps.toString()} bps relayer fee): vault sends ${activeVault.assetSymbol} directly to ${shortHex(json.quote.depositAddress, 10, 6)} → swaps to ~${json.quote.amountOutFormatted ?? '?'} ZEC.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Return quote failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleExecutePrivateExit = async (mode: 'relay' | 'self' = 'self') => {
    if (!selectedExitNote) {
      setFeedback({ type: 'warn', text: 'Select or import an active Mainnet note first.' });
      return;
    }
    const targetRecipient =
      exitRecipientType === 'zec'
        ? exitQuote?.depositAddress
        : exitEvmAddress.trim() || evmAddress;
    if (!targetRecipient || !/^0x[0-9a-fA-F]{40}$/.test(targetRecipient)) {
      setFeedback({
        type: 'error',
        text:
          exitRecipientType === 'zec'
            ? 'Generate the 1Click return quote first so the solver deposit address is populated.'
            : 'Enter a valid BSC recipient address (recommended: a fresh 0-history wallet).',
      });
      return;
    }
    if (mode === 'relay' && !keeperAddress) {
      setFeedback({
        type: 'warn',
        text: 'Server gasless relayer key is not configured in this environment. Use "Self-Submit with My BSC Wallet (0 bps fee)" or configure BSC_MAINNET_KEEPER_KEY.',
      });
      return;
    }

    setBusy(mode === 'relay' ? 'relayexit' : 'exit');
    setFeedback(null);
    try {
      let leaves = merkleInfo?.leaves;
      let activeNote = selectedExitNote;
      let activeNotesList = notes;
      if (
        !leaves ||
        leaves.length <= activeNote.leafIndex ||
        leaves[activeNote.leafIndex] !== activeNote.leaf
      ) {
        const syncRes = await syncMerkleAndReconcile();
        if (!syncRes.synced) {
          throw new Error('Could not sync a matching Chain 56 Merkle root. Click "Sync Chain 56 Merkle".');
        }
        leaves = syncRes.leaves;
        activeNotesList = syncRes.notes;
        if (syncRes.resolvedNote) activeNote = syncRes.resolvedNote;
      }

      const tree = new PoseidonMerkleTree();
      for (const leaf of leaves) tree.insert(leaf);
      if (activeNote.leafIndex >= tree.leaves.length) {
        throw new Error('Selected note leafIndex is beyond the synced Merkle tree.');
      }
      if (tree.leaves[activeNote.leafIndex] !== activeNote.leaf) {
        throw new Error(
          'Note leaf does not match on-chain Merkle leaf at this index. Import the confirmed backup or re-sync Chain 56 Merkle.',
        );
      }

      const withdrawnShares =
        harvestPct >= 100
          ? activeNote.shares
          : (activeNote.shares * BigInt(harvestPct)) / 100n;
      const zecMemoHash =
        exitRecipientType === 'zec'
          ? keccak256(toBytes(`ny-exit:${exitZecU1.trim()}:${Date.now()}`))
          : (('0x' + '00'.repeat(32)) as `0x${string}`);

      const ext: WithdrawExtData = {
        recipient: targetRecipient as `0x${string}`,
        relayer: mode === 'relay' && keeperAddress ? keeperAddress : zeroAddress,
        relayerFeeBps: mode === 'relay' ? BigInt(MAINNET_RELAYER_FEE_BPS) : 0n,
        exitMode: exitRecipientType === 'zec' ? 1 : 0,
        zecMemoHash,
      };

      const zkResult = await generateSpendProofInBrowser({
        note: activeNote,
        merkleProof: tree.getProof(activeNote.leafIndex),
        withdrawnShares,
        ext,
        nextChangeLeafIndex: tree.leaves.length,
      });

      if (!zkResult.localVerified) {
        throw new Error('Local Groth16 verification failed.');
      }

      let txHash: `0x${string}`;
      let updatedChangeNote: ShieldedNote | null = zkResult.changeNote;
      if (mode === 'relay') {
        const relayRes = await fetch('/api/zap/sweep', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'relayWithdraw',
            vaultId: activeVault.id,
            a: zkResult.calldata.a.map((x) => x.toString()),
            b: zkResult.calldata.b.map((r) => r.map((x) => x.toString())),
            c: zkResult.calldata.c.map((x) => x.toString()),
            root: zkResult.root.toString(),
            nullifierHash: zkResult.nullifierHash.toString(),
            withdrawnShares: zkResult.withdrawnShares.toString(),
            newCommitment: zkResult.newCommitment.toString(),
            ext: {
              recipient: ext.recipient,
              relayer: ext.relayer,
              relayerFeeBps: ext.relayerFeeBps.toString(),
              exitMode: ext.exitMode,
              zecMemoHash: ext.zecMemoHash,
            },
          }),
        });
        const relayJson = (await relayRes.json()) as {
          ok?: boolean;
          txHash?: `0x${string}`;
          hasChangeNote?: boolean;
          changeLeafIndex?: number | null;
          message?: string;
        };
        if (!relayRes.ok || !relayJson.ok || !relayJson.txHash) {
          throw new Error(relayJson.message ?? `Gasless relayWithdraw failed (HTTP ${relayRes.status}).`);
        }
        txHash = relayJson.txHash;
        if (
          updatedChangeNote &&
          relayJson.hasChangeNote &&
          typeof relayJson.changeLeafIndex === 'number'
        ) {
          updatedChangeNote = {
            ...updatedChangeNote,
            leafIndex: relayJson.changeLeafIndex,
            depositTxHash: txHash,
          };
        }
      } else {
        const { walletClient, account } = await getMainnetWalletClient();
        txHash = await walletClient.writeContract({
          address: activeVault.vaultAddress,
          abi: NOIR_YIELD_ERC20_VAULT_ABI,
          functionName: 'privateWithdrawOrHarvest',
          args: [
            zkResult.calldata.a,
            zkResult.calldata.b,
            zkResult.calldata.c,
            zkResult.root,
            zkResult.nullifierHash,
            zkResult.withdrawnShares,
            zkResult.newCommitment,
            {
              recipient: ext.recipient,
              relayer: ext.relayer,
              relayerFeeBps: ext.relayerFeeBps,
              exitMode: ext.exitMode,
              zecMemoHash: ext.zecMemoHash,
            },
          ],
          chain: bsc,
          account,
        });
        const receipt = await mainnetPublicClient.waitForTransactionReceipt({ hash: txHash });
        if (receipt.status !== 'success') throw new Error(`Withdrawal reverted (${txHash}).`);

        if (updatedChangeNote) {
          for (const log of receipt.logs) {
            if (log.address.toLowerCase() !== activeVault.vaultAddress.toLowerCase()) continue;
            try {
              const dec = decodeEventLog({
                abi: NOIR_YIELD_ERC20_VAULT_ABI,
                data: log.data,
                topics: log.topics as [`0x${string}`, ...`0x${string}`[]],
              });
              if (dec.eventName === 'PrivateYieldExit' && dec.args.hasChangeNote) {
                updatedChangeNote = {
                  ...updatedChangeNote,
                  leafIndex: Number(dec.args.changeLeafIndex),
                  depositTxHash: txHash,
                };
              }
            } catch {
              // ignore
            }
          }
        }
      }

      const nextNotes = activeNotesList.map((n) =>
        n.id === activeNote.id ? { ...n, status: 'spent' as const, harvestTxHash: txHash } : n,
      );
      if (updatedChangeNote) nextNotes.push(updatedChangeNote);
      persistSessionNotes(nextNotes);
      if (updatedChangeNote) setSelectedExitNoteId(updatedChangeNote.id);

      setFeedback({
        type: 'ok',
        text: updatedChangeNote
          ? `Partial harvest (${harvestPct}%) confirmed in ${zkResult.provingMs}ms prove! Change-note #${updatedChangeNote.leafIndex} saved — export backup now.`
          : `Full private exit confirmed (${zkResult.provingMs}ms prove) → ${shortHex(targetRecipient, 8, 6)}.`,
        txHash,
      });
      void loadAllVaultStats();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Groth16 Mainnet exit failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  const activeStats = statsByVault[activeVault.id];
  const boxFunded =
    prediction !== null &&
    BigInt(prediction.usdcBalanceWei) >= BigInt(prediction.zapParams.minAmount);

  return (
    <div className="space-y-4">
      {/* COMPACT 1-LINE MICRO-BETA STRIP */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--accent-zcash-border)] bg-[var(--accent-zcash-bg)] px-3.5 py-2 text-[11px]">
        <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
          <AlertTriangle size={13} className="shrink-0 text-[var(--accent-zcash)]" aria-hidden="true" />
          <span>
            <strong className="text-[var(--text-primary)]">Chain 56 Micro-Beta</strong> · 13/13 Sourcify{' '}
            <code>exact_match</code> · Single-contributor Phase-2 beacon · Pilot $5–$50
          </span>
        </span>
        <Link
          href="/proof#mainnet-microbeta"
          className="inline-flex shrink-0 items-center gap-1 font-medium text-[var(--accent-zcash)] hover:underline"
        >
          Proofs <ArrowRight size={12} aria-hidden="true" />
        </Link>
      </div>

      {/* ASSET FILTER */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="ny-seg-group" role="group" aria-label="Filter Mainnet vaults by asset">
          {(['ALL', 'USDC', 'USDT'] as const).map((sym) => (
            <button
              key={sym}
              type="button"
              data-active={assetFilter === sym ? 'true' : 'false'}
              onClick={() => setAssetFilter(sym)}
              className="ny-seg-pill text-xs"
            >
              {sym === 'ALL' ? 'All Stablecoins (4)' : `${sym} (2)`}
            </button>
          ))}
        </div>
        <span className="text-[11px] text-[var(--text-muted)]">
          Showing {visibleVaults.length} of 4 live Chain 56 vaults
        </span>
      </div>

      {/* 4-VAULT SELECTOR GRID */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2" role="radiogroup" aria-label="Choose BSC Mainnet Stablecoin Vault">
        {visibleVaults.map((v) => {
          const isSelected = v.id === activeVault.id;
          const st = statsByVault[v.id];
          return (
            <button
              key={v.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => handleSelectVault(v.id)}
              className={`group rounded-2xl border p-4 text-left transition ${
                isSelected
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-primary-bg)] shadow-sm'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent-primary-border)]'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-sm font-semibold text-[var(--text-primary)]">
                      {v.name}
                    </strong>
                    <span
                      className={`ny-badge text-[10px] ${
                        v.riskTier === 'Conservative' ? 'ny-badge-verified' : 'ny-badge-amber'
                      }`}
                    >
                      {v.riskBadge}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{v.strategyLabel}</p>
                </div>
                <div className="text-right">
                  <div className="ny-num font-mono text-lg font-semibold leading-none text-[var(--text-primary)]">
                    {hubLensByVault[v.id]
                      ? `${hubLensByVault[v.id]!.spotApyPct.toFixed(2)}%`
                      : v.apyHeadline}
                  </div>
                  <div className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                    {hubLensByVault[v.id] ? 'Live HubLens base APY' : v.apySublabel}
                  </div>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-3 gap-2 border-t border-[var(--border-subtle)] pt-3 text-[11px]">
                <div>
                  <span className="block text-[var(--text-muted)]">Market TVL</span>
                  <strong className="ny-num font-mono text-[var(--text-primary)]">{v.tvlLabel}</strong>
                </div>
                <div>
                  <span className="block text-[var(--text-muted)]">Vault TVL</span>
                  <strong className="ny-num font-mono text-[var(--text-primary)]">
                    {st ? `${st.totalManaged} ${v.assetSymbol}` : '—'}
                  </strong>
                </div>
                <div>
                  <span className="block text-[var(--text-muted)]">Leaves</span>
                  <strong className="ny-num font-mono text-[var(--text-primary)]">
                    {st ? `${st.nextLeafIndex} / 4096` : '—'}
                  </strong>
                </div>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-[10px] text-[var(--text-muted)]">
                <span className="inline-flex items-center gap-1 font-mono">
                  <ShieldCheck size={11} className="text-[var(--status-verified-text)]" aria-hidden="true" />
                  {v.riskTier === 'Auto-Routed'
                    ? 'Core · Flux · FRV · Spoke · ERC-4626'
                    : v.adapterType}
                </span>
                <span>{v.sourcifyMatch === 'exact_match' ? 'Sourcify exact_match' : 'Verifying'}</span>
              </div>
            </button>
          );
        })}
      </div>

      {/* INNER WORKSPACE PANEL */}
      <section className="ny-panel p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="ny-seg-group" role="tablist" aria-label="Mainnet Vault Action">
            <button
              type="button"
              role="tab"
              aria-selected={innerMode === 'zap'}
              data-active={innerMode === 'zap' ? 'true' : 'false'}
              onClick={() => setInnerMode('zap')}
              className="ny-seg-pill text-xs"
            >
              1 · ZEC Auto-Zap (CREATE2)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={innerMode === 'direct'}
              data-active={innerMode === 'direct' ? 'true' : 'false'}
              onClick={() => setInnerMode('direct')}
              className="ny-seg-pill text-xs"
            >
              2 · Direct BSC {activeVault.assetSymbol}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={innerMode === 'exit'}
              data-active={innerMode === 'exit' ? 'true' : 'false'}
              onClick={() => setInnerMode('exit')}
              className="ny-seg-pill text-xs"
            >
              3 · Harvest / Exit ({activeVaultNotes.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={handleImportBackup}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="ny-btn ny-btn-secondary px-2.5 py-1.5 text-xs"
            >
              <Upload size={13} aria-hidden="true" /> Import Note
            </button>
            <button
              type="button"
              onClick={() => handleExportBackup(draftNote)}
              className="ny-btn ny-btn-secondary px-2.5 py-1.5 text-xs"
            >
              <Download size={13} aria-hidden="true" /> Backup Notes
            </button>
            <button
              type="button"
              disabled={statsLoading}
              onClick={() => void loadAllVaultStats()}
              className="ny-btn ny-btn-ghost px-2.5 py-1.5 text-xs"
              aria-label="Refresh Chain 56 stats"
            >
              <RefreshCw size={13} className={statsLoading ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        {/* LIVE STATS STRIP FOR ACTIVE VAULT */}
        <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          <div className="ny-well p-3">
            <span className="block text-[11px] text-[var(--text-muted)]">Share Price Index</span>
            <strong className="ny-num font-mono text-sm text-[var(--text-primary)]">
              {activeStats ? `${activeStats.sharePriceX}x` : '—'}
            </strong>
          </div>
          <div className="ny-well p-3">
            <span className="block text-[11px] text-[var(--text-muted)]">Vault TVL</span>
            <strong className="ny-num font-mono text-sm text-[var(--text-primary)]">
              {activeStats ? `${activeStats.totalManaged} ${activeVault.assetSymbol}` : '—'}
            </strong>
          </div>
          <div className="ny-well p-3">
            <span className="block text-[11px] text-[var(--text-muted)]">
              Anonymity Set (Leaves)
            </span>
            <strong className="ny-num font-mono text-sm text-[var(--text-primary)]">
              {activeStats ? `${activeStats.nextLeafIndex} / 4,096` : '—'}
            </strong>
          </div>
          <div className="ny-well p-3">
            <span className="block text-[11px] text-[var(--text-muted)]">
              Wallet {activeVault.assetSymbol}
            </span>
            <strong className="ny-num font-mono text-sm text-[var(--text-primary)]">
              {userTokenBalance !== null ? `${userTokenBalance} ${activeVault.assetSymbol}` : 'Zero-EOA Ready'}
            </strong>
          </div>
        </div>

        {/* COMPACT 1-LINE ZERO-EOA ROUTE PILL */}
        <div className="ny-route-strip mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--status-verified-border)] bg-[var(--status-verified-bg)] px-3 py-1.5 text-[11px]">
          <span className="relative z-10 font-mono text-[var(--text-primary)]">
            NoirWallet (<code>u1…</code>) → 1Click → Ownerless CREATE2 Zap → Pooled {activeVault.yieldTokenSymbol} Vault
          </span>
          <span className="relative z-10 font-semibold text-[var(--status-verified-text)]">
            0 Personal EVM Address Touched
          </span>
        </div>

        {/* CONSOLIDATED COLLAPSIBLE DRAWER: RISK, HUBLENS, PRIVACY X-RAY & CONTRACTS */}
        <details className="mt-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3.5 py-2 text-xs">
          <summary className="cursor-pointer font-medium text-[var(--text-secondary)]">
            Details, Risk, HubLens &amp; Privacy X-Ray ({activeVault.shortLabel})
          </summary>
          <div className="mt-3 space-y-3 border-t border-[var(--border-subtle)] pt-3">
            {/* Risk Bullets */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <strong className="inline-flex items-center gap-1 text-[var(--text-primary)]">
                  <ShieldAlert size={13} aria-hidden="true" /> Risk &amp; Architecture Notes
                </strong>
                <div className="flex items-center gap-3">
                  <a href={`${activeVault.explorerUrl}/address/${activeVault.vaultAddress}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[var(--accent-primary)] hover:underline">Vault <ExternalLink size={11} /></a>
                  <a href={`${activeVault.explorerUrl}/address/${activeVault.adapterAddress}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[var(--accent-primary)] hover:underline">Adapter <ExternalLink size={11} /></a>
                  <a href={`${activeVault.explorerUrl}/address/${activeVault.yieldToken}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[var(--accent-primary)] hover:underline">{activeVault.yieldTokenSymbol} <ExternalLink size={11} /></a>
                </div>
              </div>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[11px] text-[var(--text-secondary)]">
                {activeVault.riskBullets.map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </div>

            {/* Live Venus HubLens Breakdown (Auto-Routed Hubs) */}
            {activeVault.riskTier === 'Auto-Routed' && hubLensByVault[activeVault.id] && (
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 text-[11px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-[var(--text-primary)]">
                    Live Venus HubLens Breakdown (<code>{shortHex(VENUS_MAINNET_HUB_LENS, 6, 4)}</code>)
                  </strong>
                  <span className="font-mono text-[var(--status-verified-text)]">
                    Spot Base: {hubLensByVault[activeVault.id]!.spotApyPct.toFixed(2)}% · Max Deposit: $
                    {hubLensByVault[activeVault.id]!.maxDepositFormatted}
                  </span>
                </div>
                <div className="mt-2 grid gap-1.5 sm:grid-cols-3">
                  {hubLensByVault[activeVault.id]!.groups.map((g, i) => (
                    <a
                      key={g.address}
                      href={`${activeVault.explorerUrl}/address/${g.address}`}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-2.5 py-1.5 font-mono text-[10px] hover:border-[var(--accent-primary)]"
                    >
                      <span className="block text-[var(--text-muted)]">
                        Yield Group #{i + 1} · {shortHex(g.address, 6, 4)}
                      </span>
                      <strong className="text-[var(--text-primary)]">Cap: ${g.capacityFormatted}</strong>
                    </a>
                  ))}
                </div>
              </div>
            )}

            {/* Direct Bridge vs Zero-EOA Privacy X-Ray */}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-[11px]">
                <strong className="block text-[var(--status-danger-text)]">Direct Bridge → MetaMask (Exposed)</strong>
                <span className="text-[var(--text-secondary)]">
                  0x wallet, exact balance, deposit timing, Venus strategy &amp; BNB gas funding source all public on BscScan.
                </span>
              </div>
              <div className="rounded-lg border border-[var(--status-verified-border)] bg-[var(--status-verified-bg)] px-3 py-2 text-[11px]">
                <strong className="block text-[var(--status-verified-text)]">NoirYield Zero-EOA CREATE2 + Pooled Vault</strong>
                <span className="text-[var(--text-secondary)]">
                  0 personal EVM address on entry &amp; exit · pooled shares · gasless relayer (50 bps) · unlinked exit to fresh <code>u1…</code>.
                </span>
              </div>
            </div>

            {/* Contract Details */}
            <div className="grid gap-1.5 font-mono text-[11px] text-[var(--text-muted)] sm:grid-cols-2">
              <div>Quarantined Residue: <strong className="text-[var(--text-primary)]">{activeStats ? `${activeStats.residueWei} wei` : '—'}</strong></div>
              <div>Adapter: <code>{activeVault.adapterType}</code> ({shortHex(activeVault.adapterAddress, 8, 6)})</div>
              <div>Vault: <code>{activeVault.vaultAddress}</code></div>
              <div>DOMAIN: <code>{shortHex(activeVault.domain, 10, 6)}</code></div>
            </div>
          </div>
        </details>

        {/* FEEDBACK CALLOUT */}
        {feedback && (
          <div
            role="status"
            className={`mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
              feedback.type === 'ok'
                ? 'border-[var(--status-verified-border)] bg-[var(--status-verified-bg)] text-[var(--status-verified-text)]'
                : feedback.type === 'warn'
                  ? 'border-[var(--accent-zcash-border)] bg-[var(--accent-zcash-bg)] text-[var(--accent-zcash)]'
                  : 'border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] text-[var(--status-danger-text)]'
            }`}
          >
            <span className="min-w-0 break-words break-all">{feedback.text}</span>
            {feedback.txHash && (
              <a
                href={`${activeVault.explorerUrl}/tx/${feedback.txHash}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex shrink-0 items-center gap-1 font-mono underline"
              >
                {shortHex(feedback.txHash, 8, 6)} <ExternalLink size={11} />
              </a>
            )}
          </div>
        )}

        {/* TAB 1: ZEC AUTO-ZAP (CREATE2) */}
        {innerMode === 'zap' && (
          <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Step 1 + Step 2 */}
            <div className="space-y-4">
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    Step 1 · Generate Shielded Note (Local RAM)
                  </h3>
                  <Lock size={14} className="text-[var(--accent-primary)]" aria-hidden="true" />
                </div>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  Your <code>spendSecret</code> never leaves this browser. Only the public{' '}
                  <code>preCommitment</code> is pinned into the CREATE2 DepositBox.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleGenerateDraftNote}
                    className="ny-btn ny-btn-primary px-3 py-2 text-xs"
                  >
                    <Layers size={13} aria-hidden="true" />
                    {draftNote ? 'Regenerate Note' : 'Generate Fresh Note'}
                  </button>
                  {draftNote && (
                    <span className="font-mono text-[11px] text-[var(--text-secondary)]">
                      pre: <code>{shortHex(draftNote.preCommitment, 8, 6)}</code>
                    </span>
                  )}
                </div>
                {draftNote && (
                  <div className="mt-3 rounded-lg border border-[var(--status-verified-border)] bg-[var(--status-verified-bg)] p-2.5 text-[11px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <strong className="text-[var(--status-verified-text)]">
                        Anti-Lupa Backup Required Before Funding
                      </strong>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleExportBackup(draftNote)}
                          className="ny-btn ny-btn-secondary min-h-6 px-2 py-0.5 text-[10px]"
                        >
                          Download .json
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleCopy('draftnote', serializeNoteBackup([draftNote]))}
                          className="ny-btn ny-btn-secondary min-h-6 px-2 py-0.5 text-[10px]"
                        >
                          {copiedKey === 'draftnote' ? 'Copied' : 'Copy Note'}
                        </button>
                      </div>
                    </div>
                    <label className="mt-2 flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                      <input
                        type="checkbox"
                        checked={backupConfirmed}
                        onChange={(e) => setBackupConfirmed(e.target.checked)}
                        className="h-3.5 w-3.5"
                      />
                      <span>I have saved my Private Note offline (browser RAM clears on tab close).</span>
                    </label>
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-4">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                  Step 2 · Predict CREATE2 DepositBox (0 Gas)
                </h3>
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px]">
                  <span className="text-[var(--text-muted)]">Fixed Tickets:</span>
                  {(['$8 Pilot', '0.1 ZEC', '0.5 ZEC', '1.0 ZEC'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => {
                        const usd =
                          t === '$8 Pilot'
                            ? 8
                            : (Number(t.split(' ')[0]) * (zecPriceUsd ?? 880));
                        setDepositUsd(usd.toFixed(2));
                        setPrediction(null);
                        setQuote(null);
                      }}
                      className="ny-btn ny-btn-secondary min-h-6 px-2 py-0.5 font-mono"
                    >
                      {t}
                    </button>
                  ))}
                </div>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block text-xs text-[var(--text-secondary)]">
                    Target Deposit (USD)
                    <input
                      type="number"
                      min={1.1}
                      max={500}
                      step={1}
                      value={depositUsd}
                      onChange={(e) => {
                        setDepositUsd(e.target.value);
                        setPrediction(null);
                        setQuote(null);
                      }}
                      className="ny-input ny-num mt-1 w-full px-3 py-2 font-mono text-xs"
                    />
                  </label>
                  <label className="block text-xs text-[var(--text-secondary)]">
                    BSC Fallback refundRecipient
                    <input
                      type="text"
                      value={refundEvm}
                      onChange={(e) => {
                        setRefundEvm(e.target.value);
                        setPrediction(null);
                        setQuote(null);
                      }}
                      placeholder="0x..."
                      className="ny-input mt-1 w-full px-3 py-2 font-mono text-xs"
                    />
                  </label>
                </div>
                <label className="mt-3 block text-xs text-[var(--text-secondary)]">
                  Zcash Shielded Refund / Return Address (<code>u1…</code>)
                  <input
                    type="text"
                    value={u1Address}
                    onChange={(e) => setU1Address(e.target.value)}
                    placeholder="u1..."
                    className="ny-input mt-1 w-full px-3 py-2 font-mono text-xs"
                  />
                </label>

                <button
                  type="button"
                  disabled={!draftNote || busy !== null}
                  onClick={() => void handlePredictBox()}
                  className="ny-btn ny-btn-secondary mt-3 px-3.5 py-2 text-xs"
                >
                  {busy === 'predict' && <Loader2 size={13} className="animate-spin" />}
                  Predict CREATE2 Box (0 gas)
                </button>

                {prediction && (
                  <div className="mt-3 rounded-lg border border-[var(--status-verified-border)] bg-[var(--status-verified-bg)] p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <strong className="text-[var(--status-verified-text)]">
                        Ownerless CREATE2 Contract (0 Private Key · Not a Wallet)
                      </strong>
                      <button
                        type="button"
                        onClick={() => void handleCopy('box', prediction.boxAddress)}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-primary)]"
                      >
                        <Copy size={11} /> {copiedKey === 'box' ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <code className="mt-1 block break-all text-[11px] text-[var(--text-primary)]">
                      {prediction.boxAddress}
                    </code>
                    <div className="mt-1.5 flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                      <span>Balance: {prediction.usdcBalanceFormatted} {activeVault.assetSymbol}</span>
                      <span>Min floor: {formatEther(BigInt(prediction.zapParams.minAmount))} {activeVault.assetSymbol}</span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Step 3 + Step 4 */}
            <div className="space-y-4">
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    Step 3 · Fund via Live 1Click (ZEC → BSC {activeVault.assetSymbol})
                  </h3>
                  <QrCode size={14} className="text-[var(--accent-zcash)]" aria-hidden="true" />
                </div>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  Creates a live <code>dry: false</code> quote routing shielded ZEC straight into
                  your CREATE2 DepositBox ({zecPriceUsd ? `live ZEC ~$${zecPriceUsd.toFixed(2)}` : 'live 1Click rate'}).
                </p>

                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={!prediction || (Boolean(draftNote) && !backupConfirmed) || busy !== null}
                    onClick={() => void handleCreateLiveQuote()}
                    className="ny-btn ny-btn-primary px-3.5 py-2 text-xs"
                    title={draftNote && !backupConfirmed ? 'Save your Private Note backup & check confirmation first.' : undefined}
                  >
                    {busy === 'quote' && <Loader2 size={13} className="animate-spin" />}
                    Create Live 1Click Quote
                  </button>
                  <button
                    type="button"
                    disabled={!prediction || busy !== null}
                    onClick={() => void handleCheckArrival()}
                    className="ny-btn ny-btn-secondary px-3 py-2 text-xs"
                  >
                    {busy === 'status' && <Loader2 size={13} className="animate-spin" />}
                    Check {activeVault.assetSymbol} Arrival
                  </button>
                </div>

                {quote && (
                  <div className="mt-3 space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span>
                        Send <strong>{quote.amountInFormatted} ZEC</strong> →{' '}
                        <strong>~{quote.amountOutFormatted} {activeVault.assetSymbol}</strong>
                      </span>
                      <span className="ny-badge ny-badge-neutral text-[10px]">
                        {quote.status ?? 'PENDING'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <code className="break-all text-[11px]">{quote.depositAddress}</code>
                      <button
                        type="button"
                        onClick={() => void handleCopy('qaddr', quote.depositAddress)}
                        className="shrink-0 text-[11px] text-[var(--accent-primary)]"
                      >
                        {copiedKey === 'qaddr' ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    {quote.qrDataUrl && (
                      <div className="flex items-center gap-3 pt-1">
                        <img
                          src={quote.qrDataUrl}
                          alt="ZIP-321 QR for 1Click ZEC deposit"
                          className="h-24 w-24 rounded-lg border border-[var(--border-subtle)] bg-white p-1"
                        />
                        <div className="space-y-2">
                          <p className="text-[11px] text-[var(--text-muted)]">
                            Scan with NoirWallet or pay directly from your connected extension.
                          </p>
                          <button
                            type="button"
                            disabled={busy !== null}
                            onClick={() => void handlePayWithNoirWallet()}
                            className="ny-btn ny-btn-secondary px-3 py-1.5 text-[11px]"
                          >
                            {busy === 'noirpay' ? (
                              <Loader2 size={12} className="animate-spin" />
                            ) : (
                              <Send size={12} />
                            )}
                            {zcashAdapterKind === 'noir'
                              ? 'Pay with NoirWallet'
                              : 'Send via NoirWallet Ext.'}
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-4">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                  Step 4 · Sweep into {activeVault.shortLabel}
                </h3>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  <code>sweepAndDeposit</code> is 100% permissionless — sweep via server keeper
                  (when enabled) or straight from your own Chain 56 wallet. Box ends with{' '}
                  <strong>0 idle balance</strong>.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={!prediction || !boxFunded || busy !== null || keeperConfigured === false}
                    onClick={() => void handleKeeperSweep()}
                    className="ny-btn ny-btn-secondary px-3 py-2 text-xs"
                    title={
                      keeperConfigured === false
                        ? 'Server keeper key not set in this environment; use wallet sweep.'
                        : 'Sweep via server keeper'
                    }
                  >
                    {busy === 'keeper' && <Loader2 size={13} className="animate-spin" />}
                    Auto-Sweep (Keeper{keeperConfigured === false ? ' Off' : ''})
                  </button>
                  <button
                    type="button"
                    disabled={!prediction || !boxFunded || busy !== null}
                    onClick={() => void handleSelfWalletSweep()}
                    className="ny-btn ny-btn-primary px-3.5 py-2 text-xs"
                  >
                    {busy === 'selfsweep' ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : (
                      <Wallet size={13} />
                    )}
                    Sweep with My BSC Wallet (Chain 56)
                  </button>
                </div>
                <button
                  type="button"
                  onClick={onJumpToBridge}
                  className="mt-3 inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-primary)] hover:underline"
                >
                  Open full Bridge &amp; Breakeven Planner <ArrowRight size={12} />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: DIRECT BSC MAINNET USDC */}
        {innerMode === 'direct' && (
          <div className="mt-5 max-w-xl space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-4">
            <div>
              <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                Direct BSC Mainnet {activeVault.assetSymbol} Deposit → {activeVault.shortLabel}
              </h3>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                Already hold BEP-20 {activeVault.assetSymbol} (<code>{shortHex(activeVault.asset, 6, 4)}</code>) on Chain 56? Approve and mint
                a private Poseidon note directly into <strong>{activeVault.yieldTokenSymbol}</strong>.
              </p>
            </div>
            <div className="flex flex-wrap items-end gap-3">
              <label className="block text-xs text-[var(--text-secondary)]">
                Amount ({activeVault.assetSymbol}, min 1.0)
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={directAmount}
                  onChange={(e) => setDirectAmount(e.target.value)}
                  className="ny-input ny-num mt-1 w-36 px-3 py-2 font-mono text-xs"
                />
              </label>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleDirectDeposit()}
                className="ny-btn ny-btn-primary px-4 py-2 text-xs"
              >
                {busy === 'direct' ? <Loader2 size={13} className="animate-spin" /> : <Wallet size={13} />}
                Approve &amp; Deposit on Chain 56
              </button>
            </div>
          </div>
        )}

        {/* TAB 3: PRIVATE HARVEST & FULL EXIT */}
        {innerMode === 'exit' && (
          <div className="mt-5 space-y-4">
            {activeVaultNotes.length === 0 ? (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-5 text-xs text-[var(--text-secondary)]">
                No active Mainnet notes loaded for <strong>{activeVault.shortLabel}</strong> yet.
                Complete a ZEC Auto-Zap / Direct Deposit above, or click <strong>Import Note</strong>{' '}
                to load a JSON backup.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                      1 · Select Note &amp; Sync Chain 56 Merkle
                    </h3>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void handleSyncMerkle()}
                      className="ny-btn ny-btn-secondary px-2.5 py-1 text-[11px]"
                    >
                      {busy === 'merkle' && <Loader2 size={11} className="animate-spin" />}
                      Sync Chain 56 Merkle
                    </button>
                  </div>
                  <select
                    value={selectedExitNote?.id ?? ''}
                    onChange={(e) => {
                      setSelectedExitNoteId(e.target.value);
                      setExitQuote(null);
                    }}
                    className="ny-input w-full px-3 py-2 font-mono text-xs"
                  >
                    {activeVaultNotes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.depositAssetsWei !== undefined
                          ? `${n.label} (leaf #${n.leafIndex} · ${Number(formatEther(n.depositAssetsWei)).toFixed(4)} ${activeVault.assetSymbol})`
                          : `${n.label} (leaf #${n.leafIndex} · ${n.shares.toString().slice(0, 10)}… sh)`}
                      </option>
                    ))}
                  </select>
                  {merkleInfo && (
                    <div className="flex items-center gap-1.5 text-[11px] text-[var(--status-verified-text)]">
                      <CheckCircle2 size={12} /> Synced {merkleInfo.leaves.length} leaves · root{' '}
                      <code>{shortHex(merkleInfo.root, 8, 6)}</code>
                    </div>
                  )}

                  <label className="block pt-1 text-xs text-[var(--text-secondary)]">
                    Withdraw Portion: <strong>{harvestPct}%</strong>{' '}
                    {harvestPct < 100 ? '(atomic change-note stays earning)' : '(full exit)'}
                    <input
                      type="range"
                      min={10}
                      max={100}
                      step={10}
                      value={harvestPct}
                      onChange={(e) => {
                        setHarvestPct(Number(e.target.value));
                        setExitQuote(null);
                      }}
                      className="mt-1.5 w-full"
                    />
                  </label>
                </div>

                <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-4">
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    2 · Exit Destination &amp; Groth16 Prove
                  </h3>
                  <div className="ny-seg-group" role="tablist">
                    <button
                      type="button"
                      data-active={exitRecipientType === 'evm' ? 'true' : 'false'}
                      onClick={() => setExitRecipientType('evm')}
                      className="ny-seg-pill text-[11px]"
                    >
                      BSC Fresh Address ({activeVault.assetSymbol})
                    </button>
                    <button
                      type="button"
                      data-active={exitRecipientType === 'zec' ? 'true' : 'false'}
                      onClick={() => setExitRecipientType('zec')}
                      className="ny-seg-pill text-[11px]"
                    >
                      Back to ZEC (1Click → NoirWallet)
                    </button>
                  </div>

                  {exitRecipientType === 'evm' ? (
                    <input
                      type="text"
                      value={exitEvmAddress}
                      onChange={(e) => setExitEvmAddress(e.target.value)}
                      placeholder={evmAddress ?? '0x fresh 0-history address'}
                      className="ny-input w-full px-3 py-2 font-mono text-xs"
                    />
                  ) : (
                    <div className="space-y-2">
                      <input
                        type="text"
                        value={exitZecU1}
                        onChange={(e) => {
                          setExitZecU1(e.target.value);
                          setExitQuote(null);
                        }}
                        placeholder="t1... (1Click ZEC payout — then 1-click Shield in NoirWallet)"
                        className="ny-input w-full px-3 py-2 font-mono text-xs"
                      />
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void handleCreateExitZecQuote()}
                        className="ny-btn ny-btn-secondary px-3 py-1.5 text-[11px]"
                      >
                        {busy === 'exitquote' && <Loader2 size={11} className="animate-spin" />}
                        Quote Live {activeVault.assetSymbol} → ZEC Return
                      </button>
                      {exitQuote && (
                        <div className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 text-[11px]">
                          1Click deposit: <code>{shortHex(exitQuote.depositAddress, 8, 6)}</code> → ~
                          <strong>{exitQuote.amountOutFormatted} ZEC</strong>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="space-y-2">
                    <button
                      type="button"
                      disabled={
                        busy !== null ||
                        !keeperConfigured ||
                        (exitRecipientType === 'zec' && !exitQuote)
                      }
                      onClick={() => void handleExecutePrivateExit('relay')}
                      className="ny-btn ny-btn-primary w-full justify-center px-4 py-2 text-xs"
                      title={
                        !keeperConfigured
                          ? 'Set BSC_MAINNET_KEEPER_KEY on server to enable gasless relayWithdraw.'
                          : 'Zero-EOA gasless exit (50 bps relayer fee)'
                      }
                    >
                      {busy === 'relayexit' && <Loader2 size={13} className="animate-spin" />}
                      Prove Groth16 &amp; Gasless Relay {harvestPct < 100 ? `Harvest ${harvestPct}%` : 'Exit'} (50 bps{!keeperConfigured ? ' · Off' : ''})
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null || (exitRecipientType === 'zec' && !exitQuote)}
                      onClick={() => void handleExecutePrivateExit('self')}
                      className="ny-btn ny-btn-secondary w-full justify-center px-4 py-2 text-xs"
                    >
                      {busy === 'exit' && <Loader2 size={13} className="animate-spin" />}
                      Self-Submit with My BSC Wallet (0 bps fee)
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
