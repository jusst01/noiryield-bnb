'use client';
import Link from 'next/link';
import { useNoirYield } from '@/lib/wallet-providers';
import { JourneySimulator } from './JourneySimulator';

export function HeroSection() {
  const { telemetry, vaultConfig } = useNoirYield();
  const rate = telemetry.venus.supplyApyPct;
  const addr = vaultConfig.vaultAddress;
  return <section className="folio hero" aria-labelledby="overview-title"><div className="hero-grid"><div>
    <p className="kicker">Shielded Labs × NoirWallet · BNB Privacy Hackathon</p>
    <h1 id="overview-title">Your ZEC stays private. Your yield is real.</h1>
    <p className="dek">Think of it as a savings account nobody can peek into. You deposit from shielded Zcash, the money earns interest in Venus Protocol on BNB Chain, and you withdraw only the interest. Nobody on-chain can tell which part of the vault is yours.</p>
    <div className="actions"><Link className="launch pressable" href="/app?tab=vault&demo=1">Try the live 60s flow</Link><Link href="#how-it-works">See how it works, step by step</Link></div>
    <p className="hero-hint">New here? Drag the slider and tap each stop on the journey. That is the whole product.</p>
  </div><JourneySimulator apyPct={!telemetry.error ? rate : null} /></div>
    <dl className="proof-strip"><div><dt>Venus vBNB APY · Chain 97</dt><dd>{telemetry.loading ? 'Live RPC syncing…' : rate !== null && Number.isFinite(rate) && !telemetry.error ? `${rate.toFixed(2)}%` : 'Unavailable'}</dd></div><div><dt>Groth16 constraints</dt><dd>4,925 + 978</dd></div><div><dt>Verified tests</dt><dd>68 / 68</dd></div><div><dt>Testnet vault</dt><dd>{vaultConfig.status === 'deployed' && addr ? <a href={`${vaultConfig.explorerUrl}/address/${addr}`}>{addr.slice(0,6)}…{addr.slice(-4)} ↗</a> : 'Testnet Suite Verified · Ready for Chain 97'}</dd></div></dl></section>;
}
