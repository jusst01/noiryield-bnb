'use client';

import React, { useState } from 'react';
import { Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import { useNoirYield } from '@/lib/wallet-providers';
import { AnimatedNumber } from '@/components/ui/primitives';

export function PrivacyTelemetryBar() {
  const {
    telemetry,
    refreshTelemetry,
    zcashAdapterKind,
    activeNotes,
    bytesSecretSentToServer,
  } = useNoirYield();

  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await refreshTelemetry();
    } finally {
      setRefreshing(false);
    }
  };

  const zcashBadgeLabel =
    zcashAdapterKind === 'noir'
      ? 'NOIR WALLET'
      : zcashAdapterKind === 'walletconnect'
        ? 'WALLETCONNECT'
        : zcashAdapterKind === 'sandbox'
          ? 'SANDBOX SIGNER'
          : 'ZERO-EOA READY';

  const supplyApyDisplay =
    telemetry.venus.supplyApyPct !== null ? (
      <AnimatedNumber value={telemetry.venus.supplyApyPct} format={(n) => `${n.toFixed(2)}%`} />
    ) : telemetry.loading ? (
      <span className="ny-skeleton" aria-label="Loading live APY">&nbsp;&nbsp;&nbsp;&nbsp;</span>
    ) : (
      '—'
    );

  return (
    <div className="border-b border-[var(--border-subtle)] bg-[color-mix(in_srgb,var(--bg-inset)_86%,transparent)] backdrop-blur-sm">
      <div className="mx-auto max-w-7xl overflow-x-auto px-4 py-1.5 sm:px-6">
        <div className="flex flex-nowrap items-center justify-between gap-4 whitespace-nowrap text-xs">
          {/* LEFT — PRIVATE RAM BOUNDARY */}
          <div className="flex shrink-0 items-center gap-2">
            <span className="ny-live-dot" aria-hidden="true" />
            <span className="inline-flex items-center gap-1 font-medium text-[var(--text-primary)]">
              <Lock className="h-3 w-3 text-[var(--accent-zcash)]" strokeWidth={1.75} aria-hidden="true" />
              <span>Private RAM</span>
            </span>
            <span
              className="ny-badge ny-badge-verified ny-num"
              title="spendSecret, noteSalt, and Merkle paths remain exclusively inside client WebAssembly memory."
            >
              <ShieldCheck className="h-3 w-3" strokeWidth={1.75} />
              <span>{bytesSecretSentToServer}B sent</span>
            </span>
            <span
              className={`ny-badge ${
                zcashAdapterKind === 'noir'
                  ? 'ny-badge-verified'
                  : zcashAdapterKind === 'sandbox'
                    ? 'ny-badge-amber'
                    : 'ny-badge-neutral'
              }`}
            >
              {zcashBadgeLabel}
            </span>
            <span className="ny-num text-[var(--text-muted)]">
              {activeNotes.length} note{activeNotes.length === 1 ? '' : 's'}
            </span>
          </div>

          {/* RIGHT — LIVE NETWORK STATUS */}
          <div className="flex shrink-0 items-center gap-2">
            <span
              className="ny-badge ny-badge-verified"
              title="4 Live BSC Mainnet stablecoin vaults (13/13 Sourcify v2 exact_match)"
            >
              Chain 56 V4 · 4 Vaults
            </span>
            <span className="ny-num text-[var(--text-secondary)]">
              vBNB{' '}
              <strong className="font-semibold text-[var(--status-verified-text)]">
                {supplyApyDisplay}
              </strong>
            </span>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="ny-btn ny-btn-ghost h-7 min-h-7 w-7 shrink-0 p-0"
              aria-label="Refresh live BSC telemetry"
              title="Refresh live telemetry"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
                strokeWidth={1.75}
              />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
