'use client';
import { useState } from 'react';
import { ChevronDown } from 'lucide-react';

/* Plain-language orientation strip for the studio.
   Pattern: beUI onboarding (what happens next, before you click) +
   Arc onboarding checklist. Collapsible so returning users are not nagged. */
const STAGES = [
  { n: '1', title: 'Deposit privately', plain: 'Testnet money goes into the vault as a hidden note. Nobody can link it to you.' },
  { n: '2', title: 'Earn in Venus', plain: 'The pool is supplied to Venus vBNB and starts earning lending interest.' },
  { n: '3', title: 'Harvest 30% of yield', plain: 'Your browser proves the yield is yours and pays it out. Your deposit stays in.' },
  { n: '4', title: 'Exit privately', plain: 'Withdraw the rest to a brand-new wallet with no history connecting it to you.' },
];

export function GuidedStrip() {
  const [open, setOpen] = useState(true);
  return (
    <section className="guided-strip" aria-label="What this studio does">
      <button type="button" className="guided-head" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span><strong>New here? This is a private savings account demo.</strong> One click below runs the full journey with testnet money, no wallet needed. That demo is the main path. Connecting your own wallet is optional and explained further down. Here is what will happen:</span>
        <ChevronDown size={18} aria-hidden="true" data-open={open} />
      </button>
      {open && (
        <ol className="guided-stages">
          {STAGES.map((s, i) => (
            <li key={s.n} style={{ animationDelay: `${i * 60}ms` }}><span className="guided-num">{s.n}</span><div><strong>{s.title}</strong><p>{s.plain}</p></div></li>
          ))}
        </ol>
      )}
    </section>
  );
}
