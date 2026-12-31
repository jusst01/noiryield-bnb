'use client';

import { useMemo, useState } from 'react';
import { Building2, Coins, TrendingUp, Users } from 'lucide-react';
import { Reveal } from '@/components/ui/primitives';
import { VAULT_APY_CONSTANTS } from '@/config/deployments.v4';
import leakageData from '../../../../../evidence/bsc-mainnet-leakage.json';
import forkZapData from '../../../../../evidence/mainnet-fork-zap-proof.json';

const ZEC_REF_PRICE_USD = 881.35; // Live 1Click spot reference (30 Dec 2026)

const vUsdcLive = VAULT_APY_CONSTANTS.vUSDC.livePct.toFixed(2);
const vUsdtLive = VAULT_APY_CONSTANTS.vUSDT.livePct.toFixed(2);
const vUsdcAvg = VAULT_APY_CONSTANTS.vUSDC.avg90dPct.toFixed(2);
const vUsdtAvg = VAULT_APY_CONSTANTS.vUSDT.avg90dPct.toFixed(2);

const SEGMENTS = [
  {
    icon: Coins,
    title: 'Private USD Profit-Lock & Yield',
    meta: 'USD-denominated',
    text: `Rotate a chosen slice of ZEC profits into private Venus vUSDC (${vUsdcLive}% live / ${vUsdcAvg}% 90d avg) or vUSDT (${vUsdtLive}% live / ${vUsdtAvg}% 90d avg) via CREATE2 auto-deposit with zero idle EOA balance. Principal remains USD-denominated until withdrawn back to u1….`,
  },
  {
    icon: TrendingUp,
    title: 'Auto-Sweep Back to Shielded ZEC',
    meta: 'No user BNB gas',
    text: 'Partial-harvest only accrued interest back to fresh shielded ZEC (u1…) via the gasless relayer (50 bps) while an atomic change-note keeps principal compounding on BNB Chain.',
  },
  {
    icon: Building2,
    title: 'Tax-Compliant Treasuries & DAOs',
    meta: 'Anti-AML-Freeze ZK proof',
    text: 'Export a zero-secret CSV tax ledger alongside Groth16 NoirYieldAudit viewing-key proofs so auditors verify clean deposit ownership and realized yield without exposing spendSecret.',
  },
] as const;

const FLYWHEEL = [
  {
    icon: Users,
    title: 'Shielded Labs · Zcash',
    meta: 'Zero permanent capital flight',
    text: 'Interest streams back into shielded ZEC (u1…) via 1Click exit quotes bound to Groth16 zecMemoHash. Zcash stays your private home while BNB Chain supplies real borrower yield.',
  },
  {
    icon: Users,
    title: 'NoirWallet · Honest Comparison',
    meta: 'Different chain, different job',
    text: 'On app.zknoir.com/lending (NEAR/Rhea), native ZEC earns <0.01% (2.16% util) while stablecoins are linked to a public lendingPubkey. NoirYield delivers BSC-native private UTXO vaults, CREATE2 zero-gas auto-deposit, and ZK tax proofs.',
  },
  {
    icon: Users,
    title: 'BNB Chain · Sustainable Model',
    meta: 'Self-funded protocol loop',
    text: 'Channels net-new privacy-preserving TVL into Venus Core and Liquidity Hub ERC-4626 pools. Sustainable revenue: 50 bps relayer fee (live), optional 5 to 10% yield-only V2 fee, and institutional audit SDK.',
  },
] as const;

export function ImpactSection() {
  const [view, setView] = useState<'segments' | 'flywheel'>('segments');

  const cum = leakageData.cumulative;
  const totalZecVol = cum?.totalZecVolume ?? leakageData.binancePegZec.totalVolumeZec;
  const hoursCovered = cum?.totalHoursCovered ?? leakageData.windowHours;
  const dailyUsdRunRate = useMemo(() => {
    if (!hoursCovered) return 0;
    return (totalZecVol * ZEC_REF_PRICE_USD * 24) / hoursCovered;
  }, [totalZecVol, hoursCovered]);

  const activeItems = view === 'segments' ? SEGMENTS : FLYWHEEL;

  return (
    <section id="impact" className="chapter folio" aria-labelledby="impact-title">
      <div className="section-head">
        <h2 id="impact-title">Measured demand, real Venus yield.</h2>
        <p className="section-lede">
          Our hourly BSC Mainnet accumulator measures real ZEC liquidity moving on BNB Chain today.
          Venus stablecoin APYs run roughly <strong>200× higher</strong> than Mainnet{' '}
          <code>vBNB</code>, which is why V4 prioritizes deep <code>USDT</code> and{' '}
          <code>USDC</code> vaults.
        </p>
      </div>

      <div className="impact-split">
        {/* LEFT COLUMN — LIQUID GLASS LIVE APY COMPARISON + HAIRLINE METRIC LEDGER */}
        <Reveal>
          <div className="ny-panel p-5" aria-label="Venus stablecoin APY comparison vs idle ZEC">
            <div className="flex items-center justify-between gap-2 pb-3">
              <strong className="text-sm font-semibold text-[var(--text-primary)]">
                Live Yield Gap on BNB Chain
              </strong>
              <span className="font-mono text-[11px] text-[var(--status-verified-text)]">
                ~200× vs vBNB
              </span>
            </div>
            <div className="space-y-3">
              {[
                { label: 'vhUSDC Hub (ERC-4626)', value: 4.4, display: '4.40%', note: 'Live HubLens base', highlight: true },
                { label: 'vUSDC Core (90d avg)', value: 3.73, display: '3.73%', note: '2.74% live', highlight: false },
                { label: 'vUSDT Core (90d avg)', value: 3.51, display: '3.51%', note: '2.54% live', highlight: false },
                { label: 'vhUSDT Hub (ERC-4626)', value: 2.64, display: '2.64%', note: 'Live HubLens base', highlight: true },
                { label: 'Venus vBNB (Mainnet)', value: 0.017, display: '0.017%', note: '90d avg', highlight: false },
                { label: 'Idle Shielded ZEC', value: 0, display: '0.00%', note: 'No native yield', highlight: false },
              ].map((row) => (
                <div key={row.label} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-2 text-xs">
                    <span className="font-medium text-[var(--text-primary)]">{row.label}</span>
                    <span className="flex items-baseline gap-2">
                      <span className="text-[10px] text-[var(--text-muted)]">{row.note}</span>
                      <strong className="ny-num font-mono text-xs text-[var(--text-primary)]">
                        {row.display}
                      </strong>
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-[var(--bg-inset)]">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: row.value === 0 ? '2%' : `${Math.max(3, (row.value / 4.5) * 100)}%`,
                        background:
                          row.value === 0
                            ? 'var(--border-strong)'
                            : row.highlight
                              ? 'linear-gradient(90deg, var(--accent-primary), #34d399)'
                              : 'color-mix(in srgb, var(--accent-primary) 65%, transparent)',
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-4 border-t border-[var(--border-subtle)] pt-3 text-[11px] text-[var(--text-muted)]">
              Verified on BSC Mainnet (31 Dec 2026): 6-TX Zero-EOA cycle{' '}
              <code>0x91f4…e6d6</code> / <code>628639…8ed9</code> + fail-safe refund{' '}
              <code>0x747a…62fb2</code>.
            </p>
          </div>

          <dl className="impact-ledger" aria-label="Measured BSC Mainnet ZEC market sizing">
            <div>
              <dt>Daily ZEC flow (run-rate)</dt>
              <dd>~${(dailyUsdRunRate / 1_000_000).toFixed(1)}M / day</dd>
            </div>
            <div>
              <dt>Active BSC ZEC addresses</dt>
              <dd>
                {(
                  cum?.uniqueZecAddresses ?? leakageData.binancePegZec.uniqueAddresses
                ).toLocaleString('en-US')}
              </dd>
            </div>
            <div>
              <dt>Venus same-address round-trip</dt>
              <dd>
                {cum?.sameAddressRoundTripPct ??
                  leakageData.venusMultiMarket.sameAddressRoundTripPct}
                %
              </dd>
            </div>
            <div>
              <dt>Mainnet fork proof (block #{forkZapData.forkBlockNumber.toLocaleString('en-US')})</dt>
              <dd>{forkZapData.markets.length} / 4 Live Pools</dd>
            </div>
          </dl>
        </Reveal>

        {/* RIGHT COLUMN — SEGMENTED EDITORIAL SWITCH (NO NESTED CARD CAGES) */}
        <Reveal delay={90} className="impact-right">
          <div className="ny-seg-group impact-tabs" role="tablist" aria-label="Ecosystem view">
            <button
              type="button"
              role="tab"
              aria-selected={view === 'segments'}
              data-active={view === 'segments' ? 'true' : 'false'}
              onClick={() => setView('segments')}
              className="ny-seg-pill text-xs"
            >
              Who It Serves
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={view === 'flywheel'}
              data-active={view === 'flywheel' ? 'true' : 'false'}
              onClick={() => setView('flywheel')}
              className="ny-seg-pill text-xs"
            >
              Ecosystem Flywheel
            </button>
          </div>

          <div className="impact-rows" role="tabpanel" key={view}>
            {activeItems.map(({ icon: Icon, title, meta, text }) => (
              <article key={title} className="impact-row">
                <div className="impact-row-head">
                  <span className="impact-row-icon" aria-hidden="true">
                    <Icon size={16} strokeWidth={1.75} />
                  </span>
                  <div>
                    <h3>{title}</h3>
                    <span className="impact-row-meta">{meta}</span>
                  </div>
                </div>
                <p>{text}</p>
              </article>
            ))}
          </div>
        </Reveal>
      </div>
    </section>
  );
}
