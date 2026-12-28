import { createHash, randomBytes } from 'crypto';
import { NextResponse } from 'next/server';
import { BN254_R } from '@noiryield/zcash-core';
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  fallback,
  http,
  zeroAddress,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet } from 'viem/chains';
import {
  DailySpendLedger,
  FixedWindowRateLimiter,
  isAmbiguousSubmissionError,
  judgeRelayQueue,
  retryNonceOperation,
} from './relay-queue';
import {
  BSC_TESTNET_CHAIN_ID,
  BSC_TESTNET_TX_RPC_FALLBACKS,
  JUDGE_RELAY_LIMITS,
  NOIR_YIELD_VAULT_ABI,
  getVaultConfig,
  type VaultConfig,
} from './vault-config';

const FORBIDDEN_SECRET_KEYS = new Set([
  'spendsecret',
  'notesalt',
  'pathelements',
  'pathindices',
  'privatekey',
]);

const UINT_STR_RE = /^(?:0x[0-9a-fA-F]+|\d+)$/;
const HEX_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;
const HEX_BYTES32_RE = /^0x[0-9a-fA-F]{64}$/;
const PRIVATE_KEY_RE = /^0x[0-9a-fA-F]{64}$/;

export interface RelayWithdrawParams {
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
}

export interface AtomicLockDemoParams {
  preCommitment: bigint;
  recoveryCommitment: `0x${string}`;
  amountWei: bigint;
  hashlock: `0x${string}`;
  preimage: `0x${string}`;
  timelock: bigint;
}

export interface JudgeRelayExecutor {
  sponsorAddress: `0x${string}`;
  deposit(args: { preCommitment: bigint; amountWei: bigint }): Promise<{ txHash: `0x${string}` }>;
  yieldEpoch(args: { amountWei: bigint }): Promise<{ txHash: `0x${string}` }>;
  relayWithdraw(args: RelayWithdrawParams): Promise<{ txHash: `0x${string}` }>;
  atomicLockDemo(args: AtomicLockDemoParams): Promise<{
    lockId: string;
    createTxHash: `0x${string}`;
    settleTxHash: `0x${string}`;
    hashlock: `0x${string}`;
    preimage: `0x${string}`;
  }>;
}

export interface JudgeRelayDeps {
  getConfig?: () => VaultConfig;
  getSponsorKey?: () => `0x${string}` | null;
  executor?: JudgeRelayExecutor | null;
  now?: () => number;
}

const MAX_UINT256 = (1n << 256n) - 1n;

const defaultRateLimiter = new FixedWindowRateLimiter(
  JUDGE_RELAY_LIMITS.rateLimitMax,
  JUDGE_RELAY_LIMITS.rateLimitWindowMs,
);
const defaultDailyBudget = new DailySpendLedger(JUDGE_RELAY_LIMITS.dailyBudgetWei);

let customDeps: JudgeRelayDeps = {};

export function setJudgeRelayDeps(deps: JudgeRelayDeps): void {
  customDeps = { ...customDeps, ...deps };
}

export function resetJudgeRelayState(): void {
  customDeps = {};
  defaultRateLimiter.reset();
  defaultDailyBudget.reset();
}

function getRightmostIp(headerValue: string | null): string | null {
  if (!headerValue) return null;
  const parts = headerValue
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1]! : null;
}

export function getClientIp(req: Request): string {
  return (
    getRightmostIp(req.headers.get('x-vercel-forwarded-for')) ??
    req.headers.get('cf-connecting-ip')?.trim() ??
    req.headers.get('x-real-ip')?.trim() ??
    getRightmostIp(req.headers.get('x-forwarded-for')) ??
    'unknown'
  );
}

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
    if (FORBIDDEN_SECRET_KEYS.has(key.toLowerCase())) {
      return key;
    }
    const hit = findForbiddenSecretKey(nested, seen);
    if (hit) return hit;
  }
  return null;
}

function parseUint256(raw: unknown): bigint | null {
  if (typeof raw === 'bigint') {
    return raw >= 0n && raw <= MAX_UINT256 ? raw : null;
  }
  if (typeof raw === 'number') {
    if (!Number.isInteger(raw) || raw < 0 || !Number.isSafeInteger(raw)) return null;
    return BigInt(raw);
  }
  if (typeof raw === 'string' && UINT_STR_RE.test(raw.trim())) {
    try {
      const parsed = BigInt(raw.trim());
      return parsed >= 0n && parsed <= MAX_UINT256 ? parsed : null;
    } catch {
      return null;
    }
  }
  return null;
}

function parseFieldElement(raw: unknown, allowZero = false): bigint | null {
  const parsed = parseUint256(raw);
  if (parsed === null || parsed >= BN254_R) return null;
  if (!allowZero && parsed === 0n) return null;
  return parsed;
}

function parseAmountWei(raw: unknown, fallback: bigint): bigint | null {
  if (raw === undefined || raw === null) return fallback;
  return parseUint256(raw);
}

function parseUintPair(raw: unknown): [bigint, bigint] | null {
  if (!Array.isArray(raw) || raw.length !== 2) return null;
  const x = parseUint256(raw[0]);
  const y = parseUint256(raw[1]);
  if (x === null || y === null) return null;
  return [x, y];
}

function parseUint2x2(raw: unknown): [[bigint, bigint], [bigint, bigint]] | null {
  if (!Array.isArray(raw) || raw.length !== 2) return null;
  const row0 = parseUintPair(raw[0]);
  const row1 = parseUintPair(raw[1]);
  if (!row0 || !row1) return null;
  return [row0, row1];
}

function readDefaultSponsorKey(): `0x${string}` | null {
  const raw = process.env.BSC_TESTNET_SPONSOR_KEY?.trim();
  if (!raw || !PRIVATE_KEY_RE.test(raw)) return null;
  return raw as `0x${string}`;
}

export interface AtomicLockRecovery {
  createTxHash: `0x${string}`;
  lockId: string | null;
  hashlock: `0x${string}`;
  timelock: string;
  preimage: `0x${string}`;
  recoveryHint: string;
}

function markSubmittedError(err: unknown, recovery?: AtomicLockRecovery): Error {
  const wrapped = err instanceof Error ? err : new Error(String(err));
  const target = wrapped as Error & { txSubmitted?: boolean; recovery?: AtomicLockRecovery };
  target.txSubmitted = true;
  if (recovery) {
    target.recovery = recovery;
  }
  return wrapped;
}

function createViemExecutor(
  config: VaultConfig,
  sponsorKey: `0x${string}`,
  vaultAddress: `0x${string}`,
): JudgeRelayExecutor {
  const account = privateKeyToAccount(sponsorKey);
  const rpcUrls = [
    config.rpcUrl,
    ...BSC_TESTNET_TX_RPC_FALLBACKS.filter((u) => u !== config.rpcUrl),
  ];
  const transport = fallback(
    rpcUrls.map((url) => http(url, { retryCount: 1, timeout: 10_000 })),
  );
  const publicClient = createPublicClient({ chain: bscTestnet, transport });
  const walletClient = createWalletClient({ account, chain: bscTestnet, transport });

  const getPendingNonce = () =>
    publicClient.getTransactionCount({
      address: account.address,
      blockTag: 'pending',
    });

  return {
    sponsorAddress: account.address,

    async deposit({ preCommitment, amountWei }) {
      const txHash = await retryNonceOperation(async () => {
        const nonce = await getPendingNonce();
        return walletClient.writeContract({
          address: vaultAddress,
          abi: NOIR_YIELD_VAULT_ABI,
          functionName: 'depositToPrivateYield',
          args: [preCommitment],
          value: amountWei,
          gas: 1_400_000n,
          nonce,
        });
      }).catch((err) => {
        throw isAmbiguousSubmissionError(err) ? markSubmittedError(err) : err;
      });
      try {
        const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
        if (receipt.status !== 'success') {
          throw new Error(`depositToPrivateYield reverted (tx ${txHash})`);
        }
      } catch (err) {
        throw markSubmittedError(err);
      }
      return { txHash };
    },

    async yieldEpoch({ amountWei }) {
      const txHash = await retryNonceOperation(async () => {
        const nonce = await getPendingNonce();
        return walletClient.writeContract({
          address: vaultAddress,
          abi: NOIR_YIELD_VAULT_ABI,
          functionName: 'donateYield',
          value: amountWei,
          gas: 450_000n,
          nonce,
        });
      }).catch((err) => {
        throw isAmbiguousSubmissionError(err) ? markSubmittedError(err) : err;
      });
      try {
        const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
        if (receipt.status !== 'success') {
          throw new Error(`donateYield reverted (tx ${txHash})`);
        }
      } catch (err) {
        throw markSubmittedError(err);
      }
      return { txHash };
    },

    async relayWithdraw(args) {
      const txHash = await retryNonceOperation(async () => {
        const nonce = await getPendingNonce();
        return walletClient.writeContract({
          address: vaultAddress,
          abi: NOIR_YIELD_VAULT_ABI,
          functionName: 'privateWithdrawOrHarvest',
          args: [
            args.a,
            args.b,
            args.c,
            args.root,
            args.nullifierHash,
            args.withdrawnShares,
            args.newCommitment,
            args.ext,
          ],
          gas: 1_400_000n,
          nonce,
        });
      }).catch((err) => {
        throw isAmbiguousSubmissionError(err) ? markSubmittedError(err) : err;
      });
      try {
        const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
        if (receipt.status !== 'success') {
          throw new Error(`privateWithdrawOrHarvest reverted (tx ${txHash})`);
        }
      } catch (err) {
        throw markSubmittedError(err);
      }
      return { txHash };
    },

    async atomicLockDemo({ preCommitment, recoveryCommitment, amountWei, hashlock, preimage, timelock }) {
      const createTxHash = await retryNonceOperation(async () => {
        const nonce = await getPendingNonce();
        return walletClient.writeContract({
          address: vaultAddress,
          abi: NOIR_YIELD_VAULT_ABI,
          functionName: 'createAtomicYieldLock',
          args: [hashlock, preCommitment, recoveryCommitment, 1n, timelock],
          value: amountWei,
          gas: 450_000n,
          nonce,
        });
      }).catch((err) => {
        throw isAmbiguousSubmissionError(err) ? markSubmittedError(err) : err;
      });

      let lockId: bigint | null = null;
      try {
        const createReceipt = await publicClient.waitForTransactionReceipt({ hash: createTxHash });
        if (createReceipt.status !== 'success') {
          throw new Error(`createAtomicYieldLock reverted (tx ${createTxHash})`);
        }
        for (const log of createReceipt.logs) {
          if (log.address.toLowerCase() !== vaultAddress.toLowerCase()) continue;
          try {
            const decoded = decodeEventLog({
              abi: NOIR_YIELD_VAULT_ABI,
              eventName: 'AtomicYieldLockCreated',
              data: log.data,
              topics: log.topics,
            });
            lockId = decoded.args.lockId;
            break;
          } catch {
            // Skip unrelated logs
          }
        }
        if (lockId === null) {
          throw new Error('AtomicYieldLockCreated event missing from receipt');
        }

        const settleTxHash = await retryNonceOperation(async () => {
          const nonce = await getPendingNonce();
          return walletClient.writeContract({
            address: vaultAddress,
            abi: NOIR_YIELD_VAULT_ABI,
            functionName: 'settleAtomicLockToYield',
            args: [lockId!, preimage],
            gas: 1_400_000n,
            nonce,
          });
        });
        const settleReceipt = await publicClient.waitForTransactionReceipt({ hash: settleTxHash });
        if (settleReceipt.status !== 'success') {
          throw new Error(`settleAtomicLockToYield reverted (tx ${settleTxHash})`);
        }

        return {
          lockId: lockId.toString(),
          createTxHash,
          settleTxHash,
          hashlock,
          preimage,
        };
      } catch (err) {
        const recovery: AtomicLockRecovery = {
          createTxHash,
          lockId: lockId !== null ? lockId.toString() : null,
          hashlock,
          timelock: timelock.toString(),
          preimage,
          recoveryHint:
            lockId !== null
              ? 'Call settleAtomicLockToYield(lockId, preimage) before timelock expires, or expireAtomicLock(lockId) and claimRefund() after timelock.'
              : 'Inspect createTxHash logs to recover lockId, then call settleAtomicLockToYield(lockId, preimage) or expireAtomicLock(lockId) after timelock.',
        };
        throw markSubmittedError(err, recovery);
      }
    },
  };
}

function errorResponse(status: number, error: string, message: string, extra?: Record<string, unknown>) {
  return NextResponse.json({ error, message, ...extra }, { status });
}

export async function handleJudgeRelay(req: Request): Promise<Response> {
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return errorResponse(400, 'InvalidJson', 'Request body must be valid JSON.');
  }

  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return errorResponse(400, 'InvalidPayload', 'Request body must be a JSON object.');
  }

  // 1. Refuse any payload carrying private witness material or private keys.
  const forbiddenKey = findForbiddenSecretKey(rawBody);
  if (forbiddenKey) {
    return errorResponse(
      400,
      'PrivateSecretForbidden',
      `Forbidden secret field "${forbiddenKey}" rejected. Secrets must never leave the browser.`,
      { forbiddenKey },
    );
  }

  const body = rawBody as Record<string, unknown>;
  const config = (customDeps.getConfig ?? getVaultConfig)();
  const nowMs = (customDeps.now ?? Date.now)();

  // 2. Strictly pin execution to BSC Testnet (chainId 97).
  if (config.chainId !== BSC_TESTNET_CHAIN_ID) {
    return errorResponse(
      403,
      'UnsupportedChain',
      `judge-relay is locked to BSC Testnet (chainId ${BSC_TESTNET_CHAIN_ID}), but server config has chainId ${config.chainId}.`,
    );
  }
  if (body.chainId !== undefined && Number(body.chainId) !== BSC_TESTNET_CHAIN_ID) {
    return errorResponse(
      403,
      'UnsupportedChain',
      `judge-relay only operates on BSC Testnet (chainId ${BSC_TESTNET_CHAIN_ID}).`,
    );
  }

  // 3. Per-IP fixed-window rate limit.
  const clientIp = getClientIp(req);
  const rate = defaultRateLimiter.consume(clientIp, nowMs);
  if (!rate.allowed) {
    return NextResponse.json(
      {
        error: 'RateLimitExceeded',
        message: 'Too many judge-relay requests from this IP. Please retry shortly.',
        retryAfterSeconds: rate.retryAfterSeconds,
      },
      {
        status: 429,
        headers: { 'Retry-After': String(rate.retryAfterSeconds) },
      },
    );
  }

  const action = body.action;
  if (
    action !== 'deposit' &&
    action !== 'yieldEpoch' &&
    action !== 'relayWithdraw' &&
    action !== 'atomicLockDemo'
  ) {
    return errorResponse(
      400,
      'InvalidAction',
      'action must be one of: deposit, yieldEpoch, relayWithdraw, atomicLockDemo.',
    );
  }

  // 4. Validate action-specific parameters and value caps BEFORE checking sponsor config.
  let amountWei = 0n;
  let preCommitment: bigint | null = null;
  let withdrawInput: Omit<RelayWithdrawParams, 'ext'> & {
    rawExt: {
      recipient: `0x${string}`;
      relayer?: `0x${string}`;
      relayerFeeBps: bigint;
      exitMode: number;
      zecMemoHash: `0x${string}`;
    };
  } | null = null;

  if (action === 'deposit') {
    const parsedAmount = parseAmountWei(body.amountWei, JUDGE_RELAY_LIMITS.depositWei);
    if (parsedAmount === null || parsedAmount === 0n) {
      return errorResponse(400, 'InvalidAmount', 'amountWei must be a positive integer string.');
    }
    if (parsedAmount > JUDGE_RELAY_LIMITS.maxTxWei) {
      return errorResponse(
        400,
        'AmountCapExceeded',
        `Per-transaction cap is ${JUDGE_RELAY_LIMITS.maxTxWei.toString()} wei (0.002 tBNB).`,
      );
    }
    if (parsedAmount < JUDGE_RELAY_LIMITS.minDepositWei) {
      return errorResponse(
        400,
        'DepositTooSmall',
        `Minimum vault deposit is ${JUDGE_RELAY_LIMITS.minDepositWei.toString()} wei (0.0005 tBNB).`,
      );
    }
    preCommitment = parseFieldElement(body.preCommitment);
    if (preCommitment === null) {
      return errorResponse(
        400,
        'InvalidPreCommitment',
        'preCommitment must be a non-zero BN254 scalar field element.',
      );
    }
    amountWei = parsedAmount;
  } else if (action === 'yieldEpoch') {
    const parsedAmount = parseAmountWei(body.amountWei, JUDGE_RELAY_LIMITS.yieldEpochWei);
    if (parsedAmount === null || parsedAmount === 0n) {
      return errorResponse(400, 'InvalidAmount', 'amountWei must be a positive integer string.');
    }
    if (parsedAmount > JUDGE_RELAY_LIMITS.maxTxWei) {
      return errorResponse(
        400,
        'AmountCapExceeded',
        `Per-transaction cap is ${JUDGE_RELAY_LIMITS.maxTxWei.toString()} wei (0.002 tBNB).`,
      );
    }
    amountWei = parsedAmount;
  } else if (action === 'atomicLockDemo') {
    const parsedAmount = parseAmountWei(body.amountWei, JUDGE_RELAY_LIMITS.atomicLockWei);
    if (parsedAmount === null || parsedAmount === 0n) {
      return errorResponse(400, 'InvalidAmount', 'amountWei must be a positive integer string.');
    }
    if (parsedAmount > JUDGE_RELAY_LIMITS.maxTxWei) {
      return errorResponse(
        400,
        'AmountCapExceeded',
        `Per-transaction cap is ${JUDGE_RELAY_LIMITS.maxTxWei.toString()} wei (0.002 tBNB).`,
      );
    }
    if (parsedAmount < JUDGE_RELAY_LIMITS.minDepositWei) {
      return errorResponse(
        400,
        'DepositTooSmall',
        `Minimum atomic lock amount is ${JUDGE_RELAY_LIMITS.minDepositWei.toString()} wei (0.0005 tBNB).`,
      );
    }
    preCommitment = parseFieldElement(body.preCommitment);
    if (preCommitment === null) {
      return errorResponse(
        400,
        'InvalidPreCommitment',
        'preCommitment must be a non-zero BN254 scalar field element.',
      );
    }
    amountWei = parsedAmount;
  } else {
    const a = parseUintPair(body.a);
    const b = parseUint2x2(body.b);
    const c = parseUintPair(body.c);
    const root = parseFieldElement(body.root);
    const nullifierHash = parseFieldElement(body.nullifierHash);
    const withdrawnShares = parseUint256(body.withdrawnShares);
    const newCommitment = parseFieldElement(body.newCommitment, true);

    if (!a || !b || !c || !root || !nullifierHash || withdrawnShares === null || withdrawnShares === 0n || newCommitment === null) {
      return errorResponse(400, 'InvalidProofPayload', 'Missing or malformed Groth16 withdrawal proof parameters.');
    }

    const ext = body.ext as Record<string, unknown> | undefined;
    if (!ext || typeof ext !== 'object') {
      return errorResponse(400, 'InvalidExtData', 'ext metadata object is required.');
    }

    const recipient = typeof ext.recipient === 'string' && HEX_ADDRESS_RE.test(ext.recipient.trim())
      ? (ext.recipient.trim() as `0x${string}`)
      : null;
    if (!recipient || recipient.toLowerCase() === zeroAddress) {
      return errorResponse(400, 'InvalidRecipient', 'ext.recipient must be a non-zero EVM address.');
    }

    const feeBps = parseUint256(ext.relayerFeeBps);
    if (feeBps === null) {
      return errorResponse(400, 'InvalidRelayerFee', 'ext.relayerFeeBps must be a non-negative integer.');
    }
    if (feeBps > BigInt(JUDGE_RELAY_LIMITS.maxRelayerFeeBps)) {
      return errorResponse(
        400,
        'RelayerFeeTooHigh',
        `relayerFeeBps (${feeBps.toString()}) exceeds max ${JUDGE_RELAY_LIMITS.maxRelayerFeeBps} bps (5%).`,
      );
    }

    let relayer: `0x${string}` | undefined;
    if (ext.relayer !== undefined && ext.relayer !== null && ext.relayer !== '') {
      if (typeof ext.relayer !== 'string' || !HEX_ADDRESS_RE.test(ext.relayer.trim())) {
        return errorResponse(400, 'InvalidRelayer', 'ext.relayer must be a valid EVM address.');
      }
      relayer = ext.relayer.trim() as `0x${string}`;
    }

    const exitMode = Number(ext.exitMode);
    if (exitMode !== 0 && exitMode !== 1 && exitMode !== 2) {
      return errorResponse(400, 'InvalidExitMode', 'ext.exitMode must be 0, 1, or 2 (dust burn).');
    }

    const zecMemoHash =
      typeof ext.zecMemoHash === 'string' && HEX_BYTES32_RE.test(ext.zecMemoHash.trim())
        ? (ext.zecMemoHash.trim() as `0x${string}`)
        : null;
    if (!zecMemoHash) {
      return errorResponse(400, 'InvalidZecMemoHash', 'ext.zecMemoHash must be a 32-byte hex string.');
    }
    if (exitMode === 1 && BigInt(zecMemoHash) === 0n) {
      return errorResponse(400, 'InvalidZecMemoHash', 'ext.zecMemoHash cannot be zero when exitMode is 1.');
    }

    withdrawInput = {
      a,
      b,
      c,
      root,
      nullifierHash,
      withdrawnShares,
      newCommitment,
      rawExt: {
        recipient,
        relayer,
        relayerFeeBps: feeBps,
        exitMode,
        zecMemoHash,
      },
    };
  }

  // 5. Verify sponsor key and deployed vault address before executing.
  const sponsorKey = (customDeps.getSponsorKey ?? readDefaultSponsorKey)();
  if (!sponsorKey || !config.vaultAddress) {
    return errorResponse(
      503,
      'RelayNotConfigured',
      !sponsorKey
        ? 'BSC Testnet sponsor key is not configured on this server.'
        : 'NoirYieldVault address is not configured yet (pending deployment).',
    );
  }

  const executor =
    customDeps.executor ?? createViemExecutor(config, sponsorKey, config.vaultAddress);

  if (action === 'relayWithdraw' && withdrawInput) {
    const requestedRelayer = withdrawInput.rawExt.relayer;
    if (withdrawInput.rawExt.relayerFeeBps > 0n && (!requestedRelayer || requestedRelayer.toLowerCase() === zeroAddress)) {
      return errorResponse(400, 'UnauthorizedRelayer', 'ext.relayer must match the sponsor address when relayerFeeBps > 0.');
    }
    if (
      requestedRelayer &&
      requestedRelayer.toLowerCase() !== zeroAddress &&
      requestedRelayer.toLowerCase() !== executor.sponsorAddress.toLowerCase()
    ) {
      return errorResponse(
        400,
        'RelayerMismatch',
        'ext.relayer must match the server sponsor wallet address (or 0x0 with 0 fee).',
      );
    }
  }

  // 6. Enforce daily sponsor budget and serialize all wallet TXs through FIFO mutex.
  return judgeRelayQueue.enqueue(async () => {
    const reserved = amountWei > 0n ? defaultDailyBudget.reserve(amountWei, nowMs) : true;
    if (!reserved) {
      return errorResponse(
        429,
        'DailyBudgetExceeded',
        'Daily judge-relay tBNB budget cap (0.05 tBNB) has been reached.',
        {
          dailyCapWei: JUDGE_RELAY_LIMITS.dailyBudgetWei.toString(),
          remainingWei: defaultDailyBudget.remaining(nowMs).toString(),
        },
      );
    }

    try {
      if (action === 'deposit') {
        const { txHash } = await executor.deposit({
          preCommitment: preCommitment!,
          amountWei,
        });
        return NextResponse.json({
          ok: true,
          action,
          chainId: BSC_TESTNET_CHAIN_ID,
          txHash,
          amountWei: amountWei.toString(),
          explorerUrl: `${config.explorerUrl}/tx/${txHash}`,
        });
      }

      if (action === 'yieldEpoch') {
        const { txHash } = await executor.yieldEpoch({ amountWei });
        return NextResponse.json({
          ok: true,
          action,
          chainId: BSC_TESTNET_CHAIN_ID,
          txHash,
          amountWei: amountWei.toString(),
          explorerUrl: `${config.explorerUrl}/tx/${txHash}`,
        });
      }

      if (action === 'atomicLockDemo') {
        const preimageBuf = randomBytes(32);
        const preimage = `0x${preimageBuf.toString('hex')}` as `0x${string}`;
        const hashlock = `0x${createHash('sha256').update(preimageBuf).digest('hex')}` as `0x${string}`;
        const providedRecovery =
          typeof body.recoveryCommitment === 'string' && HEX_BYTES32_RE.test(body.recoveryCommitment.trim())
            ? (body.recoveryCommitment.trim() as `0x${string}`)
            : null;
        if (body.recoveryCommitment !== undefined && (!providedRecovery || BigInt(providedRecovery) === 0n)) {
          return errorResponse(
            400,
            'InvalidRecoveryCommitment',
            'recoveryCommitment must be a non-zero 32-byte hex string.',
          );
        }
        const recoveryCommitment =
          providedRecovery ??
          (`0x${createHash('sha256').update(randomBytes(32)).digest('hex')}` as `0x${string}`);
        const timelock = BigInt(Math.floor(nowMs / 1000) + JUDGE_RELAY_LIMITS.atomicLockTtlSeconds);

        const result = await executor.atomicLockDemo({
          preCommitment: preCommitment!,
          recoveryCommitment,
          amountWei,
          hashlock,
          preimage,
          timelock,
        });

        return NextResponse.json({
          ok: true,
          action,
          chainId: BSC_TESTNET_CHAIN_ID,
          amountWei: amountWei.toString(),
          lockId: result.lockId,
          hashlock: result.hashlock,
          preimage: result.preimage,
          createTxHash: result.createTxHash,
          settleTxHash: result.settleTxHash,
          explorerUrl: `${config.explorerUrl}/tx/${result.settleTxHash}`,
          createExplorerUrl: `${config.explorerUrl}/tx/${result.createTxHash}`,
        });
      }

      const extRelayer = withdrawInput!.rawExt.relayer ?? zeroAddress;
      const { txHash } = await executor.relayWithdraw({
        a: withdrawInput!.a,
        b: withdrawInput!.b,
        c: withdrawInput!.c,
        root: withdrawInput!.root,
        nullifierHash: withdrawInput!.nullifierHash,
        withdrawnShares: withdrawInput!.withdrawnShares,
        newCommitment: withdrawInput!.newCommitment,
        ext: {
          recipient: withdrawInput!.rawExt.recipient,
          relayer: extRelayer,
          relayerFeeBps: withdrawInput!.rawExt.relayerFeeBps,
          exitMode: withdrawInput!.rawExt.exitMode,
          zecMemoHash: withdrawInput!.rawExt.zecMemoHash,
        },
      });

      return NextResponse.json({
        ok: true,
        action,
        chainId: BSC_TESTNET_CHAIN_ID,
        txHash,
        relayer: executor.sponsorAddress,
        explorerUrl: `${config.explorerUrl}/tx/${txHash}`,
      });
    } catch (err) {
      const errRecord = err && typeof err === 'object'
        ? (err as { txSubmitted?: boolean; recovery?: AtomicLockRecovery })
        : {};
      const submitted = Boolean(errRecord.txSubmitted) || isAmbiguousSubmissionError(err);
      if (amountWei > 0n && !submitted) {
        defaultDailyBudget.refund(amountWei, nowMs);
      }
      const message = err instanceof Error ? err.message : 'Relay transaction failed.';
      if (errRecord.recovery) {
        console.error('[judge-relay] atomicLockDemo partial failure:', {
          message,
          ...errRecord.recovery,
        });
        return errorResponse(502, 'RelayTransactionFailed', message, {
          txSubmitted: true,
          recovery: errRecord.recovery,
        });
      }
      return errorResponse(502, 'RelayTransactionFailed', message, submitted ? { txSubmitted: true } : undefined);
    }
  });
}
