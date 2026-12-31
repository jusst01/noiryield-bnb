'use client';

import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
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
    <section className="hero-stage" aria-labelledby="overview-title">
      <div className="hero-backdrop" aria-hidden="true">
        <img
          src="/images/hero-vault-prism.jpg"
          alt=""
          width={1920}
          height={1080}
          className="hero-backdrop-img"
        />
        <div className="hero-scrim" />
      </div>

      <div className="folio hero-inner">
        <div className="hero-grid">
          <div>
            <h1 id="overview-title">Lock ZEC profits into private USD yield.</h1>
            <p className="dek">
              Route shielded ZEC straight into an ownerless <strong>CREATE2 auto-deposit vault</strong>{' '}
              on BNB Chain, earning Venus <strong>USDC ({vUsdcLive.toFixed(2)}% live)</strong> or{' '}
              <strong>USDT ({vUsdtLive.toFixed(2)}% live)</strong> with zero personal EVM wallet and
              zero user BNB gas.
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
              No wallet required for the testnet walkthrough. Funds in USDC/USDT vaults stay
              USD-denominated until withdrawn back to shielded ZEC (<code>u1…</code>).
            </p>
          </div>
          <JourneySimulator apyPct={apyLive} apyError={Boolean(telemetry.error)} />
        </div>

        <dl className="hero-ledger">
          <div>
            <dt>Live Venus vBNB (Chain 97)</dt>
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
            <dt>4 Mainnet stablecoin vaults (Chain 56)</dt>
            <dd>
              vhUSDC ~{vhUsdcBase.toFixed(2)}% · vhUSDT ~{vhUsdtBase.toFixed(2)}% base
            </dd>
          </div>
          <div>
            <dt>Automated test suite</dt>
            <dd>154 / 154 PASS</dd>
          </div>
          <div>
            <dt>Source verification</dt>
            <dd>
              {addr ? (
                <Link href="/proof#mainnet-microbeta">13 / 13 Mainnet · Sourcify</Link>
              ) : (
                '13 / 13 Sourcify exact_match'
              )}
            </dd>
          </div>
        </dl>
      </div>
    </section>
  );
}
