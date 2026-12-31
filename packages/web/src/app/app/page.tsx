'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { SiteNavbar } from '@/components/landing/SiteNavbar';
import {
  ArrowLeftRight,
  BookOpen,
  ChevronDown,
  ExternalLink,
  FileCheck2,
  Fingerprint,
  FlaskConical,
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
type SidebarSection = 'earn' | 'sandbox' | 'audit' | 'attack' | 'bridge';

interface NavEntry {
  id: SidebarSection;
  label: string;
  sublabel: string;
  tab: TabId;
  pool?: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  group: 'primary' | 'advanced';
}

const SIDEBAR_ITEMS: NavEntry[] = [
  {
    id: 'earn',
    label: 'Earn (Mainnet)',
    sublabel: '4 Venus vaults · Zero-EOA',
    tab: 'vault',
    icon: Vault,
    group: 'primary',
  },
  {
    id: 'sandbox',
    label: '60s Sandbox',
    sublabel: 'Chain 97 · No wallet needed',
    tab: 'vault',
    pool: 'bnb',
    icon: FlaskConical,
    group: 'primary',
  },
  {
    id: 'audit',
    label: 'Audit & TX Check',
    sublabel: 'Viewing-key ZK · 0 balance',
    tab: 'audit',
    icon: Fingerprint,
    group: 'primary',
  },
  {
    id: 'attack',
    label: 'Security Lab',
    sublabel: '6/6 live attack controls',
    tab: 'attack',
    icon: ShieldAlert,
    group: 'primary',
  },
  {
    id: 'bridge',
    label: 'Manual Bridge & HTLC',
    sublabel: '1Click · ZIP-321 · P2SH',
    tab: 'bridge',
    icon: ArrowLeftRight,
    group: 'advanced',
  },
];

function resolveSectionFromQuery(params: URLSearchParams): SidebarSection {
  const tab = params.get('tab');
  const pool = params.get('pool')?.toLowerCase();
  const demo = params.get('demo');
  if (tab === 'audit') return 'audit';
  if (tab === 'attack') return 'attack';
  if (tab === 'bridge') return 'bridge';
  if (demo === '1' || pool === 'bnb' || pool === 'dusdc') return 'sandbox';
  return 'earn';
}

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
  const [activeSection, setActiveSection] = useState<SidebarSection>(() =>
    resolveSectionFromQuery(new URLSearchParams(query.toString())),
  );

  useEffect(() => {
    setActiveSection(resolveSectionFromQuery(new URLSearchParams(query.toString())));
  }, [query]);

  const navigateSection = (section: SidebarSection) => {
    setActiveSection(section);
    const entry = SIDEBAR_ITEMS.find((i) => i.id === section) ?? SIDEBAR_ITEMS[0]!;
    const url = new URL(window.location.href);
    url.searchParams.set('tab', entry.tab);
    if (entry.pool) {
      url.searchParams.set('pool', entry.pool);
    } else {
      url.searchParams.delete('pool');
      url.searchParams.delete('demo');
    }
    window.history.pushState(null, '', url);
  };

  const setActiveTab = (tab: TabId) => {
    if (tab === 'vault') navigateSection('earn');
    else navigateSection(tab);
  };

  const activeEntry = SIDEBAR_ITEMS.find((i) => i.id === activeSection) ?? SIDEBAR_ITEMS[0]!;
  const primaryItems = SIDEBAR_ITEMS.filter((i) => i.group === 'primary');
  const advancedItems = SIDEBAR_ITEMS.filter((i) => i.group === 'advanced');
  const { activityLog, vaultConfig } = useNoirYield();

  return (
    <div className="ny-app-canvas min-h-dvh text-[var(--text-primary)]">
      {/* Compact Single-Row Live Telemetry Strip */}
      <PrivacyTelemetryBar />

      <main className="mx-auto max-w-7xl px-4 pb-16 pt-5 sm:px-6">
        {/* Mobile Horizontal Pill Navigation */}
        <nav
          aria-label="Studio navigation"
          className="mb-4 flex gap-1.5 overflow-x-auto pb-1 lg:hidden"
        >
          {SIDEBAR_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => navigateSection(item.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                  isActive
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary-bg)] text-[var(--accent-primary)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
          {/* Desktop Slim Left Sidebar */}
          <aside className="hidden w-[232px] shrink-0 lg:sticky lg:top-20 lg:flex lg:flex-col">
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
              <div className="px-2 pb-2.5 pt-1">
                <span className="block text-[11px] font-medium text-[var(--text-muted)]">
                  NoirYield Studio
                </span>
                <Link
                  href="/proof#mainnet-microbeta"
                  className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-zcash)] hover:underline"
                >
                  Chain 56 · 13/13 Sourcify
                </Link>
              </div>

              <nav aria-label="Primary studio workspaces" className="space-y-1">
                {primaryItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeSection === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-current={isActive ? 'page' : undefined}
                      onClick={() => navigateSection(item.id)}
                      className={`flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition ${
                        isActive
                          ? 'bg-[var(--accent-primary-bg)] text-[var(--text-primary)] ring-1 ring-inset ring-[var(--accent-primary-border)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-inset)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Icon
                        className={`mt-0.5 h-4 w-4 shrink-0 ${
                          isActive ? 'text-[var(--accent-primary)]' : 'text-[var(--text-muted)]'
                        }`}
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                      <span className="min-w-0">
                        <strong className="block text-xs font-semibold leading-tight">
                          {item.label}
                        </strong>
                        <span className="mt-0.5 block text-[11px] leading-tight text-[var(--text-muted)]">
                          {item.sublabel}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </nav>

              <div className="my-3 border-t border-[var(--border-subtle)]" />

              <span className="block px-2.5 pb-1.5 text-[10px] font-medium text-[var(--text-muted)]">
                Advanced
              </span>
              <nav aria-label="Advanced tools" className="space-y-1">
                {advancedItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeSection === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-current={isActive ? 'page' : undefined}
                      onClick={() => navigateSection(item.id)}
                      className={`flex w-full items-start gap-2.5 rounded-xl px-2.5 py-2 text-left transition ${
                        isActive
                          ? 'bg-[var(--accent-primary-bg)] text-[var(--text-primary)] ring-1 ring-inset ring-[var(--accent-primary-border)]'
                          : 'text-[var(--text-secondary)] hover:bg-[var(--bg-inset)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      <Icon
                        className={`mt-0.5 h-4 w-4 shrink-0 ${
                          isActive ? 'text-[var(--accent-primary)]' : 'text-[var(--text-muted)]'
                        }`}
                        strokeWidth={1.75}
                        aria-hidden="true"
                      />
                      <span className="min-w-0">
                        <strong className="block text-xs font-semibold leading-tight">
                          {item.label}
                        </strong>
                        <span className="mt-0.5 block text-[11px] leading-tight text-[var(--text-muted)]">
                          {item.sublabel}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </nav>

              <div className="mt-3 space-y-1 border-t border-[var(--border-subtle)] pt-3">
                <Link
                  href="/docs#user-guide"
                  className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-inset)] hover:text-[var(--text-primary)]"
                >
                  <BookOpen className="h-3.5 w-3.5 text-[var(--text-muted)]" strokeWidth={1.75} />
                  <span>Visual Flow Guide</span>
                </Link>
                <Link
                  href="/proof"
                  className="flex items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-inset)] hover:text-[var(--text-primary)]"
                >
                  <FileCheck2 className="h-3.5 w-3.5 text-[var(--text-muted)]" strokeWidth={1.75} />
                  <span>Proof Ledger</span>
                </Link>
              </div>
            </div>
          </aside>

          {/* Main Workspace Column */}
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-4">
              <div>
                <h1 className="text-xl font-semibold leading-[1.15] tracking-[-0.02em] text-[var(--text-primary)] sm:text-2xl">
                  {activeEntry.label}
                </h1>
                <p className="mt-0.5 text-xs text-[var(--text-secondary)] sm:text-sm">
                  {activeEntry.sublabel}
                </p>
              </div>

              <button
                type="button"
                onClick={() => setShowGuide((prev) => !prev)}
                aria-expanded={showGuide}
                className="ny-btn ny-btn-secondary whitespace-nowrap px-3 py-1.5 text-xs"
              >
                <span>How it works</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform ${showGuide ? 'rotate-180' : ''}`}
                  strokeWidth={1.75}
                  aria-hidden="true"
                />
              </button>
            </div>

            {showGuide && (
              <div className="mb-4">
                <GuidedStrip defaultOpen />
              </div>
            )}

            {query.get('demo') === '1' && activeSection === 'sandbox' && (
              <aside className="ny-banner ny-banner-warn mb-4" role="status">
                <span>
                  <strong>60 second walkthrough.</strong> No wallet required. Press the yellow button
                  in the panel below and watch each stage complete: deposit, earn, harvest, exit.
                </span>
              </aside>
            )}

            <div
              className="tab-panel"
              key={activeSection}
              role="region"
              aria-label={activeEntry.label}
            >
              {(activeSection === 'earn' || activeSection === 'sandbox') && (
                <VaultWorkspace
                  workspaceMode={activeSection === 'earn' ? 'mainnet' : 'sandbox'}
                  onJumpToTab={setActiveTab}
                />
              )}
              {activeSection === 'bridge' && <BridgeScriptDesk onJumpToTab={setActiveTab} />}
              {activeSection === 'audit' && <ViewingKeyAuditTab />}
              {activeSection === 'attack' && <AttackLabTab />}
            </div>

            {/* Compact Live Cryptographic Audit Trail (only rendered once events happen) */}
            {activityLog.length > 0 && (
              <section className="ny-panel mt-8 p-5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck
                      className="h-4 w-4 text-[var(--status-verified-text)]"
                      strokeWidth={1.75}
                    />
                    <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                      Session Proof &amp; Execution Trail
                    </h2>
                  </div>
                  <span className="ny-num font-mono text-xs text-[var(--text-muted)]">
                    {activityLog.length} event{activityLog.length === 1 ? '' : 's'} · 0B private
                    witness transmitted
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
                          <span className="font-medium text-[var(--text-primary)]">
                            {item.title}
                          </span>
                          <span className="ny-badge ny-badge-neutral text-[10px]">
                            {item.badge}
                          </span>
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
          </div>
        </div>
      </main>
    </div>
  );
}
