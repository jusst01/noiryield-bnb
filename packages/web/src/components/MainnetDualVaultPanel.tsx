'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  Loader2,
  QrCode,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  Wallet,
} from 'lucide-react';
import { buildZip321Uri, renderZip321QrDataUrl } from '@noiryield/zcash-core';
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
  VENUS_MAINNET_HUB_LENS,
  getMainnetDualVaults,
  type MainnetVaultEntry,
  type MainnetVaultId,
} from '@/lib/vault-config';
import {
  NOIRYIELD_SIGNIN_MESSAGE,
  deriveDeterministicNoteSlot,
  deriveMasterSeedFromSignature,
  findNextDeterministicSlot,
} from '@/lib/deterministic-notes';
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

interface ZapParamsWire {
  vault: `0x${string}`;
  asset: `0x${string}`;
  preCommitment: string;
  refundRecipient: `0x${string}`;
  minAmount: string;
  minShares: string;
  deadline: string;
}

interface PendingZapRecord {
  vaultId: MainnetVaultId;
  boxAddress: `0x${string}`;
  usdcBalanceWei: string;
  usdcBalanceFormatted: string;
  isDeployed: boolean;
  zapParams: ZapParamsWire;
  depositAddress?: string;
  amountInFormatted?: string;
  amountOutFormatted?: string;
  quoteStatus?: string;
  qrDataUrl?: string | null;
  createdAt: string;
  draftNoteId: string;
}

type ActionTab = 'deposit' | 'withdraw';

const DEFAULT_DEPLOYER_REFUND = '0xd36bbF46cfC8A5a0Fb3a3944d0feeaa15DAB46BD';
const MAINNET_NOTES_STORAGE_KEY = 'noiryield_mainnet_notes_v1';
const PENDING_ZAPS_STORAGE_KEY = 'noiryield_pending_zaps_v1';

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
  const eth =
    (
      window as unknown as {
        ethereum?: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> };
        noirwallet?: {
          ethereum?: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> };
        };
      }
    ).ethereum ??
    (
      window as unknown as {
        noirwallet?: {
          ethereum?: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> };
        };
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
  return {
    walletClient: createWalletClient({ account, chain: bsc, transport: custom(eth) }),
    account,
  };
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
      // skip unrelated logs
    }
  }
  return null;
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
    if (note.status !== 'active' || note.domain.toString() !== vault.domain) return note;
    if (leaves[note.leafIndex] === note.leaf) return note;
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
      if (candidate.leaf.toString() !== dep.leaf) return note;
      reconciledCount += 1;
      reconciledIds.set(note.id, candidate.id);
      return candidate;
    } catch {
      return note;
    }
  });
  return { notes: next, reconciledCount, reconciledIds };
}

function loadPendingZapsMap(): Partial<Record<MainnetVaultId, PendingZapRecord>> {
  try {
    const raw = window.localStorage.getItem(PENDING_ZAPS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<Record<MainnetVaultId, PendingZapRecord>>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function savePendingZapsMap(map: Partial<Record<MainnetVaultId, PendingZapRecord>>): void {
  try {
    window.localStorage.setItem(PENDING_ZAPS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function MainnetDualVaultPanel({
  initialVaultId = 'vhusdt-hub',
  onJumpToBridge,
}: {
  initialVaultId?: MainnetVaultId;
  onJumpToBridge: () => void;
}) {
  const {
    evmAddress,
    zcashSnapshot,
    zcashAdapterKind,
    zcashNoirDetected,
    walletConnectConfigured,
    connectZcash,
    signZcashDerivedMessage,
    sendShieldedZec,
    pushActivity,
  } = useNoirYield();
  const [showOtherWallets, setShowOtherWallets] = useState(false);

  const allVaults = useMemo(() => getMainnetDualVaults(), []);
  const [assetFilter, setAssetFilter] = useState<'ALL' | 'USDC' | 'USDT'>('ALL');
  const visibleVaults = useMemo(
    () =>
      assetFilter === 'ALL' ? allVaults : allVaults.filter((v) => v.assetSymbol === assetFilter),
    [allVaults, assetFilter],
  );
  const [activeVaultId, setActiveVaultId] = useState<MainnetVaultId>(initialVaultId);
  const activeVault: MainnetVaultEntry = useMemo(
    () => allVaults.find((v) => v.id === activeVaultId) ?? allVaults[0]!,
    [allVaults, activeVaultId],
  );

  const [actionTab, setActionTab] = useState<ActionTab>('deposit');
  const [statsByVault, setStatsByVault] = useState<Partial<Record<MainnetVaultId, VaultLiveStats>>>({});
  const [hubLensByVault, setHubLensByVault] = useState<Partial<Record<MainnetVaultId, HubLensTelemetry>>>({});
  const [statsLoading, setStatsLoading] = useState(false);
  const [keeperConfigured, setKeeperConfigured] = useState<boolean | null>(null);
  const [keeperAddress, setKeeperAddress] = useState<`0x${string}` | null>(null);
  const [zecPriceUsd, setZecPriceUsd] = useState<number | null>(null);

  // Local browser note vault (persisted in localStorage with legacy sessionStorage migration)
  const [notes, setNotes] = useState<ShieldedNote[]>([]);
  const [masterSeed, setMasterSeed] = useState<bigint | null>(null);
  const [noirSigningIn, setNoirSigningIn] = useState(false);
  const [selectedExitNoteId, setSelectedExitNoteId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Pending CREATE2 Zaps persisted across page refreshes
  const [pendingZaps, setPendingZaps] = useState<Partial<Record<MainnetVaultId, PendingZapRecord>>>({});
  const [autoMonitorActive, setAutoMonitorActive] = useState(false);

  // Deposit inputs
  const [depositUsd, setDepositUsd] = useState('10');
  const [refundZecAddress, setRefundZecAddress] = useState('');
  const [directAmount, setDirectAmount] = useState('10');

  // Withdraw inputs
  const [harvestPct, setHarvestPct] = useState(100);
  const [exitRecipientType, setExitRecipientType] = useState<'zec' | 'evm'>('zec');
  const [exitEvmAddress, setExitEvmAddress] = useState('');
  const [exitZecAddress, setExitZecAddress] = useState('');
  const [exitQuote, setExitQuote] = useState<{
    depositAddress: string;
    amountInFormatted: string;
    amountOutFormatted: string;
    deadline?: string;
    status?: string;
  } | null>(null);
  const [merkleInfo, setMerkleInfo] = useState<{
    leaves: bigint[];
    root: bigint;
    synced: boolean;
  } | null>(null);

  const [busy, setBusy] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'warn' | 'error';
    text: string;
    txHash?: string;
  } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const activePendingZap = pendingZaps[activeVault.id] ?? null;

  useEffect(() => {
    setActiveVaultId(initialVaultId);
  }, [initialVaultId]);

  useEffect(() => {
    if (zcashSnapshot?.transparentAddress) {
      setRefundZecAddress((prev) => prev || zcashSnapshot.transparentAddress || '');
      setExitZecAddress((prev) => prev || zcashSnapshot.transparentAddress || '');
    }
  }, [zcashSnapshot?.transparentAddress]);

  // Hydrate persisted notes + pending zaps on mount
  useEffect(() => {
    try {
      const localRaw = window.localStorage.getItem(MAINNET_NOTES_STORAGE_KEY);
      const legacySessionRaw = window.sessionStorage.getItem(MAINNET_NOTES_STORAGE_KEY);
      const raw = localRaw ?? legacySessionRaw;
      if (raw) {
        const parsed = parseNoteBackup(raw);
        setNotes(parsed);
        if (!localRaw && legacySessionRaw) {
          window.localStorage.setItem(MAINNET_NOTES_STORAGE_KEY, raw);
        }
      }
    } catch {
      // ignore corrupted storage
    }
    setPendingZaps(loadPendingZapsMap());
  }, []);

  const persistNotes = useCallback((next: ShieldedNote[]) => {
    setNotes(next);
    try {
      window.localStorage.setItem(MAINNET_NOTES_STORAGE_KEY, serializeNoteBackup(next));
    } catch {
      // ignore quota errors
    }
  }, []);

  const updatePendingZap = useCallback((vaultId: MainnetVaultId, rec: PendingZapRecord | null) => {
    setPendingZaps((prev) => {
      const next = { ...prev };
      if (rec) next[vaultId] = rec;
      else delete next[vaultId];
      savePendingZapsMap(next);
      return next;
    });
  }, []);

  const loadAllVaultStats = useCallback(async () => {
    setStatsLoading(true);
    try {
      const res = await fetch('/api/vault/mainnet-stats', { cache: 'no-store' });
      if (res.ok) {
        const json = (await res.json()) as {
          statsByVault?: Partial<Record<MainnetVaultId, VaultLiveStats>>;
          hubLensByVault?: Partial<Record<MainnetVaultId, HubLensTelemetry>>;
        };
        if (json.statsByVault) setStatsByVault((prev) => ({ ...prev, ...json.statsByVault }));
        if (json.hubLensByVault) setHubLensByVault((prev) => ({ ...prev, ...json.hubLensByVault }));
      }
    } catch {
      // preserve prior readings on transient errors
    } finally {
      setStatsLoading(false);
    }
  }, []);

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
        if (typeof j.ZEC === 'number' && Number.isFinite(j.ZEC) && j.ZEC > 0) setZecPriceUsd(j.ZEC);
      })
      .catch(() => {});
  }, [loadAllVaultStats]);

  const activeVaultNotes = useMemo(
    () =>
      notes.filter((n) => n.status === 'active' && n.domain.toString() === activeVault.domain),
    [notes, activeVault.domain],
  );

  const selectedExitNote = useMemo(
    () => activeVaultNotes.find((n) => n.id === selectedExitNoteId) ?? activeVaultNotes[0] ?? null,
    [activeVaultNotes, selectedExitNoteId],
  );

  const handleSelectVault = (id: MainnetVaultId) => {
    if (id === activeVaultId) return;
    setActiveVaultId(id);
    setMerkleInfo(null);
    setExitQuote(null);
    setAutoMonitorActive(false);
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
      if (reconciledCount > 0) persistNotes(reconciledNotes);
      const currentTargetId = selectedExitNoteId ?? selectedExitNote?.id ?? null;
      const mappedId =
        currentTargetId && reconciledIds.has(currentTargetId)
          ? reconciledIds.get(currentTargetId)!
          : currentTargetId;
      if (mappedId && mappedId !== selectedExitNoteId) setSelectedExitNoteId(mappedId);
      const activeAfter = reconciledNotes.filter(
        (n) => n.status === 'active' && n.domain.toString() === activeVault.domain,
      );
      const resolvedNote = activeAfter.find((n) => n.id === mappedId) ?? activeAfter[0] ?? null;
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
    [activeVault, notes, persistNotes, selectedExitNote?.id, selectedExitNoteId],
  );

  // One-click deterministic NoirWallet sign-in & auto-recovery across all 4 Mainnet vaults
  const handleNoirSignIn = async () => {
    setNoirSigningIn(true);
    setFeedback(null);
    try {
      if (!zcashSnapshot?.isConnected) {
        if (zcashNoirDetected) {
          await connectZcash('noir-zcash-wallet');
        } else {
          throw new Error(
            'NoirWallet extension not detected. Install NoirWallet, or use Import .json backup.',
          );
        }
      }
      const sigRes = await signZcashDerivedMessage(NOIRYIELD_SIGNIN_MESSAGE);
      const seed = deriveMasterSeedFromSignature(sigRes.signature);
      setMasterSeed(seed);

      // Scan all 4 vaults' public deposit records in parallel to auto-recover deterministic notes
      let recoveredCount = 0;
      const merged = new Map<string, ShieldedNote>();
      for (const n of notes) merged.set(n.id, n);

      const snapshots = await Promise.allSettled(
        allVaults.map((v) =>
          fetch(`/api/vault/merkle?vaultId=${encodeURIComponent(v.id)}`).then(
            (r) => r.json() as Promise<{ deposits?: PublicDepositRecord[] }>,
          ),
        ),
      );

      for (let i = 0; i < allVaults.length; i += 1) {
        const snap = snapshots[i];
        const vault = allVaults[i]!;
        if (snap?.status !== 'fulfilled' || !Array.isArray(snap.value.deposits)) continue;
        const depsByPre = new Map(snap.value.deposits.map((d) => [d.preCommitment, d]));
        for (let slot = 0; slot < 16; slot += 1) {
          const derived = deriveDeterministicNoteSlot(seed, BigInt(vault.domain), slot);
          const dep = depsByPre.get(derived.preCommitment.toString());
          if (!dep) continue;
          try {
            const candidate = createShieldedNote({
              id: `ny-m56-${vault.id}-${dep.leafIndex}-${BigInt(dep.leaf).toString(16).slice(0, 6)}`,
              label: `${vault.shortLabel} #${dep.leafIndex}`,
              spendSecret: derived.spendSecret,
              noteSalt: derived.noteSalt,
              issuanceId: BigInt(dep.issuanceId),
              shares: BigInt(dep.shares),
              domain: BigInt(vault.domain),
              leafIndex: dep.leafIndex,
              source: 'wallet',
              depositAssetsWei: BigInt(dep.assets),
              depositTxHash: dep.txHash,
            });
            if (candidate.leaf.toString() === dep.leaf && !merged.has(candidate.id)) {
              merged.set(candidate.id, candidate);
              recoveredCount += 1;
            }
          } catch {
            // skip invalid candidates
          }
        }
      }

      if (recoveredCount > 0) {
        persistNotes(Array.from(merged.values()));
      }
      setFeedback({
        type: 'ok',
        text:
          recoveredCount > 0
            ? `NoirWallet Vault unlocked — auto-recovered ${recoveredCount} on-chain note(s) into browser RAM (0B sent to server).`
            : 'NoirWallet Vault unlocked — future deposits derive deterministically (0 gas, no .json required).',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'NoirWallet sign-in failed.',
      });
    } finally {
      setNoirSigningIn(false);
    }
  };

  const handleExportBackup = () => {
    if (notes.length === 0) {
      setFeedback({ type: 'warn', text: 'No notes stored in this browser yet.' });
      return;
    }
    const blob = new Blob([serializeNoteBackup(notes)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `noiryield-mainnet-backup-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setFeedback({
      type: 'ok',
      text: `Exported ${notes.length} note(s) to plaintext JSON backup. Store it offline safely.`,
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
      persistNotes(mergedList);
      const matching = imported.find((n) => n.domain.toString() === activeVault.domain);
      if (matching) {
        setSelectedExitNoteId(matching.id);
        setActionTab('withdraw');
      }
      setFeedback({
        type: 'ok',
        text: `Imported ${imported.length} note(s) into browser RAM.${matching ? ' Reconciling with Chain 56 Merkle...' : ''}`,
      });
      if (matching) {
        try {
          const syncRes = await syncMerkleAndReconcile(mergedList);
          if (syncRes.reconciledCount > 0 && syncRes.resolvedNote) {
            const amtLabel =
              syncRes.resolvedNote.depositAssetsWei !== undefined
                ? ` (${Number(formatEther(syncRes.resolvedNote.depositAssetsWei)).toFixed(4)} ${activeVault.assetSymbol})`
                : '';
            setFeedback({
              type: 'ok',
              text: `Draft note reconciled with on-chain leaf #${syncRes.resolvedNote.leafIndex}${amtLabel} — ready to withdraw!`,
            });
          }
        } catch {
          // user can retry sync inside Withdraw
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

  const handleClearLocalCache = () => {
    try {
      window.localStorage.removeItem(MAINNET_NOTES_STORAGE_KEY);
      window.sessionStorage.removeItem(MAINNET_NOTES_STORAGE_KEY);
      window.localStorage.removeItem(PENDING_ZAPS_STORAGE_KEY);
    } catch {
      // ignore
    }
    setNotes([]);
    setPendingZaps({});
    setMasterSeed(null);
    setFeedback({ type: 'ok', text: 'Local browser cache cleared.' });
  };

  const finalizeMintedNote = useCallback(
    (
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
      const nextNotes = [...notes.filter((n) => n.id !== baseNote.id && n.id !== finalized.id), finalized];
      persistNotes(nextNotes);
      setSelectedExitNoteId(finalized.id);
      updatePendingZap(activeVault.id, null);
      setAutoMonitorActive(false);
      pushActivity({
        kind: 'deposit',
        title: `Mainnet ${activeVault.shortLabel} deposit (#${event.leafIndex})`,
        detail: `${Number(formatEther(event.assets)).toFixed(4)} ${activeVault.assetSymbol} swept into ${activeVault.yieldTokenSymbol}.`,
        txHash,
        badge: 'BSC MAINNET',
      });
      void loadAllVaultStats();
      return finalized;
    },
    [activeVault, loadAllVaultStats, notes, persistNotes, pushActivity, updatePendingZap],
  );

  // Single-click orchestrated deposit: Derive Note -> Predict CREATE2 -> Persist -> Quote 1Click
  const handleStartAutoDeposit = async () => {
    const usdNum = Number(depositUsd);
    if (!Number.isFinite(usdNum) || usdNum < 1.1) {
      setFeedback({ type: 'error', text: `Enter at least $1.10 USD (min 1.00 ${activeVault.assetSymbol}).` });
      return;
    }
    const cleanRefund = refundZecAddress.trim();
    if (!cleanRefund) {
      setFeedback({
        type: 'error',
        text: 'Enter your Zcash refund address (t1… — 1Click requires t1… for refunds).',
      });
      return;
    }

    setBusy('autodeposit');
    setFeedback(null);
    try {
      // 1. Derive deterministic note (if NoirWallet signed in) or create random & immediately persist to localStorage
      const nextIdx = statsByVault[activeVault.id]?.nextLeafIndex ?? 0;
      const estWei = parseEther(usdNum.toFixed(2));
      let newNote: ShieldedNote;
      if (masterSeed !== null) {
        const used = new Set(
          notes
            .filter((n) => n.domain.toString() === activeVault.domain)
            .map((n) => n.preCommitment.toString()),
        );
        const slot = findNextDeterministicSlot(masterSeed, BigInt(activeVault.domain), used);
        newNote = createShieldedNote({
          domain: BigInt(activeVault.domain),
          spendSecret: slot.spendSecret,
          noteSalt: slot.noteSalt,
          shares: estWei,
          leafIndex: nextIdx,
          depositAssetsWei: estWei,
          label: `${activeVault.shortLabel} Draft (Slot #${slot.slotIndex})`,
        });
      } else {
        newNote = createShieldedNote({
          domain: BigInt(activeVault.domain),
          shares: estWei,
          leafIndex: nextIdx,
          depositAssetsWei: estWei,
          label: `${activeVault.shortLabel} Draft`,
        });
      }
      persistNotes([...notes.filter((n) => n.id !== newNote.id), newNote]);

      // 2. Predict ownerless CREATE2 DepositBox (0 gas)
      const minUsd = Math.max(1, usdNum * 0.9);
      const minAmount = parseEther(minUsd.toFixed(4)).toString();
      const deadline = Math.floor(Date.now() / 1000) + 2 * 3600;
      const predRes = await fetch('/api/zap/sweep', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          action: 'predict',
          vaultId: activeVault.id,
          asset: activeVault.asset,
          preCommitment: newNote.preCommitment.toString(),
          refundRecipient: evmAddress ?? DEFAULT_DEPLOYER_REFUND,
          minAmount,
          deadline,
        }),
      });
      const predJson = (await predRes.json()) as {
        boxAddress?: `0x${string}`;
        usdcBalanceWei?: string;
        usdcBalanceFormatted?: string;
        isDeployed?: boolean;
        zapParams?: ZapParamsWire;
        message?: string;
      };
      if (!predRes.ok || !predJson.boxAddress || !predJson.zapParams) {
        throw new Error(predJson.message ?? `CREATE2 predict failed (HTTP ${predRes.status}).`);
      }

      // 3. Fetch live ZEC price & create dry: false 1Click quote straight into CREATE2 box
      let price = zecPriceUsd;
      if (!price) {
        const pr = await fetch('/api/oneclick/prices');
        const pj = (await pr.json()) as { ZEC?: number | null };
        price = pj.ZEC ?? null;
        if (price && price > 0) setZecPriceUsd(price);
      }
      if (!price || price <= 0) throw new Error('Could not fetch live ZEC/USD rate from 1Click.');

      const zats = Math.max(10_000, Math.round((usdNum / price) * 1e8));
      const ocRes = await fetch('/api/oneclick/quote', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          direction: activeVault.oneClickInDirection,
          amount: String(zats),
          recipient: predJson.boxAddress,
          refundTo: cleanRefund,
          dry: false,
          slippageToleranceBps: 100,
        }),
      });
      const ocJson = (await ocRes.json()) as {
        message?: string;
        quote?: {
          depositAddress?: string;
          amountInFormatted?: string;
          amountOutFormatted?: string;
        };
      };
      if (!ocRes.ok || !ocJson.quote?.depositAddress) {
        throw new Error(ocJson.message ?? `1Click quote failed (HTTP ${ocRes.status}).`);
      }

      const depAddr = ocJson.quote.depositAddress.trim();
      const amtIn = String(ocJson.quote.amountInFormatted ?? (zats / 1e8).toFixed(8));
      const amtOut = String(ocJson.quote.amountOutFormatted ?? usdNum.toFixed(2));
      let qrDataUrl: string | null = null;
      try {
        qrDataUrl = await renderZip321QrDataUrl(buildZip321Uri({ address: depAddr, amountZec: amtIn }));
      } catch {
        qrDataUrl = null;
      }

      // Persist pending zap so even a full page refresh recovers Step 4 seamlessly
      updatePendingZap(activeVault.id, {
        vaultId: activeVault.id,
        boxAddress: predJson.boxAddress,
        usdcBalanceWei: predJson.usdcBalanceWei ?? '0',
        usdcBalanceFormatted: predJson.usdcBalanceFormatted ?? '0',
        isDeployed: Boolean(predJson.isDeployed),
        zapParams: predJson.zapParams,
        depositAddress: depAddr,
        amountInFormatted: amtIn,
        amountOutFormatted: amtOut,
        quoteStatus: 'PENDING_DEPOSIT',
        qrDataUrl,
        createdAt: new Date().toISOString(),
        draftNoteId: newNote.id,
      });

      setFeedback({
        type: 'ok',
        text: `Ready! Send ${amtIn} shielded ZEC to ${shortHex(depAddr, 8, 6)}. Auto-sweep will monitor & deposit into ${activeVault.shortLabel} automatically.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Auto-deposit setup failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleKeeperSweep = useCallback(
    async (pending: PendingZapRecord) => {
      setBusy('keeper');
      try {
        const res = await fetch('/api/zap/sweep', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            action: 'sweep',
            vaultId: activeVault.id,
            ...pending.zapParams,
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
        };
        if (!res.ok || !json.ok || !json.txHash) {
          throw new Error(json.message ?? `Keeper sweep failed (HTTP ${res.status}).`);
        }
        const draft = notes.find((n) => n.id === pending.draftNoteId) ?? null;
        if (
          draft &&
          json.leaf &&
          typeof json.leafIndex === 'number' &&
          json.shares &&
          json.depositedAmount &&
          json.issuanceId
        ) {
          finalizeMintedNote(
            draft,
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
          updatePendingZap(activeVault.id, null);
          setAutoMonitorActive(false);
          await syncMerkleAndReconcile();
        }
        setFeedback({
          type: 'ok',
          text: `Swept 100% into ${activeVault.shortLabel}! Now earning live Venus APY.`,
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
    },
    [activeVault, finalizeMintedNote, notes, syncMerkleAndReconcile, updatePendingZap],
  );

  const checkPendingArrival = useCallback(
    async (pending: PendingZapRecord, autoSweepIfReady: boolean) => {
      try {
        const [boxRes, ocRes] = await Promise.all([
          fetch('/api/zap/sweep', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              action: 'status',
              boxAddress: pending.boxAddress,
              vaultId: activeVault.id,
              asset: activeVault.asset,
            }),
          }).then(
            (r) =>
              r.json() as Promise<{
                usdcBalanceWei?: string;
                usdcBalanceFormatted?: string;
                isDeployed?: boolean;
              }>,
          ),
          pending.depositAddress
            ? fetch(
                `/api/oneclick/status?depositAddress=${encodeURIComponent(pending.depositAddress)}`,
              )
                .then((r) => r.json() as Promise<{ status?: string }>)
                .catch(() => ({ status: undefined }))
            : Promise.resolve({ status: undefined }),
        ]);

        const balWei = boxRes.usdcBalanceWei ?? '0';
        const balFmt = boxRes.usdcBalanceFormatted ?? '0';
        const updated: PendingZapRecord = {
          ...pending,
          usdcBalanceWei: balWei,
          usdcBalanceFormatted: balFmt,
          isDeployed: Boolean(boxRes.isDeployed),
          quoteStatus: ocRes.status ?? pending.quoteStatus,
        };
        updatePendingZap(activeVault.id, updated);

        const funded = BigInt(balWei) >= BigInt(pending.zapParams.minAmount);
        if (funded && autoSweepIfReady && keeperConfigured !== false && !busy) {
          await handleKeeperSweep(updated);
          return;
        }
        if (!autoSweepIfReady) {
          setFeedback({
            type: funded ? 'ok' : 'warn',
            text: funded
              ? `${balFmt} ${activeVault.assetSymbol} arrived in CREATE2 box! Ready to sweep.`
              : `Waiting for settlement (${balFmt} ${activeVault.assetSymbol}${ocRes.status ? ` · 1Click: ${ocRes.status}` : ''}).`,
          });
        }
      } catch {
        // silent on background poll
      }
    },
    [activeVault, busy, handleKeeperSweep, keeperConfigured, updatePendingZap],
  );

  // Automatic 10s monitor + auto-sweep once ZEC is sent
  useEffect(() => {
    if (!autoMonitorActive || !activePendingZap) return;
    const timer = window.setInterval(() => {
      void checkPendingArrival(activePendingZap, true);
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [activePendingZap, autoMonitorActive, checkPendingArrival]);

  const handlePayWithNoirWallet = async () => {
    if (!activePendingZap?.depositAddress || !activePendingZap.amountInFormatted) return;
    setBusy('noirpay');
    setFeedback(null);
    try {
      const res = await sendShieldedZec({
        to: activePendingZap.depositAddress,
        amount: activePendingZap.amountInFormatted,
        fundingSource: 'shielded',
        requireRealWallet: true,
      });
      setAutoMonitorActive(true);
      setFeedback({
        type: 'ok',
        text: `Sent ${activePendingZap.amountInFormatted} shielded ZEC (TX ${shortHex(res.txId, 8, 6)}). Auto-monitoring arrival & sweeping into Venus automatically!`,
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
        text: `Deposited ${directAmount} ${activeVault.assetSymbol} directly into ${activeVault.shortLabel} (leaf #${ev.leafIndex}).`,
        txHash: depHash,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Direct deposit failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleSelfWalletSweep = async () => {
    if (!activePendingZap) return;
    setBusy('selfsweep');
    setFeedback(null);
    try {
      const { walletClient, account } = await getMainnetWalletClient();
      const zp = activePendingZap.zapParams;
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
      const draft = notes.find((n) => n.id === activePendingZap.draftNoteId) ?? null;
      if (draft && ev) finalizeMintedNote(draft, ev, hash, 'wallet');
      else updatePendingZap(activeVault.id, null);
      setFeedback({
        type: 'ok',
        text: `Swept 100% into ${activeVault.shortLabel} (leaf #${ev?.leafIndex ?? '?'}).`,
        txHash: hash,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Wallet sweep failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleSyncMerkle = async () => {
    setBusy('merkle');
    setFeedback(null);
    try {
      const syncRes = await syncMerkleAndReconcile();
      if (syncRes.reconciledCount > 0 && syncRes.resolvedNote) {
        const amtLabel =
          syncRes.resolvedNote.depositAssetsWei !== undefined
            ? ` (${Number(formatEther(syncRes.resolvedNote.depositAssetsWei)).toFixed(4)} ${activeVault.assetSymbol})`
            : '';
        setFeedback({
          type: syncRes.synced ? 'ok' : 'warn',
          text: `Draft note reconciled with on-chain leaf #${syncRes.resolvedNote.leafIndex}${amtLabel} — ready to withdraw!`,
        });
      } else {
        setFeedback({
          type: syncRes.synced ? 'ok' : 'warn',
          text: syncRes.synced
            ? `Chain 56 Merkle synced (${syncRes.leaves.length} leaves).`
            : `Merkle snapshot returned ${syncRes.leaves.length} leaves (root mismatch).`,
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
      setFeedback({ type: 'warn', text: 'Select an active note first.' });
      return;
    }
    const cleanAddr = exitZecAddress.trim();
    if (!cleanAddr) {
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
        throw new Error(previewJson.message ?? `previewRedeem failed (HTTP ${previewRes.status}).`);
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
          recipient: cleanAddr,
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
        throw new Error(json.message ?? `Return quote failed (HTTP ${res.status}).`);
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
        text: `1Click return leg quoted (net of ${feeBps.toString()} bps relayer fee) → ~${json.quote.amountOutFormatted ?? '?'} ZEC.`,
      });
    } catch (err) {
      setFeedback({ type: 'error', text: err instanceof Error ? err.message : 'Return quote failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleExecutePrivateExit = async (mode: 'relay' | 'self' = 'relay') => {
    if (!selectedExitNote) {
      setFeedback({ type: 'warn', text: 'Select or import an active note first.' });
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
            ? 'Quote the 1Click return leg first.'
            : 'Enter a valid BSC recipient address (recommended: fresh 0-history wallet).',
      });
      return;
    }
    if (mode === 'relay' && !keeperAddress) {
      setFeedback({
        type: 'warn',
        text: 'Gasless relayer is off in this environment. Use Self-Submit (0 bps fee).',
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
          throw new Error('Could not sync matching Chain 56 Merkle root.');
        }
        leaves = syncRes.leaves;
        activeNotesList = syncRes.notes;
        if (syncRes.resolvedNote) activeNote = syncRes.resolvedNote;
      }

      const tree = new PoseidonMerkleTree();
      for (const leaf of leaves) tree.insert(leaf);
      if (activeNote.leafIndex >= tree.leaves.length || tree.leaves[activeNote.leafIndex] !== activeNote.leaf) {
        throw new Error('Note leaf does not match on-chain Merkle leaf at this index.');
      }

      const withdrawnShares =
        harvestPct >= 100 ? activeNote.shares : (activeNote.shares * BigInt(harvestPct)) / 100n;
      const zecMemoHash =
        exitRecipientType === 'zec'
          ? keccak256(toBytes(`ny-exit:${exitZecAddress.trim()}:${Date.now()}`))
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
      if (!zkResult.localVerified) throw new Error('Local Groth16 verification failed.');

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
        if (updatedChangeNote && relayJson.hasChangeNote && typeof relayJson.changeLeafIndex === 'number') {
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
      persistNotes(nextNotes);
      if (updatedChangeNote) setSelectedExitNoteId(updatedChangeNote.id);
      setExitQuote(null);
      setFeedback({
        type: 'ok',
        text: updatedChangeNote
          ? `Partial harvest (${harvestPct}%) confirmed (${zkResult.provingMs}ms prove)! Change-note #${updatedChangeNote.leafIndex} saved locally.`
          : `Full private exit confirmed (${zkResult.provingMs}ms prove) → ${shortHex(targetRecipient, 8, 6)}.`,
        txHash,
      });
      void loadAllVaultStats();
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Groth16 exit failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  const activeStats = statsByVault[activeVault.id];
  const boxFunded =
    activePendingZap !== null &&
    BigInt(activePendingZap.usdcBalanceWei) >= BigInt(activePendingZap.zapParams.minAmount);

  // Live 4-step deposit stepper state
  const step1Done = Boolean(activePendingZap);
  const step2Done = Boolean(
    activePendingZap &&
      (autoMonitorActive ||
        activePendingZap.quoteStatus === 'PROCESSING' ||
        activePendingZap.quoteStatus === 'SUCCESS' ||
        boxFunded),
  );
  const step3Done = boxFunded;
  const step4Done = false;

  return (
    <div className="space-y-4">
      {/* MULTI-ZCASH WALLET & DETERMINISTIC VAULT BAR */}
      <div className="ny-glass space-y-2 rounded-xl px-3.5 py-2.5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <KeyRound
              size={14}
              className={masterSeed !== null ? 'text-[var(--status-verified-text)]' : 'text-[var(--text-muted)]'}
              aria-hidden="true"
            />
            {masterSeed !== null ? (
              <span className="font-medium text-[var(--status-verified-text)]">
                NoirWallet Vault Unlocked · Auto-Recovery Active (0B sent)
              </span>
            ) : (
              <span className="text-[var(--text-secondary)]">
                Connect <strong>NoirWallet</strong> (auto-recover notes), <strong>Zashi / Mobile</strong>, or any ZIP-321 ZEC wallet.
              </span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {masterSeed === null && (
              <>
                <button
                  type="button"
                  disabled={noirSigningIn}
                  onClick={() => void handleNoirSignIn()}
                  className="ny-btn ny-btn-primary px-3 py-1.5 text-xs"
                >
                  {noirSigningIn && <Loader2 size={12} className="animate-spin" />}
                  Sign in with NoirWallet
                </button>
                <button
                  type="button"
                  disabled={noirSigningIn}
                  onClick={() => {
                    if (walletConnectConfigured) {
                      void connectZcash('noir-zcash-walletconnect');
                    } else {
                      setShowOtherWallets(true);
                    }
                  }}
                  className="ny-btn ny-btn-secondary px-2.5 py-1.5 text-[11px]"
                >
                  Zashi / Mobile
                </button>
                <button
                  type="button"
                  onClick={() => setShowOtherWallets((prev) => !prev)}
                  className="ny-btn ny-btn-secondary px-2.5 py-1.5 text-[11px]"
                >
                  <QrCode size={12} aria-hidden="true" /> Other ZEC Wallets
                </button>
              </>
            )}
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
              className="ny-btn ny-btn-secondary px-2.5 py-1.5 text-[11px]"
            >
              <Upload size={12} aria-hidden="true" /> Import .json
            </button>
            <button
              type="button"
              onClick={handleExportBackup}
              className="ny-btn ny-btn-secondary px-2.5 py-1.5 text-[11px]"
            >
              <Download size={12} aria-hidden="true" /> Export .json
            </button>
            {notes.length > 0 && (
              <button
                type="button"
                onClick={handleClearLocalCache}
                className="ny-btn ny-btn-ghost px-2 py-1.5 text-[11px]"
                title="Clear local browser cache"
                aria-label="Clear local browser cache"
              >
                <Trash2 size={12} />
              </button>
            )}
          </div>
        </div>
        {showOtherWallets && (
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3 py-2 text-[11px] text-[var(--text-secondary)]">
            <strong>Zashi, Zodl, YWallet, Zingo!, and Nighthawk</strong> work with zero browser
            extension: click <strong>Deposit Shielded ZEC</strong> below, scan the standard{' '}
            <code>ZIP-321</code> QR code from your mobile or desktop wallet, and keep the auto-saved{' '}
            <code>.json</code> backup file for withdrawing later.
            {!walletConnectConfigured && (
              <span className="mt-1 block text-[var(--text-muted)]">
                Tip: Mobile WalletConnect pairing activates automatically when{' '}
                <code>NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID</code> is configured; ZIP-321 QR works
                right now with every Zcash wallet.
              </span>
            )}
          </div>
        )}
      </div>

      {/* AMBER RECOVERY BAR IF AN UNSWEPT CREATE2 BOX EXISTS */}
      {activePendingZap && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--accent-zcash-border)] bg-[var(--accent-zcash-bg)] px-3.5 py-2.5 text-xs">
          <span className="inline-flex min-w-0 items-center gap-2 text-[var(--text-secondary)]">
            <AlertTriangle size={14} className="shrink-0 text-[var(--accent-zcash)]" aria-hidden="true" />
            <span className="min-w-0 break-words">
              Pending CREATE2 box <code className="text-[var(--text-primary)]">{shortHex(activePendingZap.boxAddress, 8, 6)}</code>{' '}
              ({activePendingZap.usdcBalanceFormatted} {activeVault.assetSymbol}
              {activePendingZap.quoteStatus ? ` · ${activePendingZap.quoteStatus}` : ''})
            </span>
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => {
                setAutoMonitorActive(true);
                void checkPendingArrival(activePendingZap, false);
              }}
              className="ny-btn ny-btn-secondary px-2.5 py-1 text-[11px]"
            >
              Check &amp; Monitor
            </button>
            <button
              type="button"
              onClick={() => {
                updatePendingZap(activeVault.id, null);
                setAutoMonitorActive(false);
              }}
              className="ny-btn ny-btn-ghost px-2 py-1 text-[11px]"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {/* MINIMAL VAULT FILTER */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="ny-seg-group" role="group" aria-label="Filter vaults by stablecoin">
          {(['ALL', 'USDC', 'USDT'] as const).map((sym) => (
            <button
              key={sym}
              type="button"
              data-active={assetFilter === sym ? 'true' : 'false'}
              onClick={() => setAssetFilter(sym)}
              className="ny-seg-pill text-xs"
            >
              {sym === 'ALL' ? 'All (4)' : `${sym} (2)`}
            </button>
          ))}
        </div>
        <Link
          href="/proof#mainnet-microbeta"
          className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--accent-zcash)]"
        >
          <span>Micro-Beta · 13/13 Sourcify</span>
          <ArrowRight size={11} aria-hidden="true" />
        </Link>
      </div>

      {/* COMPACT VAULT PICKER: UNSELECTED = NAME + APY, SELECTED = INLINE EXPANDED DETAILS */}
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label="Choose yield vault">
        {visibleVaults.map((v) => {
          const isSelected = v.id === activeVault.id;
          const st = statsByVault[v.id];
          const vaultNoteCount = notes.filter(
            (n) => n.status === 'active' && n.domain.toString() === v.domain,
          ).length;
          return (
            <button
              key={v.id}
              type="button"
              role="radio"
              aria-checked={isSelected}
              onClick={() => handleSelectVault(v.id)}
              className={`rounded-xl border px-4 py-3 text-left transition ${
                isSelected
                  ? 'ny-glass border-[var(--accent-primary)] bg-[var(--accent-primary-bg)]'
                  : 'ny-glass border-[var(--border-subtle)] hover:border-[var(--accent-primary-border)]'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <strong className="truncate text-sm font-semibold text-[var(--text-primary)]">
                      {v.shortLabel}
                    </strong>
                    {vaultNoteCount > 0 && (
                      <span className="ny-badge ny-badge-verified text-[10px]">
                        {vaultNoteCount} note{vaultNoteCount === 1 ? '' : 's'}
                      </span>
                    )}
                  </div>
                  <span className="block truncate text-[11px] text-[var(--text-muted)]">
                    {v.riskTier === 'Auto-Routed' ? 'Venus Hub · ERC-4626' : 'Venus Core Pool'}
                  </span>
                </div>
                <div className="shrink-0 text-right">
                  <div className="ny-num font-mono text-base font-semibold leading-none text-[var(--text-primary)]">
                    {hubLensByVault[v.id]
                      ? `${hubLensByVault[v.id]!.spotApyPct.toFixed(2)}%`
                      : v.apyHeadline}
                  </div>
                  <div className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                    {hubLensByVault[v.id] ? 'Live APY' : '90d avg'}
                  </div>
                </div>
              </div>

              {isSelected && (
                <div className="mt-3 space-y-2 border-t border-[var(--border-subtle)] pt-2.5">
                  <div className="grid grid-cols-2 gap-2 text-[11px] sm:grid-cols-4">
                    <div>
                      <span className="block text-[10px] text-[var(--text-muted)]">Market TVL</span>
                      <strong className="ny-num font-mono text-[var(--text-primary)]">{v.tvlLabel}</strong>
                    </div>
                    <div>
                      <span className="block text-[10px] text-[var(--text-muted)]">Vault TVL</span>
                      <strong className="ny-num font-mono text-[var(--text-primary)]">
                        {st ? `${st.totalManaged} ${v.assetSymbol}` : '—'}
                      </strong>
                    </div>
                    <div>
                      <span className="block text-[10px] text-[var(--text-muted)]">Share Index</span>
                      <strong className="ny-num font-mono text-[var(--text-primary)]">
                        {st ? `${st.sharePriceX}x` : '—'}
                      </strong>
                    </div>
                    <div>
                      <span className="block text-[10px] text-[var(--text-muted)]">Leaves</span>
                      <strong className="ny-num font-mono text-[var(--text-primary)]">
                        {st ? `${st.nextLeafIndex} / 4096` : '—'}
                      </strong>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[var(--text-muted)]">
                    <span className="truncate">{v.strategyLabel}</span>
                    <span className="inline-flex shrink-0 items-center gap-1 font-mono text-[var(--status-verified-text)]">
                      <ShieldCheck size={11} aria-hidden="true" />
                      {v.sourcifyMatch}
                    </span>
                  </div>
                </div>
              )}
            </button>
          );
        })}
      </div>

      {/* MAIN ACTION CARD: DEPOSIT | WITHDRAW */}
      <section className="ny-panel p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="ny-seg-group" role="tablist" aria-label="Vault action">
            <button
              type="button"
              role="tab"
              aria-selected={actionTab === 'deposit'}
              data-active={actionTab === 'deposit' ? 'true' : 'false'}
              onClick={() => setActionTab('deposit')}
              className="ny-seg-pill px-4 text-xs"
            >
              Deposit
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={actionTab === 'withdraw'}
              data-active={actionTab === 'withdraw' ? 'true' : 'false'}
              onClick={() => setActionTab('withdraw')}
              className="ny-seg-pill px-4 text-xs"
            >
              Withdraw ({activeVaultNotes.length})
            </button>
          </div>
          <button
            type="button"
            disabled={statsLoading}
            onClick={() => void loadAllVaultStats()}
            className="ny-btn ny-btn-ghost px-2.5 py-1.5 text-xs"
            aria-label="Refresh live vault metrics"
          >
            <RefreshCw size={13} className={statsLoading ? 'animate-spin' : ''} />
          </button>
        </div>

        {/* FEEDBACK BANNER */}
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

        {/* TAB 1: AUTO-ORCHESTRATED DEPOSIT */}
        {actionTab === 'deposit' && (
          <div className="mt-5 space-y-4">
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-[var(--text-primary)]">
                    Deposit Shielded ZEC → {activeVault.shortLabel}
                  </span>
                  <span className="text-[11px] text-[var(--status-verified-text)]">
                    0 BSC wallet · 0 gas
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  {(['$8 Pilot', '$25', '$50', '0.1 ZEC'] as const).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        const usd =
                          preset === '0.1 ZEC'
                            ? (0.1 * (zecPriceUsd ?? 1000)).toFixed(2)
                            : preset.replace(/[^0-9.]/g, '');
                        setDepositUsd(usd);
                      }}
                      className="ny-btn ny-btn-secondary min-h-7 px-2.5 py-0.5 font-mono"
                    >
                      {preset}
                    </button>
                  ))}
                </div>

                <label className="block text-xs text-[var(--text-secondary)]">
                  Amount (USD equivalent)
                  <input
                    type="number"
                    min={1.1}
                    max={500}
                    step={1}
                    value={depositUsd}
                    onChange={(e) => setDepositUsd(e.target.value)}
                    className="ny-input ny-num mt-1 w-full px-3 py-2 font-mono text-sm"
                  />
                </label>

                <label className="block text-xs text-[var(--text-secondary)]">
                  Zcash Refund Address (<code>t1…</code>)
                  <input
                    type="text"
                    value={refundZecAddress}
                    onChange={(e) => setRefundZecAddress(e.target.value)}
                    placeholder="t1... (1Click requires t1… for refunds)"
                    className="ny-input mt-1 w-full px-3 py-2 font-mono text-xs"
                  />
                </label>

                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void handleStartAutoDeposit()}
                  className="ny-btn ny-btn-primary w-full justify-center px-4 py-2.5 text-sm"
                >
                  {busy === 'autodeposit' && <Loader2 size={14} className="animate-spin" />}
                  {activePendingZap ? 'Create New Deposit Quote' : 'Deposit Shielded ZEC'}
                </button>
                <p className="text-[11px] text-[var(--text-muted)]">
                  One click prepares your note (saved locally), predicts the ownerless CREATE2
                  contract, and opens a live 1Click quote.
                </p>
              </div>

              {/* Right: Live 4-step Progress & Pay/QR */}
              <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-4">
                <div className="grid grid-cols-4 gap-1.5 text-[10px]">
                  {[
                    { label: '1. Quote', done: step1Done },
                    { label: '2. Pay ZEC', done: step2Done },
                    { label: '3. Settled', done: step3Done },
                    { label: '4. Earning', done: step4Done },
                  ].map((s) => (
                    <div
                      key={s.label}
                      className={`rounded-lg border px-2 py-1.5 text-center font-medium ${
                        s.done
                          ? 'border-[var(--status-verified-border)] bg-[var(--status-verified-bg)] text-[var(--status-verified-text)]'
                          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                      }`}
                    >
                      {s.done ? '✓ ' : ''}
                      {s.label}
                    </div>
                  ))}
                </div>

                {!activePendingZap ? (
                  <div className="flex h-[196px] flex-col items-center justify-center rounded-lg border border-dashed border-[var(--border-subtle)] px-4 text-center text-xs text-[var(--text-muted)]">
                    <QrCode size={22} className="mb-2 opacity-60" aria-hidden="true" />
                    <p>
                      Click <strong>Deposit Shielded ZEC</strong> on the left to generate your
                      payment QR &amp; start auto-monitoring.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        Send <strong>{activePendingZap.amountInFormatted} ZEC</strong> →{' '}
                        <strong>~{activePendingZap.amountOutFormatted} {activeVault.assetSymbol}</strong>
                      </span>
                      <span className="ny-badge ny-badge-neutral text-[10px]">
                        {activePendingZap.quoteStatus ?? 'PENDING'}
                      </span>
                    </div>

                    {activePendingZap.depositAddress && (
                      <div className="flex items-center justify-between gap-2">
                        <code className="break-all text-[11px]">{activePendingZap.depositAddress}</code>
                        <button
                          type="button"
                          onClick={() => void handleCopy('qaddr', activePendingZap.depositAddress!)}
                          className="inline-flex shrink-0 items-center gap-1 text-[11px] text-[var(--accent-primary)]"
                        >
                          <Copy size={11} /> {copiedKey === 'qaddr' ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-3 pt-1">
                      {activePendingZap.qrDataUrl && (
                        <img
                          src={activePendingZap.qrDataUrl}
                          alt="ZIP-321 QR for 1Click ZEC deposit"
                          className="h-20 w-20 rounded-lg border border-[var(--border-subtle)] bg-white p-1"
                        />
                      )}
                      <div className="flex flex-1 flex-col gap-1.5">
                        <button
                          type="button"
                          disabled={busy !== null || !activePendingZap.depositAddress}
                          onClick={() => void handlePayWithNoirWallet()}
                          className="ny-btn ny-btn-primary justify-center px-3 py-1.5 text-xs"
                        >
                          {busy === 'noirpay' ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}
                          {zcashAdapterKind === 'noir' ? 'Pay with NoirWallet' : 'Send via NoirWallet'}
                        </button>
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => {
                            setAutoMonitorActive(true);
                            void checkPendingArrival(activePendingZap, true);
                          }}
                          className="ny-btn ny-btn-secondary justify-center px-3 py-1.5 text-[11px]"
                        >
                          {autoMonitorActive && <Loader2 size={11} className="animate-spin" />}
                          {autoMonitorActive ? 'Auto-monitoring (10s)…' : "I've sent ZEC · Auto-Sweep"}
                        </button>
                      </div>
                    </div>

                    {boxFunded && (
                      <div className="flex flex-wrap gap-1.5 border-t border-[var(--border-subtle)] pt-2">
                        <button
                          type="button"
                          disabled={busy !== null || keeperConfigured === false}
                          onClick={() => void handleKeeperSweep(activePendingZap)}
                          className="ny-btn ny-btn-primary px-3 py-1.5 text-[11px]"
                        >
                          {busy === 'keeper' && <Loader2 size={11} className="animate-spin" />}
                          Auto-Sweep Now (Keeper)
                        </button>
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void handleSelfWalletSweep()}
                          className="ny-btn ny-btn-secondary px-3 py-1.5 text-[11px]"
                        >
                          <Wallet size={11} /> Sweep via BSC Wallet
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Secondary collapsed option for users who already hold BSC ERC-20 */}
            <details className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-3.5 py-2 text-xs">
              <summary className="cursor-pointer font-medium text-[var(--text-secondary)]">
                Already hold BSC {activeVault.assetSymbol}? Direct wallet deposit
              </summary>
              <div className="mt-3 flex flex-wrap items-end gap-3 border-t border-[var(--border-subtle)] pt-3">
                <label className="block text-xs text-[var(--text-secondary)]">
                  Amount ({activeVault.assetSymbol}, min 1.0)
                  <input
                    type="number"
                    min={1}
                    step={1}
                    value={directAmount}
                    onChange={(e) => setDirectAmount(e.target.value)}
                    className="ny-input ny-num mt-1 w-32 px-3 py-1.5 font-mono text-xs"
                  />
                </label>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void handleDirectDeposit()}
                  className="ny-btn ny-btn-secondary px-3.5 py-1.5 text-xs"
                >
                  {busy === 'direct' ? <Loader2 size={12} className="animate-spin" /> : <Wallet size={12} />}
                  Approve &amp; Deposit on Chain 56
                </button>
                <button
                  type="button"
                  onClick={onJumpToBridge}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-primary)] hover:underline"
                >
                  Advanced HTLC / ZIP-321 <ArrowRight size={11} />
                </button>
              </div>
            </details>
          </div>
        )}

        {/* TAB 2: WITHDRAW / PARTIAL HARVEST */}
        {actionTab === 'withdraw' && (
          <div className="mt-5">
            {activeVaultNotes.length === 0 ? (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-5 text-xs text-[var(--text-secondary)]">
                No active notes for <strong>{activeVault.shortLabel}</strong> yet.{' '}
                <strong>Sign in with NoirWallet</strong> above to auto-recover deposits, or click{' '}
                <strong>Import .json</strong>.
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                      1 · Select Note &amp; Portion
                    </h3>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void handleSyncMerkle()}
                      className="ny-btn ny-btn-secondary px-2.5 py-1 text-[11px]"
                    >
                      {busy === 'merkle' && <Loader2 size={11} className="animate-spin" />}
                      Sync Merkle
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

                  <div className="flex gap-1.5 text-[11px]">
                    {[30, 50, 100].map((pct) => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => {
                          setHarvestPct(pct);
                          setExitQuote(null);
                        }}
                        className={`ny-btn min-h-7 px-3 py-0.5 font-mono ${
                          harvestPct === pct ? 'ny-btn-primary' : 'ny-btn-secondary'
                        }`}
                      >
                        {pct === 100 ? '100% Exit' : `${pct}% Harvest`}
                      </button>
                    ))}
                  </div>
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
                    className="w-full"
                    aria-label="Withdraw portion percentage"
                  />
                </div>

                <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-4">
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    2 · Exit Destination &amp; Groth16 Prove
                  </h3>
                  <div className="ny-seg-group" role="tablist">
                    <button
                      type="button"
                      data-active={exitRecipientType === 'zec' ? 'true' : 'false'}
                      onClick={() => setExitRecipientType('zec')}
                      className="ny-seg-pill text-[11px]"
                    >
                      Back to ZEC (1Click)
                    </button>
                    <button
                      type="button"
                      data-active={exitRecipientType === 'evm' ? 'true' : 'false'}
                      onClick={() => setExitRecipientType('evm')}
                      className="ny-seg-pill text-[11px]"
                    >
                      BSC Fresh Address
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
                        value={exitZecAddress}
                        onChange={(e) => {
                          setExitZecAddress(e.target.value);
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
                    >
                      {busy === 'relayexit' && <Loader2 size={13} className="animate-spin" />}
                      Prove Groth16 &amp; Gasless Relay {harvestPct < 100 ? `${harvestPct}%` : 'Exit'} (50 bps)
                    </button>
                    <button
                      type="button"
                      disabled={busy !== null || (exitRecipientType === 'zec' && !exitQuote)}
                      onClick={() => void handleExecutePrivateExit('self')}
                      className="ny-btn ny-btn-secondary w-full justify-center px-4 py-2 text-xs"
                    >
                      {busy === 'exit' && <Loader2 size={13} className="animate-spin" />}
                      Self-Submit with BSC Wallet (0 bps fee)
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* COLLAPSIBLE VAULT DETAILS, TVL, HUBLENS & PRIVACY X-RAY (HIDDEN BY DEFAULT) */}
        <details className="mt-5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-inset)] px-4 py-2.5 text-xs">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 font-medium text-[var(--text-secondary)]">
            <span>Vault Details, TVL &amp; HubLens ({activeVault.shortLabel})</span>
            <ChevronDown size={14} aria-hidden="true" />
          </summary>
          <div className="mt-3 space-y-3 border-t border-[var(--border-subtle)] pt-3">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
                <span className="block text-[10px] text-[var(--text-muted)]">Market TVL</span>
                <strong className="ny-num font-mono text-xs text-[var(--text-primary)]">
                  {activeVault.tvlLabel}
                </strong>
              </div>
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
                <span className="block text-[10px] text-[var(--text-muted)]">Vault TVL</span>
                <strong className="ny-num font-mono text-xs text-[var(--text-primary)]">
                  {activeStats ? `${activeStats.totalManaged} ${activeVault.assetSymbol}` : '—'}
                </strong>
              </div>
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
                <span className="block text-[10px] text-[var(--text-muted)]">Share Index</span>
                <strong className="ny-num font-mono text-xs text-[var(--text-primary)]">
                  {activeStats ? `${activeStats.sharePriceX}x` : '—'}
                </strong>
              </div>
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
                <span className="block text-[10px] text-[var(--text-muted)]">Leaves</span>
                <strong className="ny-num font-mono text-xs text-[var(--text-primary)]">
                  {activeStats ? `${activeStats.nextLeafIndex} / 4,096` : '—'}
                </strong>
              </div>
            </div>

            {activeVault.riskTier === 'Auto-Routed' && hubLensByVault[activeVault.id] && (
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 text-[11px]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong className="text-[var(--text-primary)]">
                    Live Venus HubLens (<code>{shortHex(VENUS_MAINNET_HUB_LENS, 6, 4)}</code>)
                  </strong>
                  <span className="font-mono text-[var(--status-verified-text)]">
                    Spot: {hubLensByVault[activeVault.id]!.spotApyPct.toFixed(2)}% · Max: $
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
                        Group #{i + 1} · {shortHex(g.address, 6, 4)}
                      </span>
                      <strong className="text-[var(--text-primary)]">Cap: ${g.capacityFormatted}</strong>
                    </a>
                  ))}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3 py-2 text-[11px]">
                <strong className="block text-[var(--status-danger-text)]">Direct Bridge → MetaMask (Exposed)</strong>
                <span className="text-[var(--text-secondary)]">
                  0x wallet, exact balance, deposit timing &amp; BNB gas source all public on BscScan.
                </span>
              </div>
              <div className="rounded-lg border border-[var(--status-verified-border)] bg-[var(--status-verified-bg)] px-3 py-2 text-[11px]">
                <strong className="block text-[var(--status-verified-text)]">NoirYield Zero-EOA CREATE2 Vault</strong>
                <span className="text-[var(--text-secondary)]">
                  0 personal EVM address · pooled shares · gasless relayer (50 bps) · unlinked exit.
                </span>
              </div>
            </div>

            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <strong className="inline-flex items-center gap-1 text-[var(--text-primary)]">
                  <ShieldAlert size={12} aria-hidden="true" /> Risk &amp; Contracts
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
              <div className="mt-2 flex flex-wrap items-center gap-3 font-mono text-[10px] text-[var(--text-muted)]">
                <span className="inline-flex items-center gap-1">
                  <ShieldCheck size={11} className="text-[var(--status-verified-text)]" />
                  Sourcify {activeVault.sourcifyMatch}
                </span>
                <span>Adapter: {activeVault.adapterType}</span>
                <span>Residue: {activeStats ? `${activeStats.residueWei} wei` : '—'}</span>
              </div>
            </div>
          </div>
        </details>
      </section>
    </div>
  );
}
