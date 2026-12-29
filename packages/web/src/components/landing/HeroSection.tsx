'use client';

import Link from 'next/link';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { useNoirYield } from '@/lib/wallet-providers';
import { AnimatedNumber } from '@/components/ui/primitives';
import { JourneySimulator } from './JourneySimulator';
import leakageData from '../../../../../evidence/bsc-mainnet-leakage.json';

const vUsdcApy =
  leakageData.yieldComparison.mainnetBenchmarks.find((b) => b.key === 'vUSDC')?.avg90dApyPct ?? 3.731;
const vUsdtApy =
  leakageData.yieldComparison.mainnetBenchmarks.find((b) => b.key === 'vUSDT')?.avg90dApyPct ?? 3.508;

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
            BSC Testnet 97 · Astra Audit GO · 129/129 Tests
          </span>
          <h1 id="overview-title">Private savings, real DeFi yield.</h1>
          <p className="dek">
            Route shielded Zcash into Venus Protocol{' '}
            <strong>USDC ({vUsdcApy.toFixed(2)}%)</strong>, <strong>USDT ({vUsdtApy.toFixed(2)}%)</strong>, or live{' '}
            <strong>vBNB</strong> vaults. Harvest only the interest to a fresh wallet using an
            in-browser Groth16 proof — your deposit stays hidden and compounding.
          </p>
          <div className="actions">
            <Link className="launch pressable" href="/app?tab=vault&demo=1">
              Try the 60s live flow <ArrowRight size={16} aria-hidden="true" />
            </Link>
            <Link className="btn-outline pressable" href="/app?tab=bridge">
              Bridge ZEC ↔ BNB/USDC
            </Link>
          </div>
          <p className="hero-hint">
            No wallet or extension required for the testnet walkthrough. Real proofs run inside
            your browser in seconds.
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
          <dt>Mainnet fork stablecoin yield</dt>
          <dd>{vUsdcApy.toFixed(2)}% vUSDC · {vUsdtApy.toFixed(2)}% vUSDT</dd>
        </div>
        <div>
          <dt>Automated test suite</dt>
          <dd>129 / 129 PASS</dd>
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
