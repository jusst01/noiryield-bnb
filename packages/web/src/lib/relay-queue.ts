const RETRYABLE_NONCE_PATTERNS = [
  'nonce too low',
  'nonce has already been used',
];

const AMBIGUOUS_SUBMISSION_PATTERNS = [
  'already known',
  'replacement transaction underpriced',
];

function collectErrorMessages(err: unknown, seen = new Set<unknown>()): string[] {
  if (!err || seen.has(err)) return [];
  if (typeof err === 'string') return [err];
  if (typeof err !== 'object') return [];

  seen.add(err);
  const record = err as Record<string, unknown>;
  const messages: string[] = [];

  for (const field of ['message', 'shortMessage', 'details']) {
    if (typeof record[field] === 'string') {
      messages.push(record[field]);
    }
  }
  if (record.cause) {
    messages.push(...collectErrorMessages(record.cause, seen));
  }
  return messages;
}

export function isRetryableNonceError(err: unknown): boolean {
  const combined = collectErrorMessages(err).join(' | ').toLowerCase();
  return RETRYABLE_NONCE_PATTERNS.some((pattern) => combined.includes(pattern));
}

export function isAmbiguousSubmissionError(err: unknown): boolean {
  const combined = collectErrorMessages(err).join(' | ').toLowerCase();
  return AMBIGUOUS_SUBMISSION_PATTERNS.some((pattern) => combined.includes(pattern));
}

export async function retryNonceOperation<T>(
  fn: (attempt: number) => Promise<T>,
  maxRetries = 2,
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn(attempt);
    } catch (err) {
      if (isAmbiguousSubmissionError(err)) {
        throw err;
      }
      if (attempt < maxRetries && isRetryableNonceError(err)) {
        attempt += 1;
        continue;
      }
      throw err;
    }
  }
}

/**
 * In-process FIFO promise mutex so sponsor wallet transactions never collide on nonces.
 */
export class RelayQueue {
  private tail: Promise<void> = Promise.resolve();

  enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.tail.then(fn, fn);
    this.tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  enqueueWithNonceRetry<T>(fn: (attempt: number) => Promise<T>, maxRetries = 2): Promise<T> {
    return this.enqueue(() => retryNonceOperation(fn, maxRetries));
  }
}

export const judgeRelayQueue = new RelayQueue();

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export class FixedWindowRateLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
    private readonly maxBuckets = 2048,
  ) {}

  consume(key: string, nowMs = Date.now()): RateLimitResult {
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAt <= nowMs) {
      if (existing) {
        this.buckets.delete(key);
      }
      if (this.buckets.size >= this.maxBuckets) {
        for (const [entryKey, entry] of this.buckets) {
          if (entry.resetAt <= nowMs) this.buckets.delete(entryKey);
        }
        while (this.buckets.size >= this.maxBuckets) {
          const oldestKey = this.buckets.keys().next().value;
          if (oldestKey === undefined) break;
          this.buckets.delete(oldestKey);
        }
      }
      this.buckets.set(key, { count: 1, resetAt: nowMs + this.windowMs });
      return {
        allowed: true,
        remaining: Math.max(0, this.maxRequests - 1),
        retryAfterSeconds: 0,
      };
    }

    if (existing.count >= this.maxRequests) {
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000)),
      };
    }

    existing.count += 1;
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - existing.count),
      retryAfterSeconds: 0,
    };
  }

  size(): number {
    return this.buckets.size;
  }

  reset(): void {
    this.buckets.clear();
  }
}

function utcDayKey(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export class DailySpendLedger {
  private readonly spentByDay = new Map<string, bigint>();

  constructor(public readonly capWei: bigint) {}

  reserve(amountWei: bigint, nowMs = Date.now()): boolean {
    if (amountWei < 0n) return false;
    const day = utcDayKey(nowMs);
    const current = this.spentByDay.get(day) ?? 0n;
    if (current + amountWei > this.capWei) {
      return false;
    }
    this.spentByDay.set(day, current + amountWei);
    return true;
  }

  refund(amountWei: bigint, nowMs = Date.now()): void {
    if (amountWei <= 0n) return;
    const day = utcDayKey(nowMs);
    const current = this.spentByDay.get(day) ?? 0n;
    this.spentByDay.set(day, current > amountWei ? current - amountWei : 0n);
  }

  remaining(nowMs = Date.now()): bigint {
    const current = this.spentByDay.get(utcDayKey(nowMs)) ?? 0n;
    return current >= this.capWei ? 0n : this.capWei - current;
  }

  reset(): void {
    this.spentByDay.clear();
  }
}
