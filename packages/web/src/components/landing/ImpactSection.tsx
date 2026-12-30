'use client';

import { useMemo } from 'react';
import { Building2, Coins, TrendingUp, Users } from 'lucide-react';
import { Reveal } from '@/components/ui/primitives';
import leakageData from '../../../../../evidence/bsc-mainnet-leakage.json';
import forkData from '../../../../../evidence/mainnet-fork-vusdc-proof.json';

const ZEC_REF_PRICE_USD = 881.35; // Live 1Click spot reference (30 Dec 2026)

const vUsdcBench = leakageData.yieldComparison.mainnetBenchmarks.find((b) => b.key === 'vUSDC');
const vUsdtBench = leakageData.yieldComparison.mainnetBenchmarks.find((b) => b.key === 'vUSDT');
const vUsdcLive = (vUsdcBench?.latestApyPct ?? 2.73).toFixed(2);
const vUsdtLive = (vUsdtBench?.latestApyPct ?? 2.56).toFixed(2);
const vUsdcAvg = (vUsdcBench?.avg90dApyPct ?? 3.73).toFixed(2);
const vUsdtAvg = (vUsdtBench?.avg90dApyPct ?? 3.51).toFixed(2);

const SEGMENTS = [
  {
    icon: Coins,
    title: 'Private USD Profit-Lock & Yield',
    size: 'USD-denominated',
    text: `Rotate a chosen slice of ZEC profits into private Venus vUSDC (${vUsdcLive}% live / ${vUsdcAvg}% 90d avg) or vUSDT (${vUsdtLive}% live / ${vUsdtAvg}% 90d avg) via CREATE2 auto-deposit — zero idle EOA balance. Principal is USD-denominated (not ZEC) until you exit back to u1….`,
  },
  {
    icon: TrendingUp,
    title: 'Auto-Sweep Back to Shielded ZEC',
    size: 'No BNB gas needed',
    text: 'Partial-harvest only accrued interest (once above 1Click swap minimum) straight back to your shielded ZEC (u1…) while an atomic change-note keeps principal compounding on BNB Chain.',
  },
  {
    icon: Building2,
    title: 'Tax-Compliant Treasuries',
    size: 'Selective ZK audit',
    text: 'Export a zero-secret CSV tax ledger alongside Groth16 NoirYieldAudit viewing-key proofs so auditors verify cost basis and realized yield without exposing spendSecret or other notes.',
  },
];

const FLYWHEEL = [
  {
    actor: 'Shielded Labs · Zcash',
    role: 'No permanent capital flight',
    text: 'Interest streams back into shielded ZEC (u1…) via 1Click exit quotes bound to Groth16 zecMemoHash. Zcash stays your private home; BNB Chain works invisibly behind the scenes.',
  },
  {
    actor: 'NoirWallet · Honest Comparison',
    role: 'Different chain, different job',
    text: 'On app.zknoir.com/lending (NEAR/Rhea), native ZEC earns <0.01% (2.16% util) while USDC/USDT earn ~7.85%–9.86% (83–85% util, public lendingPubkey). NoirYield adds BNB Chain native private UTXO vaults, CREATE2 zero-gas auto-deposit, and ZK tax proofs.',
  },
  {
    actor: 'BNB Chain · Sustainable Model',
    role: '1Click appFees + yield-only V4',
    text: 'Brings privacy-preserving TVL to BSC Venus & ERC-4626 (0xbow ppUSDT / Aave v3). Sustainable revenue path: official 1Click appFees on swaps, optional 10% yield-only V4 fee (never cutting principal), and B2B audit exports.',
  },
];

export function ImpactSection() {
  const cum = leakageData.cumulative;
  const totalZecVol = cum?.totalZecVolume ?? leakageData.binancePegZec.totalVolumeZec;
  const hoursCovered = cum?.totalHoursCovered ?? leakageData.windowHours;
  const dailyUsdRunRate = useMemo(() => {
    if (!hoursCovered) return 0;
    return (totalZecVol * ZEC_REF_PRICE_USD * 24) / hoursCovered;
  }, [totalZecVol, hoursCovered]);

  return (
    <section id="impact" className="chapter folio" aria-labelledby="impact-title">
      <div className="section-head">
        <h2 id="impact-title">Measured demand, multi-asset yield.</h2>
        <p className="section-lede">
          Our hourly BSC Mainnet accumulator measures real ZEC liquidity moving on BNB Chain today
          — and real Venus stablecoin APYs are <strong>~200× higher</strong> than Mainnet{' '}
          <code>vBNB</code>, which is why NoirYield ships both native <code>BNB</code> and BEP-20{' '}
          <code>USDC / USDT</code> shielded vaults.
        </p>
      </div>

      <Reveal>
        <div
          className="proof-grid2"
          style={{ marginTop: '1.8rem', gap: '1rem' }}
          aria-label="Measured BSC Mainnet ZEC market sizing"
        >
          <article className="proof-card" style={{ gridColumn: 'span 3' }}>
            <p className="num">Daily ZEC flow (run-rate)</p>
            <h3>~${(dailyUsdRunRate / 1_000_000).toFixed(1)}M / day</h3>
            <p>
              From <strong>{totalZecVol.toLocaleString('en-US')} ZEC</strong> across {hoursCovered}h
              of Binance-Peg ZEC logs (at ~${ZEC_REF_PRICE_USD.toFixed(0)}/ZEC 1Click spot).
            </p>
          </article>
          <article className="proof-card" style={{ gridColumn: 'span 3' }}>
            <p className="num">Active ZEC participants</p>
            <h3>
              {(
                cum?.uniqueZecAddresses ?? leakageData.binancePegZec.uniqueAddresses
              ).toLocaleString('en-US')}{' '}
              addrs
            </h3>
            <p>
              Across{' '}
              <strong>
                {(
                  cum?.totalZecTransfers ?? leakageData.binancePegZec.transferCount
                ).toLocaleString('en-US')}
              </strong>{' '}
              transfers over {cum?.windowsScanned ?? 1} hourly windows.
            </p>
          </article>
          <article className="proof-card" style={{ gridColumn: 'span 3' }}>
            <p className="num">Observed Venus exposure</p>
            <h3>
              {cum?.sameAddressRoundTripPct ?? leakageData.venusMultiMarket.sameAddressRoundTripPct}%
              round-trip
            </h3>
            <p>
              Same-address Mint+Redeem ratio (
              <strong>{cum?.overlapWithZecAddressCount ?? 0} overlapping BSC addresses</strong>
              {' '}(1 verified EOA <code>0x897a…9765</code> + 4 contracts/aggregators)).
            </p>
          </article>
          <article className="proof-card" style={{ gridColumn: 'span 3' }}>
            <p className="num">Mainnet fork proof</p>
            <h3>{forkData.markets.length} / 2 Live Pools</h3>
            <p>
              Verified against real BSC Mainnet Venus <strong>vUSDC</strong> &amp;{' '}
              <strong>vUSDT</strong> at block{' '}
              <code>#{forkData.forkBlockNumber.toLocaleString('en-US')}</code>.
            </p>
          </article>
        </div>
      </Reveal>

      <Reveal delay={80}>
        <div className="doc-cards" style={{ marginTop: '2rem' }}>
          {SEGMENTS.map(({ icon: Icon, title, size, text }) => (
            <article key={title} className="doc-card">
              <p className="vault-card-tag">
                <Icon size={14} aria-hidden="true" /> {size}
              </p>
              <h3 style={{ marginTop: '0.4rem' }}>{title}</h3>
              <p style={{ marginBottom: 0 }}>{text}</p>
            </article>
          ))}
        </div>
      </Reveal>

      <Reveal delay={140}>
        <div className="doc-cards" style={{ marginTop: '1.2rem' }}>
          {FLYWHEEL.map((item) => (
            <article key={item.actor} className="doc-card">
              <p className="vault-card-tag">
                <Users size={14} aria-hidden="true" /> {item.actor}
              </p>
              <h3 style={{ marginTop: '0.4rem' }}>{item.role}</h3>
              <p style={{ marginBottom: 0 }}>{item.text}</p>
            </article>
          ))}
        </div>
      </Reveal>
    </section>
  );
}
