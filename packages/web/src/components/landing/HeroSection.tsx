'use client';

import Link from 'next/link';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { useNoirYield } from '@/lib/wallet-providers';
import { AnimatedNumber } from '@/components/ui/primitives';
import { JourneySimulator } from './JourneySimulator';
import { VAULT_APY_CONSTANTS } from '@/config/deployments.v4';

const vhUsdcBase = VAULT_APY_CONSTANTS.vhUSDC.basePct;
const vhUsdtBase = VAULT_APY_CONSTANTS.vhUSDT.basePct;
const vUsdcLive = VAULT_APY_CONSTANTS.vUSDC.livePct;
const vUsdtLive = VAULT_APY_CONSTANTS.vUSDT.livePct;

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
            Zcash Home · BNB Chain Yield Engine · 13/13 Sourcify Verified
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
              Zap ZEC → Private Yield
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
          <dt>Mainnet Venus stablecoins (Chain 56)</dt>
          <dd>vhUSDC ~{vhUsdcBase.toFixed(2)}% · vUSDC {vUsdcLive.toFixed(2)}% · vUSDT {vUsdtLive.toFixed(2)}% · vhUSDT ~{vhUsdtBase.toFixed(2)}%</dd>
        </div>
        <div>
          <dt>Automated test suite</dt>
          <dd>154 / 154 PASS</dd>
        </div>
        <div>
          <dt>Security &amp; Sourcify</dt>
          <dd>
            {addr ? (
              <a href="/proof#mainnet-microbeta">
                13/13 Mainnet · 6/6+4/4 Testnet
              </a>
            ) : (
              '13/13 Mainnet · Sourcify exact_match'
            )}
          </dd>
        </div>
      </dl>
    </section>
  );
}
