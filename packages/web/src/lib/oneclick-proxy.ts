import { NextResponse } from 'next/server';
import { buildOneClickQuoteRequest, type OneClickDirection } from '@noiryield/zcash-core';
import { ONECLICK_API_BASE, ONECLICK_EXTENDED_ASSETS } from './vault-config';

export type ExtendedOneClickDirection =
  | 'ZEC_TO_BNB'
  | 'BNB_TO_ZEC'
  | 'ZEC_TO_USDC'
  | 'ZEC_TO_USDT';

const DIRECTION_MAP: Record<
  ExtendedOneClickDirection,
  { coreDirection: OneClickDirection; originAsset: string; destinationAsset: string }
> = {
  ZEC_TO_BNB: {
    coreDirection: 'ZEC_TO_BNB',
    originAsset: ONECLICK_EXTENDED_ASSETS.ZEC,
    destinationAsset: ONECLICK_EXTENDED_ASSETS.BNB,
  },
  BNB_TO_ZEC: {
    coreDirection: 'BNB_TO_ZEC',
    originAsset: ONECLICK_EXTENDED_ASSETS.BNB,
    destinationAsset: ONECLICK_EXTENDED_ASSETS.ZEC,
  },
  ZEC_TO_USDC: {
    coreDirection: 'ZEC_TO_BNB',
    originAsset: ONECLICK_EXTENDED_ASSETS.ZEC,
    destinationAsset: ONECLICK_EXTENDED_ASSETS.USDC,
  },
  ZEC_TO_USDT: {
    coreDirection: 'ZEC_TO_BNB',
    originAsset: ONECLICK_EXTENDED_ASSETS.ZEC,
    destinationAsset: ONECLICK_EXTENDED_ASSETS.USDT,
  },
};

const UPSTREAM_TIMEOUT_MS = 10_000;
const PRICES_CACHE_TTL_MS = 60_000;
let customFetch: typeof fetch | null = null;
let pricesCache: {
  expiresAt: number;
  payload: {
    ZEC: number | null;
    BNB: number | null;
    updatedAt: string | null;
    source: '1click.chaindefuser.com/v0/tokens';
  };
} | null = null;

export function setOneClickFetch(fn: typeof fetch): void {
  customFetch = fn;
}

export function resetOneClickDeps(): void {
  customFetch = null;
  pricesCache = null;
}

function buildAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    accept: 'application/json',
  };
  const jwt = process.env.ONECLICK_JWT?.trim();
  if (jwt) {
    headers.authorization = `Bearer ${jwt}`;
  }
  return headers;
}

function clampErrorStatus(status: number): number {
  return status >= 400 && status <= 599 ? status : 502;
}

export async function handleOneClickQuote(req: Request): Promise<Response> {
  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json(
      { error: 'InvalidJson', message: 'Request body must be valid JSON.' },
      { status: 400 },
    );
  }

  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) {
    return NextResponse.json(
      { error: 'InvalidPayload', message: 'Request body must be a JSON object.' },
      { status: 400 },
    );
  }

  const body = rawBody as Record<string, unknown>;
  const direction = body.direction;
  if (typeof direction !== 'string' || !(direction in DIRECTION_MAP)) {
    return NextResponse.json(
      {
        error: 'InvalidDirection',
        message: 'direction must be one of: ZEC_TO_BNB, BNB_TO_ZEC, ZEC_TO_USDC, ZEC_TO_USDT.',
      },
      { status: 400 },
    );
  }

  const mapped = DIRECTION_MAP[direction as ExtendedOneClickDirection];
  const amount = typeof body.amount === 'string' ? body.amount.trim() : '';
  const recipient = typeof body.recipient === 'string' ? body.recipient.trim() : '';
  const refundTo = typeof body.refundTo === 'string' ? body.refundTo.trim() : '';
  if (body.dry !== undefined && typeof body.dry !== 'boolean') {
    return NextResponse.json(
      { error: 'InvalidDryFlag', message: 'dry must be a boolean.' },
      { status: 400 },
    );
  }
  if (
    body.swapType !== undefined &&
    body.swapType !== 'EXACT_INPUT' &&
    body.swapType !== 'EXACT_OUTPUT'
  ) {
    return NextResponse.json(
      { error: 'InvalidSwapType', message: 'swapType must be EXACT_INPUT or EXACT_OUTPUT.' },
      { status: 400 },
    );
  }
  const dry = body.dry === undefined ? true : body.dry;
  const swapType = body.swapType ?? 'EXACT_INPUT';
  const slippageToleranceBps =
    body.slippageToleranceBps === undefined ? 100 : Number(body.slippageToleranceBps);

  let quotePayload: Record<string, unknown>;
  try {
    quotePayload = buildOneClickQuoteRequest({
      direction: mapped.coreDirection,
      amount,
      recipient,
      refundTo,
      dry,
      swapType,
      slippageToleranceBps,
      destinationAsset: mapped.destinationAsset,
      deadlineIso: typeof body.deadlineIso === 'string' ? body.deadlineIso : undefined,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: 'InvalidQuoteParams',
        message: err instanceof Error ? err.message : 'Invalid quote parameters.',
      },
      { status: 400 },
    );
  }

  const fetchImpl = customFetch ?? fetch;
  try {
    const upstreamRes = await fetchImpl(`${ONECLICK_API_BASE}/quote`, {
      method: 'POST',
      headers: {
        ...buildAuthHeaders(),
        'content-type': 'application/json',
      },
      body: JSON.stringify(quotePayload),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    const text = await upstreamRes.text();
    let parsed: Record<string, unknown> | null = null;
    if (text) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = null;
      }
    }

    if (!upstreamRes.ok) {
      return NextResponse.json(
        {
          error: 'OneClickQuoteFailed',
          upstreamStatus: upstreamRes.status,
          message:
            (parsed && typeof parsed.message === 'string' ? parsed.message : null) ??
            `1Click API returned HTTP ${upstreamRes.status}.`,
          details: parsed ?? text,
        },
        { status: clampErrorStatus(upstreamRes.status) },
      );
    }

    const quote = parsed && typeof parsed.quote === 'object' && parsed.quote !== null
      ? parsed.quote
      : parsed;

    return NextResponse.json(
      {
        direction,
        originAsset: mapped.originAsset,
        destinationAsset: mapped.destinationAsset,
        upstreamStatus: upstreamRes.status,
        quote,
        raw: parsed,
      },
      { status: upstreamRes.status === 201 ? 201 : 200 },
    );
  } catch (err) {
    return NextResponse.json(
      {
        error: 'OneClickUnavailable',
        message: err instanceof Error ? err.message : 'Failed to reach 1Click quote API.',
      },
      { status: 502 },
    );
  }
}

export async function handleOneClickStatus(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const depositAddress = url.searchParams.get('depositAddress')?.trim() ?? '';
  const depositMemo = url.searchParams.get('depositMemo')?.trim() ?? '';

  if (!depositAddress) {
    return NextResponse.json(
      {
        error: 'MissingDepositAddress',
        message: 'depositAddress query parameter is required.',
      },
      { status: 400 },
    );
  }

  const upstreamUrl = new URL(`${ONECLICK_API_BASE}/status`);
  upstreamUrl.searchParams.set('depositAddress', depositAddress);
  if (depositMemo) {
    upstreamUrl.searchParams.set('depositMemo', depositMemo);
  }

  const fetchImpl = customFetch ?? fetch;
  try {
    const upstreamRes = await fetchImpl(upstreamUrl.toString(), {
      method: 'GET',
      headers: buildAuthHeaders(),
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });

    const text = await upstreamRes.text();
    let parsed: Record<string, unknown> | null = null;
    if (text) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = null;
      }
    }

    if (!upstreamRes.ok) {
      return NextResponse.json(
        {
          error: 'OneClickStatusFailed',
          upstreamStatus: upstreamRes.status,
          message:
            (parsed && typeof parsed.message === 'string' ? parsed.message : null) ??
            `1Click status API returned HTTP ${upstreamRes.status}.`,
          details: parsed ?? text,
        },
        { status: clampErrorStatus(upstreamRes.status) },
      );
    }

    return NextResponse.json({
      depositAddress,
      status: parsed && typeof parsed.status === 'string' ? parsed.status : null,
      upstreamStatus: upstreamRes.status,
      data: parsed,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error: 'OneClickUnavailable',
        message: err instanceof Error ? err.message : 'Failed to reach 1Click status API.',
      },
      { status: 502 },
    );
  }
}

export async function handleOneClickPrices(): Promise<Response> {
  const now = Date.now();
  if (pricesCache && pricesCache.expiresAt > now) {
    return NextResponse.json(
      { ...pricesCache.payload, cached: true },
      { status: 200, headers: { 'cache-control': 'no-store' } },
    );
  }

  const fetchImpl = customFetch ?? fetch;
  try {
    const upstreamRes = await fetchImpl(`${ONECLICK_API_BASE}/tokens`, {
      method: 'GET',
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      cache: 'no-store',
    });

    if (!upstreamRes.ok) {
      return NextResponse.json(
        {
          error: 'OneClickPricesFailed',
          upstreamStatus: upstreamRes.status,
          message: `1Click tokens API returned HTTP ${upstreamRes.status}.`,
        },
        { status: clampErrorStatus(upstreamRes.status) },
      );
    }

    const tokens = (await upstreamRes.json()) as unknown;
    if (!Array.isArray(tokens)) {
      return NextResponse.json(
        {
          error: 'OneClickPricesMalformed',
          message: '1Click tokens API returned an unexpected payload.',
        },
        { status: 502 },
      );
    }

    let zecPrice: number | null = null;
    let bnbPrice: number | null = null;
    let updatedAt: string | null = null;

    for (const item of tokens) {
      if (!item || typeof item !== 'object') continue;
      const t = item as Record<string, unknown>;
      const price =
        typeof t.price === 'number' && Number.isFinite(t.price) && t.price > 0
          ? t.price
          : null;
      const ts = typeof t.priceUpdatedAt === 'string' ? t.priceUpdatedAt : null;

      if (
        zecPrice === null &&
        price !== null &&
        (t.assetId === ONECLICK_EXTENDED_ASSETS.ZEC || t.symbol === 'ZEC')
      ) {
        zecPrice = price;
        if (ts) updatedAt = ts;
      }

      if (
        bnbPrice === null &&
        price !== null &&
        (t.assetId === ONECLICK_EXTENDED_ASSETS.BNB ||
          (t.symbol === 'BNB' && t.blockchain === 'bsc'))
      ) {
        bnbPrice = price;
        if (!updatedAt && ts) updatedAt = ts;
      }
    }

    const payload = {
      ZEC: zecPrice,
      BNB: bnbPrice,
      updatedAt,
      source: '1click.chaindefuser.com/v0/tokens' as const,
    };
    pricesCache = {
      expiresAt: now + PRICES_CACHE_TTL_MS,
      payload,
    };

    return NextResponse.json(
      { ...payload, cached: false },
      { status: 200, headers: { 'cache-control': 'no-store' } },
    );
  } catch (err) {
    return NextResponse.json(
      {
        error: 'OneClickUnavailable',
        message: err instanceof Error ? err.message : 'Failed to reach 1Click tokens API.',
      },
      { status: 502 },
    );
  }
}
