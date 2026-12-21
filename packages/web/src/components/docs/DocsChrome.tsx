'use client';

/* Whitepaper chrome: sticky TOC with scrollspy + reading progress, and the
   live Venus APY stat (same source as the hero, so docs never contradict
   the landing page). Patterns: uiarc checklist TOC, boardui count-up. */

import { useEffect, useState } from 'react';
import { useNoirYield } from '@/lib/wallet-providers';
import { AnimatedNumber } from '@/components/ui/primitives';

export function DocsToc({
  chapters,
}: {
  chapters: ReadonlyArray<readonly [string, string]>;
}) {
  const [active, setActive] = useState(chapters[0]?.[0] ?? '');
  const [progress, setProgress] = useState(0);
  useEffect(() => {
    const sections = chapters
      .map(([id]) => document.getElementById(id))
      .filter((el): el is HTMLElement => Boolean(el));
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) setActive(e.target.id);
        }
      },
      { rootMargin: '-20% 0px -65% 0px' },
    );
    sections.forEach((s) => io.observe(s));
    const onScroll = () => {
      const max = document.documentElement.scrollHeight - window.innerHeight;
      setProgress(max > 0 ? Math.min(1, window.scrollY / max) : 0);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      io.disconnect();
      window.removeEventListener('scroll', onScroll);
    };
  }, [chapters]);
  return (
    <aside className="doc-toc">
      <div className="doc-progress" aria-hidden="true">
        <span style={{ transform: `scaleX(${progress})` }} />
      </div>
      <nav aria-label="Whitepaper chapters">
        {chapters.map(([id, name], i) => (
          <a key={id} href={`#${id}`} data-active={active === id} aria-current={active === id ? 'true' : undefined}>
            <span className="n">{String(i + 1).padStart(2, '0')}</span>
            <span>{name}</span>
          </a>
        ))}
      </nav>
    </aside>
  );
}

export function LiveApyStat() {
  const { telemetry } = useNoirYield();
  const rate = telemetry.venus.supplyApyPct;
  return (
    <>
      {rate !== null && Number.isFinite(rate) ? (
        <AnimatedNumber value={rate} format={(n) => `${n.toFixed(2)}%`} />
      ) : telemetry.error ? (
        'RPC retrying'
      ) : (
        <span className="ny-skeleton" aria-label="Loading live APY">
          &nbsp;&nbsp;&nbsp;&nbsp;
        </span>
      )}
      <small style={{ display: 'block', marginTop: '.25rem' }}>
        {telemetry.error && rate !== null
          ? 'Last known value. RPC is retrying with backoff.'
          : 'Live from Chain 97, same source as the homepage.'}
      </small>
    </>
  );
}
