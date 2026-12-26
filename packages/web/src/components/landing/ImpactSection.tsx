'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Building2, Coins, Shield, TrendingUp, Users } from 'lucide-react';
import { Reveal } from '@/components/ui/primitives';
import leakageData from '../../../../../evidence/bsc-mainnet-leakage.json';
import forkData from '../../../../../evidence/mainnet-fork-vusdc-proof.json';

const ZEC_REF_PRICE_USD = 793.75; // Live 1Click spot reference (26 Dec 2026)

const POOLS = [
  { key: 'vUSDC', label: 'Venus vUSDC', apyPct: 3.7651, asset: 'USDC', note: 'BSC Mainnet Fork Verified' },
  { key: 'vUSDT', label: 'Venus vUSDT', apyPct: 3.537, asset: 'USDT', note: 'BSC Mainnet Fork Verified' },
  { key: 'slisBNB', label: 'Lista slisBNB', apyPct: 0.7249, asset: 'BNB', note: 'Roadmap adapter' },
  { key: 'vBNB', label: 'Venus vBNB', apyPct: 0.0181, asset: 'BNB', note: 'Live Chain 97 Demo Vault (5.42% Testnet)' },
] as const;

const SEGMENTS = [
  {
    icon: Coins,
    title: 'ZEC Stablecoin Yield Seekers',
    size: 'Primary market · 49–52d breakeven',
    text: 'Keep shielded Zcash thesis without BNB price volatility: route ZEC → USDC/USDT → NoirYieldERC20Vault (Venus vUSDC 3.77% / vUSDT 3.54%), harvesting yield periodically back into shielded ZEC.',
  },
  {
    icon: TrendingUp,
    title: 'ZEC BNB & LST Holders',
    size: 'Live Chain 97 vBNB vault',
    text: 'Supply native BNB privately into Venus vBNB (live on Chain 97, 5.42% Testnet APY) with atomic change-notes so principal stays compounding while only profits exit.',
  },
  {
    icon: Building2,
    title: 'Tax-Compliant Traders & Treasuries',
    size: 'Selective ZK audit + CSV ledger',
    text: 'Export a zero-secret CSV tax ledger alongside Groth16 NoirYieldAudit viewing-key proofs so auditors verify cost basis and realized yield without exposing the rest of the wallet.',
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
    role: 'Daily utility beyond cold storage',
    text: 'Dual official SDK integration turns NoirWallet from a 0% idle storage app into a daily shielded-yield entry point supporting both BNB and BEP-20 stablecoins.',
  },
  {
    actor: 'BNB Chain · Venus Protocol',
    role: 'Net-new privacy-preserving TVL',
    text: 'Unlocks Zcash liquidity into BSC Core Pool TVL (vBNB, vUSDC, vUSDT) with zero public EOA balance doxxing and full on-chain pool solvency visibility.',
  },
];

export function ImpactSection() {
  const [principalUsd, setPrincipalUsd] = useState(25_000);
  const [poolKey, setPoolKey] = useState<(typeof POOLS)[number]['key']>('vUSDC');

  const cum = leakageData.cumulative;
  const totalZecVol = cum?.totalZecVolume ?? leakageData.binancePegZec.totalVolumeZec;
  const hoursCovered = cum?.totalHoursCovered ?? leakageData.windowHours;
  const dailyUsdRunRate = useMemo(() => {
    if (!hoursCovered) return 0;
    return (totalZecVol * ZEC_REF_PRICE_USD * 24) / hoursCovered;
  }, [totalZecVol, hoursCovered]);

  const activePool = POOLS.find((p) => p.key === poolKey) ?? POOLS[0];
  const grossAnnualUsd = (principalUsd * activePool.apyPct) / 100;
  const relayerFeeUsd = (principalUsd * 0.005); // 50 bps one-time exit/harvest reference fee
  const netAnnualUsd = grossAnnualUsd - relayerFeeUsd;
  const breakevenDays =
    activePool.apyPct > 0 ? Math.ceil((0.005 / (activePool.apyPct / 100)) * 365) : null;

  return (
    <section id="impact" className="chapter folio" aria-labelledby="impact-title">
      <div className="section-head">
        <p className="kicker">01b / Ecosystem impact &amp; addressable market</p>
        <h2 id="impact-title">Measured demand, multi-asset yield.</h2>
        <p className="section-lede">
          Why build more than a single-pool BNB demo? Our live BSC Mainnet accumulator measures real
          ZEC liquidity moving on BNB Chain today — and real Venus stablecoin APYs are{' '}
          <strong>~200× higher</strong> than Mainnet <code>vBNB</code>, which is why NoirYield
          ships <strong>both</strong> native <code>BNB</code> and BEP-20 <code>USDC / USDT</code>{' '}
          shielded vaults sharing the exact same Groth16 circuits.
        </p>
      </div>

      {/* Measured BSC Mainnet Market Sizing */}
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
              Extrapolated from <strong>{totalZecVol.toLocaleString('en-US')} ZEC</strong> across{' '}
              {hoursCovered}h of live Binance-Peg ZEC logs (at ~${ZEC_REF_PRICE_USD.toFixed(0)}/ZEC
              1Click spot).
            </p>
          </article>
          <article className="proof-card" style={{ gridColumn: 'span 3' }}>
            <p className="num">Active ZEC participants</p>
            <h3>{(cum?.uniqueZecAddresses ?? leakageData.binancePegZec.uniqueAddresses).toLocaleString('en-US')} addrs</h3>
            <p>
              Across{' '}
              <strong>
                {(cum?.totalZecTransfers ?? leakageData.binancePegZec.transferCount).toLocaleString('en-US')}
              </strong>{' '}
              on-chain transfers tracked over {cum?.windowsScanned ?? 1} rolling hourly windows.
            </p>
          </article>
          <article className="proof-card" style={{ gridColumn: 'span 3' }}>
            <p className="num">Observed Venus exposure</p>
            <h3>{cum?.sameAddressRoundTripPct ?? leakageData.venusMultiMarket.sameAddressRoundTripPct}% round-trip</h3>
            <p>
              Same-address Mint+Redeem ratio across Venus Core Pool (
              <strong>
                {cum?.overlapWithZecAddressCount ?? 0} real ZEC ∩ Venus overlap
              </strong>{' '}
              {cum?.overlapWithZecAddressesTruncated?.[0]
                ? `(${cum.overlapWithZecAddressesTruncated[0]})`
                : ''}
              ).
            </p>
          </article>
          <article className="proof-card" style={{ gridColumn: 'span 3' }}>
            <p className="num">Mainnet fork proof</p>
            <h3>{forkData.markets.length} / 2 Live Pools</h3>
            <p>
              <code>NoirYieldERC20Vault</code> verified against real BSC Mainnet Venus{' '}
              <strong>vUSDC</strong> &amp; <strong>vUSDT</strong> at fork block{' '}
              <code>#{forkData.forkBlockNumber.toLocaleString('en-US')}</code> (organic accrual +
              50 bps harvest + full exit).
            </p>
          </article>
        </div>
      </Reveal>

      {/* 3 User Segments */}
      <Reveal delay={80}>
        <div className="doc-cards" style={{ marginTop: '2rem' }}>
          {SEGMENTS.map(({ icon: Icon, title, size, text }) => (
            <article key={title} className="doc-card">
              <p className="kicker" style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                <Icon size={14} aria-hidden="true" /> {size}
              </p>
              <h3 style={{ marginTop: '0.4rem' }}>{title}</h3>
              <p style={{ marginBottom: 0 }}>{text}</p>
            </article>
          ))}
        </div>
      </Reveal>

      {/* Interactive Yield & Breakeven Calculator */}
      <Reveal delay={120}>
        <div
          className="proof-card"
          style={{ marginTop: '2rem', padding: '1.6rem', background: '#11151e' }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '1rem', alignItems: 'baseline' }}>
            <div>
              <p className="kicker" style={{ marginBottom: '0.3rem' }}>
                Interactive Unit Economics · vs. 0% Idle Shielded ZEC
              </p>
              <h3 style={{ margin: 0 }}>Shielded Yield &amp; 50 bps Breakeven Calculator</h3>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }} role="group" aria-label="Select yield pool">
              {POOLS.map((p) => (
                <button
                  key={p.key}
                  type="button"
                  className="pressable"
                  aria-pressed={poolKey === p.key}
                  onClick={() => setPoolKey(p.key)}
                  style={{
                    padding: '0.45rem 0.85rem',
                    fontSize: '0.82rem',
                    borderRadius: '999px',
                    border: poolKey === p.key ? '1px solid rgba(244,183,40,.6)' : '1px solid rgba(255,255,255,.14)',
                    background: poolKey === p.key ? 'rgba(244,183,40,.12)' : 'transparent',
                    color: poolKey === p.key ? '#f4b728' : '#c6cdd9',
                    cursor: 'pointer',
                  }}
                >
                  {p.label} ({p.apyPct.toFixed(2)}%)
                </button>
              ))}
            </div>
          </div>

          <div style={{ marginTop: '1.25rem' }}>
            <label
              htmlFor="impact-principal"
              style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem', color: '#c6cdd9', marginBottom: '0.5rem' }}
            >
              <span>Shielded ZEC position bridged into {activePool.asset}</span>
              <strong style={{ color: '#f4b728' }}>${principalUsd.toLocaleString('en-US')}</strong>
            </label>
            <input
              id="impact-principal"
              type="range"
              min={1_000}
              max={500_000}
              step={1_000}
              value={principalUsd}
              onChange={(e) => setPrincipalUsd(Number(e.target.value))}
              style={{ width: '100%', accentColor: '#f4b728' }}
            />
          </div>

          <div className="proof-grid2" style={{ marginTop: '1.25rem', gap: '0.9rem' }}>
            <div style={{ gridColumn: 'span 3', padding: '0.85rem', borderRadius: '10px', background: 'rgba(255,255,255,.03)' }}>
              <small style={{ color: '#8f9aa8', display: 'block' }}>Idle Shielded ZEC (1 yr)</small>
              <strong style={{ fontSize: '1.25rem' }}>$0.00</strong>
            </div>
            <div style={{ gridColumn: 'span 3', padding: '0.85rem', borderRadius: '10px', background: 'rgba(255,255,255,.03)' }}>
              <small style={{ color: '#8f9aa8', display: 'block' }}>Gross {activePool.label} (1 yr)</small>
              <strong style={{ fontSize: '1.25rem', color: '#58d68d' }}>
                +${grossAnnualUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </strong>
            </div>
            <div style={{ gridColumn: 'span 3', padding: '0.85rem', borderRadius: '10px', background: 'rgba(255,255,255,.03)' }}>
              <small style={{ color: '#8f9aa8', display: 'block' }}>Net after 50 bps relayer fee</small>
              <strong style={{ fontSize: '1.25rem', color: netAnnualUsd >= 0 ? '#f4b728' : '#f1948a' }}>
                {netAnnualUsd >= 0 ? '+' : '-'}${Math.abs(netAnnualUsd).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </strong>
            </div>
            <div style={{ gridColumn: 'span 3', padding: '0.85rem', borderRadius: '10px', background: 'rgba(255,255,255,.03)' }}>
              <small style={{ color: '#8f9aa8', display: 'block' }}>Breakeven · EOA links exposed</small>
              <strong style={{ fontSize: '1.25rem' }}>
                {breakevenDays !== null ? `~${breakevenDays}d` : '—'} · <Shield size={14} aria-hidden="true" style={{ verticalAlign: '-2px' }} /> 0
              </strong>
            </div>
          </div>

          <div style={{ marginTop: '1rem', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: '0.8rem', alignItems: 'center' }}>
            <small style={{ color: '#8f9aa8' }}>
              Pool status: <strong>{activePool.note}</strong> · Rates from DeFiLlama 90-day BSC Mainnet averages (illustrative, variable APY; excludes bridge spread &amp; gas).
            </small>
            <Link href="/app" style={{ color: '#f4b728', fontSize: '0.9rem', display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
              Open BNB &amp; USDC Vaults <ArrowRight size={14} aria-hidden="true" />
            </Link>
          </div>
        </div>
      </Reveal>

      {/* 3-Sided Sponsor Flywheel */}
      <Reveal delay={160}>
        <div className="doc-cards" style={{ marginTop: '1.8rem' }}>
          {FLYWHEEL.map((item) => (
            <article key={item.actor} className="doc-card">
              <p className="kicker" style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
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
