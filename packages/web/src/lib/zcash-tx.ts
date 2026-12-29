import { NextResponse } from 'next/server';

const TXID_RE = /^[0-9a-fA-F]{64}$/;
const CACHE_TTL_MS = 60 * 1000;
const PROVIDER_TIMEOUT_MS = 8_000;

export type ZcashExposure = 'fully_shielded' | 'mixed' | 'transparent';

export interface ZcashPoolCounts {
  transparentInputs: number;
  transparentOutputs: number;
  shieldedSpends: number;
  shieldedOutputs: number;
  orchardActions: number;
}

export interface ZcashTxInspection {
  txid: string;
  provider: 'blockchair' | 'zcashexplorer';
  cached: boolean;
  exposure: ZcashExposure;
  blockHeight: number | null;
  timestamp: string | null;
  confirmations: number | null;
  feeZatoshis: number | null;
  shieldedValueDeltaZatoshis?: number | null;
  counts: ZcashPoolCounts;
  explorerUrls: {
    blockchair: string;
    zcashexplorer: string;
  };
  fallbackReason?: string;
}

const cache = new Map<string, { expiresAt: number; data: ZcashTxInspection }>();
let customFetch: typeof fetch | null = null;

export function setZcashTxFetch(fn: typeof fetch): void {
  customFetch = fn;
}

export function resetZcashTxState(): void {
  customFetch = null;
  cache.clear();
}

export function classifyZcashExposure(counts: ZcashPoolCounts): ZcashExposure {
  const shieldedCount = counts.shieldedSpends + counts.shieldedOutputs + counts.orchardActions;
  const transparentCount = counts.transparentInputs + counts.transparentOutputs;

  if (shieldedCount > 0 && transparentCount === 0) return 'fully_shielded';
  if (shieldedCount > 0 && transparentCount > 0) return 'mixed';
  return 'transparent';
}

function buildExplorerUrls(txid: string) {
  return {
    blockchair: `https://blockchair.com/zcash/transaction/${txid}`,
    zcashexplorer: `https://mainnet.zcashexplorer.app/transactions/${txid}`,
  };
}

function asCount(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (Array.isArray(value)) return value.length;
  return 0;
}

function parseBlockchairResponse(
  txid: string,
  json: Record<string, unknown>,
): ZcashTxInspection | null {
  const data = json.data as Record<string, unknown> | undefined;
  const entry = data?.[txid] as Record<string, unknown> | undefined;
  if (!entry || typeof entry !== 'object') return null;

  const tx = (entry.transaction ?? {}) as Record<string, unknown>;
  const inputs = Array.isArray(entry.inputs) ? entry.inputs : [];
  const outputs = Array.isArray(entry.outputs) ? entry.outputs : [];

  const shieldedValueDelta =
    typeof tx.shielded_value_delta === 'number' && Number.isFinite(tx.shielded_value_delta)
      ? tx.shielded_value_delta
      : null;
  const version = typeof tx.version === 'number' ? tx.version : 0;

  let shieldedSpends =
    asCount(tx.vshielded_spend_count) ||
    asCount(tx.vjoinsplit_count) ||
    asCount(tx.has_shielded_inputs);
  let shieldedOutputs =
    asCount(tx.vshielded_output_count) || asCount(tx.has_shielded_outputs);
  let orchardActions = asCount(tx.orchard_action_count);

  const transparentInputs = Math.max(asCount(tx.input_count), inputs.length);
  const transparentOutputs = Math.max(asCount(tx.output_count), outputs.length);

  if (shieldedSpends + shieldedOutputs + orchardActions === 0) {
    if (shieldedValueDelta !== null && shieldedValueDelta !== 0) {
      if (version >= 5) {
        orchardActions = 1;
      } else if (shieldedValueDelta < 0) {
        shieldedSpends = 1;
      } else {
        shieldedOutputs = 1;
      }
    } else if (version >= 5 && transparentInputs === 0 && transparentOutputs === 0) {
      orchardActions = 1;
    }
  }

  const counts: ZcashPoolCounts = {
    transparentInputs,
    transparentOutputs,
    shieldedSpends,
    shieldedOutputs,
    orchardActions,
  };

  return {
    txid,
    provider: 'blockchair',
    cached: false,
    exposure: classifyZcashExposure(counts),
    blockHeight: typeof tx.block_id === 'number' ? tx.block_id : null,
    timestamp: typeof tx.time === 'string' ? tx.time : null,
    confirmations: null,
    feeZatoshis: typeof tx.fee === 'number' ? tx.fee : null,
    shieldedValueDeltaZatoshis: shieldedValueDelta,
    counts,
    explorerUrls: buildExplorerUrls(txid),
  };
}

function parseZcashExplorerResponse(
  txid: string,
  json: Record<string, unknown>,
  fallbackReason: string,
): ZcashTxInspection | null {
  if (typeof json.txid !== 'string' && !Array.isArray(json.vin) && !Array.isArray(json.vout)) {
    return null;
  }

  const orchard = json.orchard as Record<string, unknown> | undefined;
  const counts: ZcashPoolCounts = {
    transparentInputs: asCount(json.vin),
    transparentOutputs: asCount(json.vout),
    shieldedSpends: asCount(json.vShieldedSpend) || asCount(json.vjoinsplit),
    shieldedOutputs: asCount(json.vShieldedOutput),
    orchardActions: asCount(orchard?.actions) || asCount(json.orchardActions),
  };

  const blocktime = typeof json.blocktime === 'number'
    ? new Date(json.blocktime * 1000).toISOString()
    : null;

  return {
    txid,
    provider: 'zcashexplorer',
    cached: false,
    exposure: classifyZcashExposure(counts),
    blockHeight: typeof json.blockheight === 'number' ? json.blockheight : null,
    timestamp: blocktime,
    confirmations: typeof json.confirmations === 'number' ? json.confirmations : null,
    feeZatoshis: typeof json.fees === 'number' ? Math.round(json.fees * 1e8) : null,
    counts,
    explorerUrls: buildExplorerUrls(txid),
    fallbackReason,
  };
}

function storeCache(txid: string, data: ZcashTxInspection, nowMs: number): void {
  if (cache.size > 500) {
    for (const [key, entry] of cache) {
      if (entry.expiresAt <= nowMs) cache.delete(key);
    }
  }
  cache.set(txid, { expiresAt: nowMs + CACHE_TTL_MS, data });
}

export async function handleZcashTx(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const rawTxid = url.searchParams.get('txid') ?? '';

  if (!TXID_RE.test(rawTxid)) {
    return NextResponse.json(
      {
        error: 'InvalidTxid',
        message: 'txid query parameter must be an exact 64-character hexadecimal string.',
      },
      { status: 400 },
    );
  }

  const txid = rawTxid.toLowerCase();
  const nowMs = Date.now();
  const cachedEntry = cache.get(txid);
  if (cachedEntry && cachedEntry.expiresAt > nowMs) {
    return NextResponse.json({ ...cachedEntry.data, cached: true });
  }

  const fetchImpl = customFetch ?? fetch;
  let blockchairError = 'unknown error';

  // 1. Primary provider: Blockchair Zcash dashboard
  try {
    const res = await fetchImpl(
      `https://api.blockchair.com/zcash/dashboards/transaction/${txid}`,
      {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      },
    );
    if (res.ok) {
      const json = (await res.json()) as Record<string, unknown>;
      const parsed = parseBlockchairResponse(txid, json);
      if (parsed) {
        storeCache(txid, parsed, nowMs);
        return NextResponse.json(parsed);
      }
      blockchairError = 'transaction missing from Blockchair response';
    } else {
      blockchairError = `HTTP ${res.status}`;
    }
  } catch (err) {
    blockchairError = err instanceof Error ? err.message : 'fetch failed';
  }

  // 2. Secondary fallback: ZcashExplorer
  let zcashExplorerError = 'unknown error';
  try {
    const res = await fetchImpl(`https://mainnet.zcashexplorer.app/api/v1/tx/${txid}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    });
    if (res.ok) {
      const json = (await res.json()) as Record<string, unknown>;
      const parsed = parseZcashExplorerResponse(txid, json, `blockchair: ${blockchairError}`);
      if (parsed) {
        storeCache(txid, parsed, nowMs);
        return NextResponse.json(parsed);
      }
      zcashExplorerError = 'invalid ZcashExplorer payload';
    } else {
      zcashExplorerError = `HTTP ${res.status}`;
    }
  } catch (err) {
    zcashExplorerError = err instanceof Error ? err.message : 'fetch failed';
  }

  return NextResponse.json(
    {
      error: 'ZcashExplorersUnavailable',
      message: 'Both Blockchair and ZcashExplorer failed to return transaction details.',
      txid,
      explorerUrls: buildExplorerUrls(txid),
      providers: {
        blockchair: blockchairError,
        zcashexplorer: zcashExplorerError,
      },
    },
    { status: 502 },
  );
}
