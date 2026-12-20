'use client';
import { useState } from 'react';
import Link from 'next/link';
const steps = [
  {title:'Enter privately', actor:'Depositor', network:'Zcash → BNB Chain', private:'The shielded funding address.', public:'The bridge quote or the script lock and its terms.', proof:"Use a live 1Click ZEC ↔ BNB quote, or a native OP_SHA256 P2SH lock via NoirWallet with shielded funding.", tab:'bridge'},
  {title:'Compound in real Venus Protocol vBNB', actor:'Pooled vault', network:'BNB Chain · Venus', private:'Your note and its claim on the pool.', public:'The pooled position supplied to Venus, not a list of note owners.', proof:'ERC-4626 shares track the pooled vBNB position.', tab:'vault'},
  {title:'Harvest only the yield', actor:'Note holder', network:'Browser → BNB Chain', private:'The original note and the secret for its change.', public:'The payout and a fresh commitment. Principal stays invested.', proof:'NoirYieldSpend generates a Groth16 proof locally; an atomic change-note carries the remaining shares.', tab:'vault'},
  {title:'Prove without revealing', actor:'Holder and auditor', network:'Browser · BNB Chain verifier', private:'Your spending key and unrelated notes.', public:'The proof and the selected position details you disclose.', proof:'NoirYieldAudit proves the viewing-key disclosure. No spendSecret leaves the browser.', tab:'audit'},
];
export function HowItWorksInteractive() {
  const [selected, select] = useState(0);
  const step = steps[selected]!;
  return <section id="how-it-works" className="chapter folio" aria-labelledby="how-title"><p className="kicker">02 / How it works</p><h2 id="how-title">Follow a private position.</h2><div className="flow-grid"><div role="group" aria-label="Choose a step">{steps.map((s,i) => <button type="button" key={s.title} aria-pressed={selected === i} aria-controls="step-detail" onClick={() => select(i)}><span className="index">0{i+1}</span>{s.title}</button>)}</div><article id="step-detail" aria-live="polite"><p className="kicker">Step 0{selected+1} / 04</p><h3>{step.title}</h3><dl>{[['Actor',step.actor],['Network',step.network],['Private',step.private],['Public',step.public]].map(([k,v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl><p className="evidence">{step.proof}</p><Link href={`/app?tab=${step.tab}`}>Try this step →</Link></article></div></section>;
}
