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
    <header className="border-b border-[var(--border-subtle)] bg-[var(--bg-inset)]">
      <div className="mx-auto max-w-7xl px-4 py-2 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          {/* LEFT CLUSTER — PRIVATE IN BROWSER RAM */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
              <span
                className="h-2 w-2 rounded-full bg-[var(--status-verified)]"
                aria-hidden="true"
              />
              <Lock className="h-3 w-3 text-[var(--accent-zcash)]" strokeWidth={1.75} aria-hidden="true" />
              <span>Private RAM</span>
            </span>
            <span
              className="ny-badge ny-badge-verified ny-num"
              title="spendSecret, noteSalt, and Merkle paths remain exclusively inside client WebAssembly memory."
            >
              <ShieldCheck className="h-3 w-3" strokeWidth={1.75} />
              <span>{bytesSecretSentToServer}B secret sent</span>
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
            <span
              className="font-mono text-[var(--text-secondary)]"
              title={zcashSnapshot?.shieldedAddress ?? undefined}
            >
              {zcashAddressDisplay}
            </span>
            <span className="ny-num text-[var(--text-muted)]">
              {activeNotes.length} active note{activeNotes.length === 1 ? '' : 's'}
            </span>
            {primaryNote && (
              <span className="hidden font-mono text-[var(--text-muted)] xl:inline">
                vk:{shortHex(primaryNote.viewingKey, 6, 4)}
              </span>
            )}
          </div>

          {/* CENTER BOUNDARY MARKER */}
          <div className="hidden items-center gap-1 text-[11px] font-medium text-[var(--text-muted)] lg:flex">
            <Cpu className="h-3 w-3 text-[var(--accent-zcash)]" strokeWidth={1.75} />
            <span className="whitespace-nowrap">BN254 Groth16</span>
            <ArrowRight className="h-3 w-3" strokeWidth={1.75} />
          </div>

          {/* RIGHT CLUSTER — PUBLIC ON BSC TESTNET (CHAIN 97) */}
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
              <Globe className="h-3 w-3 text-[var(--accent-bnb)]" strokeWidth={1.75} aria-hidden="true" />
              <span>Chain 97</span>
            </span>
            <span
              className={`ny-badge ${
                telemetry.vault.deployed ? 'ny-badge-verified' : 'ny-badge-bnb'
              }`}
            >
              {telemetry.vault.deployed ? 'LIVE VAULT' : 'PRE-DEPLOY'}
            </span>
            <span className="ny-num text-[var(--text-secondary)]">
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
              className="hidden font-mono text-[var(--text-muted)] 2xl:inline"
              title={`Depth-12 Poseidon Root: ${activeRoot.toString()}`}
            >
              root:{shortHex(activeRoot, 6, 4)}
            </span>
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="ny-btn ny-btn-ghost h-8 min-h-8 w-8 shrink-0 p-0"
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
          <div className="ny-banner ny-banner-warn mt-2" role="status" aria-live="polite">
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
