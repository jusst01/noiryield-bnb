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
        {/* LEFT COLUMN — ART-DIRECTED VISUAL + HAIRLINE METRIC LEDGER */}
        <Reveal>
          <figure className="impact-artwork-frame">
            <img
              src="/images/shielded-liquidity-monolith.jpg"
              alt="Brushed dark-emerald vault louvers shielding warm metallic gold light"
              width={1200}
              height={900}
              className="impact-artwork-img"
            />
          </figure>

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
