'use client';

import React, { Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { SiteNavbar } from '@/components/landing/SiteNavbar';
import {
  ArrowLeftRight,
  ExternalLink,
  Fingerprint,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Vault,
} from 'lucide-react';
import { GuidedStrip } from '@/components/GuidedStrip';
import { PrivacyTelemetryBar } from '@/components/PrivacyTelemetryBar';
import { VaultWorkspace } from '@/components/VaultWorkspace';
import { BridgeScriptDesk } from '@/components/BridgeScriptDesk';
import { ViewingKeyAuditTab } from '@/components/ViewingKeyAuditTab';
import { AttackLabTab } from '@/components/AttackLabTab';
import { useNoirYield } from '@/lib/wallet-providers';
import { PlainIntro } from '@/components/ui/primitives';
import { shortHex } from '@/lib/zk-prover';

type TabId = 'vault' | 'bridge' | 'audit' | 'attack';

const TAB_INTRO: Record<
  TabId,
  { what: string; youDo: string; everyoneSees: string; onlyYouKnow: string }
> = {
  vault: {
    what: 'This is the main room: a private savings account on testnet. The big button runs the whole journey for you. The panels below it let you do each step by hand.',
    youDo: 'Press the 60 second flow, or deposit and harvest manually.',
    everyoneSees: 'Vault totals, hashes, and payout addresses.',
    onlyYouKnow: 'Which note is yours and what it is worth.',
  },
  bridge: {
    what: 'This desk moves value between shielded Zcash and BNB Chain: live swap quotes, payment QR codes with encrypted memos, and timelocked atomic swaps.',
    youDo: 'Fetch a quote, build a payment request, or compile a timelock script.',
    everyoneSees: 'Quote prices and public lock hashes.',
    onlyYouKnow: 'Your shielded address and the secret preimage.',
  },
  audit: {
    what: 'Prove to an auditor or tax office that a position is yours, without giving them the power to spend it. Like showing a bank statement, not handing over your card and PIN.',
    youDo: 'Pick a note and generate a viewing-key proof.',
    everyoneSees: 'Only the five disclosed values you choose to share.',
    onlyYouKnow: 'Your spending secret and every other note.',
  },
  attack: {
    what: 'Try to cheat the vault three ways: redirect a payout, spend the same note twice, or invent a deposit that never happened. Watch each attack get rejected, and why.',
    youDo: 'Run one attack, or all three.',
    everyoneSees: 'That the attack failed, and the reason code.',
    onlyYouKnow: 'Nothing extra: attacks use test proofs.',
  },
};

const WORKSPACE_TABS: Array<{
  id: TabId;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}> = [
  { id: 'vault', label: 'Shielded Vault', shortLabel: 'Vault', icon: Vault },
  {
    id: 'bridge',
    label: 'Zcash Bridge & Script Desk',
    shortLabel: 'Bridge & Script',
    icon: ArrowLeftRight,
  },
  {
    id: 'audit',
    label: 'ZK Viewing-Key Audit',
    shortLabel: 'Viewing Audit',
    icon: Fingerprint,
  },
  {
    id: 'attack',
    label: 'ZK Security & Attack Lab',
    shortLabel: 'Attack Lab',
    icon: ShieldAlert,
  },
];

export default function StudioPage() {
  return (
    <>
      <SiteNavbar />
      <Suspense
        fallback={
          <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6" aria-label="Opening studio">
            <div className="ny-skeleton" style={{ height: '5rem', marginBottom: '1rem' }} />
            <div className="ny-skeleton" style={{ height: '16rem' }} />
          </div>
        }
      >
        <Studio />
      </Suspense>
    </>
  );
}

function Studio() {
  const query = useSearchParams();
  const activeTab = WORKSPACE_TABS.find(t => t.id === query.get('tab'))?.id ?? 'vault';
  const setActiveTab = (tab: TabId) => {
    const url = new URL(window.location.href);
    url.searchParams.set('tab', tab);
    window.history.pushState(null, '', url);
  };
  const { activityLog, vaultConfig } = useNoirYield();

  return (
    <div className="min-h-dvh bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Persistent Two-Zone Privacy Boundary Header */}
      <PrivacyTelemetryBar />

      <main className="mx-auto max-w-7xl px-4 pb-16 pt-6 sm:px-6"><GuidedStrip />
        {/* Studio Brand Bar & Segmented Tab Navigation */}
        <div className="flex flex-col justify-between gap-4 border-b border-[var(--border-subtle)] pb-5 lg:flex-row lg:items-end">
          <div className="flex items-start gap-3">
            <div
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--accent-zcash-border)] bg-[var(--accent-zcash-bg)] text-[var(--accent-zcash)]"
              aria-hidden="true"
            >
              <Lock className="h-5 w-5" strokeWidth={1.75} />
            </div>
            <div>
              <h1 className="text-2xl font-semibold leading-[1.15] tracking-[-0.02em] text-[var(--text-primary)]">
                App Studio — Live Protocol
              </h1>
              <nav aria-label="Studio resources" className="mt-2 flex gap-4 text-sm text-[var(--accent-zcash)]">
                <Link href="/" className="hover:underline">Overview</Link>
                <Link href="/docs" className="hover:underline">Whitepaper</Link>
              </nav>
            </div>
          </div>

          {/* 4-Tab Segmented Workspace Switcher */}
          <nav
            role="tablist"
            aria-label="NoirYield Workspaces"
            className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5"
          >
            {WORKSPACE_TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveTab(tab.id)}
                  className={`ny-btn studio-tab px-3 py-2 text-xs sm:px-3.5 ${
                    isActive
                      ? 'border-[var(--accent-zcash-border)] bg-[var(--accent-zcash-bg)] text-[var(--accent-zcash)]'
                      : 'border-transparent bg-transparent text-[var(--text-secondary)] hover:bg-white/[0.04] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" strokeWidth={1.75} />
                  <span className="hidden sm:inline">{tab.label}</span>
                  <span className="sm:hidden">{tab.shortLabel}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* Active Workspace View */}
        <PlainIntro {...TAB_INTRO[activeTab]} />
        {query.get('demo') === '1' && activeTab === 'vault' && (
          <aside className="ny-banner ny-banner-warn mt-5" role="status">
            <span>
              <strong>60 second walkthrough.</strong> No wallet required. Press the yellow button
              in the panel below and watch each stage complete: deposit, earn, harvest, exit.
            </span>
          </aside>
        )}
        <div className="tab-panel mt-6" key={activeTab} role="tabpanel" aria-label={TAB_INTRO[activeTab].what}>
          {activeTab === 'vault' && <VaultWorkspace onJumpToTab={setActiveTab} />}
          {activeTab === 'bridge' && <BridgeScriptDesk onJumpToTab={setActiveTab} />}
          {activeTab === 'audit' && <ViewingKeyAuditTab />}
          {activeTab === 'attack' && <AttackLabTab />}
        </div>

        {/* Compact Live Cryptographic Audit Trail (only rendered once events happen) */}
        {activityLog.length > 0 && (
          <section className="ny-panel mt-8 p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[var(--status-verified-text)]" strokeWidth={1.75} />
                <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                  Session Proof &amp; Execution Trail
                </h2>
              </div>
              <span className="ny-num font-mono text-xs text-[var(--text-muted)]">
                {activityLog.length} event{activityLog.length === 1 ? '' : 's'} · 0B private witness transmitted
              </span>
            </div>

            <ul className="mt-3 divide-y divide-[var(--border-subtle)] text-xs">
              {activityLog.slice(0, 6).map((item) => (
                <li
                  key={item.id}
                  className="flex flex-col justify-between gap-1 py-2.5 sm:flex-row sm:items-center sm:gap-4"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="ny-num font-mono text-[11px] text-[var(--text-muted)]">
                        {item.timestamp}
                      </span>
                      <span className="font-medium text-[var(--text-primary)]">{item.title}</span>
                      <span className="ny-badge ny-badge-neutral text-[10px]">{item.badge}</span>
                    </div>
                    <p className="mt-0.5 text-[var(--text-secondary)]">{item.detail}</p>
                  </div>

                  {item.txHash && (
                    <a
                      href={`${vaultConfig.explorerUrl}/tx/${item.txHash}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 font-mono text-[11px] text-[var(--accent-zcash)] hover:underline"
                    >
                      <span>{shortHex(item.txHash, 8, 6)}</span>
                      <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </div>
  );
}
