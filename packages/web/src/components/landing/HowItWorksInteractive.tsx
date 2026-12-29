'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, Check, Eye, EyeOff, Pause, Play } from 'lucide-react';

const steps = [
  {
    title: 'Enter privately',
    plain:
      'You send value from shielded Zcash. Think of putting cash in an unmarked envelope: the vault receives it, but nobody can trace it back to you.',
    youDo: 'Pick an amount and confirm in your wallet.',
    everyoneSees: 'A deposit arrived in the vault.',
    onlyYouKnow: 'That it was yours, and how much you hold.',
    tab: 'bridge',
  },
  {
    title: 'Earn in Venus Core Pool',
    plain:
      'Your money joins a shared pool supplied to Venus Protocol on BNB Chain (vUSDC, vUSDT, or vBNB). Borrowers pay interest, and that interest is your yield.',
    youDo: 'Nothing. The vault supplies the pool automatically.',
    everyoneSees: 'The total pool size in Venus.',
    onlyYouKnow: 'Your share of the pool, kept as a private note in your browser.',
    tab: 'vault',
  },
  {
    title: 'Harvest only the yield',
    plain:
      'Take out just the interest, like picking fruit without cutting the tree. Your deposit stays invested and keeps compounding.',
    youDo: 'Choose how much yield to take. Your browser proves it is yours, privately.',
    everyoneSees: 'A payout to a fresh wallet and a new hidden note.',
    onlyYouKnow: 'That the payout and your remaining deposit belong to you.',
    tab: 'vault',
  },
  {
    title: 'Prove without revealing',
    plain:
      'Need to show an auditor or tax office? Share a viewing key that reveals only what you choose. Your spending key never leaves your browser.',
    youDo: 'Generate a viewing-key proof or export a CSV tax receipt.',
    everyoneSees: 'Only the position details you disclosed.',
    onlyYouKnow: 'Your spending key and every other note.',
    tab: 'audit',
  },
];

export function HowItWorksInteractive() {
  const [selected, select] = useState(0);
  const [playing, setPlaying] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (!playing) return;
    timer.current = setInterval(() => {
      select((s) => {
        if (s >= steps.length - 1) {
          setPlaying(false);
          return s;
        }
        return s + 1;
      });
    }, 3600);
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
  }, [playing]);

  const step = steps[selected]!;
  const go = (i: number) => {
    setPlaying(false);
    select(Math.min(steps.length - 1, Math.max(0, i)));
  };

  return (
    <section id="how-it-works" className="chapter folio" aria-labelledby="how-title">
      <div className="section-head">
        <h2 id="how-title">Four steps. That is the whole product.</h2>
        <p className="section-lede">
          Step through the lifecycle of one private note — from shielded Zcash entry to selective
          tax audit.
        </p>
      </div>
      <div className="tour-rail" role="group" aria-label="Tour steps">
        {steps.map((s, i) => (
          <button
            key={s.title}
            type="button"
            className="tour-step"
            data-state={i < selected ? 'done' : i === selected ? 'current' : 'todo'}
            aria-pressed={selected === i}
            onClick={() => go(i)}
          >
            <span className="tour-marker">
              {i < selected ? <Check size={14} aria-hidden="true" /> : i + 1}
            </span>
            <span className="tour-label">{s.title}</span>
          </button>
        ))}
        <span className="tour-progress" aria-hidden="true">
          <span style={{ transform: `scaleX(${(selected + 1) / steps.length})` }} />
        </span>
      </div>
      <article className="tour-card" aria-live="polite" key={selected}>
        <p className="vault-widget-label">
          Step {selected + 1} of {steps.length}
        </p>
        <h3>{step.title}</h3>
        <p className="tour-plain">{step.plain}</p>
        <dl className="tour-facts">
          <div>
            <dt>You do</dt>
            <dd>{step.youDo}</dd>
          </div>
          <div>
            <dt>
              <Eye size={13} aria-hidden="true" /> Everyone sees
            </dt>
            <dd>{step.everyoneSees}</dd>
          </div>
          <div>
            <dt>
              <EyeOff size={13} aria-hidden="true" /> Only you know
            </dt>
            <dd>{step.onlyYouKnow}</dd>
          </div>
        </dl>
        <div className="tour-nav">
          <button type="button" className="pressable" onClick={() => go(selected - 1)} disabled={selected === 0}>
            <ArrowLeft size={15} aria-hidden="true" /> Back
          </button>
          <button
            type="button"
            className="pressable"
            onClick={() => {
              if (selected === steps.length - 1) select(0);
              setPlaying((p) => !p);
            }}
            aria-pressed={playing}
          >
            {playing ? <Pause size={15} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />}{' '}
            {playing ? 'Pause tour' : 'Play tour'}
          </button>
          {selected < steps.length - 1 ? (
            <button type="button" className="launch pressable" onClick={() => go(selected + 1)}>
              Next step <ArrowRight size={15} aria-hidden="true" />
            </button>
          ) : (
            <Link className="launch pressable" href="/app?tab=vault&demo=1">
              Try it live, 60 seconds
            </Link>
          )}
          <Link href={`/app?tab=${step.tab}`} className="vault-text-link">
            Open in Studio <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>
      </article>
    </section>
  );
}
