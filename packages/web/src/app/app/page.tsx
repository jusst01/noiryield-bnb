'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { SiteNavbar } from '@/components/landing/SiteNavbar';
import {
  ArrowLeftRight,
  ChevronDown,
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

const WORKSPACE_TABS: Array<{
  id: TabId;
  title: string;
  subtitle: string;
  panelLabel: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
}> = [
  {
    id: 'vault',
    title: 'Deposit & Earn',
    subtitle: '60s demo, deposit, harvest & exit',
    panelLabel: 'Deposit and Earn workspace',
    icon: Vault,
  },
  {
    id: 'bridge',
    title: 'Private Yield Zap & Bridge',
    subtitle: 'Zero-EOA CREATE2 Zap, 1Click & HTLC',
    panelLabel: 'Private Yield Zap and Bridge workspace',
    icon: ArrowLeftRight,
  },
  {
    id: 'audit',
    title: 'Audit Proof',
    subtitle: 'Viewing-key ZK proof & TX check',
    panelLabel: 'Audit Proof workspace',
    icon: Fingerprint,
  },
  {
    id: 'attack',
    title: 'Security / Attack Lab',
    subtitle: 'Run 6 live attack controls',
    panelLabel: 'Security and Attack Lab workspace',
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
  const [showGuide, setShowGuide] = useState(false);
  const activeTabObj = WORKSPACE_TABS.find((t) => t.id === query.get('tab')) ?? WORKSPACE_TABS[0]!;
  const activeTab = activeTabObj.id;
  const setActiveTab = (tab: TabId) => {
    const url = new URL(window.location.href);
    url.searchParams.set('tab', tab);
    window.history.pushState(null, '', url);
  };
  const { activityLog, vaultConfig } = useNoirYield();

  return (
    <div className="min-h-dvh bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Compact Single-Row Live Telemetry Strip */}
      <PrivacyTelemetryBar />

      <main className="mx-auto max-w-7xl px-4 pb-16 pt-5 sm:px-6">
        {/* Compact Studio Header */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--accent-zcash-border)] bg-[var(--accent-zcash-bg)] text-[var(--accent-zcash)]"
              aria-hidden="true"
            >
              <Lock className="h-4 w-4" strokeWidth={1.75} />
            </div>
            <div>
              <h1 className="text-xl font-semibold leading-[1.15] tracking-[-0.02em] text-[var(--text-primary)] sm:text-2xl">
                NoirYield Studio
              </h1>
              <p className="mt-0.5 text-xs text-[var(--text-secondary)] sm:text-sm">
                BSC Mainnet Micro-Beta (4 Live USDC/USDT Vaults) · Testnet 60s Judge Demo · Shielded Zcash · In-browser Groth16
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/proof#mainnet-microbeta"
              className="ny-badge ny-badge-amber text-[11px] hover:underline"
            >
              Chain 56 Micro-Beta · 13/13 Sourcify
            </Link>
            <Link
              href="/proof"
              className="ny-btn ny-btn-ghost px-3 py-2 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              Proof Ledger
            </Link>
            <button
              type="button"
              onClick={() => setShowGuide((prev) => !prev)}
              aria-expanded={showGuide}
              className="ny-btn ny-btn-secondary px-3 py-2 text-xs"
            >
              <span>How it works</span>
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform ${showGuide ? 'rotate-180' : ''}`}
                strokeWidth={1.75}
                aria-hidden="true"
              />
            </button>
          </div>
        </div>

        {showGuide && (
          <div className="mt-3">
            <GuidedStrip defaultOpen />
          </div>
        )}

        {/* Primary 4-Card Task Switcher */}
        <nav
          role="tablist"
          aria-label="NoirYield Workspaces"
          className="mt-4 grid grid-cols-2 gap-2.5 lg:grid-cols-4"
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
                data-active={isActive ? 'true' : 'false'}
                onClick={() => setActiveTab(tab.id)}
                className="studio-task-card"
              >
                <span className="studio-task-icon" aria-hidden="true">
                  <Icon className="h-4 w-4" strokeWidth={1.75} />
                </span>
                <span className="min-w-0">
                  <strong className="studio-task-title">{tab.title}</strong>
                  <span className="studio-task-sub">{tab.subtitle}</span>
                </span>
              </button>
            );
          })}
        </nav>

        {/* Active Workspace View */}
        {query.get('demo') === '1' && activeTab === 'vault' && (
          <aside className="ny-banner ny-banner-warn mt-4" role="status">
            <span>
              <strong>60 second walkthrough.</strong> No wallet required. Press the yellow button
              in the panel below and watch each stage complete: deposit, earn, harvest, exit.
            </span>
          </aside>
        )}
        <div
          className="tab-panel mt-5"
          key={activeTab}
          role="tabpanel"
          aria-label={activeTabObj.panelLabel}
        >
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
