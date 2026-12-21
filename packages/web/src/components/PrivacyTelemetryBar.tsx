'use client';

import React, { useState } from 'react';
import {
  ArrowRight,
  Cpu,
  Globe,
  Lock,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useNoirYield } from '@/lib/wallet-providers';
import { formatWeiToBnb, shortHex } from '@/lib/zk-prover';
import { AnimatedNumber } from '@/components/ui/primitives';

export function PrivacyTelemetryBar() {
  const {
    telemetry,
    refreshTelemetry,
    zcashSnapshot,
    zcashAdapterKind,
    activeNotes,
    notes,
    merkleTree,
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

  const primaryNote = activeNotes[0] ?? notes[0] ?? null;
  const activeRoot = telemetry.vault.lastRoot ?? merkleTree.getRoot();
  const zcashAddressDisplay = zcashSnapshot?.shieldedAddress
    ? shortHex(zcashSnapshot.shieldedAddress, 10, 6)
    : zcashSnapshot?.transparentAddress
      ? shortHex(zcashSnapshot.transparentAddress, 8, 6)
      : 'Not connected';

  const zcashBadgeLabel =
    zcashAdapterKind === 'noir'
      ? 'NOIR WALLET'
      : zcashAdapterKind === 'walletconnect'
        ? 'WALLETCONNECT'
        : zcashAdapterKind === 'sandbox'
          ? 'SANDBOX SIGNER'
          : 'DISCONNECTED';

  const rpcDown = Boolean(telemetry.error);
  const supplyApyDisplay =
    telemetry.venus.supplyApyPct !== null ? (
      <AnimatedNumber value={telemetry.venus.supplyApyPct} format={(n) => `${n.toFixed(2)}%`} />
    ) : telemetry.loading ? (
      <span className="ny-skeleton" aria-label="Loading live APY">&nbsp;&nbsp;&nbsp;&nbsp;</span>
    ) : (
      'unavailable'
    );

  const blockDisplay =
    telemetry.blockNumber !== null
      ? `#${telemetry.blockNumber.toLocaleString('en-US')}`
      : '—';

  const totalManagedDisplay =
    telemetry.vault.totalManagedAssetsWei !== null
      ? `${formatWeiToBnb(telemetry.vault.totalManagedAssetsWei, 4)} tBNB`
      : `${merkleTree.leaves.length} local leaves`;

  return (
    <header className="border-b border-[var(--border-subtle)] bg-[#0B0D12]">
      <div className="mx-auto max-w-7xl px-4 py-3 sm:px-6">
        <div className="grid grid-cols-1 items-center gap-3 lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
          {/* LEFT ZONE — PRIVATE IN BROWSER RAM / ZCASH SHIELDED */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--accent-zcash-border)] bg-[var(--accent-zcash-bg)] px-3.5 py-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#F4B728]/15 text-[var(--accent-zcash)]"
                aria-hidden="true"
              >
                <Lock className="h-3.5 w-3.5" strokeWidth={1.75} />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold tracking-[0.05em] text-[var(--accent-zcash)] uppercase">
                    Private · Browser RAM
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
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[var(--text-secondary)]">
                  <span className="font-mono text-[var(--text-primary)]" title={zcashSnapshot?.shieldedAddress ?? undefined}>
                    {zcashAddressDisplay}
                  </span>
                  <span className="ny-num">
                    {activeNotes.length} active note{activeNotes.length === 1 ? '' : 's'}
                  </span>
                  {primaryNote && (
                    <span className="hidden font-mono text-[var(--text-muted)] sm:inline">
                      vk:{shortHex(primaryNote.viewingKey, 6, 4)}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <div
              className="ny-badge ny-badge-verified ny-num shrink-0"
              title="spendSecret, noteSalt, and Merkle paths remain exclusively inside client WebAssembly memory."
            >
              <ShieldCheck className="h-3.5 w-3.5" strokeWidth={1.75} />
              <span>{bytesSecretSentToServer}B secret sent</span>
            </div>
          </div>

          {/* CENTER BOUNDARY MARKER */}
          <div className="hidden items-center justify-center lg:flex">
            <div className="flex items-center gap-1.5 rounded-full border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
              <Cpu className="h-3.5 w-3.5 text-[var(--accent-zcash)]" strokeWidth={1.75} />
              <span className="whitespace-nowrap">BN254 Groth16 Only</span>
              <ArrowRight className="h-3 w-3 text-[var(--text-muted)]" strokeWidth={1.75} />
            </div>
          </div>

          {/* RIGHT ZONE — PUBLIC ON BSC TESTNET (CHAIN 97) */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#F0B90B]/12 text-[var(--accent-bnb)]"
                aria-hidden="true"
              >
                <Globe className="h-3.5 w-3.5" strokeWidth={1.75} />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold tracking-[0.05em] text-[var(--accent-bnb)] uppercase">
                    Public · BSC Testnet 97
                  </span>
                  <span
                    className={`ny-badge ${
                      telemetry.vault.deployed ? 'ny-badge-verified' : 'ny-badge-bnb'
                    }`}
                  >
                    {telemetry.vault.deployed
                      ? 'LIVE VAULT'
                      : 'LIVE VENUS · PRE-DEPLOY WASM'}
                  </span>
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-[var(--text-secondary)]">
                  <span className="ny-num">
                    Venus vBNB APY:{' '}
                    <strong className="font-semibold text-[var(--status-verified-text)]">
                      {supplyApyDisplay}
                    </strong>
                  </span>
                  <span className="ny-num font-mono text-[var(--text-primary)]">
                    {blockDisplay}
                  </span>
                  <span className="hidden ny-num text-[var(--text-muted)] xl:inline">
                    {totalManagedDisplay}
                  </span>
                  <span
                    className="hidden font-mono text-[var(--text-muted)] sm:inline"
                    title={`Depth-12 Poseidon Root: ${activeRoot.toString()}`}
                  >
                    root:{shortHex(activeRoot, 6, 4)}
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="ny-btn ny-btn-ghost h-11 w-11 shrink-0 p-0"
              aria-label="Refresh live BSC Testnet and Venus vBNB telemetry"
              title="Refresh live Chain 97 RPC telemetry"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${refreshing ? 'animate-spin' : ''}`}
                strokeWidth={1.75}
              />
            </button>
          </div>
        </div>
        {rpcDown && (
          <div className="ny-banner ny-banner-warn mt-3" role="status" aria-live="polite">
            <span>
              Chain 97 RPC is not answering right now
              {telemetry.lastUpdated
                ? `, so the numbers above are the last known values from ${telemetry.lastUpdated}.`
                : ', so live numbers are unavailable.'}{' '}
              Retrying automatically with backoff
              {telemetry.nextRetryInSec
                ? ` (next try in about ${telemetry.nextRetryInSec}s, attempt ${telemetry.consecutiveFailures + 1})`
                : ''}
              . Your notes and proofs in this browser are unaffected.
            </span>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="ny-btn ny-btn-secondary shrink-0 px-3 py-1.5 text-xs"
            >
              Retry now
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
