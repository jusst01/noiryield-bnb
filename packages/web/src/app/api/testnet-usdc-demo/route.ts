import { NextResponse } from 'next/server';
import { BN254_R } from '@noiryield/zcash-core';
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  fallback,
  http,
  parseEther,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet } from 'viem/chains';
import { getClientIp } from '@/lib/judge-relay';
import {
  FixedWindowRateLimiter,
  judgeRelayQueue,
  retryNonceOperation,
} from '@/lib/relay-queue';
import {
  BSC_TESTNET_CHAIN_ID,
  BSC_TESTNET_TX_RPC_FALLBACKS,
  DEMO_USDC_ABI,
  NOIR_YIELD_ERC20_VAULT_ABI,
  getUsdcVaultConfig,
} from '@/lib/vault-config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const FORBIDDEN_SECRET_KEYS = new Set([
  'spendsecret',
  'notesalt',
  'pathelements',
  'pathindices',
  'privatekey',
]);

const UINT_STR_RE = /^(?:0x[0-9a-fA-F]+|\d+)$/;
const PRIVATE_KEY_RE = /^0x[0-9a-fA-F]{64}$/;
const RATE_LIMITER = new FixedWindowRateLimiter(10, 10 * 60 * 1000);

function findForbiddenSecretKey(value: unknown, seen = new WeakSet<object>()): string | null {
  if (!value || typeof value !== 'object') return null;
  if (seen.has(value as object)) return null;
  seen.add(value as object);
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = findForbiddenSecretKey(item, seen);
      if (hit) return hit;
    }
    return null;
  }
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_SECRET_KEYS.has(key.toLowerCase())) return key;
    const hit = findForbiddenSecretKey(nested, seen);
    if (hit) return hit;
  }
  return null;
}

function readSponsorKey(): `0x${string}` | null {
  const raw = process.env.BSC_TESTNET_SPONSOR_KEY?.trim();
  if (!raw || !PRIVATE_KEY_RE.test(raw)) return null;
  return raw as `0x${string}`;
}

export async function GET(): Promise<Response> {
  const cfg = getUsdcVaultConfig();
  const sponsorKey = readSponsorKey();
  return NextResponse.json({
    ok: true,
    chainId: BSC_TESTNET_CHAIN_ID,
    sponsorConfigured: Boolean(sponsorKey),
    vaultAddress: cfg.contracts.NoirYieldERC20Vault.address,
    usdcAddress: cfg.contracts.DemoBEP20USDC.address,
  });
}

export async function POST(req: Request): Promise<Response> {
  const ip = getClientIp(req);
  const rl = RATE_LIMITER.consume(ip);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, error: 'RateLimited', message: 'Too many demo requests. Try again shortly.' },
      { status: 429 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: 'InvalidJson', message: 'Request body must be valid JSON.' },
      { status: 400 },
    );
  }

  const secretHit = findForbiddenSecretKey(body);
  if (secretHit) {
    return NextResponse.json(
      {
        ok: false,
        error: 'PrivateSecretForbidden',
        message: `Refused: field "${secretHit}" must never leave browser RAM.`,
      },
      { status: 400 },
    );
  }

  const rawPre = typeof body.preCommitment === 'string' ? body.preCommitment.trim() : '';
  if (!UINT_STR_RE.test(rawPre)) {
    return NextResponse.json(
      { ok: false, error: 'InvalidPreCommitment', message: 'preCommitment must be a non-zero BN254 scalar.' },
      { status: 400 },
    );
  }
  const preCommitment = BigInt(rawPre);
  if (preCommitment === 0n || preCommitment >= BN254_R) {
    return NextResponse.json(
      { ok: false, error: 'InvalidPreCommitment', message: 'preCommitment out of BN254 field range.' },
      { status: 400 },
    );
  }

  const rawAmt = typeof body.amountTokens === 'string' || typeof body.amountTokens === 'number'
    ? String(body.amountTokens).trim()
    : '10';
  const amtNum = Number(rawAmt);
  if (!Number.isFinite(amtNum) || amtNum < 1 || amtNum > 100) {
    return NextResponse.json(
      { ok: false, error: 'InvalidAmount', message: 'Sponsored dUSDC demo amount must be between 1 and 100.' },
      { status: 400 },
    );
  }
  const amountWei = parseEther(amtNum.toFixed(4));

  const sponsorKey = readSponsorKey();
  if (!sponsorKey) {
    return NextResponse.json(
      {
        ok: false,
        error: 'SponsorNotConfigured',
        message: 'BSC_TESTNET_SPONSOR_KEY is not configured in this environment.',
      },
      { status: 503 },
    );
  }

  const cfg = getUsdcVaultConfig();
  const usdcAddr = cfg.contracts.DemoBEP20USDC.address as `0x${string}`;
  const vaultAddr = cfg.contracts.NoirYieldERC20Vault.address as `0x${string}`;
  const account = privateKeyToAccount(sponsorKey);
  const transport = fallback(
    BSC_TESTNET_TX_RPC_FALLBACKS.map((url) => http(url, { retryCount: 1, timeout: 12_000 })),
  );
  const publicClient = createPublicClient({ chain: bscTestnet, transport });
  const walletClient = createWalletClient({ account, chain: bscTestnet, transport });

  try {
    const result = await judgeRelayQueue.enqueue(async () => {
      const bal = await publicClient.readContract({
        address: usdcAddr,
        abi: DEMO_USDC_ABI,
        functionName: 'balanceOf',
        args: [account.address],
      });
      if (bal < amountWei) {
        const fTx = await retryNonceOperation(async () =>
          walletClient.writeContract({
            address: usdcAddr,
            abi: DEMO_USDC_ABI,
            functionName: 'faucet',
            chain: bscTestnet,
            account,
          }),
        );
        await publicClient.waitForTransactionReceipt({ hash: fTx });
      }

      const allow = await publicClient.readContract({
        address: usdcAddr,
        abi: DEMO_USDC_ABI,
        functionName: 'allowance',
        args: [account.address, vaultAddr],
      });
      if (allow < amountWei) {
        const aTx = await retryNonceOperation(async () =>
          walletClient.writeContract({
            address: usdcAddr,
            abi: DEMO_USDC_ABI,
            functionName: 'approve',
            args: [vaultAddr, amountWei * 10n],
            chain: bscTestnet,
            account,
          }),
        );
        await publicClient.waitForTransactionReceipt({ hash: aTx });
      }

      const depTx = await retryNonceOperation(async () =>
        walletClient.writeContract({
          address: vaultAddr,
          abi: NOIR_YIELD_ERC20_VAULT_ABI,
          functionName: 'depositToPrivateYield',
          args: [amountWei, preCommitment],
          chain: bscTestnet,
          account,
        }),
      );
      const receipt = await publicClient.waitForTransactionReceipt({ hash: depTx });
      if (receipt.status !== 'success') {
        throw new Error(`depositToPrivateYield reverted (${depTx}).`);
      }

      let leaf: string | null = null;
      let leafIndex: number | null = null;
      let shares: string | null = null;
      let assets: string | null = null;

      for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== vaultAddr.toLowerCase()) continue;
        try {
          const dec = decodeEventLog({
            abi: NOIR_YIELD_ERC20_VAULT_ABI,
            data: log.data,
            topics: log.topics,
          });
          if (dec.eventName === 'PrivateYieldDeposit') {
            leaf = dec.args.leaf.toString();
            leafIndex = Number(dec.args.leafIndex);
            shares = dec.args.shares.toString();
            assets = dec.args.assets.toString();
            break;
          }
        } catch {
          // skip unrelated event
        }
      }

      return { txHash: depTx, leaf, leafIndex, shares, assets };
    });

    return NextResponse.json({
      ok: true,
      chainId: BSC_TESTNET_CHAIN_ID,
      sponsorAddress: account.address,
      vaultAddress: vaultAddr,
      usdcAddress: usdcAddr,
      ...result,
    });
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: 'DemoDepositFailed',
        message: err instanceof Error ? err.message : 'Sponsored dUSDC deposit failed.',
      },
      { status: 500 },
    );
  }
}
