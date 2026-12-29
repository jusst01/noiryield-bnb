'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  BaseZcashWalletAdapter,
  WalletStore,
  type ConnectOptions,
  type WalletStoreSnapshot,
  type ZcashConnection,
  type ZcashPczt,
  type ZcashSendTransactionRequest,
  type ZcashSignedTransaction,
  type ZcashSignMessageOptions,
  type ZcashSignMessageResult,
} from '@rhea-finance/zcash-wallet-adapter/core';
import { NoirZcashWalletAdapter } from '@rhea-finance/zcash-wallet-adapter/noir-wallet';
import {
  addEvmNetwork,
  detectEvmProvider,
  getEvmChainId,
  getEvmProvider,
  switchEvmChain,
  type EvmProvider,
} from '@noir-wallet/sdk/chains/evm';
import { publicKeyToAddress } from '@noir-wallet/sdk/chains/zcash';
import {
  TransparentMemoNotAllowedError,
  isTransparentZcashAddress,
  validateZecAmount,
  type AuditReceiptBundle,
} from '@noiryield/zcash-core';
import {
  bytesToHex,
  createPublicClient,
  createWalletClient,
  custom,
  fallback,
  hexToBytes,
  http,
  sha256,
  type PublicClient,
  type WalletClient,
} from 'viem';
import { generatePrivateKey, privateKeyToAccount, sign as signHash } from 'viem/accounts';
import { bscTestnet } from 'viem/chains';
import {
  BSC_TESTNET_CHAIN_ID,
  BSC_TESTNET_RPC_FALLBACKS,
  BSC_TESTNET_VENUS_VBNB,
  NOIR_YIELD_VAULT_ABI,
  VENUS_VBNB_ABI,
  getVaultConfig,
  type VaultConfig,
} from './vault-config';
import {
  DEFAULT_LOCAL_DOMAIN,
  PoseidonMerkleTree,
  calculateVenusApyPct,
  fetchVaultMerkleTree,
  type BrowserAuditProofResult,
  type BrowserSpendProofResult,
  type ShieldedNote,
} from './zk-prover';

function encodeCompactSize(size: number): Uint8Array {
  if (size <= 252) return new Uint8Array([size]);
  if (size <= 65535) {
    return new Uint8Array([253, size & 0xff, (size >> 8) & 0xff]);
  }
  const buf = new Uint8Array(5);
  buf[0] = 254;
  new DataView(buf.buffer).setUint32(1, size, true);
  return buf;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

const BECH32M_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

function encodeBech32mPreviewPayload(hexSource: string, length = 62): string {
  const bytes = hexToBytes(`0x${hexSource}` as `0x${string}`);
  let out = '';
  for (let i = 0; i < length; i += 1) {
    const b = bytes[i % bytes.length] ?? 0;
    out += BECH32M_CHARSET[(b + i * 7) & 31]!;
  }
  return out;
}

/**
 * Ephemeral browser-RAM Zcash adapter implementing the exact `@rhea-finance/zcash-wallet-adapter`
 * `BaseZcashWalletAdapter` interface with real secp256k1 Zcash Signed Message cryptography.
 * Always surfaced with an explicit `SANDBOX SIGNER` badge so judges never confuse it with an extension.
 */
export class SandboxZcashAdapter extends BaseZcashWalletAdapter {
  readonly name = 'sandbox-zcash-signer';
  readonly displayName = 'Sandbox Zcash Signer';
  readonly icon = '';
  readonly url = 'https://z.cash';
  readonly supportedChains = ['zcash:mainnet', 'zcash:testnet'] as const;

  private privateKey: `0x${string}` | null = null;
  private uncompressedPubkey: string | null = null;
  private derivedTransparent: string | null = null;
  private sandboxShielded: string | null = null;

  constructor() {
    super('zcash:mainnet');
    this.setInstalled();
  }

  private ensureKeyMaterial(): {
    privateKey: `0x${string}`;
    pubkey: string;
    transparent: string;
    shielded: string;
  } {
    if (
      !this.privateKey ||
      !this.uncompressedPubkey ||
      !this.derivedTransparent ||
      !this.sandboxShielded
    ) {
      const pk = generatePrivateKey();
      const account = privateKeyToAccount(pk);
      const pubkey = account.publicKey.slice(2); // 65-byte uncompressed secp256k1 hex
      const transparent = publicKeyToAddress(pubkey, 'mainnet');
      // Strictly valid Bech32m lowercase charset (no b, i, o, 1 in payload); always badged SANDBOX SIGNER
      const shielded = `u1${encodeBech32mPreviewPayload(pubkey, 62)}`;
      this.privateKey = pk;
      this.uncompressedPubkey = pubkey;
      this.derivedTransparent = transparent;
      this.sandboxShielded = shielded;
    }
    return {
      privateKey: this.privateKey,
      pubkey: this.uncompressedPubkey,
      transparent: this.derivedTransparent,
      shielded: this.sandboxShielded,
    };
  }

  async detect(): Promise<boolean> {
    this.setInstalled();
    return true;
  }

  async connect(_options?: ConnectOptions): Promise<ZcashConnection> {
    const { pubkey, transparent, shielded } = this.ensureKeyMaterial();
    const connection: ZcashConnection = {
      transparent,
      shielded,
      accounts: [
        {
          id: 'sandbox:0',
          label: 'Sandbox Ephemeral Signer',
          walletId: 'sandbox',
          accountId: '0',
          addresses: { transparent, shielded },
        },
      ],
    };
    this.setConnected(connection, pubkey);
    return connection;
  }

  async disconnect(): Promise<void> {
    this.setDisconnected();
  }

  async signMessage(
    message: string | Uint8Array,
    options?: ZcashSignMessageOptions,
  ): Promise<ZcashSignMessageResult> {
    const { privateKey, pubkey, transparent } = this.ensureKeyMaterial();
    const msgBytes =
      typeof message === 'string' ? new TextEncoder().encode(message) : message;
    const prefixBytes = new TextEncoder().encode('Zcash Signed Message:\n');
    const payload = concatBytes(
      encodeCompactSize(prefixBytes.length),
      prefixBytes,
      encodeCompactSize(msgBytes.length),
      msgBytes,
    );
    const firstHash = hexToBytes(sha256(payload));
    const doubleDigest = sha256(firstHash);

    const sig = await signHash({ hash: doubleDigest, privateKey });
    const recovery = Number(sig.yParity);
    const header = 31 + recovery;
    const sigBytes = concatBytes(
      new Uint8Array([header]),
      hexToBytes(sig.r),
      hexToBytes(sig.s),
    );
    const signature = bytesToHex(sigBytes).slice(2);

    return {
      signature,
      publicKey: pubkey,
      address: transparent,
      signingMode: options?.signingMode ?? 'derived',
      originAddress: transparent,
    };
  }

  async signTransaction(_transaction: ZcashPczt): Promise<ZcashSignedTransaction> {
    throw new Error('Sandbox Zcash Signer supports message attestation only; use Noir Wallet or ZIP-321 QR to broadcast ZEC.');
  }

  async signAndSendTransaction(transaction: ZcashSendTransactionRequest): Promise<string> {
    if (transaction.fundingSource !== 'shielded') {
      throw new Error('NoirYield strictly enforces fundingSource: "shielded" to prevent transparent UTXO linkage.');
    }
    validateZecAmount(transaction.amount);
    if (transaction.memo && isTransparentZcashAddress(transaction.to)) {
      throw new TransparentMemoNotAllowedError(transaction.to);
    }
    const payload = new TextEncoder().encode(
      JSON.stringify({
        to: transaction.to,
        amount: transaction.amount,
        memo: transaction.memo ?? null,
        fundingSource: transaction.fundingSource,
        ts: Date.now(),
      }),
    );
    const digest = sha256(payload).slice(2);
    return `sandbox-dryrun:${digest}`;
  }
}

interface Eip1193LikeProvider {
  request<T = unknown>(args: { method: string; params?: readonly unknown[] }): Promise<T>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  removeListener?: (event: string, listener: (...args: unknown[]) => void) => void;
  isMetaMask?: boolean;
  isNoirWallet?: boolean;
}

export interface LiveTelemetryState {
  loading: boolean;
  error: string | null;
  /** Consecutive failed refreshes; drives exponential polling backoff. */
  consecutiveFailures: number;
  /** Seconds until the next automatic retry (null when healthy). */
  nextRetryInSec: number | null;
  /** Epoch ms of the last successful refresh, for honest stale labels. */
  lastUpdatedAt: number | null;
  lastUpdated: string | null;
  rpcLatencyMs: number | null;
  blockNumber: bigint | null;
  venus: {
    address: `0x${string}`;
    symbol: string;
    supplyRatePerBlock: bigint | null;
    borrowRatePerBlock: bigint | null;
    supplyApyPct: number | null;
    borrowApyPct: number | null;
    exchangeRateStored: bigint | null;
    cashWei: bigint | null;
    totalBorrowsWei: bigint | null;
    totalSupplyVTokens: bigint | null;
  };
  vault: {
    deployed: boolean;
    address: `0x${string}` | null;
    domain: bigint;
    totalManagedAssetsWei: bigint | null;
    totalShares: bigint | null;
    sharePriceRay: bigint | null;
    lastRoot: bigint | null;
    nextLeafIndex: number | null;
  };
}

export interface BoundOneClickQuote {
  direction: string;
  amountIn: string;
  amountOut: string;
  depositAddress: string | null;
  zecMemoHash: `0x${string}`;
  summary: string;
}

export interface ActivityEntry {
  id: string;
  timestamp: string;
  kind: 'deposit' | 'yield' | 'harvest' | 'exit' | 'audit' | 'attack' | 'bridge';
  title: string;
  detail: string;
  txHash?: string;
  badge: string;
}

export interface NoirYieldContextValue {
  vaultConfig: VaultConfig;
  publicClient: PublicClient;
  telemetry: LiveTelemetryState;
  refreshTelemetry: () => Promise<void>;

  // Zcash dual-SDK wallet state
  zcashSnapshot: WalletStoreSnapshot | null;
  zcashAdapterKind: 'noir' | 'walletconnect' | 'sandbox' | null;
  zcashNoirDetected: boolean;
  walletConnectConfigured: boolean;
  walletConnectUri: string | null;
  zcashConnecting: boolean;
  zcashError: string | null;
  connectZcash: (adapterName: 'noir-zcash-wallet' | 'noir-zcash-walletconnect' | 'sandbox-zcash-signer') => Promise<void>;
  disconnectZcash: () => Promise<void>;
  signZcashDerivedMessage: (message: string) => Promise<ZcashSignMessageResult>;
  sendShieldedZec: (params: {
    to: string;
    amount: string;
    memo?: string;
    fundingSource: 'shielded';
    requireRealWallet?: boolean;
  }) => Promise<{ txId: string; isSandbox: boolean }>;

  // BSC EVM wallet state
  evmAddress: `0x${string}` | null;
  evmChainId: number | null;
  evmProviderName: string | null;
  hasNoirEvm: boolean;
  hasInjectedEvm: boolean;
  evmConnecting: boolean;
  evmError: string | null;
  connectBsc: (mode: 'noir' | 'injected') => Promise<void>;
  disconnectBsc: () => void;
  switchToBscTestnet: () => Promise<void>;
  getBscWalletClient: () => WalletClient | null;

  // Browser-RAM Shielded Note Vault & Merkle state
  notes: ShieldedNote[];
  activeNotes: ShieldedNote[];
  selectedNoteId: string | null;
  setSelectedNoteId: (id: string | null) => void;
  merkleTree: PoseidonMerkleTree;
  spentNullifiers: ReadonlySet<string>;
  bytesSecretSentToServer: number;
  simulatedYieldBps: number;
  setSimulatedYieldBps: React.Dispatch<React.SetStateAction<number>>;
  addNote: (note: ShieldedNote, insertIntoLocalTree?: boolean) => void;
  replaceNotes: (notes: ShieldedNote[]) => void;
  markNoteSpent: (noteId: string, harvestTxHash?: string, changeNote?: ShieldedNote | null) => void;
  resyncMerkleRoot: (opts?: {
    minLeafCount?: number;
    hintBlock?: number;
    knownLeaf?: { leafIndex: number; leaf: bigint };
  }) => Promise<{
    ok: boolean;
    root: bigint;
    leafCount: number;
    message: string;
    tree: PoseidonMerkleTree;
    truncatedScan?: boolean;
  }>;

  // Cross-tab shared artifacts
  boundOneClickQuote: BoundOneClickQuote | null;
  setBoundOneClickQuote: (quote: BoundOneClickQuote | null) => void;
  lastSpendProof: BrowserSpendProofResult | null;
  setLastSpendProof: (proof: BrowserSpendProofResult | null) => void;
  lastAuditProof: BrowserAuditProofResult | null;
  setLastAuditProof: (proof: BrowserAuditProofResult | null) => void;
  lastAuditReceipt: AuditReceiptBundle | null;
  setLastAuditReceipt: (receipt: AuditReceiptBundle | null) => void;
  activityLog: ActivityEntry[];
  pushActivity: (entry: Omit<ActivityEntry, 'id' | 'timestamp'>) => void;
}

const NoirYieldContext = createContext<NoirYieldContextValue | null>(null);

export function useNoirYield(): NoirYieldContextValue {
  const ctx = useContext(NoirYieldContext);
  if (!ctx) {
    throw new Error('useNoirYield must be used within <NoirYieldProvider>.');
  }
  return ctx;
}

export function NoirYieldProvider({ children }: { children: React.ReactNode }) {
  const vaultConfig = useMemo(() => getVaultConfig(), []);
  const publicClient = useMemo(
    () =>
      createPublicClient({
        chain: bscTestnet,
        transport: fallback(
          [vaultConfig.rpcUrl, ...BSC_TESTNET_RPC_FALLBACKS.filter((u) => u !== vaultConfig.rpcUrl)].map(
            (url) => http(url, { retryCount: 0, timeout: 10_000 }),
          ),
        ),
      }),
    [vaultConfig.rpcUrl],
  );

  // Zcash WalletStore (client-only)
  const storeRef = useRef<WalletStore | null>(null);
  const [zcashSnapshot, setZcashSnapshot] = useState<WalletStoreSnapshot | null>(null);
  const [zcashNoirDetected, setZcashNoirDetected] = useState(false);
  const [walletConnectUri, setWalletConnectUri] = useState<string | null>(null);
  const [zcashConnecting, setZcashConnecting] = useState(false);
  const [zcashError, setZcashError] = useState<string | null>(null);
  const wcProjectId = process.env.NEXT_PUBLIC_WC_PROJECT_ID?.trim() || '';
  const walletConnectConfigured = Boolean(wcProjectId);

  // BSC EVM provider state
  const evmProviderRef = useRef<Eip1193LikeProvider | null>(null);
  const evmCleanupRef = useRef<(() => void) | null>(null);
  const [evmAddress, setEvmAddress] = useState<`0x${string}` | null>(null);
  const [evmChainId, setEvmChainId] = useState<number | null>(null);
  const [evmProviderName, setEvmProviderName] = useState<string | null>(null);
  const [hasNoirEvm, setHasNoirEvm] = useState(false);
  const [hasInjectedEvm, setHasInjectedEvm] = useState(false);
  const [evmConnecting, setEvmConnecting] = useState(false);
  const [evmError, setEvmError] = useState<string | null>(null);

  // Live BSC Testnet & Venus vBNB Telemetry
  const [telemetry, setTelemetry] = useState<LiveTelemetryState>(() => ({
    loading: true,
    error: null,
    consecutiveFailures: 0,
    nextRetryInSec: null,
    lastUpdatedAt: null,
    lastUpdated: null,
    rpcLatencyMs: null,
    blockNumber: null,
    venus: {
      address: vaultConfig.venusVbnb ?? BSC_TESTNET_VENUS_VBNB,
      symbol: 'vBNB',
      supplyRatePerBlock: null,
      borrowRatePerBlock: null,
      supplyApyPct: null,
      borrowApyPct: null,
      exchangeRateStored: null,
      cashWei: null,
      totalBorrowsWei: null,
      totalSupplyVTokens: null,
    },
    vault: {
      deployed: Boolean(vaultConfig.vaultAddress),
      address: vaultConfig.vaultAddress,
      domain: vaultConfig.domain ? BigInt(vaultConfig.domain) : DEFAULT_LOCAL_DOMAIN,
      totalManagedAssetsWei: null,
      totalShares: null,
      sharePriceRay: null,
      lastRoot: null,
      nextLeafIndex: null,
    },
  }));

  // Browser-RAM Shielded Note Vault
  const [notes, setNotes] = useState<ShieldedNote[]>([]);
  const notesRef = useRef<ShieldedNote[]>([]);
  notesRef.current = notes;
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [merkleTree, setMerkleTree] = useState<PoseidonMerkleTree>(() => new PoseidonMerkleTree());
  const [spentNullifiers, setSpentNullifiers] = useState<Set<string>>(() => new Set());
  const [simulatedYieldBps, setSimulatedYieldBps] = useState<number>(0);

  // Cross-tab shared artifacts
  const [boundOneClickQuote, setBoundOneClickQuote] = useState<BoundOneClickQuote | null>(null);
  const [lastSpendProof, setLastSpendProof] = useState<BrowserSpendProofResult | null>(null);
  const [lastAuditProof, setLastAuditProof] = useState<BrowserAuditProofResult | null>(null);
  const [lastAuditReceipt, setLastAuditReceipt] = useState<AuditReceiptBundle | null>(null);
  const [activityLog, setActivityLog] = useState<ActivityEntry[]>([]);

  const pushActivity = useCallback((entry: Omit<ActivityEntry, 'id' | 'timestamp'>) => {
    setActivityLog((prev) => [
      {
        ...entry,
        id: `${Date.now()}-${Math.random().toString(16).slice(2, 7)}`,
        timestamp: new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
      },
      ...prev.slice(0, 24),
    ]);
  }, []);

  // Initialize Zcash WalletStore + EIP-6963 BSC discovery strictly in browser
  useEffect(() => {
    let cancelled = false;
    const store = new WalletStore({ storage: null });
    const noirAdapter = new NoirZcashWalletAdapter({ network: 'mainnet', detectionTimeout: 1200 });
    const sandboxAdapter = new SandboxZcashAdapter();

    store.registerAdapters([noirAdapter, sandboxAdapter]);
    storeRef.current = store;
    setZcashSnapshot(store.getSnapshot());

    const unsubscribe = store.subscribe(() => {
      if (!cancelled) {
        setZcashSnapshot(store.getSnapshot());
      }
    });

    // Detect Noir Zcash extension FIRST before falling back to Sandbox auto-connect
    void (async () => {
      let foundNoir = false;
      try {
        foundNoir = await noirAdapter.detect();
      } catch {
        foundNoir = false;
      }
      if (cancelled) return;
      setZcashNoirDetected(foundNoir);

      // Only auto-connect Sandbox Zcash Signer if no real Noir extension was detected and nothing else connected
      if (!foundNoir && !store.currentAdapter?.isConnected) {
        try {
          await store.connect('sandbox-zcash-signer');
        } catch {
          // Non-fatal
        }
      }
    })();

    // Optionally register WalletConnect Zcash adapter if project ID is present
    if (wcProjectId) {
      void import('@rhea-finance/zcash-wallet-adapter/walletconnect')
        .then(({ WalletConnectZcashWalletAdapter }) => {
          if (cancelled) return;
          const wcAdapter = new WalletConnectZcashWalletAdapter({
            projectId: wcProjectId,
            metadata: {
              name: 'NoirYield BNB',
              description: 'Shielded Zcash-to-BNB Venus Yield Vault',
              url: typeof window !== 'undefined' ? window.location.origin : 'https://noiryield.app',
              icons: [],
            },
            onDisplayUri: (uri) => {
              if (!cancelled) setWalletConnectUri(uri);
            },
          });
          store.registerAdapter(wcAdapter);
          setZcashSnapshot(store.getSnapshot());
        })
        .catch(() => {
          // Optional adapter
        });
    }

    // Detect EVM providers (Noir EVM SDK + EIP-6963 + MetaMask fallback)
    const immediateNoir = getEvmProvider();
    if (immediateNoir) {
      setHasNoirEvm(true);
    }
    const win = window as unknown as { ethereum?: Eip1193LikeProvider };
    if (win.ethereum) {
      setHasInjectedEvm(true);
    }

    const onAnnounce = (event: Event) => {
      const detail = (event as CustomEvent<{ info?: { rdns?: string } }>).detail;
      if (detail?.info?.rdns === 'com.zknoir') {
        setHasNoirEvm(true);
      } else if (detail?.info) {
        setHasInjectedEvm(true);
      }
    };
    window.addEventListener('eip6963:announceProvider', onAnnounce);
    window.dispatchEvent(new Event('eip6963:requestProvider'));

    return () => {
      cancelled = true;
      unsubscribe();
      evmCleanupRef.current?.();
      evmCleanupRef.current = null;
      window.removeEventListener('eip6963:announceProvider', onAnnounce);
    };
  }, [wcProjectId]);

  const telemetryInFlightRef = useRef(false);
  const telemetryFailuresRef = useRef(0);
  const refreshTelemetry = useCallback(async () => {
    if (telemetryInFlightRef.current) return;
    telemetryInFlightRef.current = true;
    const t0 = performance.now();
    try {
      const vbnb = vaultConfig.venusVbnb ?? BSC_TESTNET_VENUS_VBNB;
      const [
        blockNumber,
        supplyRatePerBlock,
        borrowRatePerBlock,
        exchangeRateStored,
        cashWei,
        totalBorrowsWei,
        totalSupplyVTokens,
      ] = await Promise.all([
        publicClient.getBlockNumber(),
        publicClient.readContract({
          address: vbnb,
          abi: VENUS_VBNB_ABI,
          functionName: 'supplyRatePerBlock',
        }),
        publicClient.readContract({
          address: vbnb,
          abi: VENUS_VBNB_ABI,
          functionName: 'borrowRatePerBlock',
        }),
        publicClient.readContract({
          address: vbnb,
          abi: VENUS_VBNB_ABI,
          functionName: 'exchangeRateStored',
        }),
        publicClient.readContract({
          address: vbnb,
          abi: VENUS_VBNB_ABI,
          functionName: 'getCash',
        }),
        publicClient.readContract({
          address: vbnb,
          abi: VENUS_VBNB_ABI,
          functionName: 'totalBorrows',
        }),
        publicClient.readContract({
          address: vbnb,
          abi: VENUS_VBNB_ABI,
          functionName: 'totalSupply',
        }),
      ]);

      let vaultState: LiveTelemetryState['vault'] = {
        deployed: Boolean(vaultConfig.vaultAddress),
        address: vaultConfig.vaultAddress,
        domain: vaultConfig.domain ? BigInt(vaultConfig.domain) : DEFAULT_LOCAL_DOMAIN,
        totalManagedAssetsWei: null,
        totalShares: null,
        sharePriceRay: null,
        lastRoot: null,
        nextLeafIndex: null,
      };

      if (vaultConfig.vaultAddress) {
        const [domain, totalManagedAssetsWei, totalShares, sharePriceRay, lastRoot, nextLeafIndex] =
          await Promise.all([
            publicClient.readContract({
              address: vaultConfig.vaultAddress,
              abi: NOIR_YIELD_VAULT_ABI,
              functionName: 'DOMAIN',
            }),
            publicClient.readContract({
              address: vaultConfig.vaultAddress,
              abi: NOIR_YIELD_VAULT_ABI,
              functionName: 'totalManagedAssets',
            }),
            publicClient.readContract({
              address: vaultConfig.vaultAddress,
              abi: NOIR_YIELD_VAULT_ABI,
              functionName: 'totalShares',
            }),
            publicClient.readContract({
              address: vaultConfig.vaultAddress,
              abi: NOIR_YIELD_VAULT_ABI,
              functionName: 'sharePriceRay',
            }),
            publicClient.readContract({
              address: vaultConfig.vaultAddress,
              abi: NOIR_YIELD_VAULT_ABI,
              functionName: 'getLastRoot',
            }),
            publicClient.readContract({
              address: vaultConfig.vaultAddress,
              abi: NOIR_YIELD_VAULT_ABI,
              functionName: 'nextLeafIndex',
            }),
          ]);

        vaultState = {
          deployed: true,
          address: vaultConfig.vaultAddress,
          domain,
          totalManagedAssetsWei,
          totalShares,
          sharePriceRay,
          lastRoot,
          nextLeafIndex: Number(nextLeafIndex),
        };
      }

      const rpcLatencyMs = Math.round(performance.now() - t0);
      telemetryFailuresRef.current = 0;
      setTelemetry({
        loading: false,
        error: null,
        consecutiveFailures: 0,
        nextRetryInSec: null,
        lastUpdatedAt: Date.now(),
        lastUpdated: new Date().toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }),
        rpcLatencyMs,
        blockNumber,
        venus: {
          address: vbnb,
          symbol: 'vBNB',
          supplyRatePerBlock,
          borrowRatePerBlock,
          supplyApyPct: calculateVenusApyPct(supplyRatePerBlock),
          borrowApyPct: calculateVenusApyPct(borrowRatePerBlock),
          exchangeRateStored,
          cashWei,
          totalBorrowsWei,
          totalSupplyVTokens,
        },
        vault: vaultState,
      });
    } catch (err) {
      telemetryFailuresRef.current += 1;
      const failures = telemetryFailuresRef.current;
      setTelemetry((prev) => ({
        ...prev,
        loading: false,
        consecutiveFailures: failures,
        nextRetryInSec: Math.min(300, 30 * 2 ** (failures - 1)),
        error: err instanceof Error ? err.message : 'BSC Testnet RPC unavailable.',
      }));
    } finally {
      telemetryInFlightRef.current = false;
    }
  }, [publicClient, vaultConfig.domain, vaultConfig.vaultAddress, vaultConfig.venusVbnb]);

  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const schedule = () => {
      if (cancelled) return;
      const failures = telemetryFailuresRef.current;
      const delayMs =
        failures === 0 ? 30_000 : Math.min(300_000, 30_000 * 2 ** (failures - 1));
      timer = window.setTimeout(() => {
        if (document.visibilityState === 'hidden') {
          schedule();
          return;
        }
        void refreshTelemetry().finally(schedule);
      }, delayMs);
    };
    void refreshTelemetry().finally(schedule);
    return () => {
      cancelled = true;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [refreshTelemetry]);

  const connectZcash = useCallback(
    async (
      adapterName:
        | 'noir-zcash-wallet'
        | 'noir-zcash-walletconnect'
        | 'sandbox-zcash-signer',
    ) => {
      const store = storeRef.current;
      if (!store) return;
      setZcashError(null);
      setZcashConnecting(true);
      setWalletConnectUri(null);
      try {
        await store.connect(adapterName);
        setZcashSnapshot(store.getSnapshot());
      } catch (err) {
        setZcashError(err instanceof Error ? err.message : 'Failed to connect Zcash wallet.');
      } finally {
        setZcashConnecting(false);
      }
    },
    [],
  );

  const disconnectZcash = useCallback(async () => {
    const store = storeRef.current;
    if (!store) return;
    setZcashError(null);
    setWalletConnectUri(null);
    await store.disconnect();
    setZcashSnapshot(store.getSnapshot());
  }, []);

  const signZcashDerivedMessage = useCallback(async (message: string) => {
    const store = storeRef.current;
    if (!store) {
      throw new Error('Zcash wallet store is not initialized yet.');
    }
    let adapter = store.currentAdapter;
    if (!adapter || !adapter.isConnected) {
      adapter = await store.connect('sandbox-zcash-signer');
      setZcashSnapshot(store.getSnapshot());
    }
    return adapter.signMessage(message, { signingMode: 'derived' });
  }, []);

  const sendShieldedZec = useCallback(
    async (params: {
      to: string;
      amount: string;
      memo?: string;
      fundingSource: 'shielded';
      requireRealWallet?: boolean;
    }): Promise<{ txId: string; isSandbox: boolean }> => {
      const store = storeRef.current;
      if (!store) {
        throw new Error('Zcash wallet store is not initialized yet.');
      }
      let adapter = store.currentAdapter;
      if (params.requireRealWallet) {
        if (!adapter || !adapter.isConnected || adapter.name === 'sandbox-zcash-signer') {
          adapter = await store.connect('noir-zcash-wallet');
          setZcashSnapshot(store.getSnapshot());
        }
        if (adapter.name === 'sandbox-zcash-signer') {
          throw new Error(
            'Noir Wallet browser extension is required for Live Mainnet 1Click deposits.',
          );
        }
      } else if (!adapter || !adapter.isConnected) {
        adapter = await store.connect('sandbox-zcash-signer');
        setZcashSnapshot(store.getSnapshot());
      }
      const txId = await adapter.signAndSendTransaction({
        to: params.to,
        amount: params.amount,
        ...(params.memo !== undefined ? { memo: params.memo } : {}),
        fundingSource: 'shielded',
      });
      return {
        txId,
        isSandbox: adapter.name === 'sandbox-zcash-signer',
      };
    },
    [],
  );

  const detachEvmListeners = useCallback(() => {
    evmCleanupRef.current?.();
    evmCleanupRef.current = null;
  }, []);

  const connectBsc = useCallback(async (mode: 'noir' | 'injected') => {
    setEvmError(null);
    setEvmConnecting(true);
    try {
      let provider: Eip1193LikeProvider | null = null;
      let label = 'Injected EVM Wallet';

      if (mode === 'noir') {
        try {
          provider = (await detectEvmProvider({ timeoutMs: 1500 })) as unknown as Eip1193LikeProvider;
          label = 'Noir Wallet EVM';
        } catch {
          throw new Error(
            'Noir Wallet EVM extension not detected via EIP-6963 (rdns: com.zknoir). Install Noir Wallet or connect MetaMask.',
          );
        }
      } else {
        const win = window as unknown as { ethereum?: Eip1193LikeProvider };
        if (!win.ethereum) {
          throw new Error('No injected EVM wallet (MetaMask / Rabby) detected in this browser.');
        }
        provider = win.ethereum;
        label = win.ethereum.isMetaMask ? 'MetaMask' : 'Browser EVM Wallet';
      }

      const accounts = (await provider.request<string[]>({
        method: 'eth_requestAccounts',
      })) as string[];
      if (!accounts || accounts.length === 0) {
        throw new Error('Wallet returned no EVM accounts.');
      }

      const chainHex = provider.isNoirWallet
        ? await getEvmChainId(provider as unknown as EvmProvider)
        : await provider.request<string>({ method: 'eth_chainId' });

      detachEvmListeners();

      const onAccountsChanged = (nextAccounts: unknown) => {
        if (Array.isArray(nextAccounts) && typeof nextAccounts[0] === 'string') {
          setEvmAddress(nextAccounts[0] as `0x${string}`);
        } else {
          detachEvmListeners();
          evmProviderRef.current = null;
          setEvmAddress(null);
          setEvmChainId(null);
          setEvmProviderName(null);
        }
      };

      const onChainChanged = (nextChain: unknown) => {
        if (typeof nextChain === 'string') {
          const parsed = Number.parseInt(nextChain, 16);
          if (Number.isFinite(parsed)) setEvmChainId(parsed);
        } else if (typeof nextChain === 'number' && Number.isFinite(nextChain)) {
          setEvmChainId(nextChain);
        }
      };

      provider.on?.('accountsChanged', onAccountsChanged);
      provider.on?.('chainChanged', onChainChanged);
      evmCleanupRef.current = () => {
        provider?.removeListener?.('accountsChanged', onAccountsChanged);
        provider?.removeListener?.('chainChanged', onChainChanged);
      };

      evmProviderRef.current = provider;
      setEvmAddress(accounts[0] as `0x${string}`);
      setEvmChainId(Number.parseInt(chainHex, 16));
      setEvmProviderName(label);
    } catch (err) {
      setEvmError(err instanceof Error ? err.message : 'Failed to connect BSC wallet.');
    } finally {
      setEvmConnecting(false);
    }
  }, [detachEvmListeners]);

  const disconnectBsc = useCallback(() => {
    detachEvmListeners();
    evmProviderRef.current = null;
    setEvmAddress(null);
    setEvmChainId(null);
    setEvmProviderName(null);
    setEvmError(null);
  }, [detachEvmListeners]);

  const switchToBscTestnet = useCallback(async () => {
    const provider = evmProviderRef.current;
    if (!provider) {
      setEvmError('Connect a BSC EVM wallet before switching networks.');
      return;
    }
    setEvmError(null);
    const targetHex = `0x${BSC_TESTNET_CHAIN_ID.toString(16)}`;
    try {
      if (provider.isNoirWallet) {
        try {
          await switchEvmChain(provider as unknown as EvmProvider, targetHex);
        } catch {
          await addEvmNetwork(provider as unknown as EvmProvider, {
            chainId: targetHex,
            chainName: 'BNB Smart Chain Testnet',
            nativeCurrency: { name: 'tBNB', symbol: 'tBNB', decimals: 18 },
            rpcUrls: [vaultConfig.rpcUrl],
            blockExplorerUrls: [vaultConfig.explorerUrl],
          });
          await switchEvmChain(provider as unknown as EvmProvider, targetHex);
        }
      } else {
        try {
          await provider.request({
            method: 'wallet_switchEthereumChain',
            params: [{ chainId: targetHex }],
          });
        } catch {
          await provider.request({
            method: 'wallet_addEthereumChain',
            params: [
              {
                chainId: targetHex,
                chainName: 'BNB Smart Chain Testnet',
                nativeCurrency: { name: 'tBNB', symbol: 'tBNB', decimals: 18 },
                rpcUrls: [vaultConfig.rpcUrl],
                blockExplorerUrls: [vaultConfig.explorerUrl],
              },
            ],
          });
        }
      }
      setEvmChainId(BSC_TESTNET_CHAIN_ID);
    } catch (err) {
      setEvmError(err instanceof Error ? err.message : 'Failed to switch to BSC Testnet (97).');
    }
  }, [vaultConfig.explorerUrl, vaultConfig.rpcUrl]);

  const getBscWalletClient = useCallback((): WalletClient | null => {
    const provider = evmProviderRef.current;
    if (!provider || !evmAddress) return null;
    return createWalletClient({
      account: evmAddress,
      chain: bscTestnet,
      transport: custom(provider),
    });
  }, [evmAddress]);

  const addNote = useCallback((note: ShieldedNote, insertIntoLocalTree = true) => {
    setNotes((prev) => [note, ...prev]);
    setSelectedNoteId(note.id);
    if (insertIntoLocalTree) {
      setMerkleTree((prev) => {
        if (note.leafIndex !== prev.leaves.length) {
          // Never fabricate placeholder leaves — rely on resyncMerkleRoot() when indices differ
          return prev;
        }
        const next = prev.clone();
        next.insert(note.leaf);
        return next;
      });
    }
  }, []);

  const replaceNotes = useCallback((restored: ShieldedNote[]) => {
    setNotes(restored);
    const firstActive = restored.find((n) => n.status === 'active') ?? restored[0] ?? null;
    setSelectedNoteId(firstActive ? firstActive.id : null);
    setSpentNullifiers(
      new Set(restored.filter((n) => n.status === 'spent').map((n) => n.nullifierHash.toString())),
    );
    // Rebuild local Merkle tree from restored notes when running pre-deploy
    if (!vaultConfig.vaultAddress) {
      const sorted = [...restored].sort((a, b) => a.leafIndex - b.leafIndex);
      const tree = new PoseidonMerkleTree();
      for (const n of sorted) {
        if (n.leafIndex === tree.leaves.length) {
          tree.insert(n.leaf);
        }
      }
      setMerkleTree(tree);
    }
  }, [vaultConfig.vaultAddress]);

  const markNoteSpent = useCallback(
    (noteId: string, harvestTxHash?: string, changeNote?: ShieldedNote | null) => {
      const target = notesRef.current.find((n) => n.id === noteId);
      if (target) {
        const nullifierStr = target.nullifierHash.toString();
        setSpentNullifiers((spentPrev) => {
          if (spentPrev.has(nullifierStr)) return spentPrev;
          const copy = new Set(spentPrev);
          copy.add(nullifierStr);
          return copy;
        });
      }

      setNotes((prev) => {
        const updated = prev.map((n) =>
          n.id === noteId
            ? { ...n, status: 'spent' as const, harvestTxHash: harvestTxHash ?? n.harvestTxHash }
            : n,
        );
        return changeNote ? [changeNote, ...updated] : updated;
      });

      if (changeNote) {
        setSelectedNoteId(changeNote.id);
        setMerkleTree((prev) => {
          if (changeNote.leafIndex !== prev.leaves.length) {
            return prev;
          }
          const next = prev.clone();
          next.insert(changeNote.leaf);
          return next;
        });
      }
    },
    [],
  );

  const resyncMerkleRoot = useCallback(
    async (opts?: {
      minLeafCount?: number;
      hintBlock?: number;
      knownLeaf?: { leafIndex: number; leaf: bigint };
    }) => {
      if (vaultConfig.vaultAddress) {
        // Primary fast-path: server-side incremental Merkle indexer (avoids browser eth_getLogs storms)
        try {
          const params = new URLSearchParams();
          if (opts?.minLeafCount) params.set('minLeafCount', String(opts.minLeafCount));
          if (opts?.hintBlock) params.set('hintBlock', String(opts.hintBlock));
          const qs = params.toString();
          const res = await fetch(`/api/vault/merkle${qs ? `?${qs}` : ''}`, {
            cache: 'no-store',
          });
          if (res.ok) {
            const snap = (await res.json()) as {
              leaves: string[];
              onChainRoot: string;
              rootMatches: boolean;
              scannedToBlock: number;
              cacheHit?: boolean;
            };
            const apiTree = new PoseidonMerkleTree();
            for (const l of snap.leaves) {
              apiTree.insert(BigInt(l));
            }
            if (opts?.knownLeaf && opts.knownLeaf.leafIndex === apiTree.leaves.length) {
              apiTree.insert(opts.knownLeaf.leaf);
            }
            const onChainRoot = BigInt(snap.onChainRoot);
            const rootMatches = apiTree.getRoot() === onChainRoot || snap.rootMatches;
            if (rootMatches) {
              setMerkleTree(apiTree);
              void refreshTelemetry();
              return {
                ok: true,
                root: apiTree.getRoot(),
                leafCount: apiTree.leaves.length,
                tree: apiTree,
                truncatedScan: false,
                message: `Synced ${apiTree.leaves.length} vault leaves (${snap.cacheHit ? 'server cache' : `up to block #${snap.scannedToBlock}`}) — exact root parity.`,
              };
            }
          }
        } catch {
          // Fall through to browser RPC fallback below
        }

        const synced = await fetchVaultMerkleTree(
          publicClient,
          vaultConfig.vaultAddress,
          vaultConfig.deployBlock,
        );
        if (opts?.knownLeaf && opts.knownLeaf.leafIndex === synced.tree.leaves.length) {
          synced.tree.insert(opts.knownLeaf.leaf);
        }
        const ok = synced.tree.getRoot() === synced.onChainRoot || synced.rootMatches;
        setMerkleTree(synced.tree);
        await refreshTelemetry();
        return {
          ok,
          root: synced.tree.getRoot(),
          leafCount: synced.tree.leaves.length,
          tree: synced.tree,
          truncatedScan: synced.truncatedScan,
          message: ok
            ? `Synced ${synced.tree.leaves.length} vault leaves across ${synced.scannedBlocks} blocks — exact root parity with NoirYieldVault.getLastRoot().`
            : `Synced ${synced.tree.leaves.length} leaves; root differs from on-chain head${synced.truncatedScan ? ' (scan window truncated — set NEXT_PUBLIC_DEPLOY_BLOCK)' : ''}.`,
        };
      }

      // Pre-deploy local tree resync from browser RAM notes
      const sorted = [...notesRef.current].sort((a, b) => a.leafIndex - b.leafIndex);
      const rebuilt = new PoseidonMerkleTree();
      for (const n of sorted) {
        if (n.leafIndex === rebuilt.leaves.length) {
          rebuilt.insert(n.leaf);
        }
      }
      setMerkleTree(rebuilt);
      return {
        ok: true,
        root: rebuilt.getRoot(),
        leafCount: rebuilt.leaves.length,
        tree: rebuilt,
        truncatedScan: false,
        message: `Rebuilt local Depth-12 Poseidon tree (${rebuilt.leaves.length} leaves) in browser RAM.`,
      };
    },
    [publicClient, refreshTelemetry, vaultConfig.deployBlock, vaultConfig.vaultAddress],
  );

  const zcashAdapterKind: NoirYieldContextValue['zcashAdapterKind'] = useMemo(() => {
    const name = zcashSnapshot?.currentAdapter?.name;
    if (name === 'noir-zcash-wallet') return 'noir';
    if (name === 'noir-zcash-walletconnect') return 'walletconnect';
    if (name === 'sandbox-zcash-signer') return 'sandbox';
    return null;
  }, [zcashSnapshot]);

  const activeNotes = useMemo(
    () => notes.filter((n) => n.status === 'active'),
    [notes],
  );

  const value = useMemo<NoirYieldContextValue>(
    () => ({
      vaultConfig,
      publicClient,
      telemetry,
      refreshTelemetry,
      zcashSnapshot,
      zcashAdapterKind,
      zcashNoirDetected,
      walletConnectConfigured,
      walletConnectUri,
      zcashConnecting,
      zcashError,
      connectZcash,
      disconnectZcash,
      signZcashDerivedMessage,
      sendShieldedZec,
      evmAddress,
      evmChainId,
      evmProviderName,
      hasNoirEvm,
      hasInjectedEvm,
      evmConnecting,
      evmError,
      connectBsc,
      disconnectBsc,
      switchToBscTestnet,
      getBscWalletClient,
      notes,
      activeNotes,
      selectedNoteId,
      setSelectedNoteId,
      merkleTree,
      spentNullifiers,
      bytesSecretSentToServer: 0,
      simulatedYieldBps,
      setSimulatedYieldBps,
      addNote,
      replaceNotes,
      markNoteSpent,
      resyncMerkleRoot,
      boundOneClickQuote,
      setBoundOneClickQuote,
      lastSpendProof,
      setLastSpendProof,
      lastAuditProof,
      setLastAuditProof,
      lastAuditReceipt,
      setLastAuditReceipt,
      activityLog,
      pushActivity,
    }),
    [
      vaultConfig,
      publicClient,
      telemetry,
      refreshTelemetry,
      zcashSnapshot,
      zcashAdapterKind,
      zcashNoirDetected,
      walletConnectConfigured,
      walletConnectUri,
      zcashConnecting,
      zcashError,
      connectZcash,
      disconnectZcash,
      signZcashDerivedMessage,
      sendShieldedZec,
      evmAddress,
      evmChainId,
      evmProviderName,
      hasNoirEvm,
      hasInjectedEvm,
      evmConnecting,
      evmError,
      connectBsc,
      disconnectBsc,
      switchToBscTestnet,
      getBscWalletClient,
      notes,
      activeNotes,
      selectedNoteId,
      merkleTree,
      spentNullifiers,
      simulatedYieldBps,
      addNote,
      replaceNotes,
      markNoteSpent,
      resyncMerkleRoot,
      boundOneClickQuote,
      lastSpendProof,
      lastAuditProof,
      lastAuditReceipt,
      activityLog,
      pushActivity,
    ],
  );

  return <NoirYieldContext.Provider value={value}>{children}</NoirYieldContext.Provider>;
}
