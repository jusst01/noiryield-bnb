'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, Check, Eye, EyeOff, Pause, Play } from 'lucide-react';

const PIPELINE_NODES = [
  { id: 'zec', x: 76, label: 'NoirWallet', sub: 'u1… Shielded' },
  { id: 'oneclick', x: 242, label: '1Click Solver', sub: 'ZEC → Stable' },
  { id: 'zap', x: 408, label: 'CREATE2 Box', sub: '0 Personal EOA' },
  { id: 'vault', x: 574, label: 'Venus Vault', sub: 'Pooled ERC-4626' },
  { id: 'exit', x: 740, label: 'Groth16 Exit', sub: 'u1… / Audit ZK' },
] as const;

const STEP_ACTIVE_NODES: Record<number, readonly number[]> = {
  0: [0, 1, 2],
  1: [2, 3],
  2: [3, 4],
  3: [4],
};

const STEP_ACTIVE_EDGE: Record<number, { x1: number; x2: number }> = {
  0: { x1: 76, x2: 408 },
  1: { x1: 408, x2: 574 },
  2: { x1: 574, x2: 740 },
  3: { x1: 574, x2: 740 },
};

function ZeroEoaPipelineSvg({ stepIndex }: { stepIndex: number }) {
  const activeSet = new Set(STEP_ACTIVE_NODES[stepIndex] ?? [0]);
  const edge = STEP_ACTIVE_EDGE[stepIndex] ?? { x1: 76, x2: 408 };

  return (
    <figure
      className="pipeline-stage"
      aria-label="Interactive Zero-EOA cryptographic routing pipeline from shielded ZEC to Venus vault and Groth16 exit"
    >
      <svg viewBox="0 0 816 124" className="pipeline-svg" role="img">
        <defs>
          <linearGradient id="nyPipeGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="var(--accent-zcash)" />
            <stop offset="100%" stopColor="var(--accent-primary)" />
          </linearGradient>
        </defs>

        {/* Base track */}
        <line
          x1="76"
          y1="50"
          x2="740"
          y2="50"
          stroke="var(--border-default)"
          strokeWidth="2"
          strokeLinecap="round"
        />

        {/* Active highlighted segment */}
        <line
          key={`seg-${stepIndex}`}
          x1={edge.x1}
          y1="50"
          x2={edge.x2}
          y2="50"
          stroke="url(#nyPipeGrad)"
          strokeWidth="2.5"
          strokeLinecap="round"
          className="pipeline-active-seg"
        />

        {/* Animated travelling signal packet */}
        <line
          key={`pkt-${stepIndex}`}
          x1={edge.x1}
          y1="50"
          x2={edge.x2}
          y2="50"
          stroke="var(--accent-zcash)"
          strokeWidth="3.5"
          strokeLinecap="round"
          className="pipeline-packet"
        />

        {/* Nodes */}
        {PIPELINE_NODES.map((node, idx) => {
          const isActive = activeSet.has(idx);
          const isGold = idx === 0 && isActive;
          const accent = isGold ? 'var(--accent-zcash)' : 'var(--accent-primary)';
          return (
            <g key={node.id} className="pipeline-node" data-active={isActive ? 'true' : 'false'}>
              {isActive && (
                <circle
                  cx={node.x}
                  cy="50"
                  r="22"
                  fill="none"
                  stroke={accent}
                  strokeOpacity="0.28"
                  strokeWidth="1.2"
                />
              )}
              <circle
                cx={node.x}
                cy="50"
                r="14"
                fill="var(--bg-surface)"
                stroke={isActive ? accent : 'var(--border-strong)'}
                strokeWidth={isActive ? 2 : 1.25}
              />
              <circle
                cx={node.x}
                cy="50"
                r="4.5"
                fill={isActive ? accent : 'var(--border-strong)'}
              />
              <text
                x={node.x}
                y="90"
                textAnchor="middle"
                fill={isActive ? 'var(--text-primary)' : 'var(--text-secondary)'}
                fontSize="12.5"
                fontWeight={isActive ? 650 : 500}
              >
                {node.label}
              </text>
              <text
                x={node.x}
                y="108"
                textAnchor="middle"
                fill="var(--text-muted)"
                fontSize="10.5"
              >
                {node.sub}
              </text>
            </g>
          );
        })}
      </svg>
    </figure>
  );
}

const steps = [
  {
    title: 'Enter privately',
    plain:
      'You send shielded ZEC through 1Click directly into an ownerless CREATE2 deposit contract bound to your preCommitment. No MetaMask wallet or BNB gas required.',
    youDo: 'Generate a local note in browser RAM and fund the 1Click quote.',
    everyoneSees: 'A deterministic CREATE2 box sweeping into the pooled vault.',
    onlyYouKnow: 'Your originating u1… address, spendSecret, and note salt.',
    tab: 'bridge',
  },
  {
    title: 'Earn in Venus Core & Hub',
    plain:
      'Your funds join a shared pool supplied to Venus on BNB Chain (vhUSDT, vUSDT, vhUSDC, vUSDC, or Chain 97 vBNB). Real borrower demand drives share appreciation every block.',
    youDo: 'Nothing. Yield accrues inside ERC-4626 / Venus shares automatically.',
    everyoneSees: 'The combined vault TVL and live Venus HubLens spot APY.',
    onlyYouKnow: 'Which commitment leaf and share balance belongs to you.',
    tab: 'vault',
  },
  {
    title: 'Harvest only the yield',
    plain:
      'Take out just accrued interest while an atomic change-note keeps your principal compounding. A permissionless relayer executes the Groth16 withdrawal (50 bps fee).',
    youDo: 'Choose a harvest percentage and destination. Your browser generates the proof.',
    everyoneSees: 'A nullifier hash, relayer submission, and unlinked payout.',
    onlyYouKnow: 'That the payout and the new change-note belong to the same owner.',
    tab: 'vault',
  },
  {
    title: 'Prove without revealing',
    plain:
      'If a compliance desk or tax office asks for source-of-funds, generate a NoirYieldAudit proof verifying clean deposit ownership without disclosing spendSecret or other notes.',
    youDo: 'Share a viewing-key proof or export a zero-secret CSV tax ledger.',
    everyoneSees: 'Only the five disclosed public signals you chose to reveal.',
    onlyYouKnow: 'Your spending authority and every unrelated note.',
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
    }, 3800);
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
    <section id="how-it-works" className="band-elevated" aria-labelledby="how-title">
      <div className="chapter folio">
        <div className="section-head">
          <h2 id="how-title">Four steps. Zero personal EVM wallet.</h2>
          <p className="section-lede">
            Step through the lifecycle of one private note from shielded Zcash entry through
            Zero-EOA Venus yield to selective tax audit.
          </p>
        </div>

        <ZeroEoaPipelineSvg stepIndex={selected} />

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
                <Eye size={13} aria-hidden="true" /> BscScan sees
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
            <button
              type="button"
              className="pressable"
              onClick={() => go(selected - 1)}
              disabled={selected === 0}
            >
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
      </div>
    </section>
  );
}
