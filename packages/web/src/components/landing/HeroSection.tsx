'use client';

import Link from 'next/link';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { useNoirYield } from '@/lib/wallet-providers';
import { AnimatedNumber } from '@/components/ui/primitives';
import { JourneySimulator } from './JourneySimulator';

/* Hero: simulator kept and polished. Live APY counts up from the real RPC
   value; when RPC is down the strip says so instead of spinning forever. */
export function HeroSection() {
  const { telemetry, vaultConfig } = useNoirYield();
  const rate = telemetry.venus.supplyApyPct;
  const addr = vaultConfig.vaultAddress;
  const apyLive = rate !== null && Number.isFinite(rate) ? rate : null;
  return (
    <section className="folio hero" aria-labelledby="overview-title">
      <div className="hero-grid">
        <div>
          <p className="kicker">Shielded Labs x NoirWallet · BNB Privacy Hackathon</p>
          <h1 id="overview-title">Your ZEC stays private. Your yield is real.</h1>
          <p className="dek">
            Think of it as a savings account nobody can peek into. You deposit from shielded
            Zcash into <strong>BNB (Venus vBNB)</strong> or{' '}
            <strong>stablecoins (USDC / USDT — Venus Core Pool)</strong>, earn real DeFi yield,
            and withdraw only the interest. Nobody on-chain can tell which part of the vault is
            yours.
          </p>
          <div className="actions">
            <Link className="launch pressable" href="/app?tab=vault&demo=1">
              Try the live 60s flow <ArrowRight size={16} aria-hidden="true" style={{ verticalAlign: '-3px' }} />
            </Link>
            <Link href="#how-it-works">See how it works, step by step</Link>
          </div>
          <p className="hero-hint">
            <ShieldCheck size={14} aria-hidden="true" style={{ verticalAlign: '-2px' }} /> No
            wallet needed for the demo. Testnet money, real proofs, about a minute.
          </p>
          <p className="hero-hint">New here? Drag the slider and tap each stop on the journey. That is the whole product.</p>
        </div>
        <JourneySimulator apyPct={apyLive} apyError={Boolean(telemetry.error)} />
      </div>
      <dl className="proof-strip">
        <div>
          <dt>Venus vBNB APY · Chain 97{telemetry.error && apyLive !== null ? ' · last known' : ''}</dt>
          <dd aria-live="polite">
            {apyLive !== null ? (
              <AnimatedNumber value={apyLive} format={(n) => `${n.toFixed(2)}%`} />
            ) : telemetry.error ? (
              'RPC unreachable, retrying'
            ) : (
              <span className="ny-skeleton" aria-label="Loading live APY">&nbsp;&nbsp;&nbsp;&nbsp;</span>
            )}
          </dd>
        </div>
        <div>
          <dt>Groth16 constraints</dt>
          <dd>5,664 + 1,240</dd>
        </div>
        <div>
          <dt>Verified tests · Mainnet fork</dt>
          <dd>118 / 118 · vUSDC/vUSDT</dd>
        </div>
        <div>
          <dt>Astra BNB-2612-013 · Sourcify</dt>
          <dd>
            {addr ? (
              <a href={`${vaultConfig.explorerUrl}/address/${addr}`} target="_blank" rel="noreferrer">
                GO · {addr.slice(0, 6)}…{addr.slice(-4)}
              </a>
            ) : (
              'See deployment evidence'
            )}
          </dd>
        </div>
      </dl>
    </section>
  );
}
