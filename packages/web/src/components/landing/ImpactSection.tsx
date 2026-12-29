'use client';

import { useMemo } from 'react';
import { Building2, Coins, TrendingUp, Users } from 'lucide-react';
import { Reveal } from '@/components/ui/primitives';
import leakageData from '../../../../../evidence/bsc-mainnet-leakage.json';
import forkData from '../../../../../evidence/mainnet-fork-vusdc-proof.json';

const ZEC_REF_PRICE_USD = 826.39; // Live 1Click spot reference (29 Dec 2026)

const SEGMENTS = [
  {
    icon: Coins,
    title: 'ZEC Stablecoin Yield Seekers',
    size: '49–52d breakeven',
    text: 'Keep shielded Zcash thesis without BNB price volatility: route ZEC → USDC/USDT → NoirYieldERC20Vault (Venus vUSDC 3.77% / vUSDT 3.54%), harvesting yield periodically back into shielded ZEC.',
  },
  {
    icon: TrendingUp,
    title: 'ZEC BNB & LST Holders',
    size: 'Live Chain 97 vBNB',
    text: 'Supply native BNB privately into Venus vBNB (live on Chain 97) with atomic change-notes so principal stays compounding while only profits exit.',
  },
  {
    icon: Building2,
    title: 'Tax-Compliant Treasuries',
    size: 'Selective ZK audit',
    text: 'Export a zero-secret CSV tax ledger alongside Groth16 NoirYieldAudit viewing-key proofs so auditors verify cost basis and realized yield without exposing other notes.',
  },
];

const FLYWHEEL = [
  {
    actor: 'Shielded Labs · Zcash',
    role: 'No permanent capital flight',
    text: 'Yield flows back into shielded ZEC (u1…) via 1Click exit quotes bound to Groth16 zecMemoHash. Holders stay ZEC-aligned instead of selling permanently for yield elsewhere.',
  },
  {
    actor: 'NoirWallet',
    role: 'Daily utility beyond storage',
    text: 'Complements NoirWallet native lending (7.38K ZEC / $6.11M supplied at <0.01% APY, 2.16% utilization on 29 Dec 2026) with a BNB Chain Venus stablecoin yield rail (>350× higher) plugged in via both official SDKs.',
  },
  {
    actor: 'BNB Chain · Venus',
    role: 'Privacy-preserving TVL',
    text: 'Unlocks Zcash liquidity into BSC Core Pool TVL (vBNB, vUSDC, vUSDT) with zero public EOA balance doxxing and full on-chain pool solvency visibility.',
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
              <strong>{cum?.overlapWithZecAddressCount ?? 0} real ZEC ∩ Venus overlap</strong>
              {cum?.overlapWithZecAddressesTruncated?.[0]
                ? ` · ${cum.overlapWithZecAddressesTruncated[0]}`
                : ''}
              ).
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
