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

export function GuidedStrip({ defaultOpen = false }: { defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="guided-strip" aria-label="What this studio does">
      <button type="button" className="guided-head" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span className="flex flex-wrap items-center gap-2 text-sm">
          <strong className="font-medium text-[var(--text-primary)]">
            New here? See how the 4-step private yield flow works
          </strong>
          <span className="ny-badge ny-badge-neutral">4 steps</span>
        </span>
        <ChevronDown size={16} aria-hidden="true" data-open={open} />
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
