'use client';
import { useMemo, useState } from 'react';
import { Eye, EyeOff, Lock, Sprout, Wallet } from 'lucide-react';
import { AnimatedNumber } from '@/components/ui/primitives';

/* Interactive money-journey simulator.
   Patterns adapted (built in-house, no dependency):
   - BoardUI/Bencho sankey-style flow: watch value move node to node.
   - EvilCharts animated chart: growth curve reacts to the slider.
   - 21st.dev number ticker + beUI animated number: figures pop on change.
   - beUI/Arc guided step: click a node, one plain explanation at a time. */
const NODES = [
  { id: 'zec', label: 'Your shielded ZEC', short: 'ZEC', icon: EyeOff, plain: 'You start with Zcash nobody can trace. Your balance and history stay hidden.' },
  { id: 'proof', label: 'Privacy proof', short: 'Proof', icon: Lock, plain: 'Your browser creates a math proof: "this deposit is valid" without saying whose it is. Your secret key never leaves this device.' },
  { id: 'venus', label: 'Venus vBNB vault', short: 'Venus', icon: Sprout, plain: 'The pooled money is supplied to Venus Protocol on BNB Chain and earns real lending yield, like a savings account that pays interest.' },
  { id: 'harvest', label: 'You harvest yield', short: 'Harvest', icon: Wallet, plain: 'You take out only the interest you earned, to a fresh wallet. Your original deposit stays invested and keeps compounding.' },
] as const;

export function JourneySimulator({ apyPct, apyError = false }: { apyPct: number | null; apyError?: boolean }) {
  const [amount, setAmount] = useState(1);
  const [active, setActive] = useState(2);
  const apy = apyPct !== null && Number.isFinite(apyPct) && apyPct > 0 ? apyPct : null;
  const yearYield = apy ? amount * (apy / 100) : null;
  const points = useMemo(() => {
    const r = (apy ?? 0) / 100 / 12;
    return Array.from({ length: 13 }, (_, m) => amount * Math.pow(1 + r, m));
  }, [amount, apy]);
  const max = points[12]! * 1.02;
  const min = amount * 0.995;
  const path = points.map((v, i) => `${(i / 12) * 100},${36 - ((v - min) / (max - min || 1)) * 32}`).join(' ');
  const node = NODES[active]!;
  return (
    <figure className="journey ny-beam" aria-label="Interactive simulator: follow your money from shielded ZEC to Venus yield">
      <figcaption className="kicker">Try it: follow your money</figcaption>
      <div className="journey-track" role="group" aria-label="Journey steps">
        <span className="journey-line" aria-hidden="true"><span className="journey-coin" /></span>
        {NODES.map((n, i) => {
          const Icon = n.icon;
          return (
            <button key={n.id} type="button" className="journey-node" aria-pressed={active === i} onClick={() => setActive(i)}>
              <span className="journey-dot"><Icon size={18} aria-hidden="true" /></span>
              <span>{n.short}</span>
            </button>
          );
        })}
      </div>
      <div className="journey-detail" aria-live="polite" key={node.id}>
        <strong>{node.label}</strong>
        <p>{node.plain}</p>
      </div>
      <label className="journey-slider">
        <span>If you deposit <output>{amount.toFixed(2)} BNB</output> worth</span>
        <input type="range" min={0.1} max={10} step={0.1} value={amount} onChange={e => setAmount(Number(e.target.value))} aria-label="Deposit amount in BNB" />
      </label>
      <div className="journey-numbers">
        <div><small>Venus APY (live, Chain 97)</small><strong>{apy ? <AnimatedNumber value={apy} format={(n) => `${n.toFixed(2)}%`} /> : apyError ? 'RPC retrying' : <span className="ny-skeleton" aria-label="Loading live APY">&nbsp;&nbsp;&nbsp;&nbsp;</span>}</strong></div>
        <div><small>Yield after 1 year</small><strong>{yearYield !== null ? <AnimatedNumber value={yearYield} format={(n) => `+${n.toFixed(4)} BNB`} /> : 'waiting for live APY'}</strong></div>
        <div><small>Your deposit</small><strong>stays invested</strong></div>
      </div>
      <svg className="journey-chart" viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label="Projected balance growth over 12 months at the live Venus APY. Projection, not a promise.">
        <polyline points={path} fill="none" stroke="#10b981" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
        <polygon points={`0,40 ${path} 100,40`} fill="rgba(16,185,129,.14)" />
      </svg>
      <p className="journey-note"><Eye size={13} aria-hidden="true" /> Everyone sees the vault total. Nobody sees which part is yours. Projection at today&apos;s APY, not a promise.</p>
    </figure>
  );
}
