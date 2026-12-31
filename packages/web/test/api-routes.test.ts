import { createHash } from 'crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DailySpendLedger,
  FixedWindowRateLimiter,
  RelayQueue,
  isAmbiguousSubmissionError,
  isRetryableNonceError,
  retryNonceOperation,
} from '../src/lib/relay-queue';
import {
  getClientIp,
  handleJudgeRelay,
  resetJudgeRelayState,
  setJudgeRelayDeps,
} from '../src/lib/judge-relay';
import {
  classifyZcashExposure,
  handleZcashTx,
  resetZcashTxState,
  setZcashTxFetch,
} from '../src/lib/zcash-tx';
import {
  handleOneClickPrices,
  handleOneClickQuote,
  handleOneClickStatus,
  resetOneClickDeps,
  setOneClickFetch,
} from '../src/lib/oneclick-proxy';
import {
  handleMainnetZapGet,
  handleMainnetZapPost,
  resetMainnetZapState,
  setMainnetZapDeps,
} from '../src/lib/mainnet-zap';
import {
  BSC_MAINNET_USDC_ADDRESS,
  BSC_MAINNET_USDT_ADDRESS,
  getMainnetDualVaults,
} from '../src/lib/vault-config';
import { JUDGE_RELAY_LIMITS, ONECLICK_EXTENDED_ASSETS } from '../src/lib/vault-config';
import {
  V32_LOCKED_VAULT_ADDRESS,
  V32_SEED_LEAVES,
  VHUSDC_SEED_DEPOSITS,
  VHUSDC_SEED_LEAVES,
  getMainnetVaultMerkleSnapshot,
  getVaultMerkleSnapshot,
  resetMerkleIndexerCache,
} from '../src/lib/merkle-indexer';
import { PoseidonMerkleTree } from '../src/lib/zk-prover';
import { aggregateExits } from '../src/lib/vault-counters';

const VALID_TXID = 'a'.repeat(64);
const VALID_PRECOMMITMENT = '123456789012345678901234567890';
const SPONSOR_ADDR = '0x1111111111111111111111111111111111111111';
const RECIPIENT_ADDR = '0x2222222222222222222222222222222222222222';
const VAULT_ADDR = '0x3333333333333333333333333333333333333333';

function jsonPost(url: string, body: unknown, headers: Record<string, string> = {}): Request {
  return new Request(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

function makeMockExecutor(overrides: Partial<Record<string, ReturnType<typeof vi.fn>>> = {}) {
  return {
    sponsorAddress: SPONSOR_ADDR as `0x${string}`,
    deposit: overrides.deposit ?? vi.fn().mockResolvedValue({ txHash: '0xdep1' }),
    yieldEpoch: overrides.yieldEpoch ?? vi.fn().mockResolvedValue({ txHash: '0xyld1' }),
    relayWithdraw: overrides.relayWithdraw ?? vi.fn().mockResolvedValue({ txHash: '0xwdr1' }),
    atomicLockDemo:
      overrides.atomicLockDemo ??
      vi.fn().mockImplementation(async ({ hashlock, preimage }: { hashlock: `0x${string}`; preimage: `0x${string}` }) => ({
        lockId: '7',
        createTxHash: '0xlock1',
        settleTxHash: '0xsettle1',
        hashlock,
        preimage,
      })),
  };
}

describe('relay-queue', () => {
  it('serializes 3 concurrent async calls strictly in FIFO order with max concurrency 1', async () => {
    const queue = new RelayQueue();
    const starts: number[] = [];
    const ends: number[] = [];
    let active = 0;
    let peakActive = 0;

    const task = (id: number, delayMs: number) =>
      queue.enqueue(async () => {
        active += 1;
        peakActive = Math.max(peakActive, active);
        starts.push(id);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        ends.push(id);
        active -= 1;
        return id;
      });

    const results = await Promise.all([task(1, 35), task(2, 10), task(3, 0)]);

    expect(results).toEqual([1, 2, 3]);
    expect(starts).toEqual([1, 2, 3]);
    expect(ends).toEqual([1, 2, 3]);
    expect(peakActive).toBe(1);
  });

  it('continues draining FIFO queue after a rejected task', async () => {
    const queue = new RelayQueue();
    const order: string[] = [];

    const p1 = queue
      .enqueue(async () => {
        order.push('t1');
        throw new Error('boom');
      })
      .catch(() => 'recovered');

    const p2 = queue.enqueue(async () => {
      order.push('t2');
      return 'ok';
    });

    expect(await p1).toBe('recovered');
    expect(await p2).toBe('ok');
    expect(order).toEqual(['t1', 't2']);
  });

  it('retries once on simulated nonce too low error and succeeds', async () => {
    const queue = new RelayQueue();
    let attempts = 0;

    const result = await queue.enqueueWithNonceRetry(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('nonce too low: address 0xabc current nonce 5 tx nonce 4');
      }
      return '0xsuccess';
    }, 2);

    expect(result).toBe('0xsuccess');
    expect(attempts).toBe(2);
  });

  it('treats already known and replacement transaction underpriced as non-retryable ambiguous submissions and caps nonce retries at 2', async () => {
    expect(isRetryableNonceError(new Error('nonce too low'))).toBe(true);
    expect(isRetryableNonceError(new Error('nonce has already been used'))).toBe(true);
    expect(isRetryableNonceError(new Error('replacement transaction underpriced'))).toBe(false);
    expect(isRetryableNonceError(new Error('already known'))).toBe(false);
    expect(isAmbiguousSubmissionError(new Error('replacement transaction underpriced'))).toBe(true);
    expect(isAmbiguousSubmissionError(new Error('already known'))).toBe(true);
    expect(isAmbiguousSubmissionError(new Error('insufficient funds'))).toBe(false);
    expect(isRetryableNonceError(new Error('insufficient funds'))).toBe(false);

    let ambiguousAttempts = 0;
    await expect(
      retryNonceOperation(async () => {
        ambiguousAttempts += 1;
        throw new Error('already known');
      }, 2),
    ).rejects.toThrow(/already known/i);
    expect(ambiguousAttempts).toBe(1);

    const queue = new RelayQueue();
    let attempts = 0;

    await expect(
      queue.enqueueWithNonceRetry(async () => {
        attempts += 1;
        throw new Error('nonce too low');
      }, 2),
    ).rejects.toThrow(/nonce too low/i);

    expect(attempts).toBe(3); // initial + 2 retries
  });

  it('enforces daily spend ledger rollover and refund semantics', () => {
    const ledger = new DailySpendLedger(5_000n);
    const day1 = Date.UTC(2026, 11, 18, 12, 0, 0);
    const day2 = Date.UTC(2026, 11, 19, 0, 0, 1);

    expect(ledger.reserve(3_000n, day1)).toBe(true);
    expect(ledger.reserve(3_000n, day1)).toBe(false);
    ledger.refund(3_000n, day1);
    expect(ledger.reserve(5_000n, day1)).toBe(true);
    expect(ledger.reserve(1n, day2)).toBe(true);
  });

  it('enforces fixed-window rate limit per IP and caps bucket count via eviction', () => {
    const limiter = new FixedWindowRateLimiter(2, 60_000, 3);
    const now = 1_000;
    expect(limiter.consume('1.2.3.4', now).allowed).toBe(true);
    expect(limiter.consume('1.2.3.4', now + 10).allowed).toBe(true);
    const blocked = limiter.consume('1.2.3.4', now + 20);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect(limiter.consume('5.6.7.8', now + 20).allowed).toBe(true);
    expect(limiter.consume('9.9.9.9', now + 21).allowed).toBe(true);
    expect(limiter.size()).toBe(3);
    // Adding a 4th distinct key evicts the oldest ('1.2.3.4')
    expect(limiter.consume('8.8.8.8', now + 22).allowed).toBe(true);
    expect(limiter.size()).toBe(3);
    expect(limiter.consume('1.2.3.4', now + 23).allowed).toBe(true);
    expect(limiter.consume('5.6.7.8', now + 60_001).allowed).toBe(true);
  });
});

describe('/api/judge-relay', () => {
  beforeEach(() => {
    resetJudgeRelayState();
    setJudgeRelayDeps({
      getConfig: () => ({
        chainId: 97,
        network: 'bscTestnet',
        status: 'deployed',
        rpcUrl: 'https://data-seed-prebsc-1-s1.bnbchain.org:8545',
        explorerUrl: 'https://testnet.bscscan.com',
        venusVbnb: '0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c',
        vaultAddress: VAULT_ADDR as `0x${string}`,
        adapterAddress: null,
        spendVerifierAddress: null,
        auditVerifierAddress: null,
        domain: '123',
        demoTxs: null,
        auditProofFixture: null,
        spendProofFixture: null,
      }),
      getSponsorKey: () => `0x${'1'.repeat(64)}` as `0x${string}`,
      executor: makeMockExecutor(),
    });
  });

  afterEach(() => {
    resetJudgeRelayState();
  });

  it('rejects payloads containing forbidden secret keys (top-level and nested) with HTTP 400', async () => {
    const payloads = [
      { action: 'deposit', preCommitment: VALID_PRECOMMITMENT, spendSecret: 'secret' },
      { action: 'deposit', preCommitment: VALID_PRECOMMITMENT, noteSalt: 'salt' },
      { action: 'deposit', preCommitment: VALID_PRECOMMITMENT, nested: { arr: [{ pathElements: ['1'] }] } },
      { action: 'deposit', preCommitment: VALID_PRECOMMITMENT, meta: { pathIndices: [0, 1] } },
      { action: 'deposit', preCommitment: VALID_PRECOMMITMENT, auth: { privateKey: '0xdead' } },
    ];

    for (const payload of payloads) {
      const res = await handleJudgeRelay(jsonPost('http://localhost/api/judge-relay', payload));
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.error).toBe('PrivateSecretForbidden');
    }
  });

  it('rejects amounts greater than 0.002 tBNB with HTTP 400', async () => {
    const overCap = (JUDGE_RELAY_LIMITS.maxTxWei + 1n).toString();
    const res = await handleJudgeRelay(
      jsonPost('http://localhost/api/judge-relay', {
        action: 'deposit',
        chainId: 97,
        preCommitment: VALID_PRECOMMITMENT,
        amountWei: overCap,
      }),
    );

    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe('AmountCapExceeded');
  });

  it('rejects non-testnet chainId in payload and non-testnet server config with HTTP 403', async () => {
    const resBody = await handleJudgeRelay(
      jsonPost('http://localhost/api/judge-relay', {
        action: 'yieldEpoch',
        chainId: 56,
      }),
    );
    expect(resBody.status).toBe(403);

    setJudgeRelayDeps({
      getConfig: () => ({
        chainId: 56,
        network: 'bscMainnet',
        status: 'deployed',
        rpcUrl: 'https://bsc-dataseed.binance.org',
        explorerUrl: 'https://bscscan.com',
        venusVbnb: '0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c',
        vaultAddress: VAULT_ADDR as `0x${string}`,
        adapterAddress: null,
        spendVerifierAddress: null,
        auditVerifierAddress: null,
        domain: '123',
        demoTxs: null,
        auditProofFixture: null,
        spendProofFixture: null,
      }),
      getSponsorKey: () => `0x${'1'.repeat(64)}` as `0x${string}`,
      executor: makeMockExecutor(),
    });

    const resCfg = await handleJudgeRelay(
      jsonPost('http://localhost/api/judge-relay', {
        action: 'yieldEpoch',
        chainId: 97,
      }),
    );
    expect(resCfg.status).toBe(403);
  });

  it('enforces per-IP rate limits with HTTP 429', async () => {
    for (let i = 0; i < JUDGE_RELAY_LIMITS.rateLimitMax; i += 1) {
      const res = await handleJudgeRelay(
        jsonPost(
          'http://localhost/api/judge-relay',
          { action: 'yieldEpoch', chainId: 97 },
          { 'x-forwarded-for': '203.0.113.10' },
        ),
      );
      expect(res.status).toBe(200);
    }

    const blocked = await handleJudgeRelay(
      jsonPost(
        'http://localhost/api/judge-relay',
        { action: 'yieldEpoch', chainId: 97 },
        { 'x-forwarded-for': '203.0.113.10' },
      ),
    );
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBeTruthy();
  });

  it('enforces cumulative daily budget cap of 0.05 tBNB', async () => {
    // 25 deposits of 0.002 tBNB = 0.05 tBNB across distinct IPs
    for (let i = 0; i < 25; i += 1) {
      const res = await handleJudgeRelay(
        jsonPost(
          'http://localhost/api/judge-relay',
          {
            action: 'deposit',
            chainId: 97,
            preCommitment: VALID_PRECOMMITMENT,
            amountWei: JUDGE_RELAY_LIMITS.maxTxWei.toString(),
          },
          { 'x-forwarded-for': `198.51.100.${i + 1}` },
        ),
      );
      expect(res.status).toBe(200);
    }

    const blocked = await handleJudgeRelay(
      jsonPost(
        'http://localhost/api/judge-relay',
        {
          action: 'yieldEpoch',
          chainId: 97,
          amountWei: JUDGE_RELAY_LIMITS.yieldEpochWei.toString(),
        },
        { 'x-forwarded-for': '198.51.100.200' },
      ),
    );
    expect(blocked.status).toBe(429);
    const body = await blocked.json();
    expect(body.error).toBe('DailyBudgetExceeded');
  });

  it('returns clean HTTP 503 when sponsor key or vault address is missing', async () => {
    setJudgeRelayDeps({
      getSponsorKey: () => null,
      executor: null,
    });
    const resNoKey = await handleJudgeRelay(
      jsonPost('http://localhost/api/judge-relay', {
        action: 'deposit',
        chainId: 97,
        preCommitment: VALID_PRECOMMITMENT,
      }),
    );
    expect(resNoKey.status).toBe(503);

    setJudgeRelayDeps({
      getSponsorKey: () => `0x${'1'.repeat(64)}` as `0x${string}`,
      getConfig: () => ({
        chainId: 97,
        network: 'bscTestnet',
        status: 'pending_deploy',
        rpcUrl: 'https://data-seed-prebsc-1-s1.bnbchain.org:8545',
        explorerUrl: 'https://testnet.bscscan.com',
        venusVbnb: '0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c',
        vaultAddress: null,
        adapterAddress: null,
        spendVerifierAddress: null,
        auditVerifierAddress: null,
        domain: null,
        demoTxs: null,
        auditProofFixture: null,
        spendProofFixture: null,
      }),
      executor: null,
    });
    const resNoVault = await handleJudgeRelay(
      jsonPost('http://localhost/api/judge-relay', {
        action: 'deposit',
        chainId: 97,
        preCommitment: VALID_PRECOMMITMENT,
      }),
    );
    expect(resNoVault.status).toBe(503);
  });

  it('supports atomicLockDemo with sha256(preimage) === hashlock and rejects relayWithdraw fee > 500 bps', async () => {
    const atomicLockDemo = vi.fn().mockImplementation(async (args) => ({
      lockId: '42',
      createTxHash: '0xcreate42',
      settleTxHash: '0xsettle42',
      hashlock: args.hashlock,
      preimage: args.preimage,
    }));
    setJudgeRelayDeps({ executor: makeMockExecutor({ atomicLockDemo }) });

    const lockRes = await handleJudgeRelay(
      jsonPost('http://localhost/api/judge-relay', {
        action: 'atomicLockDemo',
        chainId: 97,
        preCommitment: VALID_PRECOMMITMENT,
      }),
    );
    expect(lockRes.status).toBe(200);
    const lockBody = await lockRes.json();
    expect(lockBody.lockId).toBe('42');
    expect(lockBody.createTxHash).toBe('0xcreate42');
    expect(lockBody.settleTxHash).toBe('0xsettle42');
    const preimageBytes = Buffer.from(lockBody.preimage.slice(2), 'hex');
    const expectedHashlock = `0x${createHash('sha256').update(preimageBytes).digest('hex')}`;
    expect(lockBody.hashlock).toBe(expectedHashlock);

    const badFeeRes = await handleJudgeRelay(
      jsonPost('http://localhost/api/judge-relay', {
        action: 'relayWithdraw',
        chainId: 97,
        a: ['1', '2'],
        b: [
          ['3', '4'],
          ['5', '6'],
        ],
        c: ['7', '8'],
        root: '9',
        nullifierHash: '10',
        withdrawnShares: '11',
        newCommitment: '0',
        ext: {
          recipient: RECIPIENT_ADDR,
          relayer: SPONSOR_ADDR,
          relayerFeeBps: 501,
          exitMode: 0,
          zecMemoHash: `0x${'0'.repeat(64)}`,
        },
      }),
    );
    expect(badFeeRes.status).toBe(400);
    const badFeeBody = await badFeeRes.json();
    expect(badFeeBody.error).toBe('RelayerFeeTooHigh');

    const okWithdrawRes = await handleJudgeRelay(
      jsonPost('http://localhost/api/judge-relay', {
        action: 'relayWithdraw',
        chainId: 97,
        a: ['1', '2'],
        b: [
          ['3', '4'],
          ['5', '6'],
        ],
        c: ['7', '8'],
        root: '9',
        nullifierHash: '10',
        withdrawnShares: '11',
        newCommitment: '0',
        ext: {
          recipient: RECIPIENT_ADDR,
          relayer: SPONSOR_ADDR,
          relayerFeeBps: 100,
          exitMode: 0,
          zecMemoHash: `0x${'0'.repeat(64)}`,
        },
      }),
    );
    expect(okWithdrawRes.status).toBe(200);
    const okWithdrawBody = await okWithdrawRes.json();
    expect(okWithdrawBody.txHash).toBe('0xwdr1');
    expect(okWithdrawBody.relayer).toBe(SPONSOR_ADDR);
  });

  it('extracts rightmost x-forwarded-for IP and prefers trusted platform headers so spoofing leftmost fails', async () => {
    expect(
      getClientIp(
        new Request('http://localhost/api/judge-relay', {
          headers: { 'x-forwarded-for': '10.0.0.1, 203.0.113.99' },
        }),
      ),
    ).toBe('203.0.113.99');

    expect(
      getClientIp(
        new Request('http://localhost/api/judge-relay', {
          headers: {
            'x-vercel-forwarded-for': '198.51.100.77',
            'x-forwarded-for': '10.0.0.2, 203.0.113.99',
          },
        }),
      ),
    ).toBe('198.51.100.77');

    // Spoofing leftmost x-forwarded-for across 20 requests must still hit 429 on the 21st.
    for (let i = 0; i < JUDGE_RELAY_LIMITS.rateLimitMax; i += 1) {
      const res = await handleJudgeRelay(
        jsonPost(
          'http://localhost/api/judge-relay',
          { action: 'yieldEpoch', chainId: 97 },
          { 'x-forwarded-for': `10.10.10.${i}, 203.0.113.99` },
        ),
      );
      expect(res.status).toBe(200);
    }

    const blocked = await handleJudgeRelay(
      jsonPost(
        'http://localhost/api/judge-relay',
        { action: 'yieldEpoch', chainId: 97 },
        { 'x-forwarded-for': '10.10.10.250, 203.0.113.99' },
      ),
    );
    expect(blocked.status).toBe(429);
  });

  it('does not refund daily budget when executor throws txSubmitted=true or already known error', async () => {
    const submittedErr = Object.assign(new Error('RPC timeout after broadcast'), {
      txSubmitted: true,
    });
    const depositMock = vi.fn().mockResolvedValue({ txHash: '0xdep' });
    setJudgeRelayDeps({ executor: makeMockExecutor({ deposit: depositMock }) });

    // Spend 23 * 0.002 = 0.046 tBNB (0.004 tBNB remaining)
    for (let i = 0; i < 23; i += 1) {
      const res = await handleJudgeRelay(
        jsonPost(
          'http://localhost/api/judge-relay',
          {
            action: 'deposit',
            chainId: 97,
            preCommitment: VALID_PRECOMMITMENT,
            amountWei: JUDGE_RELAY_LIMITS.maxTxWei.toString(),
          },
          { 'x-real-ip': `198.51.100.${i + 1}` },
        ),
      );
      expect(res.status).toBe(200);
    }

    // 24th: txSubmitted=true consumes 0.002 -> 0.002 left (must NOT refund)
    depositMock.mockRejectedValueOnce(submittedErr);
    const resSubmitted = await handleJudgeRelay(
      jsonPost(
        'http://localhost/api/judge-relay',
        {
          action: 'deposit',
          chainId: 97,
          preCommitment: VALID_PRECOMMITMENT,
          amountWei: JUDGE_RELAY_LIMITS.maxTxWei.toString(),
        },
        { 'x-real-ip': '198.51.100.100' },
      ),
    );
    expect(resSubmitted.status).toBe(502);
    expect((await resSubmitted.json()).txSubmitted).toBe(true);

    // 25th: 'already known' consumes final 0.002 -> 0 left (must NOT retry or refund)
    depositMock.mockRejectedValueOnce(new Error('already known'));
    const resAmbiguous = await handleJudgeRelay(
      jsonPost(
        'http://localhost/api/judge-relay',
        {
          action: 'deposit',
          chainId: 97,
          preCommitment: VALID_PRECOMMITMENT,
          amountWei: JUDGE_RELAY_LIMITS.maxTxWei.toString(),
        },
        { 'x-real-ip': '198.51.100.101' },
      ),
    );
    expect(resAmbiguous.status).toBe(502);
    expect((await resAmbiguous.json()).txSubmitted).toBe(true);
    expect(depositMock).toHaveBeenCalledTimes(25);

    // 26th: daily budget must now be exhausted (proving neither failure refunded budget)
    const resExhausted = await handleJudgeRelay(
      jsonPost(
        'http://localhost/api/judge-relay',
        {
          action: 'deposit',
          chainId: 97,
          preCommitment: VALID_PRECOMMITMENT,
          amountWei: JUDGE_RELAY_LIMITS.maxTxWei.toString(),
        },
        { 'x-real-ip': '198.51.100.102' },
      ),
    );
    expect(resExhausted.status).toBe(429);
    expect((await resExhausted.json()).error).toBe('DailyBudgetExceeded');
  });

  it('rejects relayWithdraw on relayerMismatch, fee > 0 with zero relayer, exitMode=1 with zero memo, and uint256 overflow', async () => {
    const baseWithdraw = {
      action: 'relayWithdraw',
      chainId: 97,
      a: ['1', '2'],
      b: [
        ['3', '4'],
        ['5', '6'],
      ],
      c: ['7', '8'],
      root: '9',
      nullifierHash: '10',
      withdrawnShares: '11',
      newCommitment: '0',
      ext: {
        recipient: RECIPIENT_ADDR,
        relayer: SPONSOR_ADDR,
        relayerFeeBps: 100,
        exitMode: 0,
        zecMemoHash: `0x${'0'.repeat(64)}`,
      },
    };

    const mismatchRes = await handleJudgeRelay(
      jsonPost('http://localhost/api/judge-relay', {
        ...baseWithdraw,
        ext: { ...baseWithdraw.ext, relayer: '0x9999999999999999999999999999999999999999' },
      }),
    );
    expect(mismatchRes.status).toBe(400);
    expect((await mismatchRes.json()).error).toBe('RelayerMismatch');

    const zeroRelayerRes = await handleJudgeRelay(
      jsonPost('http://localhost/api/judge-relay', {
        ...baseWithdraw,
        ext: { ...baseWithdraw.ext, relayer: '0x0000000000000000000000000000000000000000' },
      }),
    );
    expect(zeroRelayerRes.status).toBe(400);
    expect((await zeroRelayerRes.json()).error).toBe('UnauthorizedRelayer');

    const zeroMemoRes = await handleJudgeRelay(
      jsonPost('http://localhost/api/judge-relay', {
        ...baseWithdraw,
        ext: { ...baseWithdraw.ext, exitMode: 1 },
      }),
    );
    expect(zeroMemoRes.status).toBe(400);
    expect((await zeroMemoRes.json()).error).toBe('InvalidZecMemoHash');

    const overflowRes = await handleJudgeRelay(
      jsonPost('http://localhost/api/judge-relay', {
        ...baseWithdraw,
        withdrawnShares: (1n << 256n).toString(),
      }),
    );
    expect(overflowRes.status).toBe(400);
    expect((await overflowRes.json()).error).toBe('InvalidProofPayload');
  });

  it('preserves createTxHash and recovery metadata on atomicLockDemo post-create failure', async () => {
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const atomicLockDemo = vi.fn().mockImplementation(async (args) => {
      throw Object.assign(new Error('settleAtomicLockToYield reverted'), {
        txSubmitted: true,
        recovery: {
          createTxHash: '0xcreate99',
          lockId: '99',
          hashlock: args.hashlock,
          timelock: args.timelock.toString(),
          preimage: args.preimage,
          recoveryHint: 'Call settleAtomicLockToYield(lockId, preimage) or expireAtomicLock(lockId).',
        },
      });
    });
    setJudgeRelayDeps({ executor: makeMockExecutor({ atomicLockDemo }) });

    const res = await handleJudgeRelay(
      jsonPost('http://localhost/api/judge-relay', {
        action: 'atomicLockDemo',
        chainId: 97,
        preCommitment: VALID_PRECOMMITMENT,
      }),
    );
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.txSubmitted).toBe(true);
    expect(body.recovery.createTxHash).toBe('0xcreate99');
    expect(body.recovery.lockId).toBe('99');
    expect(body.recovery.hashlock).toMatch(/^0x[0-9a-f]{64}$/);
    expect(body.recovery.preimage).toMatch(/^0x[0-9a-f]{64}$/);
    expect(body.recovery.timelock).toBeTruthy();
    expect(body.recovery.recoveryHint).toContain('settleAtomicLockToYield');
    expect(consoleSpy).toHaveBeenCalledTimes(1);
    consoleSpy.mockRestore();
  });
});

describe('/api/zcash/tx', () => {
  beforeEach(() => {
    resetZcashTxState();
  });

  afterEach(() => {
    resetZcashTxState();
  });

  it('rejects non-64-hex txid with HTTP 400', async () => {
    const resMissing = await handleZcashTx(new Request('http://localhost/api/zcash/tx'));
    expect(resMissing.status).toBe(400);

    const resShort = await handleZcashTx(new Request('http://localhost/api/zcash/tx?txid=abcd'));
    expect(resShort.status).toBe(400);

    const resNonHex = await handleZcashTx(
      new Request(`http://localhost/api/zcash/tx?txid=${'z'.repeat(64)}`),
    );
    expect(resNonHex.status).toBe(400);
  });

  it('returns cached result on repeat call within 60s', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          data: {
            [VALID_TXID]: {
              transaction: {
                hash: VALID_TXID,
                block_id: 2800000,
                time: '2026-12-18 12:00:00',
                fee: 10000,
                input_count: 0,
                output_count: 0,
                vshielded_spend_count: 1,
                vshielded_output_count: 2,
                orchard_action_count: 0,
              },
              inputs: [],
              outputs: [],
            },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    setZcashTxFetch(mockFetch);

    const r1 = await handleZcashTx(new Request(`http://localhost/api/zcash/tx?txid=${VALID_TXID}`));
    expect(r1.status).toBe(200);
    const b1 = await r1.json();
    expect(b1.provider).toBe('blockchair');
    expect(b1.exposure).toBe('fully_shielded');
    expect(b1.cached).toBe(false);

    const r2 = await handleZcashTx(new Request(`http://localhost/api/zcash/tx?txid=${VALID_TXID}`));
    expect(r2.status).toBe(200);
    const b2 = await r2.json();
    expect(b2.cached).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('falls back to ZcashExplorer when Blockchair returns HTTP 429', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response('Too Many Requests', { status: 429 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            txid: VALID_TXID,
            blockheight: 2800001,
            confirmations: 12,
            vin: [{ addr: 't1abc' }],
            vout: [{ value: '0.5' }],
            vShieldedSpend: [],
            vShieldedOutput: [{}],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    setZcashTxFetch(mockFetch);

    const res = await handleZcashTx(new Request(`http://localhost/api/zcash/tx?txid=${VALID_TXID}`));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.provider).toBe('zcashexplorer');
    expect(body.exposure).toBe('mixed');
    expect(body.confirmations).toBe(12);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('classifies exposure levels and returns graceful 502 with explorer URLs when both providers fail', async () => {
    expect(
      classifyZcashExposure({
        transparentInputs: 1,
        transparentOutputs: 2,
        shieldedSpends: 0,
        shieldedOutputs: 0,
        orchardActions: 0,
      }),
    ).toBe('transparent');

    const mockFetch = vi.fn().mockResolvedValue(new Response('down', { status: 503 }));
    setZcashTxFetch(mockFetch);

    const res = await handleZcashTx(new Request(`http://localhost/api/zcash/tx?txid=${VALID_TXID}`));
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.error).toBe('ZcashExplorersUnavailable');
    expect(body.explorerUrls.blockchair).toContain(VALID_TXID);
    expect(body.explorerUrls.zcashexplorer).toContain(VALID_TXID);
  });

  it('infers Orchard actions from Blockchair v6 shielded_value_delta for shielding and deshielding TXs', async () => {
    const deshieldTxid = 'b'.repeat(64);
    const shieldTxid = 'c'.repeat(64);
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              [deshieldTxid]: {
                transaction: {
                  hash: deshieldTxid,
                  block_id: 3726830,
                  time: '2026-12-29 05:59:02',
                  version: 6,
                  fee: 3600,
                  input_count: 0,
                  output_count: 1,
                  shielded_value_delta: -383600,
                },
                inputs: [],
                outputs: [{}],
              },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              [shieldTxid]: {
                transaction: {
                  hash: shieldTxid,
                  block_id: 3726777,
                  time: '2026-12-29 05:40:23',
                  version: 6,
                  fee: 15000,
                  input_count: 2,
                  output_count: 1,
                  shielded_value_delta: 542880,
                },
                inputs: [{}, {}],
                outputs: [{}],
              },
            },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
    setZcashTxFetch(mockFetch);

    const r1 = await handleZcashTx(new Request(`http://localhost/api/zcash/tx?txid=${deshieldTxid}`));
    expect(r1.status).toBe(200);
    const b1 = await r1.json();
    expect(b1.exposure).toBe('mixed');
    expect(b1.counts.orchardActions).toBe(1);
    expect(b1.counts.transparentInputs).toBe(0);
    expect(b1.shieldedValueDeltaZatoshis).toBe(-383600);

    const r2 = await handleZcashTx(new Request(`http://localhost/api/zcash/tx?txid=${shieldTxid}`));
    expect(r2.status).toBe(200);
    const b2 = await r2.json();
    expect(b2.exposure).toBe('mixed');
    expect(b2.counts.orchardActions).toBe(1);
    expect(b2.shieldedValueDeltaZatoshis).toBe(542880);
  });
});

describe('/api/oneclick/quote and /api/oneclick/status', () => {
  beforeEach(() => {
    resetOneClickDeps();
  });

  afterEach(() => {
    resetOneClickDeps();
  });

  it('validates all 4 directions and parses mocked 201 quote response cleanly', async () => {
    const cases = [
      {
        direction: 'ZEC_TO_BNB',
        expectedOrigin: ONECLICK_EXTENDED_ASSETS.ZEC,
        expectedDest: ONECLICK_EXTENDED_ASSETS.BNB,
      },
      {
        direction: 'BNB_TO_ZEC',
        expectedOrigin: ONECLICK_EXTENDED_ASSETS.BNB,
        expectedDest: ONECLICK_EXTENDED_ASSETS.ZEC,
      },
      {
        direction: 'ZEC_TO_USDC',
        expectedOrigin: ONECLICK_EXTENDED_ASSETS.ZEC,
        expectedDest: ONECLICK_EXTENDED_ASSETS.USDC,
      },
      {
        direction: 'ZEC_TO_USDT',
        expectedOrigin: ONECLICK_EXTENDED_ASSETS.ZEC,
        expectedDest: ONECLICK_EXTENDED_ASSETS.USDT,
      },
    ];

    for (const c of cases) {
      const mockFetch = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            timestamp: '2026-12-18T19:00:00Z',
            quote: {
              amountIn: '10000000',
              amountOut: '148000000000000000',
              depositAddress: 't1depositaddr',
              timeEstimate: 42,
            },
          }),
          { status: 201, headers: { 'content-type': 'application/json' } },
        ),
      );
      setOneClickFetch(mockFetch);

      const res = await handleOneClickQuote(
        jsonPost('http://localhost/api/oneclick/quote', {
          direction: c.direction,
          amount: '10000000',
          recipient: RECIPIENT_ADDR,
          refundTo: 'u1refundaddr',
          dry: true,
        }),
      );
      expect(res.status).toBe(201);
      const body = await res.json();
      expect(body.direction).toBe(c.direction);
      expect(body.originAsset).toBe(c.expectedOrigin);
      expect(body.destinationAsset).toBe(c.expectedDest);
      expect(body.quote.amountOut).toBe('148000000000000000');

      const sentBody = JSON.parse(String(mockFetch.mock.calls[0]?.[1]?.body));
      expect(sentBody.originAsset).toBe(c.expectedOrigin);
      expect(sentBody.destinationAsset).toBe(c.expectedDest);
    }
  });

  it('rejects invalid direction, invalid amount, and empty addresses with HTTP 400', async () => {
    const invalidPayloads = [
      { direction: 'ETH_TO_BNB', amount: '1000', recipient: '0x1', refundTo: 'u1x' },
      { direction: 'ZEC_TO_BNB', amount: '0', recipient: '0x1', refundTo: 'u1x' },
      { direction: 'ZEC_TO_BNB', amount: '-5', recipient: '0x1', refundTo: 'u1x' },
      { direction: 'ZEC_TO_BNB', amount: '1000', recipient: '  ', refundTo: 'u1x' },
      { direction: 'ZEC_TO_BNB', amount: '1000', recipient: '0x1', refundTo: '' },
      { direction: 'ZEC_TO_BNB', amount: '1000', recipient: '0x1', refundTo: 'u1x', dry: 'false' },
      { direction: 'ZEC_TO_BNB', amount: '1000', recipient: '0x1', refundTo: 'u1x', swapType: 'INVALID' },
    ];

    for (const payload of invalidPayloads) {
      const res = await handleOneClickQuote(
        jsonPost('http://localhost/api/oneclick/quote', payload),
      );
      expect(res.status).toBe(400);
    }
  });

  it('validates and proxies /api/oneclick/status', async () => {
    const badRes = await handleOneClickStatus(
      new Request('http://localhost/api/oneclick/status'),
    );
    expect(badRes.status).toBe(400);

    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ status: 'PENDING_DEPOSIT', swapDetails: null }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    setOneClickFetch(mockFetch);

    const okRes = await handleOneClickStatus(
      new Request('http://localhost/api/oneclick/status?depositAddress=t1dep123'),
    );
    expect(okRes.status).toBe(200);
    const body = await okRes.json();
    expect(body.depositAddress).toBe('t1dep123');
    expect(body.status).toBe('PENDING_DEPOSIT');
    expect(mockFetch.mock.calls[0]?.[0]).toContain('depositAddress=t1dep123');
  });

  it('returns cached USD spot prices for ZEC and BNB from /api/oneclick/prices', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify([
          {
            assetId: 'nep141:zec.omft.near',
            symbol: 'ZEC',
            blockchain: 'zec',
            price: 823.06,
            priceUpdatedAt: '2026-12-29T03:22:01.366Z',
          },
          {
            assetId: 'nep141:bnb.omdep.near',
            symbol: 'BNB',
            blockchain: 'bsc',
            price: 462.73,
            priceUpdatedAt: '2026-12-29T03:22:01.366Z',
          },
        ]),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    setOneClickFetch(mockFetch);

    const first = await handleOneClickPrices();
    expect(first.status).toBe(200);
    const firstJson = await first.json();
    expect(firstJson.ZEC).toBe(823.06);
    expect(firstJson.BNB).toBe(462.73);
    expect(firstJson.cached).toBe(false);
    expect(firstJson.source).toBe('1click.chaindefuser.com/v0/tokens');

    const second = await handleOneClickPrices();
    const secondJson = await second.json();
    expect(secondJson.cached).toBe(true);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('supports USDC_TO_ZEC and USDT_TO_ZEC return-leg quotes with correct originAsset (HIGH-04)', async () => {
    const mockFetch = vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify({ quote: { amountOut: '100000' } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      }),
    );
    setOneClickFetch(mockFetch);

    for (const [dir, expectedOrigin] of [
      ['USDC_TO_ZEC', ONECLICK_EXTENDED_ASSETS.USDC],
      ['USDT_TO_ZEC', ONECLICK_EXTENDED_ASSETS.USDT],
    ] as const) {
      const res = await handleOneClickQuote(
        jsonPost('http://localhost/api/oneclick/quote', {
          direction: dir,
          amount: '10000000000000000000',
          recipient: 't1eWjzCoiem9PAx8zLvcNnFgmF2oLEWjM6F',
          refundTo: RECIPIENT_ADDR,
          dry: true,
        }),
      );
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.originAsset).toBe(expectedOrigin);
      expect(body.destinationAsset).toBe(ONECLICK_EXTENDED_ASSETS.ZEC);
    }
    expect(mockFetch).toHaveBeenCalledTimes(2);
    const firstSent = JSON.parse(String(mockFetch.mock.calls[0]?.[1]?.body));
    expect(firstSent.originAsset).toBe(ONECLICK_EXTENDED_ASSETS.USDC);
    expect(firstSent.destinationAsset).toBe(ONECLICK_EXTENDED_ASSETS.ZEC);
  });

  it('normalizes checksummed appFees recipient, skips invalid recipient, and exposes appFeeBps (MEDIUM-05)', async () => {
    const prevJwt = process.env.ONECLICK_JWT;
    const prevRec = process.env.ONECLICK_APP_FEE_RECIPIENT;
    const prevBps = process.env.ONECLICK_APP_FEE_BPS;
    process.env.ONECLICK_JWT = 'test-jwt';
    process.env.ONECLICK_APP_FEE_RECIPIENT = '0xAc7E877ebBa85AC08417e6934ff4723A94A0f6Cd';
    process.env.ONECLICK_APP_FEE_BPS = '15';
    try {
      const mockFetch = vi.fn().mockImplementation(async () =>
        new Response(JSON.stringify({ quote: { amountOut: '100' } }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
      setOneClickFetch(mockFetch);

      const okRes = await handleOneClickQuote(
        jsonPost('http://localhost/api/oneclick/quote', {
          direction: 'ZEC_TO_USDC',
          amount: '1000000',
          recipient: RECIPIENT_ADDR,
          refundTo: 't1eWjzCoiem9PAx8zLvcNnFgmF2oLEWjM6F',
          dry: true,
        }),
      );
      expect(okRes.status).toBe(200);
      expect((await okRes.json()).appFeeBps).toBe(15);
      const sentPayload = JSON.parse(String(mockFetch.mock.calls[0]?.[1]?.body));
      expect(sentPayload.appFees).toEqual([
        { recipient: '0xac7e877ebba85ac08417e6934ff4723a94a0f6cd', fee: 15 },
      ]);

      process.env.ONECLICK_APP_FEE_RECIPIENT = 'INVALID!RECIPIENT';
      const skipRes = await handleOneClickQuote(
        jsonPost('http://localhost/api/oneclick/quote', {
          direction: 'ZEC_TO_USDC',
          amount: '1000000',
          recipient: RECIPIENT_ADDR,
          refundTo: 't1eWjzCoiem9PAx8zLvcNnFgmF2oLEWjM6F',
          dry: true,
        }),
      );
      expect(skipRes.status).toBe(200);
      expect((await skipRes.json()).appFeeBps).toBe(0);
      const sentPayload2 = JSON.parse(String(mockFetch.mock.calls[1]?.[1]?.body));
      expect(sentPayload2.appFees).toBeUndefined();
    } finally {
      if (prevJwt === undefined) delete process.env.ONECLICK_JWT;
      else process.env.ONECLICK_JWT = prevJwt;
      if (prevRec === undefined) delete process.env.ONECLICK_APP_FEE_RECIPIENT;
      else process.env.ONECLICK_APP_FEE_RECIPIENT = prevRec;
      if (prevBps === undefined) delete process.env.ONECLICK_APP_FEE_BPS;
      else process.env.ONECLICK_APP_FEE_BPS = prevBps;
    }
  });

  it('rejects non-number slippageToleranceBps and invalid/past deadlineIso (LOW-01)', async () => {
    for (const badSlippage of [null, '', false, '100', 10001, -1]) {
      const res = await handleOneClickQuote(
        jsonPost('http://localhost/api/oneclick/quote', {
          direction: 'ZEC_TO_BNB',
          amount: '1000000',
          recipient: RECIPIENT_ADDR,
          refundTo: 't1eWjzCoiem9PAx8zLvcNnFgmF2oLEWjM6F',
          slippageToleranceBps: badSlippage,
        }),
      );
      expect(res.status).toBe(400);
    }

    for (const badDeadline of ['', 'not-a-date', '2020-01-01T00:00:00.000Z']) {
      const res = await handleOneClickQuote(
        jsonPost('http://localhost/api/oneclick/quote', {
          direction: 'ZEC_TO_BNB',
          amount: '1000000',
          recipient: RECIPIENT_ADDR,
          refundTo: 't1eWjzCoiem9PAx8zLvcNnFgmF2oLEWjM6F',
          deadlineIso: badDeadline,
        }),
      );
      expect(res.status).toBe(400);
    }
  });
});

describe('merkle-indexer (/api/vault/merkle)', () => {
  afterEach(() => {
    resetMerkleIndexerCache();
  });

  it('serves cached seeded V3.2 leaves with 0 eth_getLogs calls when onChainRoot matches', async () => {
    const seedTree = new PoseidonMerkleTree();
    for (const leaf of V32_SEED_LEAVES) seedTree.insert(leaf);
    const seedRoot = seedTree.getRoot();

    const getLogs = vi.fn();
    const mockClient = {
      getBlockNumber: vi.fn().mockResolvedValue(151_069_000n),
      readContract: vi.fn().mockImplementation(async ({ functionName }: { functionName: string }) => {
        if (functionName === 'nextLeafIndex') return V32_SEED_LEAVES.length;
        if (functionName === 'getLastRoot') return seedRoot;
        throw new Error(`unexpected ${functionName}`);
      }),
      getLogs,
    };

    const snap = await getVaultMerkleSnapshot({
      vaultAddress: V32_LOCKED_VAULT_ADDRESS as `0x${string}`,
      client: mockClient as never,
    });

    expect(snap.rootMatches).toBe(true);
    expect(snap.cacheHit).toBe(true);
    expect(snap.leaves.length).toBe(V32_SEED_LEAVES.length);
    expect(getLogs).not.toHaveBeenCalled();

    // /api/vault/counters aggregation: change-note exits are partial
    // harvests, fee/assets sums are exact bigint totals.
    const agg = aggregateExits([
      { hasChangeNote: true, assetsOut: 240n, relayerFee: 1n },
      { hasChangeNote: false, assetsOut: 960n, relayerFee: 0n },
    ]);
    expect(agg).toEqual({
      exitEvents: 2,
      partialHarvests: 1,
      fullExits: 1,
      totalAssetsOutWei: 1200n,
      totalRelayerFeeWei: 1n,
    });
  });

  it('reports rootMatches=false honestly if on-chain root diverges and no new logs exist', async () => {
    const mockClient = {
      getBlockNumber: vi.fn().mockResolvedValue(151_069_100n),
      readContract: vi.fn().mockImplementation(async ({ functionName }: { functionName: string }) => {
        if (functionName === 'nextLeafIndex') return V32_SEED_LEAVES.length + 1;
        if (functionName === 'getLastRoot') return 999n;
        throw new Error(`unexpected ${functionName}`);
      }),
      getLogs: vi.fn().mockResolvedValue([]),
    };

    const snap = await getVaultMerkleSnapshot({
      vaultAddress: V32_LOCKED_VAULT_ADDRESS as `0x${string}`,
      client: mockClient as never,
    });

    expect(snap.cacheHit).toBe(false);
    expect(snap.rootMatches).toBe(false);
    expect(mockClient.getLogs).toHaveBeenCalledTimes(1);
  });

  it('serves seeded Chain 56 vhUSDC Hub public deposits with 0 eth_getLogs calls when root matches', async () => {
    const seedTree = new PoseidonMerkleTree();
    for (const leaf of VHUSDC_SEED_LEAVES) seedTree.insert(leaf);
    const seedRoot = seedTree.getRoot();

    const getLogs = vi.fn();
    const mockClient = {
      getBlockNumber: vi.fn().mockResolvedValue(142_500_000n),
      readContract: vi.fn().mockImplementation(async ({ functionName }: { functionName: string }) => {
        if (functionName === 'nextLeafIndex') return VHUSDC_SEED_LEAVES.length;
        if (functionName === 'getLastRoot') return seedRoot;
        throw new Error(`unexpected ${functionName}`);
      }),
      getLogs,
    };

    const snap = await getMainnetVaultMerkleSnapshot('vhusdc-hub', {
      client: mockClient as never,
    });

    expect(snap.rootMatches).toBe(true);
    expect(snap.cacheHit).toBe(true);
    expect(snap.deposits).toHaveLength(1);
    expect(snap.deposits?.[0]).toEqual(VHUSDC_SEED_DEPOSITS[0]);
    expect(snap.deposits?.[0]?.shares).toBe('7934414737515953597000');
    expect(getLogs).not.toHaveBeenCalled();
  });
});

describe('mainnet-zap (/api/zap/sweep)', () => {
  const vaults = getMainnetDualVaults();
  const futureDeadline = () => Math.floor(Date.now() / 1000) + 3600;

  afterEach(() => {
    resetMainnetZapState();
  });

  it('lists all 4 live Chain 56 vaults without exposing any keeper secret', async () => {
    setMainnetZapDeps({ getKeeperKey: () => null });
    const res = await handleMainnetZapGet();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.chainId).toBe(56);
    expect(json.keeperConfigured).toBe(false);
    expect(json.vaults).toHaveLength(4);
    expect(json.vaults.map((v: { id: string }) => v.id)).toEqual([
      'vhusdc-hub',
      'vusdc-core',
      'vusdt-core',
      'vhusdt-hub',
    ]);
    expect(JSON.stringify(json)).not.toContain('privateKey');
  });

  it('rejects cross-asset mismatch and supports USDT vault predict', async () => {
    const mismatchRes = await handleMainnetZapPost(
      jsonPost('http://localhost/api/zap/sweep', {
        action: 'predict',
        vaultId: 'vusdt-core',
        asset: BSC_MAINNET_USDC_ADDRESS,
        preCommitment: '123456789',
        refundRecipient: RECIPIENT_ADDR,
        minAmount: '5000000000000000000',
        deadline: futureDeadline(),
      }),
    );
    expect(mismatchRes.status).toBe(400);

    const mockBox = '0x4444444444444444444444444444444444444444' as `0x${string}`;
    setMainnetZapDeps({
      executor: {
        predict: vi.fn().mockResolvedValue({
          boxAddress: mockBox,
          minShares: 4_900_000_000_000_000_000n,
          usdcBalanceWei: 0n,
          isDeployed: false,
        }),
        status: vi.fn().mockResolvedValue({
          boxAddress: mockBox,
          usdcBalanceWei: 10_000_000_000_000_000_000n,
          isDeployed: false,
        }),
        sweep: vi.fn(),
      },
    });
    const okUsdt = await handleMainnetZapPost(
      jsonPost('http://localhost/api/zap/sweep', {
        action: 'predict',
        vaultId: 'vhusdt-hub',
        asset: BSC_MAINNET_USDT_ADDRESS,
        preCommitment: '123456789',
        refundRecipient: RECIPIENT_ADDR,
        minAmount: '5000000000000000000',
        deadline: futureDeadline(),
      }),
    );
    expect(okUsdt.status).toBe(200);
    const okJson = await okUsdt.json();
    expect(okJson.assetSymbol).toBe('USDT');
    expect(okJson.zapParams.asset).toBe(BSC_MAINNET_USDT_ADDRESS);
  });

  it('rejects forbidden private witness fields recursively', async () => {
    const res = await handleMainnetZapPost(
      jsonPost('http://localhost/api/zap/sweep', {
        action: 'predict',
        vaultId: 'vhusdc-hub',
        asset: BSC_MAINNET_USDC_ADDRESS,
        preCommitment: '123456789',
        refundRecipient: RECIPIENT_ADDR,
        minAmount: '5000000000000000000',
        deadline: futureDeadline(),
        nested: { spendSecret: '999' },
      }),
    );
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('ForbiddenSecretField');
  });

  it('rejects non-allowlisted vaults and predicts valid CREATE2 box for vhUSDC', async () => {
    const badRes = await handleMainnetZapPost(
      jsonPost('http://localhost/api/zap/sweep', {
        action: 'predict',
        vault: '0x1111111111111111111111111111111111111111',
        asset: BSC_MAINNET_USDC_ADDRESS,
        preCommitment: '123456789',
        refundRecipient: RECIPIENT_ADDR,
        minAmount: '5000000000000000000',
        deadline: futureDeadline(),
      }),
    );
    expect(badRes.status).toBe(400);

    const mockBox = '0x2222222222222222222222222222222222222222' as `0x${string}`;
    setMainnetZapDeps({
      executor: {
        predict: vi.fn().mockResolvedValue({
          boxAddress: mockBox,
          minShares: 4_900_000_000_000_000_000n,
          usdcBalanceWei: 0n,
          isDeployed: false,
        }),
        status: vi.fn().mockResolvedValue({
          boxAddress: mockBox,
          usdcBalanceWei: 8_000_000_000_000_000_000n,
          isDeployed: false,
        }),
        sweep: vi.fn().mockResolvedValue({
          txHash: ('0x' + 'ab'.repeat(32)) as `0x${string}`,
          boxAddress: mockBox,
          leaf: '777',
          leafIndex: 0,
          shares: '7900000000000000000',
          depositedAmount: '8000000000000000000',
        }),
      },
    });

    const predRes = await handleMainnetZapPost(
      jsonPost('http://localhost/api/zap/sweep', {
        action: 'predict',
        vaultId: 'vhusdc-hub',
        asset: BSC_MAINNET_USDC_ADDRESS,
        preCommitment: '123456789',
        refundRecipient: RECIPIENT_ADDR,
        minAmount: '5000000000000000000',
        deadline: futureDeadline(),
      }),
    );
    expect(predRes.status).toBe(200);
    const predJson = await predRes.json();
    expect(predJson.boxAddress).toBe(mockBox);
    expect(predJson.zapParams.vault).toBe(vaults[0]!.vaultAddress);

    const statusRes = await handleMainnetZapPost(
      jsonPost('http://localhost/api/zap/sweep', {
        action: 'status',
        boxAddress: mockBox,
      }),
    );
    expect(statusRes.status).toBe(200);
    expect((await statusRes.json()).usdcBalanceFormatted).toBe('8');
  });

  it('returns 409 BoxNotFunded before sweep when box lacks minAmount, and 200 on funded sweep', async () => {
    const mockBox = '0x3333333333333333333333333333333333333333' as `0x${string}`;
    const predict = vi.fn()
      .mockResolvedValueOnce({
        boxAddress: mockBox,
        minShares: 4_900_000_000_000_000_000n,
        usdcBalanceWei: 1_000_000_000_000_000_000n,
        isDeployed: false,
      })
      .mockResolvedValueOnce({
        boxAddress: mockBox,
        minShares: 4_900_000_000_000_000_000n,
        usdcBalanceWei: 8_000_000_000_000_000_000n,
        isDeployed: false,
      });
    const sweep = vi.fn().mockResolvedValue({
      txHash: ('0x' + 'cd'.repeat(32)) as `0x${string}`,
      boxAddress: mockBox,
      leaf: '888',
      leafIndex: 0,
      shares: '7900000000000000000',
      depositedAmount: '8000000000000000000',
    });
    setMainnetZapDeps({
      executor: {
        predict,
        status: vi.fn(),
        sweep,
      },
    });

    const payload = {
      action: 'sweep',
      vaultId: 'vusdc-core',
      asset: BSC_MAINNET_USDC_ADDRESS,
      preCommitment: '123456789',
      refundRecipient: RECIPIENT_ADDR,
      minAmount: '5000000000000000000',
      minShares: '4900000000000000000',
      deadline: futureDeadline(),
    };

    const r1 = await handleMainnetZapPost(jsonPost('http://localhost/api/zap/sweep', payload));
    expect(r1.status).toBe(409);
    expect(sweep).not.toHaveBeenCalled();

    const r2 = await handleMainnetZapPost(jsonPost('http://localhost/api/zap/sweep', payload));
    expect(r2.status).toBe(200);
    expect((await r2.json()).leafIndex).toBe(0);
    expect(sweep).toHaveBeenCalledTimes(1);
  });

  it('supports gasless relayWithdraw validation, secret rejection, missing keeper 503, and mocked 200', async () => {
    const baseBody = {
      action: 'relayWithdraw',
      vaultId: 'vhusdt-hub',
      a: ['1', '2'],
      b: [
        ['3', '4'],
        ['5', '6'],
      ],
      c: ['7', '8'],
      root: '111',
      nullifierHash: '222',
      withdrawnShares: '1000000000000000000',
      newCommitment: '0',
      ext: {
        recipient: RECIPIENT_ADDR,
        relayer: '0x0000000000000000000000000000000000000000',
        relayerFeeBps: '50',
        exitMode: 1,
        zecMemoHash: '0x' + '11'.repeat(32),
      },
    };

    // 1. Secret rejection
    const secRes = await handleMainnetZapPost(
      jsonPost('http://localhost/api/zap/sweep', { ...baseBody, noteSalt: '999' }),
    );
    expect(secRes.status).toBe(400);
    expect((await secRes.json()).error).toBe('ForbiddenSecretField');

    // 2. Non-allowlisted vault & feeBps > 500
    const badVault = await handleMainnetZapPost(
      jsonPost('http://localhost/api/zap/sweep', { ...baseBody, vaultId: 'unknown' }),
    );
    expect(badVault.status).toBe(400);
    const badFee = await handleMainnetZapPost(
      jsonPost('http://localhost/api/zap/sweep', {
        ...baseBody,
        ext: { ...baseBody.ext, relayerFeeBps: '501' },
      }),
    );
    expect(badFee.status).toBe(400);

    // 3. Unset keeper returns 503 with selfSubmitHint
    setMainnetZapDeps({ getKeeperKey: () => null, getKeeperAddress: () => null });
    const noKeeper = await handleMainnetZapPost(jsonPost('http://localhost/api/zap/sweep', baseBody));
    expect(noKeeper.status).toBe(503);
    expect((await noKeeper.json()).selfSubmitHint).toBe(true);

    // 4. Mocked relayWithdraw returns 200
    const relayWithdraw = vi.fn().mockResolvedValue({ txHash: ('0x' + 'ef'.repeat(32)) as `0x${string}` });
    const keeperAddr = '0x5555555555555555555555555555555555555555' as `0x${string}`;
    setMainnetZapDeps({
      getKeeperAddress: () => keeperAddr,
      executor: {
        predict: vi.fn(),
        status: vi.fn(),
        sweep: vi.fn(),
        relayWithdraw,
      },
    });
    const okRes = await handleMainnetZapPost(
      jsonPost('http://localhost/api/zap/sweep', {
        ...baseBody,
        ext: { ...baseBody.ext, relayer: keeperAddr },
      }),
    );
    expect(okRes.status).toBe(200);
    expect((await okRes.json()).txHash).toBe('0x' + 'ef'.repeat(32));
    expect(relayWithdraw).toHaveBeenCalledTimes(1);
  });

  it('supports server-side previewRedeem and forwards relayWithdraw exit event metadata', async () => {
    const previewRedeem = vi.fn().mockResolvedValue({ assetsWei: 7_934_421_561_116_243_039n });
    const relayWithdraw = vi.fn().mockResolvedValue({
      txHash: ('0x' + 'ab'.repeat(32)) as `0x${string}`,
      assetsOut: '3967210780558121519',
      relayerFee: '19836053902790607',
      hasChangeNote: true,
      changeLeafIndex: 1,
    });
    const keeperAddr = '0x5555555555555555555555555555555555555555' as `0x${string}`;
    setMainnetZapDeps({
      getKeeperAddress: () => keeperAddr,
      executor: {
        predict: vi.fn(),
        status: vi.fn(),
        sweep: vi.fn(),
        previewRedeem,
        relayWithdraw,
      },
    });

    const badVault = await handleMainnetZapPost(
      jsonPost('http://localhost/api/zap/sweep', {
        action: 'previewRedeem',
        vaultId: 'invalid',
        shares: '100',
      }),
    );
    expect(badVault.status).toBe(400);

    const badShares = await handleMainnetZapPost(
      jsonPost('http://localhost/api/zap/sweep', {
        action: 'previewRedeem',
        vaultId: 'vhusdc-hub',
        shares: '0',
      }),
    );
    expect(badShares.status).toBe(400);

    const okPreview = await handleMainnetZapPost(
      jsonPost('http://localhost/api/zap/sweep', {
        action: 'previewRedeem',
        vaultId: 'vhusdc-hub',
        shares: '7934414737515953597000',
      }),
    );
    expect(okPreview.status).toBe(200);
    const previewJson = await okPreview.json();
    expect(previewJson.ok).toBe(true);
    expect(previewJson.action).toBe('previewRedeem');
    expect(previewJson.assetsWei).toBe('7934421561116243039');
    expect(previewJson.assetsFormatted).toBe('7.934421561116243039');
    expect(previewRedeem).toHaveBeenCalledTimes(1);

    const relayRes = await handleMainnetZapPost(
      jsonPost('http://localhost/api/zap/sweep', {
        action: 'relayWithdraw',
        vaultId: 'vhusdc-hub',
        a: ['1', '2'],
        b: [
          ['3', '4'],
          ['5', '6'],
        ],
        c: ['7', '8'],
        root: '111',
        nullifierHash: '222',
        withdrawnShares: '3967207368757976798500',
        newCommitment: '333',
        ext: {
          recipient: RECIPIENT_ADDR,
          relayer: keeperAddr,
          relayerFeeBps: '50',
          exitMode: 1,
          zecMemoHash: '0x' + '11'.repeat(32),
        },
      }),
    );
    expect(relayRes.status).toBe(200);
    const relayJson = await relayRes.json();
    expect(relayJson.hasChangeNote).toBe(true);
    expect(relayJson.changeLeafIndex).toBe(1);
    expect(relayJson.assetsOut).toBe('3967210780558121519');
    expect(relayJson.relayerFee).toBe('19836053902790607');
  });
});
