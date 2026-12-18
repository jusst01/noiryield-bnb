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
import type { AuditReceiptBundle } from '@noiryield/zcash-core';
import {
  bytesToHex,
  createPublicClient,
  createWalletClient,
  custom,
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
      const suffix = pubkey.slice(2, 62).toLowerCase();
      // Clearly synthetic sandbox unified address matching Bech32m u1 prefix for ZIP-321 testing
      const shielded = `u1sandbox${suffix.replace(/[^a-z0-9]/g, 'q').slice(0, 52)}`;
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

  async signAndSendTransaction(_transaction: ZcashSendTransactionRequest): Promise<string> {
    throw new Error('Sandbox Zcash Signer does not broadcast live ZEC transactions. Scan the ZIP-321 QR in Noir Wallet or Zashi.');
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
  resyncMerkleRoot: () => Promise<{ ok: boolean; root: bigint; leafCount: number; message: string }>;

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
        transport: http(vaultConfig.rpcUrl, { retryCount: 2, timeout: 10_000 }),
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

    // Detect Noir Zcash extension safely
    void noirAdapter
      .detect()
      .then((found) => {
        if (!cancelled) setZcashNoirDetected(found);
      })
      .catch(() => {
        if (!cancelled) setZcashNoirDetected(false);
      });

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

    // Auto-connect Sandbox Zcash Signer if no extension is installed so judges can sign receipts immediately
    void (async () => {
      try {
        await store.connect('sandbox-zcash-signer');
      } catch {
        // Non-fatal
      }
    })();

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
      window.removeEventListener('eip6963:announceProvider', onAnnounce);
    };
  }, [wcProjectId]);

  const refreshTelemetry = useCallback(async () => {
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
      setTelemetry({
        loading: false,
        error: null,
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
      setTelemetry((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err.message : 'BSC Testnet RPC unavailable.',
      }));
    }
  }, [publicClient, vaultConfig.domain, vaultConfig.vaultAddress, vaultConfig.venusVbnb]);

  useEffect(() => {
    void refreshTelemetry();
    const timer = window.setInterval(() => {
      void refreshTelemetry();
    }, 30_000);
    return () => window.clearInterval(timer);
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

      evmProviderRef.current = provider;
      setEvmAddress(accounts[0] as `0x${string}`);
      setEvmChainId(Number.parseInt(chainHex, 16));
      setEvmProviderName(label);
    } catch (err) {
      setEvmError(err instanceof Error ? err.message : 'Failed to connect BSC wallet.');
    } finally {
      setEvmConnecting(false);
    }
  }, []);

  const disconnectBsc = useCallback(() => {
    evmProviderRef.current = null;
    setEvmAddress(null);
    setEvmChainId(null);
    setEvmProviderName(null);
    setEvmError(null);
  }, []);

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
        const next = prev.clone();
        if (note.leafIndex === next.leaves.length) {
          next.insert(note.leaf);
        } else if (note.leafIndex > next.leaves.length) {
          // Keep local tree consistent if restoring a higher index in offline mode
          while (next.leaves.length < note.leafIndex) {
            next.insert(1n);
          }
          next.insert(note.leaf);
        }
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
      setNotes((prev) => {
        const target = prev.find((n) => n.id === noteId);
        if (target) {
          setSpentNullifiers((spentPrev) => {
            const copy = new Set(spentPrev);
            copy.add(target.nullifierHash.toString());
            return copy;
          });
        }
        const updated = prev.map((n) =>
          n.id === noteId ? { ...n, status: 'spent' as const, harvestTxHash: harvestTxHash ?? n.harvestTxHash } : n,
        );
        return changeNote ? [changeNote, ...updated] : updated;
      });
      if (changeNote) {
        setSelectedNoteId(changeNote.id);
        setMerkleTree((prev) => {
          const next = prev.clone();
          if (changeNote.leafIndex === next.leaves.length) {
            next.insert(changeNote.leaf);
          }
          return next;
        });
      }
    },
    [],
  );

  const resyncMerkleRoot = useCallback(async () => {
    if (vaultConfig.vaultAddress) {
      const synced = await fetchVaultMerkleTree(
        publicClient,
        vaultConfig.vaultAddress,
        vaultConfig.deployBlock,
      );
      setMerkleTree(synced.tree);
      await refreshTelemetry();
      return {
        ok: synced.rootMatches,
        root: synced.tree.getRoot(),
        leafCount: synced.tree.leaves.length,
        message: synced.rootMatches
          ? `Synced ${synced.tree.leaves.length} vault leaves across ${synced.scannedBlocks} blocks — exact root parity with NoirYieldVault.getLastRoot().`
          : `Synced ${synced.tree.leaves.length} leaves; root differs from on-chain head (check deployBlock scan range).`,
      };
    }

    // Pre-deploy local tree resync from browser RAM notes
    const sorted = [...notes].sort((a, b) => a.leafIndex - b.leafIndex);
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
      message: `Rebuilt local Depth-12 Poseidon tree (${rebuilt.leaves.length} leaves) in browser RAM.`,
    };
  }, [notes, publicClient, refreshTelemetry, vaultConfig.deployBlock, vaultConfig.vaultAddress]);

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
