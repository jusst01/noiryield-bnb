'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { VaultCounters } from '@/lib/vault-counters';

function formatTbnb(weiStr: string): string {
  const wei = BigInt(weiStr);
  const whole = wei / 10n ** 18n;
  const frac = ((wei % 10n ** 18n) * 10n ** 6n) / 10n ** 18n;
  return `${whole}.${frac.toString().padStart(6, '0')} tBNB`;
}

function ageLabel(fromIso: string, nowMs: number): string {
  const ms = Math.max(0, nowMs - Date.parse(fromIso));
  const days = Math.floor(ms / 86_400_000);
  const hours = Math.floor((ms % 86_400_000) / 3_600_000);
  const mins = Math.floor((ms % 3_600_000) / 60_000);
  return `${days}d ${hours}h ${mins}m`;
}

export function LiveCounters({
  organicNoteDepositedAt,
  organicLeafIndex,
}: {
  organicNoteDepositedAt: string;
  organicLeafIndex: number;
}) {
  const [counters, setCounters] = useState<VaultCounters | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number | null>(null);

  useEffect(() => {
    let alive = true;
    setNowMs(Date.now());
    fetch('/api/vault/counters')
      .then(async (res) => {
        const body = (await res.json()) as VaultCounters & { message?: string };
        if (!res.ok) throw new Error(body.message ?? `HTTP ${res.status}`);
        if (alive) setCounters(body);
      })
      .catch((err: unknown) => {
        if (alive) {
          setError(err instanceof Error ? err.message : 'Counter read failed.');
        }
      });
    const tick = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => {
      alive = false;
      clearInterval(tick);
    };
  }, []);

  return (
    <div>
      <dl className="paper-stats">
        <div className="paper-stat">
          <small>Notes inserted (live nextLeafIndex)</small>
          <strong>{counters ? counters.notesInserted : '…'}</strong>
          <small>
            {counters
              ? `${counters.depositEvents} deposit events on Chain 97`
              : 'Reading Chain 97…'}
          </small>
        </div>
        <div className="paper-stat">
          <small>Partial harvests / full exits</small>
          <strong>
            {counters ? `${counters.partialHarvests} / ${counters.fullExits}` : '…'}
          </strong>
          <small>
            {counters
              ? `${formatTbnb(counters.totalAssetsOutWei)} paid out in total`
              : 'Counting PrivateYieldExit events…'}
          </small>
        </div>
        <div className="paper-stat">
          <small>Relayer fees earned (50 bps)</small>
          <strong>{counters ? formatTbnb(counters.totalRelayerFeeWei) : '…'}</strong>
          <small>Sum of relayerFee over every exit event.</small>
        </div>
        <div className="paper-stat">
          <small>Organic note age (leaf {organicLeafIndex}, unspent)</small>
          <strong>{nowMs !== null ? ageLabel(organicNoteDepositedAt, nowMs) : '…'}</strong>
          <small>Since {organicNoteDepositedAt.slice(0, 10)} · zero donateYield.</small>
        </div>
      </dl>
      <p className="hero-hint" style={{ marginTop: '0.85rem' }}>
        {error ? (
          <>Live counter read failed ({error}). Static evidence below is unaffected.</>
        ) : counters ? (
          <>
            Source: {counters.source}. Scanned blocks{' '}
            {counters.scannedFromBlock.toLocaleString('en-US')}–
            {counters.scannedToBlock.toLocaleString('en-US')} · fetched{' '}
            {counters.fetchedAt}. Raw JSON: <code>/api/vault/counters</code> · verify any
            receipt yourself at <Link href="/verify">/verify</Link> (no wallet).
          </>
        ) : (
          'Loading live counters from Chain 97…'
        )}
      </p>
    </div>
  );
}
