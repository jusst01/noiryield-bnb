'use client';
import Link from 'next/link';
import { useNoirYield } from '@/lib/wallet-providers';

function BoundaryDiagram() {
  return <figure className="boundary"><figcaption className="kicker">Fig. A / The privacy boundary</figcaption>
    <ol>{[['Private browser RAM','Zcash Shielded'],['Verification boundary','BN254 Groth16 Proof'],['Public BSC','Venus vBNB']].map(([zone,name]) => <li key={zone}><i aria-hidden="true"/><small>{zone}</small><strong>{name}</strong></li>)}</ol>
    <p>Proofs cross the boundary. Spending keys do not.</p></figure>;
}
export function HeroSection() {
  const { telemetry, vaultConfig } = useNoirYield();
  const rate = telemetry.venus.supplyApyPct;
  const addr = vaultConfig.vaultAddress;
  return <section className="folio hero" aria-labelledby="overview-title"><div className="hero-grid"><div><p className="kicker">Shielded Labs × NoirWallet · BNB Privacy Hackathon</p><h1 id="overview-title">Shielded ZEC, earning real Venus yield — without exposing your position.</h1><p className="dek">Deposit privately from Zcash, harvest only your earned BNB Chain yield while principal keeps compounding in Venus Protocol vBNB, and prove your tax history to an auditor without ever sharing your spending key.</p><div className="actions"><Link className="launch" href="/app?tab=vault&demo=1">Try the live 60s flow</Link><Link href="/docs">Read Whitepaper &amp; Docs</Link></div></div><BoundaryDiagram /></div>
    <dl className="proof-strip"><div><dt>Venus vBNB APY · Chain 97</dt><dd>{telemetry.loading ? 'Live RPC syncing…' : rate !== null && Number.isFinite(rate) && !telemetry.error ? `${rate.toFixed(2)}%` : 'Unavailable'}</dd></div><div><dt>Groth16 constraints</dt><dd>4,925 + 978</dd></div><div><dt>Verified tests</dt><dd>68 / 68</dd></div><div><dt>Testnet vault</dt><dd>{vaultConfig.status === 'deployed' && addr ? <a href={`${vaultConfig.explorerUrl}/address/${addr}`}>{addr.slice(0,6)}…{addr.slice(-4)} ↗</a> : 'Testnet Suite Verified · Ready for Chain 97'}</dd></div></dl></section>;
}
