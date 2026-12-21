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
import { shortHex } from '@/lib/zk-prover';

type TabId = 'vault' | 'bridge' | 'audit' | 'attack';

const TAB_INTRO: Record<TabId, string> = {
  vault: 'Try a testnet deposit, collect part of the yield, then withdraw the rest.',
  bridge: 'Follow a transfer from the Zcash side of the bridge to BNB Smart Chain.',
  audit: 'See which details a reviewer can read with a viewing key.',
  attack: 'See what the vault rejects and why.',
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
  return <><SiteNavbar /><Suspense fallback={<p>Opening Studio…</p>}><Studio /></Suspense></>;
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
                  className={`ny-btn px-3 py-2 text-xs sm:px-3.5 ${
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
        <p className="mt-5 text-sm text-[var(--text-secondary)]">{TAB_INTRO[activeTab]}</p>
        {query.get('demo') === '1' && activeTab === 'vault' && <aside className="mt-6 border-l-2 border-amber-400 pl-4">60-second walkthrough · No wallet required. Use the guided flow below to explore a deposit, harvest and audit on testnet.</aside>}
        <div className="mt-6">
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
