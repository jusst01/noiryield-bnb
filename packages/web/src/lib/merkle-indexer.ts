import {
  createPublicClient,
  decodeEventLog,
  fallback,
  http,
  type PublicClient,
} from 'viem';
import { bsc, bscTestnet } from 'viem/chains';
import {
  BSC_MAINNET_RPC_FALLBACKS,
  BSC_TESTNET_RPC_FALLBACKS,
  NOIR_YIELD_ERC20_VAULT_ABI,
  NOIR_YIELD_VAULT_ABI,
  getMainnetVaultById,
  getVaultConfig,
  type MainnetVaultId,
} from './vault-config';
import { poseidon2 } from 'poseidon-lite';

const TREE_DEPTH = 12;
const POSEIDON_ZEROS: readonly bigint[] = (() => {
  const zeros: bigint[] = [0n];
  for (let i = 1; i < TREE_DEPTH; i += 1) {
    const prev = zeros[i - 1]!;
    zeros.push(poseidon2([prev, prev]));
  }
  return zeros;
})();

export const V32_LOCKED_VAULT_ADDRESS =
  '0xe2b691930a35b048123bd388e26ced1341738f8d';

// Immutable historical leaves 0..5 confirmed live on BSC Testnet Chain 97 (blocks 150581519..151068587).
// Reconstructed root is ALWAYS verified against live on-chain vault.getLastRoot().
export const V32_SEED_LAST_BLOCK = 151_068_587;
export const V32_SEED_LEAVES: readonly bigint[] = [
  BigInt('18694858188565102475196803296666994111421234885526545766483790096059172676660'),
  BigInt('8759858178124894188343218278769737812131652405774155255167533848146056868807'),
  BigInt('9194561172287379372533523913993105341714823247655084672704779733335103189237'),
  BigInt('13177076693939416693735606284966909512976988936072176302777886544792979040789'),
  BigInt('10137347850601982721580465161177887835631362374096431085321403957222254681319'),
  BigInt('14419474007206899686245422616491852716611934570245356150825969686511821183023'),
];

export interface PublicDepositRecord {
  leafIndex: number;
  leaf: string;
  preCommitment: string;
  issuanceId: string;
  assets: string;
  shares: string;
  txHash?: string;
}

interface MerkleCacheEntry {
  vaultAddress: string;
  leaves: bigint[];
  deposits?: Map<number, PublicDepositRecord>;
  lastScannedBlock: number;
}

export interface VaultMerkleSnapshot {
  vaultAddress: string;
  leaves: string[];
  deposits?: PublicDepositRecord[];
  onChainRoot: string;
  computedRoot: string;
  rootMatches: boolean;
  nextLeafIndex: number;
  scannedToBlock: number;
  cacheHit: boolean;
  rpcCallsUsed: number;
}

const CHUNK_SIZE = 9_000; // Strictly below publicnode's 10,000-block eth_getLogs cap
const CONCURRENCY = 3;

let cache: MerkleCacheEntry | null = null;
let defaultClient: PublicClient | null = null;
const mainnetCache = new Map<string, MerkleCacheEntry>();
let defaultMainnetClient: PublicClient | null = null;

// Immutable historical leaf 0 confirmed live on BSC Mainnet Chain 56 (vhUSDC Hub, block 142495498).
// Reconstructed root is ALWAYS verified live against on-chain vault.getLastRoot().
export const VHUSDC_HUB_ADDRESS = '0x7812180f8831f0b986bb773198134dba274dec2e';
export const VHUSDC_SEED_LAST_BLOCK = 142_495_498;
export const VHUSDC_SEED_LEAVES: readonly bigint[] = [
  BigInt('653365943854532229554954724546393367532241247539681718770021675446183031265'),
];
export const VHUSDC_SEED_DEPOSITS: readonly PublicDepositRecord[] = [
  {
    leafIndex: 0,
    leaf: '653365943854532229554954724546393367532241247539681718770021675446183031265',
    preCommitment: '20418419408037602683304049187612942948126323145377112468966356544484847007709',
    issuanceId: '17976912320788815839942746317713993890170132888783158690605428387976897378976',
    assets: '7934414737515953953',
    shares: '7934414737515953597000',
    txHash: '0x8af4378e0804d339a1fc2815f13fd171030467e55b519830a2256f2102853929',
  },
];

function getDefaultMainnetClient(): PublicClient {
  if (!defaultMainnetClient) {
    // Only publicnode supports wide eth_getLogs on BSC Mainnet; binance dataseed rejects even 1-block getLogs.
    defaultMainnetClient = createPublicClient({
      chain: bsc,
      transport: http(BSC_MAINNET_RPC_FALLBACKS[0], {
        retryCount: 2,
        retryDelay: 400,
        timeout: 12_000,
      }),
    }) as PublicClient;
  }
  return defaultMainnetClient;
}

export async function getMainnetVaultMerkleSnapshot(
  vaultId: MainnetVaultId,
  opts?: {
    client?: PublicClient;
    minLeafCount?: number;
    hintBlock?: number;
  },
): Promise<VaultMerkleSnapshot> {
  const entry = getMainnetVaultById(vaultId);
  if (!entry) {
    throw new Error(`Unknown mainnet vaultId: ${vaultId}`);
  }
  const client = opts?.client ?? getDefaultMainnetClient();
  const vaultAddress = entry.vaultAddress;
  const key = vaultAddress.toLowerCase();
  const minLeafCount = opts?.minLeafCount ?? 0;

  let vaultEntry = mainnetCache.get(key);
  if (!vaultEntry) {
    if (key === VHUSDC_HUB_ADDRESS) {
      vaultEntry = {
        vaultAddress: key,
        leaves: [...VHUSDC_SEED_LEAVES],
        deposits: new Map(VHUSDC_SEED_DEPOSITS.map((d) => [d.leafIndex, d])),
        lastScannedBlock: VHUSDC_SEED_LAST_BLOCK,
      };
    } else {
      vaultEntry = {
        vaultAddress: key,
        leaves: [],
        deposits: new Map(),
        lastScannedBlock: entry.deployBlock > 0 ? entry.deployBlock - 1 : 0,
      };
    }
    mainnetCache.set(key, vaultEntry);
  } else if (!vaultEntry.deposits) {
    vaultEntry.deposits = new Map(
      key === VHUSDC_HUB_ADDRESS
        ? VHUSDC_SEED_DEPOSITS.map((d) => [d.leafIndex, d])
        : [],
    );
  }

  let rpcCallsUsed = 0;
  const [onChainRoot, nextLeafIdxRaw, latestBlock] = await Promise.all([
    client.readContract({
      address: vaultAddress,
      abi: NOIR_YIELD_ERC20_VAULT_ABI,
      functionName: 'getLastRoot',
    }),
    client.readContract({
      address: vaultAddress,
      abi: NOIR_YIELD_ERC20_VAULT_ABI,
      functionName: 'nextLeafIndex',
    }),
    client.getBlockNumber(),
  ]);
  rpcCallsUsed += 3;

  const onChainNextLeafIndex = Number(nextLeafIdxRaw);
  let computedRoot = computeRootFromLeaves(vaultEntry.leaves);

  if (
    vaultEntry.leaves.length >= onChainNextLeafIndex &&
    vaultEntry.leaves.length >= minLeafCount &&
    computedRoot === onChainRoot
  ) {
    return {
      vaultAddress,
      leaves: vaultEntry.leaves.map((l) => l.toString()),
      deposits: Array.from(vaultEntry.deposits?.values() ?? []).sort(
        (a, b) => a.leafIndex - b.leafIndex,
      ),
      onChainRoot: onChainRoot.toString(),
      computedRoot: computedRoot.toString(),
      rootMatches: true,
      nextLeafIndex: onChainNextLeafIndex,
      scannedToBlock: Number(vaultEntry.lastScannedBlock),
      cacheHit: true,
      rpcCallsUsed,
    };
  }

  const latestBlockNum = Number(latestBlock);
  const targetBlock =
    opts?.hintBlock && opts.hintBlock > latestBlockNum ? opts.hintBlock : latestBlockNum;
  const scanFrom = vaultEntry.lastScannedBlock + 1;

  if (scanFrom <= targetBlock && onChainNextLeafIndex > 0) {
    const MAINNET_CHUNK_SIZE = 9_000; // Fits publicnode's 10,000-block eth_getLogs cap
    const MAINNET_CONCURRENCY = 1; // Sequential to prevent publicnode burst 429s
    const collected = new Map<number, bigint>();
    vaultEntry.leaves.forEach((leaf, idx) => collected.set(idx, leaf));

    const fetchChunkWithSplit = async (from: number, to: number): Promise<void> => {
      rpcCallsUsed += 1;
      try {
        const logs = await client.getLogs({
          address: vaultAddress,
          fromBlock: BigInt(from),
          toBlock: BigInt(to),
        });
        for (const log of logs) {
          try {
            const decoded = decodeEventLog({
              abi: NOIR_YIELD_ERC20_VAULT_ABI,
              data: log.data,
              topics: log.topics,
            });
            if (decoded.eventName === 'PrivateYieldDeposit') {
              const leafIndexNum = Number(decoded.args.leafIndex);
              collected.set(leafIndexNum, decoded.args.leaf);
              vaultEntry.deposits!.set(leafIndexNum, {
                leafIndex: leafIndexNum,
                leaf: decoded.args.leaf.toString(),
                preCommitment: decoded.args.preCommitment.toString(),
                issuanceId: decoded.args.issuanceId.toString(),
                assets: decoded.args.assets.toString(),
                shares: decoded.args.shares.toString(),
                txHash: log.transactionHash ?? undefined,
              });
            } else if (
              decoded.eventName === 'PrivateYieldExit' &&
              decoded.args.hasChangeNote
            ) {
              collected.set(Number(decoded.args.changeLeafIndex), decoded.args.newCommitment);
            }
          } catch {
            // Skip unrelated events
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        if (from < to && (msg.includes('limit') || msg.includes('exceed'))) {
          const mid = Math.floor((from + to) / 2);
          await fetchChunkWithSplit(mid + 1, to);
          await fetchChunkWithSplit(from, mid);
          return;
        }
        throw err;
      }
    };

    const ranges: Array<{ from: number; to: number }> = [];
    for (let to = targetBlock; to >= scanFrom; to -= MAINNET_CHUNK_SIZE) {
      ranges.push({ from: Math.max(scanFrom, to - MAINNET_CHUNK_SIZE + 1), to });
    }

    const tryMergeAndMatch = (): { merged: bigint[]; matched: boolean } => {
      const merged: bigint[] = [];
      for (let i = 0; i < onChainNextLeafIndex; i += 1) {
        const val = collected.get(i);
        if (val === undefined) return { merged, matched: false };
        merged.push(val);
      }
      return { merged, matched: computeRootFromLeaves(merged) === onChainRoot };
    };

    let matched = false;
    let merged: bigint[] = [];
    for (let i = 0; i < ranges.length; i += MAINNET_CONCURRENCY) {
      const batch = ranges.slice(i, i + MAINNET_CONCURRENCY);
      await Promise.all(batch.map((r) => fetchChunkWithSplit(r.from, r.to)));
      const check = tryMergeAndMatch();
      merged = check.merged;
      if (check.matched) {
        matched = true;
        break;
      }
    }

    vaultEntry.leaves = merged;
    if (matched) {
      vaultEntry.lastScannedBlock = targetBlock;
    }
    computedRoot = computeRootFromLeaves(vaultEntry.leaves);
  } else if (onChainNextLeafIndex === 0) {
    vaultEntry.lastScannedBlock = targetBlock;
  }

  return {
    vaultAddress,
    leaves: vaultEntry.leaves.map((l) => l.toString()),
    deposits: Array.from(vaultEntry.deposits?.values() ?? []).sort(
      (a, b) => a.leafIndex - b.leafIndex,
    ),
    onChainRoot: onChainRoot.toString(),
    computedRoot: computedRoot.toString(),
    rootMatches: computedRoot === onChainRoot,
    nextLeafIndex: onChainNextLeafIndex,
    scannedToBlock: Number(vaultEntry.lastScannedBlock),
    cacheHit: false,
    rpcCallsUsed,
  };
}

function getDefaultClient(): PublicClient {
  if (!defaultClient) {
    const cfg = getVaultConfig();
    const urls = [
      cfg.rpcUrl,
      ...BSC_TESTNET_RPC_FALLBACKS.filter((u) => u !== cfg.rpcUrl),
    ];
    defaultClient = createPublicClient({
      chain: bscTestnet,
      transport: fallback(
        urls.map((url) => http(url, { retryCount: 1, timeout: 10_000 })),
      ),
    }) as PublicClient;
  }
  return defaultClient;
}

function initCache(vaultAddress: string, deployBlock: number | null | undefined): MerkleCacheEntry {
  if (vaultAddress.toLowerCase() === V32_LOCKED_VAULT_ADDRESS) {
    return {
      vaultAddress: vaultAddress.toLowerCase(),
      leaves: [...V32_SEED_LEAVES],
      lastScannedBlock: V32_SEED_LAST_BLOCK,
    };
  }
  const start = deployBlock && deployBlock > 0 ? deployBlock - 1 : 0;
  return {
    vaultAddress: vaultAddress.toLowerCase(),
    leaves: [],
    lastScannedBlock: start,
  };
}

function computeRootFromLeaves(leaves: readonly bigint[]): bigint {
  if (leaves.length === 0) {
    const topZero = POSEIDON_ZEROS[TREE_DEPTH - 1]!;
    return poseidon2([topZero, topZero]);
  }
  let level: bigint[] = [...leaves];
  for (let d = 0; d < TREE_DEPTH; d += 1) {
    const zero = POSEIDON_ZEROS[d]!;
    const next: bigint[] = [];
    for (let i = 0; i < level.length; i += 2) {
      next.push(poseidon2([level[i]!, level[i + 1] ?? zero]));
    }
    level = next;
  }
  return level[0]!;
}

export function resetMerkleIndexerCache(): void {
  cache = null;
}

export async function getVaultMerkleSnapshot(opts?: {
  minLeafCount?: number;
  hintBlock?: number;
  vaultAddress?: `0x${string}`;
  deployBlock?: number | null;
  client?: PublicClient;
}): Promise<VaultMerkleSnapshot> {
  const cfg = getVaultConfig();
  const vaultAddress = (opts?.vaultAddress ?? cfg.vaultAddress) as `0x${string}` | null;
  if (!vaultAddress) {
    throw new Error('NoirYieldVault address is not configured.');
  }

  const client = opts?.client ?? getDefaultClient();
  const lower = vaultAddress.toLowerCase();
  if (!cache || cache.vaultAddress !== lower) {
    cache = initCache(lower, opts?.deployBlock ?? cfg.deployBlock);
  }

  const [latestBlock, onChainNextLeafIdxRaw, onChainRootRaw] = await Promise.all([
    client.getBlockNumber(),
    client.readContract({
      address: vaultAddress,
      abi: NOIR_YIELD_VAULT_ABI,
      functionName: 'nextLeafIndex',
    }),
    client.readContract({
      address: vaultAddress,
      abi: NOIR_YIELD_VAULT_ABI,
      functionName: 'getLastRoot',
    }),
  ]);

  const onChainNextLeafIndex = Number(onChainNextLeafIdxRaw);
  const onChainRoot = onChainRootRaw as bigint;
  const minLeafCount = opts?.minLeafCount ?? 0;

  let rpcCallsUsed = 3;
  let computedRoot = computeRootFromLeaves(cache.leaves);

  if (
    cache.leaves.length >= onChainNextLeafIndex &&
    cache.leaves.length >= minLeafCount &&
    computedRoot === onChainRoot
  ) {
    return {
      vaultAddress,
      leaves: cache.leaves.map((l) => l.toString()),
      onChainRoot: onChainRoot.toString(),
      computedRoot: computedRoot.toString(),
      rootMatches: true,
      nextLeafIndex: onChainNextLeafIndex,
      scannedToBlock: Number(cache.lastScannedBlock),
      cacheHit: true,
      rpcCallsUsed,
    };
  }

  // Scan forward from lastScannedBlock + 1 in 9,000-block chunks using ONE combined getLogs call per chunk.
  const latestBlockNum = Number(latestBlock);
  const targetBlock =
    opts?.hintBlock && opts.hintBlock > latestBlockNum
      ? opts.hintBlock
      : latestBlockNum;
  const scanFrom = cache.lastScannedBlock + 1;

  if (scanFrom <= targetBlock) {
    const ranges: Array<[number, number]> = [];
    for (let from = scanFrom; from <= targetBlock; from += CHUNK_SIZE) {
      const to = from + CHUNK_SIZE - 1 > targetBlock ? targetBlock : from + CHUNK_SIZE - 1;
      ranges.push([from, to]);
    }

    const fetchChunkWithSplit = async (
      from: number,
      to: number,
      attempt = 0,
    ): Promise<Array<{ idx: number; leaf: bigint }>> => {
      rpcCallsUsed += 1;
      try {
        const logs = await client.getLogs({
          address: vaultAddress,
          fromBlock: BigInt(from),
          toBlock: BigInt(to),
        });
        const found: Array<{ idx: number; leaf: bigint }> = [];
        for (const log of logs) {
          try {
            const decoded = decodeEventLog({
              abi: NOIR_YIELD_VAULT_ABI,
              data: log.data,
              topics: log.topics,
            });
            if (decoded.eventName === 'PrivateYieldDeposit') {
              found.push({
                idx: Number(decoded.args.leafIndex),
                leaf: decoded.args.leaf,
              });
            } else if (
              decoded.eventName === 'PrivateYieldExit' &&
              decoded.args.hasChangeNote
            ) {
              found.push({
                idx: Number(decoded.args.changeLeafIndex),
                leaf: decoded.args.newCommitment,
              });
            }
          } catch {
            // Skip unrelated events (yield donations, atomic lock events, etc.)
          }
        }
        return found;
      } catch (err) {
        if (from < to) {
          const mid = Math.floor((from + to) / 2);
          const [left, right] = await Promise.all([
            fetchChunkWithSplit(from, mid, attempt),
            fetchChunkWithSplit(mid + 1, to, attempt),
          ]);
          return [...left, ...right];
        }
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 300 * 2 ** attempt));
          return fetchChunkWithSplit(from, to, attempt + 1);
        }
        throw err;
      }
    };

    const collected = new Map<number, bigint>();
    cache.leaves.forEach((leaf, idx) => collected.set(idx, leaf));

    let cursor = 0;
    const worker = async () => {
      while (cursor < ranges.length) {
        const item = ranges[cursor++];
        if (!item) break;
        const found = await fetchChunkWithSplit(item[0], item[1]);
        for (const entry of found) {
          collected.set(entry.idx, entry.leaf);
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, ranges.length) }, () => worker()),
    );

    const maxIdx = Math.max(
      collected.size > 0 ? Math.max(...collected.keys()) : -1,
      onChainNextLeafIndex - 1,
    );
    const merged: bigint[] = [];
    for (let i = 0; i <= maxIdx; i += 1) {
      const val = collected.get(i);
      if (val === undefined) break; // keep contiguous prefix only
      merged.push(val);
    }

    cache.leaves = merged;
    if (merged.length >= onChainNextLeafIndex && computeRootFromLeaves(merged) === onChainRoot) {
      cache.lastScannedBlock = targetBlock;
    }
    computedRoot = computeRootFromLeaves(cache.leaves);
  }

  return {
    vaultAddress,
    leaves: cache.leaves.map((l) => l.toString()),
    onChainRoot: onChainRoot.toString(),
    computedRoot: computedRoot.toString(),
    rootMatches: computedRoot === onChainRoot,
    nextLeafIndex: onChainNextLeafIndex,
    scannedToBlock: Number(cache.lastScannedBlock),
    cacheHit: false,
    rpcCallsUsed,
  };
}
