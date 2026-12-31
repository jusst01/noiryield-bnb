import { NextResponse } from 'next/server';
import { BN254_R } from '@noiryield/zcash-core';
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  fallback,
  formatEther,
  http,
  zeroAddress,
  type PublicClient,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bsc } from 'viem/chains';
import { FixedWindowRateLimiter } from './relay-queue';
import {
  BSC_MAINNET_CHAIN_ID,
  BSC_MAINNET_RPC_FALLBACKS,
  BSC_MAINNET_USDC_ADDRESS,
  BSC_MAINNET_USDT_ADDRESS,
  ERC20_MINIMAL_ABI,
  MAINNET_RELAYER_FEE_BPS,
  MAX_RELAYER_FEE_BPS,
  NOIR_YIELD_ERC20_VAULT_ABI,
  NOIR_YIELD_ZAP_FACTORY_ABI,
  getMainnetDualVaults,
  getMainnetVaultById,
  type MainnetVaultId,
} from './vault-config';

const HEX_BYTES32_RE = /^0x[0-9a-fA-F]{64}$/;

const FORBIDDEN_SECRET_KEYS = new Set([
  'spendsecret',
  'notesalt',
  'pathelements',
  'pathindices',
  'privatekey',
]);

const UINT_STR_RE = /^\d+$/;
const HEX_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const PRIVATE_KEY_RE = /^0x[0-9a-fA-F]{64}$/;

export interface ZapParamsWire {
  vault: `0x${string}`;
  asset: `0x${string}`;
  preCommitment: string;
  refundRecipient: `0x${string}`;
  minAmount: string;
  minShares: string;
  deadline: string;
}

export interface MainnetZapExecutor {
  predict(params: {
    vault: `0x${string}`;
    asset: `0x${string}`;
    preCommitment: bigint;
    refundRecipient: `0x${string}`;
    minAmount: bigint;
    minShares: bigint | null;
    deadline: bigint;
  }): Promise<{
    boxAddress: `0x${string}`;
    minShares: bigint;
    usdcBalanceWei: bigint;
    isDeployed: boolean;
  }>;
  status(
    boxAddress: `0x${string}`,
    asset?: `0x${string}`,
  ): Promise<{
    boxAddress: `0x${string}`;
    usdcBalanceWei: bigint;
    isDeployed: boolean;
  }>;
  sweep(params: {
    vault: `0x${string}`;
    asset: `0x${string}`;
    preCommitment: bigint;
    refundRecipient: `0x${string}`;
    minAmount: bigint;
    minShares: bigint;
    deadline: bigint;
  }): Promise<{
    txHash: `0x${string}`;
    boxAddress: `0x${string}`;
    leaf: string | null;
    leafIndex: number | null;
    shares: string | null;
    depositedAmount: string | null;
    issuanceId?: string | null;
  }>;
  previewRedeem?(params: {
    vault: `0x${string}`;
    shares: bigint;
  }): Promise<{ assetsWei: bigint }>;
  relayWithdraw?(params: {
    vault: `0x${string}`;
    a: [bigint, bigint];
    b: [[bigint, bigint], [bigint, bigint]];
    c: [bigint, bigint];
    root: bigint;
    nullifierHash: bigint;
    withdrawnShares: bigint;
    newCommitment: bigint;
    ext: {
      recipient: `0x${string}`;
      relayer: `0x${string}`;
      relayerFeeBps: bigint;
      exitMode: number;
      zecMemoHash: `0x${string}`;
    };
  }): Promise<{
    txHash: `0x${string}`;
    assetsOut?: string | null;
    relayerFee?: string | null;
    hasChangeNote?: boolean;
    changeLeafIndex?: number | null;
  }>;
}

export interface MainnetZapDeps {
  getKeeperKey?: () => `0x${string}` | null;
  getKeeperAddress?: () => `0x${string}` | null;
  executor?: MainnetZapExecutor | null;
  now?: () => number;
}

const defaultRateLimiter = new FixedWindowRateLimiter(20, 10 * 60 * 1000);
let customDeps: MainnetZapDeps = {};
let defaultClient: PublicClient | null = null;

export function setMainnetZapDeps(deps: MainnetZapDeps): void {
  customDeps = { ...customDeps, ...deps };
}

export function resetMainnetZapState(): void {
  customDeps = {};
  defaultRateLimiter.reset();
}

function getClientIp(req: Request): string {
  const xff = req.headers.get('x-forwarded-for');
  if (xff) {
    const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
    if (parts.length > 0) return parts[parts.length - 1]!;
  }
  return req.headers.get('x-real-ip')?.trim() || 'local';
}

function containsForbiddenKey(value: unknown, depth = 0): string | null {
  if (depth > 6 || value === null || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = containsForbiddenKey(item, depth + 1);
      if (hit) return hit;
    }
    return null;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_SECRET_KEYS.has(k.toLowerCase())) return k;
    const hit = containsForbiddenKey(v, depth + 1);
    if (hit) return hit;
  }
  return null;
}

function getKeeperKey(): `0x${string}` | null {
  if (customDeps.getKeeperKey) return customDeps.getKeeperKey();
  const raw = process.env.BSC_MAINNET_KEEPER_KEY?.trim();
  if (!raw || !PRIVATE_KEY_RE.test(raw)) return null;
  return raw as `0x${string}`;
}

function getPublicClient(): PublicClient {
  if (!defaultClient) {
    defaultClient = createPublicClient({
      chain: bsc,
      transport: fallback(
        BSC_MAINNET_RPC_FALLBACKS.map((url) => http(url, { retryCount: 1, timeout: 10_000 })),
      ),
    }) as PublicClient;
  }
  return defaultClient;
}

function createDefaultExecutor(): MainnetZapExecutor {
  const vaults = getMainnetDualVaults();
  const zapFactory = vaults[0]!.zapFactoryAddress;

  return {
    async predict(params) {
      const pc = getPublicClient();
      const resolvedMinShares =
        params.minShares !== null && params.minShares > 0n
          ? params.minShares
          : ((await pc.readContract({
              address: params.vault,
              abi: NOIR_YIELD_ERC20_VAULT_ABI,
              functionName: 'previewDeposit',
              args: [params.minAmount],
            })) *
              9950n) /
            10000n;
      const safeMinShares = resolvedMinShares > 0n ? resolvedMinShares : 1n;

      const boxAddress = (await pc.readContract({
        address: zapFactory,
        abi: NOIR_YIELD_ZAP_FACTORY_ABI,
        functionName: 'predictDepositAddress',
        args: [
          {
            vault: params.vault,
            asset: params.asset,
            preCommitment: params.preCommitment,
            refundRecipient: params.refundRecipient,
            minAmount: params.minAmount,
            minShares: safeMinShares,
            deadline: params.deadline,
          },
        ],
      })) as `0x${string}`;

      const [usdcBalanceWei, code] = await Promise.all([
        pc.readContract({
          address: params.asset,
          abi: ERC20_MINIMAL_ABI,
          functionName: 'balanceOf',
          args: [boxAddress],
        }),
        pc.getCode({ address: boxAddress }),
      ]);

      return {
        boxAddress,
        minShares: safeMinShares,
        usdcBalanceWei,
        isDeployed: Boolean(code && code !== '0x'),
      };
    },

    async status(boxAddress, asset = BSC_MAINNET_USDC_ADDRESS) {
      const pc = getPublicClient();
      const [usdcBalanceWei, code] = await Promise.all([
        pc.readContract({
          address: asset,
          abi: ERC20_MINIMAL_ABI,
          functionName: 'balanceOf',
          args: [boxAddress],
        }),
        pc.getCode({ address: boxAddress }),
      ]);
      return {
        boxAddress,
        usdcBalanceWei,
        isDeployed: Boolean(code && code !== '0x'),
      };
    },

    async sweep(params) {
      const key = getKeeperKey();
      if (!key) {
        throw new Error('KEEPER_NOT_CONFIGURED');
      }
      const pc = getPublicClient();
      const account = privateKeyToAccount(key);
      const wc = createWalletClient({
        account,
        chain: bsc,
        transport: fallback(
          BSC_MAINNET_RPC_FALLBACKS.map((url) => http(url, { retryCount: 1, timeout: 15_000 })),
        ),
      });

      const zapTuple = {
        vault: params.vault,
        asset: params.asset,
        preCommitment: params.preCommitment,
        refundRecipient: params.refundRecipient,
        minAmount: params.minAmount,
        minShares: params.minShares,
        deadline: params.deadline,
      };

      const { request } = await pc.simulateContract({
        address: zapFactory,
        abi: NOIR_YIELD_ZAP_FACTORY_ABI,
        functionName: 'sweepAndDeposit',
        args: [zapTuple],
        account,
      });

      const txHash = await wc.writeContract(request);
      const receipt = await pc.waitForTransactionReceipt({ hash: txHash });
      if (receipt.status !== 'success') {
        throw new Error(`sweepAndDeposit reverted (${txHash})`);
      }

      let leaf: string | null = null;
      let leafIndex: number | null = null;
      let shares: string | null = null;
      let depositedAmount: string | null = null;
      let issuanceId: string | null = null;
      let boxAddress = params.refundRecipient;

      for (const log of receipt.logs) {
        try {
          const decoded = decodeEventLog({
            abi: NOIR_YIELD_ZAP_FACTORY_ABI,
            data: log.data,
            topics: log.topics,
          });
          if (decoded.eventName === 'ZapDeposited') {
            boxAddress = decoded.args.box;
            leaf = decoded.args.leaf.toString();
            leafIndex = Number(decoded.args.leafIndex);
            shares = decoded.args.shares.toString();
            depositedAmount = decoded.args.amount.toString();
            continue;
          }
        } catch {
          // ignore non-factory events
        }
        if (log.address.toLowerCase() === params.vault.toLowerCase()) {
          try {
            const vDecoded = decodeEventLog({
              abi: NOIR_YIELD_ERC20_VAULT_ABI,
              data: log.data,
              topics: log.topics,
            });
            if (vDecoded.eventName === 'PrivateYieldDeposit') {
              issuanceId = vDecoded.args.issuanceId.toString();
              if (leaf === null) leaf = vDecoded.args.leaf.toString();
              if (leafIndex === null) leafIndex = Number(vDecoded.args.leafIndex);
              if (shares === null) shares = vDecoded.args.shares.toString();
              if (depositedAmount === null) depositedAmount = vDecoded.args.assets.toString();
            }
          } catch {
            // ignore other vault events
          }
        }
      }

      return { txHash, boxAddress, leaf, leafIndex, shares, depositedAmount, issuanceId };
    },

    async previewRedeem(params) {
      const pc = getPublicClient();
      const assetsWei = await pc.readContract({
        address: params.vault,
        abi: NOIR_YIELD_ERC20_VAULT_ABI,
        functionName: 'previewRedeem',
        args: [params.shares],
      });
      return { assetsWei };
    },

    async relayWithdraw(params) {
      const key = getKeeperKey();
      if (!key) {
        throw new Error('KEEPER_NOT_CONFIGURED');
      }
      const pc = getPublicClient();
      const account = privateKeyToAccount(key);
      const wc = createWalletClient({
        account,
        chain: bsc,
        transport: fallback(
          BSC_MAINNET_RPC_FALLBACKS.map((url) => http(url, { retryCount: 1, timeout: 15_000 })),
        ),
      });

      const { request } = await pc.simulateContract({
        address: params.vault,
        abi: NOIR_YIELD_ERC20_VAULT_ABI,
        functionName: 'privateWithdrawOrHarvest',
        args: [
          params.a,
          params.b,
          params.c,
          params.root,
          params.nullifierHash,
          params.withdrawnShares,
          params.newCommitment,
          {
            recipient: params.ext.recipient,
            relayer: params.ext.relayer,
            relayerFeeBps: params.ext.relayerFeeBps,
            exitMode: params.ext.exitMode,
            zecMemoHash: params.ext.zecMemoHash,
          },
        ],
        account,
      });

      const txHash = await wc.writeContract(request);
      const receipt = await pc.waitForTransactionReceipt({ hash: txHash });
      if (receipt.status !== 'success') {
        throw new Error(`privateWithdrawOrHarvest reverted (${txHash})`);
      }

      let assetsOut: string | null = null;
      let relayerFee: string | null = null;
      let hasChangeNote = false;
      let changeLeafIndex: number | null = null;

      for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== params.vault.toLowerCase()) continue;
        try {
          const decoded = decodeEventLog({
            abi: NOIR_YIELD_ERC20_VAULT_ABI,
            data: log.data,
            topics: log.topics,
          });
          if (decoded.eventName === 'PrivateYieldExit') {
            assetsOut = decoded.args.assetsOut.toString();
            relayerFee = decoded.args.relayerFee.toString();
            hasChangeNote = Boolean(decoded.args.hasChangeNote);
            changeLeafIndex = hasChangeNote ? Number(decoded.args.changeLeafIndex) : null;
            break;
          }
        } catch {
          // ignore other events
        }
      }

      return { txHash, assetsOut, relayerFee, hasChangeNote, changeLeafIndex };
    },
  };
}

function getExecutor(): MainnetZapExecutor {
  return customDeps.executor ?? createDefaultExecutor();
}

function resolveAllowedVault(raw: unknown): {
  id: MainnetVaultId;
  vaultAddress: `0x${string}`;
  asset: `0x${string}`;
  assetSymbol: 'USDC' | 'USDT';
} | null {
  if (typeof raw !== 'string') return null;
  const byId = getMainnetVaultById(raw);
  if (byId) {
    return {
      id: byId.id,
      vaultAddress: byId.vaultAddress,
      asset: byId.asset,
      assetSymbol: byId.assetSymbol,
    };
  }
  if (HEX_ADDRESS_RE.test(raw)) {
    const match = getMainnetDualVaults().find(
      (v) => v.vaultAddress.toLowerCase() === raw.toLowerCase(),
    );
    if (match) {
      return {
        id: match.id,
        vaultAddress: match.vaultAddress,
        asset: match.asset,
        assetSymbol: match.assetSymbol,
      };
    }
  }
  return null;
}

function parseZapFields(body: Record<string, unknown>, requireMinShares: boolean) {
  const vault = resolveAllowedVault(body.vaultId ?? body.vault);
  if (!vault) {
    return {
      error: 'Vault must be an allowlisted Chain 56 vault (vhusdc-hub, vusdc-core, vusdt-core, or vhusdt-hub).',
    };
  }

  const assetRaw = typeof body.asset === 'string' ? body.asset.trim() : vault.asset;
  if (assetRaw.toLowerCase() !== vault.asset.toLowerCase()) {
    return {
      error: `Asset mismatch: ${vault.id} accepts ${vault.assetSymbol} (${vault.asset}).`,
    };
  }

  const preRaw = typeof body.preCommitment === 'string' ? body.preCommitment.trim() : '';
  if (!UINT_STR_RE.test(preRaw)) {
    return { error: 'preCommitment must be a decimal BN254 field element string.' };
  }
  const preCommitment = BigInt(preRaw);
  if (preCommitment <= 0n || preCommitment >= BN254_R) {
    return { error: 'preCommitment out of BN254 scalar field bounds.' };
  }

  const refundRaw = typeof body.refundRecipient === 'string' ? body.refundRecipient.trim() : '';
  if (!HEX_ADDRESS_RE.test(refundRaw) || refundRaw.toLowerCase() === zeroAddress) {
    return { error: 'refundRecipient must be a non-zero EVM address.' };
  }

  const minAmtRaw = typeof body.minAmount === 'string' ? body.minAmount.trim() : '';
  if (!UINT_STR_RE.test(minAmtRaw)) {
    return { error: 'minAmount must be a decimal wei string.' };
  }
  const minAmount = BigInt(minAmtRaw);
  if (minAmount < 10n ** 18n) {
    return { error: `minAmount must be at least 1.0 ${vault.assetSymbol} (1000000000000000000 wei).` };
  }

  let minShares: bigint | null = null;
  if (typeof body.minShares === 'string' && body.minShares.trim() !== '') {
    if (!UINT_STR_RE.test(body.minShares.trim())) {
      return { error: 'minShares must be a decimal integer string.' };
    }
    minShares = BigInt(body.minShares.trim());
    if (minShares <= 0n) return { error: 'minShares must be greater than zero.' };
  } else if (requireMinShares) {
    return { error: 'minShares is required for sweep.' };
  }

  const deadlineRaw = typeof body.deadline === 'string' || typeof body.deadline === 'number'
    ? String(body.deadline).trim()
    : '';
  if (!UINT_STR_RE.test(deadlineRaw)) {
    return { error: 'deadline must be a Unix timestamp in seconds.' };
  }
  const deadline = BigInt(deadlineRaw);
  const nowSec = BigInt(Math.floor((customDeps.now?.() ?? Date.now()) / 1000));
  if (deadline <= nowSec) {
    return { error: 'deadline must be in the future.' };
  }

  return {
    params: {
      vaultId: vault.id,
      vault: vault.vaultAddress,
      asset: vault.asset,
      assetSymbol: vault.assetSymbol,
      preCommitment,
      refundRecipient: refundRaw as `0x${string}`,
      minAmount,
      minShares,
      deadline,
    },
  };
}

function getKeeperAddress(): `0x${string}` | null {
  if (customDeps.getKeeperAddress) return customDeps.getKeeperAddress();
  const key = getKeeperKey();
  if (!key) return null;
  try {
    return privateKeyToAccount(key).address;
  } catch {
    return null;
  }
}

export async function handleMainnetZapGet(): Promise<Response> {
  const vaults = getMainnetDualVaults();
  const keeperAddr = getKeeperAddress();
  return NextResponse.json(
    {
      ok: true,
      chainId: BSC_MAINNET_CHAIN_ID,
      assets: {
        USDC: BSC_MAINNET_USDC_ADDRESS,
        USDT: BSC_MAINNET_USDT_ADDRESS,
      },
      zapFactory: vaults[0]!.zapFactoryAddress,
      keeperConfigured: keeperAddr !== null,
      keeperAddress: keeperAddr,
      relayerFeeBps: MAINNET_RELAYER_FEE_BPS,
      supportedActions: ['predict', 'status', 'previewRedeem', 'sweep', 'relayWithdraw'],
      vaults: vaults.map((v) => ({
        id: v.id,
        name: v.name,
        riskTier: v.riskTier,
        adapterType: v.adapterType,
        asset: v.asset,
        assetSymbol: v.assetSymbol,
        yieldToken: v.yieldToken,
        yieldTokenSymbol: v.yieldTokenSymbol,
        vaultAddress: v.vaultAddress,
        adapterAddress: v.adapterAddress,
        domain: v.domain,
        deployBlock: v.deployBlock,
        apyHeadline: v.apyHeadline,
        sourcifyMatch: v.sourcifyMatch,
      })),
    },
    { status: 200, headers: { 'cache-control': 'no-store' } },
  );
}

export async function handleMainnetZapPost(req: Request): Promise<Response> {
  const ip = getClientIp(req);
  if (!defaultRateLimiter.consume(ip).allowed) {
    return NextResponse.json(
      { error: 'RateLimited', message: 'Too many Zap requests. Please wait a moment.' },
      { status: 429 },
    );
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Expected JSON object');
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { error: 'InvalidJson', message: 'Request body must be a valid JSON object.' },
      { status: 400 },
    );
  }

  const forbidden = containsForbiddenKey(body);
  if (forbidden) {
    return NextResponse.json(
      {
        error: 'ForbiddenSecretField',
        message: `Refused payload containing private witness field "${forbidden}". Never transmit secrets to any server.`,
      },
      { status: 400 },
    );
  }

  const action = typeof body.action === 'string' ? body.action.trim() : '';
  const executor = getExecutor();
  const zapFactory = getMainnetDualVaults()[0]!.zapFactoryAddress;

  if (action === 'predict') {
    const parsed = parseZapFields(body, false);
    if ('error' in parsed) {
      return NextResponse.json({ error: 'InvalidZapParams', message: parsed.error }, { status: 400 });
    }
    try {
      const res = await executor.predict(parsed.params);
      const wire: ZapParamsWire = {
        vault: parsed.params.vault,
        asset: parsed.params.asset,
        preCommitment: parsed.params.preCommitment.toString(),
        refundRecipient: parsed.params.refundRecipient,
        minAmount: parsed.params.minAmount.toString(),
        minShares: res.minShares.toString(),
        deadline: parsed.params.deadline.toString(),
      };
      return NextResponse.json(
        {
          ok: true,
          action: 'predict',
          chainId: BSC_MAINNET_CHAIN_ID,
          vaultId: parsed.params.vaultId,
          assetSymbol: parsed.params.assetSymbol,
          zapFactory,
          boxAddress: res.boxAddress,
          tokenBalanceWei: res.usdcBalanceWei.toString(),
          tokenBalanceFormatted: formatEther(res.usdcBalanceWei),
          usdcBalanceWei: res.usdcBalanceWei.toString(),
          usdcBalanceFormatted: formatEther(res.usdcBalanceWei),
          isDeployed: res.isDeployed,
          zapParams: wire,
        },
        { status: 200, headers: { 'cache-control': 'no-store' } },
      );
    } catch (err) {
      return NextResponse.json(
        {
          error: 'PredictFailed',
          message: err instanceof Error ? err.message : 'Failed to predict CREATE2 deposit box.',
        },
        { status: 502 },
      );
    }
  }

  if (action === 'status') {
    const boxRaw = typeof body.boxAddress === 'string' ? body.boxAddress.trim() : '';
    if (!HEX_ADDRESS_RE.test(boxRaw) || boxRaw.toLowerCase() === zeroAddress) {
      return NextResponse.json(
        { error: 'InvalidBoxAddress', message: 'Provide a valid non-zero boxAddress.' },
        { status: 400 },
      );
    }
    const vaultEntry = getMainnetVaultById(typeof body.vaultId === 'string' ? body.vaultId : null);
    let statusAsset: `0x${string}` = vaultEntry?.asset ?? BSC_MAINNET_USDC_ADDRESS;
    if (typeof body.asset === 'string' && body.asset.trim() !== '') {
      const candidate = body.asset.trim().toLowerCase();
      if (candidate === BSC_MAINNET_USDC_ADDRESS.toLowerCase()) {
        statusAsset = BSC_MAINNET_USDC_ADDRESS;
      } else if (candidate === BSC_MAINNET_USDT_ADDRESS.toLowerCase()) {
        statusAsset = BSC_MAINNET_USDT_ADDRESS;
      } else {
        return NextResponse.json(
          { error: 'InvalidAsset', message: 'Asset must be BSC Mainnet USDC or USDT.' },
          { status: 400 },
        );
      }
    }
    const statusSymbol =
      statusAsset.toLowerCase() === BSC_MAINNET_USDT_ADDRESS.toLowerCase() ? 'USDT' : 'USDC';
    try {
      const res = await executor.status(boxRaw as `0x${string}`, statusAsset);
      return NextResponse.json(
        {
          ok: true,
          action: 'status',
          chainId: BSC_MAINNET_CHAIN_ID,
          asset: statusAsset,
          assetSymbol: statusSymbol,
          boxAddress: res.boxAddress,
          tokenBalanceWei: res.usdcBalanceWei.toString(),
          tokenBalanceFormatted: formatEther(res.usdcBalanceWei),
          usdcBalanceWei: res.usdcBalanceWei.toString(),
          usdcBalanceFormatted: formatEther(res.usdcBalanceWei),
          isDeployed: res.isDeployed,
        },
        { status: 200, headers: { 'cache-control': 'no-store' } },
      );
    } catch (err) {
      return NextResponse.json(
        {
          error: 'StatusCheckFailed',
          message: err instanceof Error ? err.message : 'Failed to check box balance.',
        },
        { status: 502 },
      );
    }
  }

  if (action === 'previewRedeem') {
    const vault = resolveAllowedVault(body.vaultId ?? body.vault);
    if (!vault) {
      return NextResponse.json(
        {
          error: 'InvalidVault',
          message: 'Vault must be an allowlisted Chain 56 vault (vhusdc-hub, vusdc-core, vusdt-core, or vhusdt-hub).',
        },
        { status: 400 },
      );
    }
    const sharesRaw = typeof body.shares === 'string' ? body.shares.trim() : '';
    if (!UINT_STR_RE.test(sharesRaw)) {
      return NextResponse.json(
        { error: 'InvalidShares', message: 'shares must be a positive decimal integer string.' },
        { status: 400 },
      );
    }
    const shares = BigInt(sharesRaw);
    if (shares <= 0n) {
      return NextResponse.json(
        { error: 'InvalidShares', message: 'shares must be greater than zero.' },
        { status: 400 },
      );
    }
    try {
      const assetsWei = executor.previewRedeem
        ? (await executor.previewRedeem({ vault: vault.vaultAddress, shares })).assetsWei
        : await getPublicClient().readContract({
            address: vault.vaultAddress,
            abi: NOIR_YIELD_ERC20_VAULT_ABI,
            functionName: 'previewRedeem',
            args: [shares],
          });
      return NextResponse.json(
        {
          ok: true,
          action: 'previewRedeem',
          chainId: BSC_MAINNET_CHAIN_ID,
          vaultId: vault.id,
          shares: shares.toString(),
          assetsWei: assetsWei.toString(),
          assetsFormatted: formatEther(assetsWei),
        },
        { status: 200, headers: { 'cache-control': 'no-store' } },
      );
    } catch (err) {
      return NextResponse.json(
        {
          error: 'PreviewRedeemFailed',
          message: err instanceof Error ? err.message : 'Failed to preview redeem amount.',
        },
        { status: 502 },
      );
    }
  }

  if (action === 'sweep') {
    const parsed = parseZapFields(body, true);
    if ('error' in parsed) {
      return NextResponse.json({ error: 'InvalidZapParams', message: parsed.error }, { status: 400 });
    }
    const minShares = parsed.params.minShares!;
    const wire: ZapParamsWire = {
      vault: parsed.params.vault,
      asset: parsed.params.asset,
      preCommitment: parsed.params.preCommitment.toString(),
      refundRecipient: parsed.params.refundRecipient,
      minAmount: parsed.params.minAmount.toString(),
      minShares: minShares.toString(),
      deadline: parsed.params.deadline.toString(),
    };

    try {
      const preview = await executor.predict({
        ...parsed.params,
        minShares,
      });
      if (preview.usdcBalanceWei < parsed.params.minAmount) {
        return NextResponse.json(
          {
            error: 'BoxNotFunded',
            message: `Deposit box currently holds ${formatEther(preview.usdcBalanceWei)} ${parsed.params.assetSymbol} (needs >= ${formatEther(parsed.params.minAmount)} ${parsed.params.assetSymbol}).`,
            boxAddress: preview.boxAddress,
            assetSymbol: parsed.params.assetSymbol,
            tokenBalanceWei: preview.usdcBalanceWei.toString(),
            tokenBalanceFormatted: formatEther(preview.usdcBalanceWei),
            usdcBalanceWei: preview.usdcBalanceWei.toString(),
            usdcBalanceFormatted: formatEther(preview.usdcBalanceWei),
          },
          { status: 409 },
        );
      }

      if (!customDeps.executor && getKeeperKey() === null) {
        return NextResponse.json(
          {
            error: 'KeeperNotConfigured',
            message:
              'Server keeper key is not configured. Use "Sweep with My BSC Wallet (Chain 56)" — sweepAndDeposit is 100% permissionless.',
            selfSweepHint: true,
            zapFactory,
            boxAddress: preview.boxAddress,
            zapParams: wire,
          },
          { status: 503 },
        );
      }

      const res = await executor.sweep({ ...parsed.params, minShares });
      return NextResponse.json(
        {
          ok: true,
          action: 'sweep',
          chainId: BSC_MAINNET_CHAIN_ID,
          vaultId: parsed.params.vaultId,
          ...res,
        },
        { status: 200, headers: { 'cache-control': 'no-store' } },
      );
    } catch (err) {
      if (err instanceof Error && err.message === 'KEEPER_NOT_CONFIGURED') {
        return NextResponse.json(
          {
            error: 'KeeperNotConfigured',
            message:
              'Server keeper key is not configured. Use "Sweep with My BSC Wallet (Chain 56)" — sweepAndDeposit is 100% permissionless.',
            selfSweepHint: true,
            zapFactory,
            zapParams: wire,
          },
          { status: 503 },
        );
      }
      return NextResponse.json(
        {
          error: 'SweepFailed',
          message: err instanceof Error ? err.message : 'sweepAndDeposit execution failed.',
        },
        { status: 502 },
      );
    }
  }

  if (action === 'relayWithdraw') {
    const vault = resolveAllowedVault(body.vaultId ?? body.vault);
    if (!vault) {
      return NextResponse.json(
        {
          error: 'InvalidVault',
          message: 'Vault must be an allowlisted Chain 56 vault (vhusdc-hub, vusdc-core, vusdt-core, or vhusdt-hub).',
        },
        { status: 400 },
      );
    }

    const parseUintField = (raw: unknown): bigint | null => {
      if (typeof raw !== 'string' || !UINT_STR_RE.test(raw.trim())) return null;
      return BigInt(raw.trim());
    };

    const aRaw = body.a;
    const bRaw = body.b;
    const cRaw = body.c;
    if (
      !Array.isArray(aRaw) || aRaw.length !== 2 ||
      !Array.isArray(bRaw) || bRaw.length !== 2 ||
      !Array.isArray(bRaw[0]) || bRaw[0].length !== 2 ||
      !Array.isArray(bRaw[1]) || bRaw[1].length !== 2 ||
      !Array.isArray(cRaw) || cRaw.length !== 2
    ) {
      return NextResponse.json(
        { error: 'InvalidProof', message: 'Groth16 proof arrays a[2], b[2][2], c[2] are required.' },
        { status: 400 },
      );
    }

    const a0 = parseUintField(aRaw[0]);
    const a1 = parseUintField(aRaw[1]);
    const b00 = parseUintField(bRaw[0][0]);
    const b01 = parseUintField(bRaw[0][1]);
    const b10 = parseUintField(bRaw[1][0]);
    const b11 = parseUintField(bRaw[1][1]);
    const c0 = parseUintField(cRaw[0]);
    const c1 = parseUintField(cRaw[1]);
    const root = parseUintField(body.root);
    const nullifierHash = parseUintField(body.nullifierHash);
    const withdrawnShares = parseUintField(body.withdrawnShares);
    const newCommitment = parseUintField(body.newCommitment);

    if (
      a0 === null || a1 === null ||
      b00 === null || b01 === null || b10 === null || b11 === null ||
      c0 === null || c1 === null ||
      root === null || root <= 0n || root >= BN254_R ||
      nullifierHash === null || nullifierHash <= 0n || nullifierHash >= BN254_R ||
      withdrawnShares === null || withdrawnShares <= 0n ||
      newCommitment === null || newCommitment >= BN254_R
    ) {
      return NextResponse.json(
        { error: 'InvalidProofSignals', message: 'Proof elements or public signals out of bounds.' },
        { status: 400 },
      );
    }

    const extRaw = body.ext;
    if (!extRaw || typeof extRaw !== 'object' || Array.isArray(extRaw)) {
      return NextResponse.json(
        { error: 'InvalidExtData', message: 'ext object is required.' },
        { status: 400 },
      );
    }
    const extObj = extRaw as Record<string, unknown>;
    const recipient = typeof extObj.recipient === 'string' ? extObj.recipient.trim() : '';
    const relayer = typeof extObj.relayer === 'string' ? extObj.relayer.trim() : '';
    const feeBps = parseUintField(extObj.relayerFeeBps);
    const exitMode = Number(extObj.exitMode);
    const zecMemoHash = typeof extObj.zecMemoHash === 'string' ? extObj.zecMemoHash.trim() : '';

    if (
      !HEX_ADDRESS_RE.test(recipient) || recipient.toLowerCase() === zeroAddress ||
      !HEX_ADDRESS_RE.test(relayer) ||
      feeBps === null || feeBps > BigInt(MAX_RELAYER_FEE_BPS) ||
      !Number.isInteger(exitMode) || exitMode < 0 || exitMode > 2 ||
      !HEX_BYTES32_RE.test(zecMemoHash)
    ) {
      return NextResponse.json(
        { error: 'InvalidExtData', message: 'ext fields invalid (recipient, relayer, relayerFeeBps <= 500, exitMode 0..2, zecMemoHash).' },
        { status: 400 },
      );
    }

    const keeperAddr = getKeeperAddress();
    if (!customDeps.executor && keeperAddr === null) {
      return NextResponse.json(
        {
          error: 'KeeperNotConfigured',
          message:
            'Server Mainnet relayer key not configured. Use "Self-Submit with My BSC Wallet (0 bps fee)" — privateWithdrawOrHarvest is 100% permissionless.',
          selfSubmitHint: true,
        },
        { status: 503 },
      );
    }

    if (
      keeperAddr !== null &&
      relayer.toLowerCase() !== keeperAddr.toLowerCase() &&
      !(customDeps.executor && relayer.toLowerCase() === zeroAddress)
    ) {
      return NextResponse.json(
        {
          error: 'RelayerMismatch',
          message: `ext.relayer must match active relayer ${keeperAddr}.`,
        },
        { status: 400 },
      );
    }

    if (!executor.relayWithdraw) {
      return NextResponse.json(
        { error: 'KeeperNotConfigured', message: 'Relayer executor unavailable.', selfSubmitHint: true },
        { status: 503 },
      );
    }

    try {
      const res = await executor.relayWithdraw({
        vault: vault.vaultAddress,
        a: [a0, a1],
        b: [
          [b00, b01],
          [b10, b11],
        ],
        c: [c0, c1],
        root,
        nullifierHash,
        withdrawnShares,
        newCommitment,
        ext: {
          recipient: recipient as `0x${string}`,
          relayer: relayer as `0x${string}`,
          relayerFeeBps: feeBps,
          exitMode,
          zecMemoHash: zecMemoHash as `0x${string}`,
        },
      });
      return NextResponse.json(
        {
          ok: true,
          action: 'relayWithdraw',
          chainId: BSC_MAINNET_CHAIN_ID,
          vaultId: vault.id,
          ...res,
        },
        { status: 200, headers: { 'cache-control': 'no-store' } },
      );
    } catch (err) {
      if (err instanceof Error && err.message === 'KEEPER_NOT_CONFIGURED') {
        return NextResponse.json(
          {
            error: 'KeeperNotConfigured',
            message:
              'Server Mainnet relayer key not configured. Use "Self-Submit with My BSC Wallet (0 bps fee)".',
            selfSubmitHint: true,
          },
          { status: 503 },
        );
      }
      return NextResponse.json(
        {
          error: 'RelayWithdrawFailed',
          message: err instanceof Error ? err.message : 'Gasless relayWithdraw failed.',
        },
        { status: 502 },
      );
    }
  }

  return NextResponse.json(
    { error: 'UnsupportedAction', message: 'action must be predict, status, sweep, or relayWithdraw.' },
    { status: 400 },
  );
}
