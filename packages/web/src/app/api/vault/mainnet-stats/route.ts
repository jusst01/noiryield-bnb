import { NextResponse } from 'next/server';
import { createPublicClient, fallback, formatEther, http } from 'viem';
import { bsc } from 'viem/chains';
import {
  BSC_MAINNET_CHAIN_ID,
  BSC_MAINNET_RPC_FALLBACKS,
  NOIR_YIELD_ERC20_VAULT_ABI,
  VENUS_HUB_LENS_ABI,
  VENUS_MAINNET_HUB_LENS,
  getMainnetDualVaults,
  type MainnetVaultId,
} from '@/lib/vault-config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface VaultStatsWire {
  totalManaged: string;
  totalShares: string;
  sharePriceX: string;
  nextLeafIndex: number;
  residueWei: string;
}

interface HubLensWire {
  spotApyPct: number;
  maxDepositFormatted: string;
  groups: Array<{ address: `0x${string}`; capacityFormatted: string }>;
}

interface CachedPayload {
  fetchedAt: number;
  payload: {
    ok: true;
    chainId: number;
    fetchedAt: string;
    statsByVault: Partial<Record<MainnetVaultId, VaultStatsWire>>;
    hubLensByVault: Partial<Record<MainnetVaultId, HubLensWire>>;
  };
}

const CACHE_TTL_MS = 15_000;
let cached: CachedPayload | null = null;

function createServerMainnetClient() {
  return createPublicClient({
    chain: bsc,
    batch: { multicall: true },
    transport: fallback(
      BSC_MAINNET_RPC_FALLBACKS.map((url) => http(url, { retryCount: 2, timeout: 10_000 })),
    ),
  });
}

export async function GET(): Promise<Response> {
  const now = Date.now();
  if (cached && now - cached.fetchedAt < CACHE_TTL_MS) {
    return NextResponse.json(cached.payload, {
      headers: { 'cache-control': 'public, s-maxage=15, stale-while-revalidate=30' },
    });
  }

  const allVaults = getMainnetDualVaults();
  const client = createServerMainnetClient();

  const [vaultSettled, lensSettled] = await Promise.all([
    Promise.allSettled(
      allVaults.map(async (v) => {
        const [managedR, sharesR, priceR, nextIdxR, residueR] = await Promise.allSettled([
          client.readContract({
            address: v.vaultAddress,
            abi: NOIR_YIELD_ERC20_VAULT_ABI,
            functionName: 'totalManagedAssets',
          }),
          client.readContract({
            address: v.vaultAddress,
            abi: NOIR_YIELD_ERC20_VAULT_ABI,
            functionName: 'totalShares',
          }),
          client.readContract({
            address: v.vaultAddress,
            abi: NOIR_YIELD_ERC20_VAULT_ABI,
            functionName: 'sharePriceRay',
          }),
          client.readContract({
            address: v.vaultAddress,
            abi: NOIR_YIELD_ERC20_VAULT_ABI,
            functionName: 'nextLeafIndex',
          }),
          client.readContract({
            address: v.vaultAddress,
            abi: NOIR_YIELD_ERC20_VAULT_ABI,
            functionName: 'protocolResidue',
          }),
        ]);

        const managed = managedR.status === 'fulfilled' ? managedR.value : null;
        const shares = sharesR.status === 'fulfilled' ? sharesR.value : null;
        const priceRay = priceR.status === 'fulfilled' ? priceR.value : null;
        const nextIdx = nextIdxR.status === 'fulfilled' ? nextIdxR.value : null;
        const residue = residueR.status === 'fulfilled' ? residueR.value : null;

        if (managed === null && shares === null && priceRay === null && nextIdx === null) {
          return null;
        }

        return [
          v.id,
          {
            totalManaged: managed !== null ? Number(formatEther(managed)).toFixed(4) : '0.0000',
            totalShares: shares !== null ? shares.toString() : '0',
            sharePriceX: priceRay !== null ? (Number(priceRay) / 1e27).toFixed(6) : '1.000000',
            nextLeafIndex: nextIdx !== null ? Number(nextIdx) : 0,
            residueWei: residue !== null ? residue.toString() : '0',
          } satisfies VaultStatsWire,
        ] as const;
      }),
    ),
    Promise.allSettled(
      allVaults
        .filter((v) => v.riskTier === 'Auto-Routed')
        .map(async (hv) => {
          const [apyBps, maxDep, breakdown] = await Promise.all([
            client.readContract({
              address: VENUS_MAINNET_HUB_LENS,
              abi: VENUS_HUB_LENS_ABI,
              functionName: 'spotAPYBps',
              args: [hv.yieldToken],
            }),
            client.readContract({
              address: VENUS_MAINNET_HUB_LENS,
              abi: VENUS_HUB_LENS_ABI,
              functionName: 'maxDeposit',
              args: [hv.yieldToken],
            }),
            client.readContract({
              address: VENUS_MAINNET_HUB_LENS,
              abi: VENUS_HUB_LENS_ABI,
              functionName: 'depositCapacityBreakdown',
              args: [hv.yieldToken],
            }),
          ]);
          const [yieldGroups, capacities] = breakdown;
          return [
            hv.id,
            {
              spotApyPct: Number(apyBps) / 100,
              maxDepositFormatted: Number(formatEther(maxDep)).toLocaleString('en-US', {
                maximumFractionDigits: 0,
              }),
              groups: yieldGroups.map((address, idx) => ({
                address,
                capacityFormatted: Number(formatEther(capacities[idx] ?? 0n)).toLocaleString(
                  'en-US',
                  { maximumFractionDigits: 0 },
                ),
              })),
            } satisfies HubLensWire,
          ] as const;
        }),
    ),
  ]);

  const statsByVault: Partial<Record<MainnetVaultId, VaultStatsWire>> = {};
  for (const r of vaultSettled) {
    if (r.status === 'fulfilled' && r.value) {
      statsByVault[r.value[0]] = r.value[1];
    }
  }

  const hubLensByVault: Partial<Record<MainnetVaultId, HubLensWire>> = {};
  for (const r of lensSettled) {
    if (r.status === 'fulfilled') {
      hubLensByVault[r.value[0]] = r.value[1];
    }
  }

  const payload = {
    ok: true as const,
    chainId: BSC_MAINNET_CHAIN_ID,
    fetchedAt: new Date(now).toISOString(),
    statsByVault,
    hubLensByVault,
  };

  if (Object.keys(statsByVault).length > 0) {
    cached = { fetchedAt: now, payload };
  }

  return NextResponse.json(payload, {
    headers: { 'cache-control': 'public, s-maxage=15, stale-while-revalidate=30' },
  });
}
