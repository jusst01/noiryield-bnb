'use client';

import Link from 'next/link';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { useNoirYield } from '@/lib/wallet-providers';
import { AnimatedNumber } from '@/components/ui/primitives';
import { JourneySimulator } from './JourneySimulator';
import leakageData from '../../../../../evidence/bsc-mainnet-leakage.json';

const vUsdcBench = leakageData.yieldComparison.mainnetBenchmarks.find((b) => b.key === 'vUSDC');
const vUsdtBench = leakageData.yieldComparison.mainnetBenchmarks.find((b) => b.key === 'vUSDT');
const vUsdcLive = vUsdcBench?.latestApyPct ?? 2.74;
const vUsdtLive = vUsdtBench?.latestApyPct ?? 2.54;
const vUsdcApy = vUsdcBench?.avg90dApyPct ?? 3.73;
const vUsdtApy = vUsdtBench?.avg90dApyPct ?? 3.51;

export function HeroSection() {
  const { telemetry, vaultConfig } = useNoirYield();
  const rate = telemetry.venus.supplyApyPct;
  const addr = vaultConfig.vaultAddress;
  const apyLive = rate !== null && Number.isFinite(rate) ? rate : null;

  return (
    <section className="folio hero" aria-labelledby="overview-title">
      <div className="hero-grid">
        <div>
          <span className="hero-status-pill">
            <ShieldCheck size={14} aria-hidden="true" />
            Zcash Home · BNB Chain Yield Engine · Astra Audit GO
          </span>
          <h1 id="overview-title">Lock ZEC profits into private USD yield.</h1>
          <p className="dek">
            Bridge shielded ZEC straight into a <strong>CREATE2 auto-deposit vault</strong> on BNB
            Chain — no idle EOA balance, no BNB gas needed. Earn Venus{' '}
            <strong>USDC ({vUsdcLive.toFixed(2)}% live)</strong> or{' '}
            <strong>USDT ({vUsdtLive.toFixed(2)}% live)</strong> privately, stream only the interest
            back to shielded ZEC (<code>u1…</code>), and export ZK tax proofs anytime.
          </p>
          <div className="actions">
            <Link className="launch pressable" href="/app?tab=vault&demo=1">
              Try the 60s live flow <ArrowRight size={16} aria-hidden="true" />
            </Link>
            <Link className="btn-outline pressable" href="/app?tab=bridge">
              Private ZEC → Yield Zap
            </Link>
          </div>
          <p className="hero-hint">
            No wallet or extension required for the testnet walkthrough. While parked in USDC/USDT,
            principal is USD-denominated (not ZEC) until withdrawn back to Zcash.
          </p>
        </div>
        <JourneySimulator apyPct={apyLive} apyError={Boolean(telemetry.error)} />
      </div>

      <dl className="proof-strip">
        <div>
          <dt>Live Venus vBNB APY (Chain 97)</dt>
          <dd aria-live="polite">
            {apyLive !== null ? (
              <AnimatedNumber value={apyLive} format={(n) => `${n.toFixed(2)}%`} />
            ) : telemetry.error ? (
              'RPC retrying'
            ) : (
              <span className="ny-skeleton" aria-label="Loading live APY">&nbsp;&nbsp;&nbsp;&nbsp;</span>
            )}
          </dd>
        </div>
        <div>
          <dt>Mainnet Venus stablecoin (live / 90d)</dt>
          <dd>{vUsdcLive.toFixed(2)}% / {vUsdcApy.toFixed(2)}% vUSDC · {vUsdtLive.toFixed(2)}% / {vUsdtApy.toFixed(2)}% vUSDT</dd>
        </div>
        <div>
          <dt>Automated test suite</dt>
          <dd>148 / 148 PASS</dd>
        </div>
        <div>
          <dt>Security &amp; Sourcify</dt>
          <dd>
            {addr ? (
              <a href={`${vaultConfig.explorerUrl}/address/${addr}`} target="_blank" rel="noreferrer">
                Astra GO · 6/6 + 4/4
              </a>
            ) : (
              'Astra GO · 6/6 + 4/4'
            )}
          </dd>
        </div>
      </dl>
    </section>
  );
}
