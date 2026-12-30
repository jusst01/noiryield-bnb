'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowRight, Eye, EyeOff, Lock, Sprout, Wallet } from 'lucide-react';
import { AnimatedNumber } from '@/components/ui/primitives';
import { VAULT_APY_CONSTANTS } from '@/config/deployments.v4';

const POOLS = [
  { key: 'vhusdc', label: 'vhUSDC', market: 'Venus Hub vhUSDC', fixedApy: VAULT_APY_CONSTANTS.vhUSDC.basePct, tag: 'Pure base (ERC-4626)' },
  { key: 'vhusdt', label: 'vhUSDT', market: 'Venus Hub vhUSDT', fixedApy: VAULT_APY_CONSTANTS.vhUSDT.basePct, tag: '94% liq. (ERC-4626)' },
  { key: 'usdc', label: 'vUSDC', market: 'Venus Core vUSDC', fixedApy: VAULT_APY_CONSTANTS.vUSDC.avg90dPct, tag: '90d Mainnet avg' },
  { key: 'usdt', label: 'vUSDT', market: 'Venus Core vUSDT', fixedApy: VAULT_APY_CONSTANTS.vUSDT.avg90dPct, tag: '90d Mainnet avg' },
  { key: 'bnb', label: 'BNB', market: 'Venus vBNB', fixedApy: null, tag: 'Live Chain 97 RPC' },
] as const;

const FLOW_STAGES = [
  {
    id: 'zec',
    short: 'ZEC',
    icon: EyeOff,
    detail: 'Start from shielded Zcash (u1). History and wallet balance stay hidden.',
  },
  {
    id: 'proof',
    short: 'Proof',
    icon: Lock,
    detail: 'Browser creates a BN254 Groth16 proof. 0 bytes of spendSecret leave your device.',
  },
  {
    id: 'venus',
    short: 'Venus',
    icon: Sprout,
    detail: 'Pooled liquidity earns real Venus Core Pool yield while your share remains a note.',
  },
  {
    id: 'harvest',
    short: 'Harvest',
    icon: Wallet,
    detail: 'Withdraw only the interest to a fresh address. Principal stays compounding.',
  },
] as const;

export function JourneySimulator({
  apyPct,
  apyError = false,
}: {
  apyPct: number | null;
  apyError?: boolean;
}) {
  const [poolKey, setPoolKey] = useState<(typeof POOLS)[number]['key']>('vhusdc');
  const [principalUsd, setPrincipalUsd] = useState(25_000);
  const [stageIdx, setStageIdx] = useState(2);

  const pool = POOLS.find((p) => p.key === poolKey) ?? POOLS[0];
  const liveBnbApy = apyPct !== null && Number.isFinite(apyPct) && apyPct > 0 ? apyPct : null;
  const activeApy = pool.fixedApy ?? liveBnbApy;

  const grossAnnual = activeApy !== null ? principalUsd * (activeApy / 100) : null;
  const relayerFee = principalUsd * 0.005; // 50 bps reference fee
  const netAnnual = grossAnnual !== null ? grossAnnual - relayerFee : null;
  const breakevenDays =
    activeApy !== null && activeApy > 0 ? Math.ceil((0.005 / (activeApy / 100)) * 365) : null;

  const points = useMemo(() => {
    const r = (activeApy ?? 0) / 100 / 12;
    return Array.from({ length: 13 }, (_, m) => principalUsd * Math.pow(1 + r, m));
  }, [principalUsd, activeApy]);

  const max = points[12]! * 1.015;
  const min = principalUsd * 0.996;
  const path = points
    .map((v, i) => `${(i / 12) * 100},${36 - ((v - min) / (max - min || 1)) * 32}`)
    .join(' ');
  const activeStage = FLOW_STAGES[stageIdx]!;

  return (
    <figure
      className="vault-hero-card"
      aria-label="Interactive yield preview comparing idle shielded ZEC against NoirYield Venus vaults"
    >
      <div className="vault-hero-top">
        <div>
          <span className="vault-widget-label">Yield &amp; fee preview</span>
          <strong className="vault-widget-title">{pool.market}</strong>
        </div>
        <div className="vault-hero-tabs" role="tablist" aria-label="Choose preview vault">
          {POOLS.map((p) => (
            <button
              key={p.key}
              type="button"
              role="tab"
              aria-selected={poolKey === p.key}
              data-active={poolKey === p.key ? 'true' : 'false'}
              onClick={() => setPoolKey(p.key)}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <div className="vault-metric-grid">
        <div>
          <small>{pool.tag}</small>
          <strong className="vault-display-num" aria-live="polite">
            {activeApy !== null ? (
              <AnimatedNumber value={activeApy} format={(n) => `${n.toFixed(2)}%`} />
            ) : apyError ? (
              'Retrying'
            ) : (
              <span className="ny-skeleton">&nbsp;&nbsp;&nbsp;&nbsp;</span>
            )}
          </strong>
        </div>
        <div>
          <small>1-yr net (after 50 bps)</small>
          <strong className="vault-display-num vault-num-accent">
            {netAnnual !== null ? (
              <AnimatedNumber
                value={netAnnual}
                format={(n) =>
                  `${n >= 0 ? '+' : '-'}$${Math.abs(n).toLocaleString('en-US', {
                    maximumFractionDigits: 0,
                  })}`
                }
              />
            ) : (
              '—'
            )}
          </strong>
        </div>
        <div>
          <small>50 bps breakeven</small>
          <strong className="vault-display-num">
            {breakevenDays !== null ? `~${breakevenDays} days` : '—'}
          </strong>
        </div>
      </div>

      <label className="vault-slider">
        <span>
          Deposit from shielded ZEC
          <output>${principalUsd.toLocaleString('en-US')}</output>
        </span>
        <input
          type="range"
          min={1_000}
          max={250_000}
          step={1_000}
          value={principalUsd}
          onChange={(e) => setPrincipalUsd(Number(e.target.value))}
          aria-label="Simulated deposit amount in USD"
        />
      </label>

      <svg
        className="vault-chart"
        viewBox="0 0 100 40"
        preserveAspectRatio="none"
        role="img"
        aria-label="Projected 12-month growth curve at the selected vault APY"
      >
        <polyline
          points={path}
          fill="none"
          stroke="var(--accent-primary)"
          strokeWidth="1.8"
          vectorEffect="non-scaling-stroke"
        />
        <polygon points={`0,40 ${path} 100,40`} fill="var(--accent-primary-bg)" />
      </svg>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          fontSize: '0.68rem',
          color: 'var(--text-muted)',
          marginTop: '-0.25rem',
          marginBottom: '0.5rem',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        <span>Day 0 · ${principalUsd.toLocaleString('en-US')}</span>
        <span>
          1 Yr · ${Math.round(points[12]!).toLocaleString('en-US')} (gross)
        </span>
      </div>

      <div className="vault-flow-strip" role="group" aria-label="Privacy flow steps">
        {FLOW_STAGES.map((stage, i) => {
          const Icon = stage.icon;
          return (
            <button
              key={stage.id}
              type="button"
              aria-pressed={stageIdx === i}
              data-active={stageIdx === i ? 'true' : 'false'}
              onClick={() => setStageIdx(i)}
            >
              <Icon size={13} aria-hidden="true" />
              <span>{stage.short}</span>
            </button>
          );
        })}
      </div>
      <p className="vault-flow-caption" aria-live="polite">
        <Eye size={13} aria-hidden="true" />
        <span>{activeStage.detail}</span>
      </p>

      <div className="vault-widget-foot">
        <small>
          Idle shielded ZEC earns $0.00. Breakeven reflects 50 bps relayer fee (excl. 1Click swap
          spread).
        </small>
        <Link href="/app?tab=bridge" className="vault-text-link">
          Zap ZEC <ArrowRight size={13} aria-hidden="true" />
        </Link>
      </div>
    </figure>
  );
}
