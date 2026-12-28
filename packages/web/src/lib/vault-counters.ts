import {
  createPublicClient,
  decodeEventLog,
  fallback,
  http,
  type PublicClient,
} from 'viem';
import { bscTestnet } from 'viem/chains';
import {
  BSC_TESTNET_RPC_FALLBACKS,
  NOIR_YIELD_VAULT_ABI,
  getVaultConfig,
} from './vault-config';

// Live counters for /proof, derived only from Chain 97 vault events.
// Nothing here is estimated: every number is a count or sum over
// PrivateYieldDeposit / PrivateYieldExit logs emitted by the vault
// itself, plus nextLeafIndex read live from the contract.

export interface VaultExitRecord {
  hasChangeNote: boolean;
  assetsOut: bigint;
  relayerFee: bigint;
}

export interface VaultCounters {
  vaultAddress: string;
  chainId: 97;
  /** Notes ever inserted into the Merkle tree (live nextLeafIndex). */
  notesInserted: number;
  depositEvents: number;
  exitEvents: number;
  /** Exits that left a change note behind = partial harvests. */
  partialHarvests: number;
  fullExits: number;
  totalAssetsOutWei: string;
  totalRelayerFeeWei: string;
  scannedFromBlock: number;
  scannedToBlock: number;
  source: string;
  fetchedAt: string;
}

export function aggregateExits(exits: readonly VaultExitRecord[]): {
  exitEvents: number;
  partialHarvests: number;
  fullExits: number;
  totalAssetsOutWei: bigint;
  totalRelayerFeeWei: bigint;
} {
  let partialHarvests = 0;
  let totalAssetsOutWei = 0n;
  let totalRelayerFeeWei = 0n;
  for (const e of exits) {
    if (e.hasChangeNote) partialHarvests += 1;
    totalAssetsOutWei += e.assetsOut;
    totalRelayerFeeWei += e.relayerFee;
  }
  return {
    exitEvents: exits.length,
    partialHarvests,
    fullExits: exits.length - partialHarvests,
    totalAssetsOutWei,
    totalRelayerFeeWei,
  };
}

const CHUNK_SIZE = 9_000; // below publicnode's 10,000-block eth_getLogs cap
const CONCURRENCY = 4;
const CACHE_TTL_MS = 120_000;

let cache: { at: number; value: VaultCounters } | null = null;
let defaultClient: PublicClient | null = null;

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

export function resetVaultCountersCache(): void {
  cache = null;
}

export async function getVaultCounters(opts?: {
  client?: PublicClient;
  now?: number;
}): Promise<VaultCounters> {
  const now = opts?.now ?? Date.now();
  if (cache && now - cache.at < CACHE_TTL_MS) return cache.value;

  const cfg = getVaultConfig();
  const vaultAddress = cfg.vaultAddress as `0x${string}` | null;
  if (!vaultAddress) throw new Error('NoirYieldVault address is not configured.');
  const fromBlock = cfg.deployBlock ?? 150_581_419;
  const client = opts?.client ?? getDefaultClient();

  const [latestBlock, nextLeafIndexRaw] = await Promise.all([
    client.getBlockNumber(),
    client.readContract({
      address: vaultAddress,
      abi: NOIR_YIELD_VAULT_ABI,
      functionName: 'nextLeafIndex',
    }),
  ]);
  const toBlock = Number(latestBlock);

  const ranges: Array<[number, number]> = [];
  for (let from = fromBlock; from <= toBlock; from += CHUNK_SIZE) {
    ranges.push([from, Math.min(from + CHUNK_SIZE - 1, toBlock)]);
  }

  let depositEvents = 0;
  const exits: VaultExitRecord[] = [];

  const fetchChunk = async (from: number, to: number): Promise<void> => {
    try {
      const logs = await client.getLogs({
        address: vaultAddress,
        fromBlock: BigInt(from),
        toBlock: BigInt(to),
      });
      for (const log of logs) {
        try {
          const decoded = decodeEventLog({
            abi: NOIR_YIELD_VAULT_ABI,
            data: log.data,
            topics: log.topics,
          });
          if (decoded.eventName === 'PrivateYieldDeposit') {
            depositEvents += 1;
          } else if (decoded.eventName === 'PrivateYieldExit') {
            exits.push({
              hasChangeNote: decoded.args.hasChangeNote,
              assetsOut: decoded.args.assetsOut,
              relayerFee: decoded.args.relayerFee,
            });
          }
        } catch {
          // unrelated vault event
        }
      }
    } catch (err) {
      if (from < to) {
        const mid = Math.floor((from + to) / 2);
        await fetchChunk(from, mid);
        await fetchChunk(mid + 1, to);
        return;
      }
      throw err;
    }
  };

  let cursor = 0;
  const worker = async () => {
    while (cursor < ranges.length) {
      const item = ranges[cursor++];
      if (!item) break;
      await fetchChunk(item[0], item[1]);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, ranges.length) }, () => worker()),
  );

  const agg = aggregateExits(exits);
  const value: VaultCounters = {
    vaultAddress,
    chainId: 97,
    notesInserted: Number(nextLeafIndexRaw),
    depositEvents,
    exitEvents: agg.exitEvents,
    partialHarvests: agg.partialHarvests,
    fullExits: agg.fullExits,
    totalAssetsOutWei: agg.totalAssetsOutWei.toString(),
    totalRelayerFeeWei: agg.totalRelayerFeeWei.toString(),
    scannedFromBlock: fromBlock,
    scannedToBlock: toBlock,
    source:
      'Chain 97 vault events (PrivateYieldDeposit / PrivateYieldExit) + live nextLeafIndex, scanned server-side, cached 120s',
    fetchedAt: new Date(now).toISOString(),
  };
  cache = { at: now, value };
  return value;
}
