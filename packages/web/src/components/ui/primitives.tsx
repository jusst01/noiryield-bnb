'use client';

/* Shared UI primitives for the 21 Dec full revamp.
   Patterns adapted in-house, zero new dependencies:
   - beUI: one decision per screen, reason and blocked state before the click.
   - boardui count-up + transitions.dev number-pop: figures count, never jump.
   - transitions.dev success-check: drawn check on completion.
   - libraries.dev thinking-orbs: calm loading signal for proving states.
   - uiarc live-region: status changes announced politely.
   Motion: transform+opacity only, ease-out, under 300ms, reduced-motion safe. */

import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown, Eye, EyeOff, MousePointerClick } from 'lucide-react';

/** Plain-language intro shown before any click in a panel, kept calm and compact. */
export function PlainIntro({
  what,
  youDo,
  everyoneSees,
  onlyYouKnow,
}: {
  what: string;
  youDo: string;
  everyoneSees: string;
  onlyYouKnow: string;
}) {
  return (
    <div className="plain-intro">
      <p className="plain-intro-summary">{what}</p>
      <details className="plain-details">
        <summary>
          <span className="inline-flex items-center gap-2">
            <span className="font-medium text-[var(--text-primary)]">Privacy breakdown</span>
            <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]" aria-hidden="true">
              <MousePointerClick size={12} />
              <Eye size={12} />
              <EyeOff size={12} />
            </span>
          </span>
          <ChevronDown size={14} className="plain-details-chevron" aria-hidden="true" />
        </summary>
        <dl className="plain-facts">
          <div>
            <dt>
              <MousePointerClick size={13} aria-hidden="true" /> What you do
            </dt>
            <dd>{youDo}</dd>
          </div>
          <div>
            <dt>
              <Eye size={13} aria-hidden="true" /> Everyone sees
            </dt>
            <dd>{everyoneSees}</dd>
          </div>
          <div>
            <dt>
              <EyeOff size={13} aria-hidden="true" /> Only you know
            </dt>
            <dd>{onlyYouKnow}</dd>
          </div>
        </dl>
      </details>
    </div>
  );
}

/** Counts toward the live value instead of snapping. Honest: target is the real number. */
export function AnimatedNumber({
  value,
  format,
  className,
}: {
  value: number | null;
  format: (n: number) => string;
  className?: string;
}) {
  const [shown, setShown] = useState<number | null>(null);
  const fromRef = useRef<number>(0);
  useEffect(() => {
    if (value === null || !Number.isFinite(value)) {
      setShown(null);
      return;
    }
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce) {
      fromRef.current = value;
      setShown(value);
      return;
    }
    const from = fromRef.current;
    const start = performance.now();
    const dur = 520;
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / dur);
      const eased = 1 - Math.pow(1 - p, 3);
      const cur = from + (value - from) * eased;
      fromRef.current = cur;
      setShown(cur);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value]);
  if (value === null || shown === null) {
    return <span className={`ny-skeleton ${className ?? ''}`} aria-label="Loading live value">&nbsp;&nbsp;&nbsp;&nbsp;</span>;
  }
  return <span className={className}>{format(shown)}</span>;
}

/** Scroll reveal wrapper with stagger delay in ms (30-80ms steps). */
export function Reveal({
  children,
  delay = 0,
  className,
  style,
  as: Tag = 'div',
}: {
  children: React.ReactNode;
  delay?: number;
  className?: string;
  style?: React.CSSProperties;
  as?: 'div' | 'article' | 'li' | 'section';
}) {
  const ref = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      el.classList.add('is-in');
      return;
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add('is-in');
            io.disconnect();
          }
        }
      },
      { threshold: 0.12, rootMargin: '0px 0px -6% 0px' },
    );
    io.observe(el);
    // Safety: content must never stay trapped invisible if IO misses
    // (fast scroll, full-page capture, embedded webview quirks).
    const safety = window.setTimeout(() => el.classList.add('is-in'), 1600);
    return () => {
      io.disconnect();
      window.clearTimeout(safety);
    };
  }, []);
  return (
    <Tag
      ref={ref as React.Ref<never>}
      className={`reveal ${className ?? ''}`}
      style={{ '--d': `${delay}ms`, ...style } as React.CSSProperties}
    >
      {children}
    </Tag>
  );
}

/** Drawn success check (transitions.dev success-check pattern). */
export function SuccessCheck({ size = 44 }: { size?: number }) {
  return (
    <svg
      className="ny-check-draw"
      width={size}
      height={size}
      viewBox="0 0 56 56"
      role="img"
      aria-label="Completed"
    >
      <circle cx="28" cy="28" r="26" fill="none" stroke="#10b981" strokeWidth="2.5" />
      <path
        d="M17 29.5 L24.5 37 L39 21"
        fill="none"
        stroke="#34d399"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** Calm three-orb loading signal for proving / waiting states. */
export function ThinkingOrbs({ label }: { label: string }) {
  return (
    <span className="ny-thinking" role="status" aria-label={label}>
      <i aria-hidden="true" />
      <i aria-hidden="true" />
      <i aria-hidden="true" />
    </span>
  );
}
