'use client';

import React, { useMemo, useState } from 'react';
import { Clock, Layers, Lock, ShieldCheck, Split, AlertTriangle } from 'lucide-react';
import { keccak256, toHex } from 'viem';
import { BN254_R } from '@noiryield/zcash-core';
import leakageData from '../../../../evidence/bsc-mainnet-leakage.json';
import mainnetProofData from '../../../../evidence/mainnet-1click-proof.json';

interface ZapSlot {
  index: number;
  amountUsd: string;
  delaySeconds: number;
  preCommitmentShort: string;
}

const vUsdcBench = leakageData.yieldComparison.mainnetBenchmarks.find((b) => b.key === 'vUSDC');
const vUsdtBench = leakageData.yieldComparison.mainnetBenchmarks.find((b) => b.key === 'vUSDT');

const VENUS_VUSDC_LIVE = vUsdcBench?.latestApyPct ?? 2.74;
const VENUS_VUSDC_90D = vUsdcBench?.avg90dApyPct ?? 3.73;
const VENUS_VUSDT_LIVE = vUsdtBench?.latestApyPct ?? 2.54;
const VENUS_VUSDT_90D = vUsdtBench?.avg90dApyPct ?? 3.51;
const V33_RELAYER_FEE_BPS = 50; // 0.50% live V3.3 relayer fee on withdrawal

function randomSeed(): number {
  if (typeof window !== 'undefined' && window.crypto?.getRandomValues) {
    const buf = new Uint32Array(1);
    window.crypto.getRandomValues(buf);
    return (buf[0] ?? 20261230) % 1_000_000_000;
  }
  return Math.floor(Math.random() * 1_000_000_000);
}

function derivePreviewSlots(
  totalUsd: number,
  splitCount: number,
  maxDelayMin: number,
  seed: number,
): ZapSlot[] {
  const totalCents = Math.max(100, Math.round(totalUsd * 100));
  const weights: number[] = [];
  let sum = 0;
  for (let i = 0; i < splitCount; i += 1) {
    const w = splitCount === 1 ? 1 : 0.75 + (((seed + i * 37) % 100) / 100) * 0.5;
    weights.push(w);
    sum += w;
  }

  let allocatedCents = 0;
  return weights.map((w, i) => {
    const isLast = i === weights.length - 1;
    const slotCents = isLast
      ? Math.max(0, totalCents - allocatedCents)
      : Math.round((totalCents * w) / sum);
    allocatedCents += slotCents;

    const delaySeconds =
      maxDelayMin <= 0 || splitCount === 1
        ? 0
        : Math.round((((seed + i * 73) % 100) / 100) * maxDelayMin * 60);

    // Simulated BN254 field element preview (reduced mod BN254_R so it is strictly in-field).
    const rawHash = BigInt(keccak256(toHex(`ny-zap-preview:${seed}:${i}:${slotCents}`)));
    const fieldElem = (rawHash % (BN254_R - 1n)) + 1n;
    const preHex = `0x${fieldElem.toString(16).padStart(64, '0')}`;

    return {
      index: i + 1,
      amountUsd: (slotCents / 100).toFixed(2),
      delaySeconds,
      preCommitmentShort: `${preHex.slice(0, 10)}…${preHex.slice(-6)}`,
    };
  });
}

function computeCompoundedMetrics(params: {
  totalUsd: number;
  apyPct: number;
  oneWaySpreadPct: number;
  exitMode: 'one_way' | 'round_trip';
  includesRelayerFee: boolean;
  appliesSwapSpread: boolean;
}) {
  const netEntry = params.appliesSwapSpread ? 1 - params.oneWaySpreadPct / 100 : 1;
  const netExit =
    params.appliesSwapSpread && params.exitMode === 'round_trip'
      ? 1 - params.oneWaySpreadPct / 100
      : 1;
  const relayerFactor = params.includesRelayerFee ? 1 - V33_RELAYER_FEE_BPS / 10_000 : 1;
  const netFeeFactor = netEntry * netExit * relayerFactor;

  const days =
    params.apyPct > 0 && netFeeFactor > 0 && netFeeFactor < 1
      ? Math.ceil((365 * -Math.log(netFeeFactor)) / Math.log(1 + params.apyPct / 100))
      : netFeeFactor >= 1
        ? 0
        : null;
  const net1y = params.totalUsd * (netFeeFactor * (1 + params.apyPct / 100) - 1);
  return { days, net1y, totalCostPct: (1 - netFeeFactor) * 100 };
}

export function PrivateYieldZapPlanner() {
  const [totalUsdInput, setTotalUsdInput] = useState('100');
  const [splitEnabled, setSplitEnabled] = useState(true);
  const [splitCount, setSplitCount] = useState(3);
  const [randomDelayMin, setRandomDelayMin] = useState(10);
  const [seed, setSeed] = useState(20261230);
  const [exitMode, setExitMode] = useState<'one_way' | 'round_trip'>('one_way');
  const [spreadPctInput, setSpreadPctInput] = useState('1.0');

  const rawUsd = Number(totalUsdInput);
  const totalUsd = Number.isFinite(rawUsd) ? Math.min(1_000_000_000, Math.max(1, rawUsd)) : 100;
  const rawSpread = Number(spreadPctInput);
  const oneWaySpreadPct = Number.isFinite(rawSpread) ? Math.min(20, Math.max(0, rawSpread)) : 1.0;

  // Enforce >= $2 per split box (above MIN_DEPOSIT $1 & practical 1Click minimum)
  const maxSplits = Math.min(5, Math.max(1, Math.floor(totalUsd / 2)));
  const splitsAllowed = maxSplits >= 2;
  const effectiveSplits = splitEnabled && splitsAllowed ? Math.min(maxSplits, Math.max(2, splitCount)) : 1;

  const measuredMainnetSpreadPct =
    (1 -
      Number(mainnetProofData.stage3OneClickAndBscMainnetSettlement.amountOutUsd) /
        Number(mainnetProofData.stage2ZcashShieldSendTo1Click.amountInUsd)) *
    100;

  const slots = useMemo(
    () => derivePreviewSlots(totalUsd, effectiveSplits, splitEnabled && splitsAllowed ? randomDelayMin : 0, seed),
    [totalUsd, effectiveSplits, splitEnabled, splitsAllowed, randomDelayMin, seed],
  );

  const venues = [
    {
      label: 'Venus Liquidity Hub vhUSDC (BSC · Live Chain 56)',
      apy: 4.29,
      note: 'Pure base APY (no XVS/Prime) · ERC-4626 auto-routed (Core+Flux+FRV+Spoke) · incl. 50 bps relayer fee',
      includesRelayerFee: true,
      appliesSwapSpread: true,
    },
    {
      label: 'Venus Core vUSDC (BSC · Live Chain 56)',
      apy: VENUS_VUSDC_LIVE,
      note: `${VENUS_VUSDC_90D.toFixed(2)}% 90d avg · Conservative single-pool · incl. 50 bps relayer fee`,
      includesRelayerFee: true,
      appliesSwapSpread: true,
    },
    {
      label: 'Venus Core vUSDT (BSC · Live Chain 56)',
      apy: VENUS_VUSDT_LIVE,
      note: `${VENUS_VUSDT_90D.toFixed(2)}% 90d avg · $139.6M #1 BSC pool · incl. 50 bps relayer fee`,
      includesRelayerFee: true,
      appliesSwapSpread: true,
    },
    {
      label: 'Venus Liquidity Hub vhUSDT (BSC · Live Chain 56)',
      apy: 2.52,
      note: 'Pure base APY (12.52% badge needs Prime) · $15.44M (94%) instant liq. · incl. 50 bps fee',
      includesRelayerFee: true,
      appliesSwapSpread: true,
    },
    {
      label: 'NoirWallet Lending USDC (NEAR/Rhea)',
      apy: 7.85,
      note: 'Observed 30 Dec 2026 (83% util) · Public lendingPubkey on NEAR (1Click spread shown for comparison)',
      includesRelayerFee: false,
      appliesSwapSpread: true,
    },
    {
      label: 'NoirWallet Lending USDT (NEAR/Rhea)',
      apy: 9.86,
      note: 'Observed 30 Dec 2026 (85% util) · Public lendingPubkey on NEAR (1Click spread shown for comparison)',
      includesRelayerFee: false,
      appliesSwapSpread: true,
    },
  ];

  return (
    <section className="ny-panel p-5 sm:p-6" aria-labelledby="zap-planner-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3
              id="zap-planner-title"
              className="text-base font-semibold tracking-[-0.015em] text-[var(--text-primary)]"
            >
              Private Auto-Deposit Zap (CREATE2) &amp; Real Breakeven
            </h3>
            <span className="ny-badge ny-badge-verified">
              <ShieldCheck size={12} aria-hidden="true" /> CHAIN 56 LIVE · 13/13 SOURCIFY
            </span>
          </div>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Interactive planner for our live ownerless <code>NoirYieldZapFactory</code> /{' '}
            <code>NoirYieldDepositBox</code> deployed on BSC Mainnet (Chain 56) feeding all 4
            stablecoin vaults (<code>vUSDC</code>, <code>vhUSDC</code>, <code>vUSDT</code>,{' '}
            <code>vhUSDT</code>). Micro-beta single-contributor Phase-2 beacon — keep pilot deposits
            small ($5–$50).
          </p>
        </div>

        <button
          type="button"
          disabled={!splitsAllowed}
          onClick={() => setSplitEnabled((v) => !v)}
          data-active={splitEnabled && splitsAllowed ? 'true' : 'false'}
          className={`ny-btn px-3 py-1.5 text-xs ${
            splitEnabled && splitsAllowed
              ? 'border-[var(--accent-zcash-border)] bg-[var(--accent-zcash-bg)] text-[var(--accent-zcash)]'
              : 'ny-btn-secondary'
          }`}
        >
          <Split size={14} aria-hidden="true" />
          Private Split {splitEnabled && splitsAllowed ? 'ON' : 'OFF'}
        </button>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Controls */}
        <div className="space-y-3 lg:col-span-5">
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs text-[var(--text-secondary)]">
              <span>Deposit Size (USD)</span>
              <input
                type="number"
                min={1}
                max={1000000000}
                step={5}
                value={totalUsdInput}
                onChange={(e) => setTotalUsdInput(e.target.value)}
                className="ny-input ny-num mt-1 w-full px-3 py-2 font-mono"
              />
            </label>
            <label className="block text-xs text-[var(--text-secondary)]">
              <span>1Click Spread (% / leg)</span>
              <input
                type="number"
                min={0}
                max={20}
                step={0.1}
                value={spreadPctInput}
                onChange={(e) => setSpreadPctInput(e.target.value)}
                className="ny-input ny-num mt-1 w-full px-3 py-2 font-mono"
              />
            </label>
          </div>

          <p className="text-[11px] text-[var(--text-muted)]">
            Measured 29 Dec Mainnet swap: <code>$3.129 → $3.103</code> (
            <strong>{measuredMainnetSpreadPct.toFixed(2)}%</strong> spread); 30 Dec NoirWallet
            0.1 ZEC quote: <code>~$88.13 → ~$87.00</code> (~1.2%).
          </p>

          <div className="grid grid-cols-2 gap-3">
            <label className="block text-xs text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1">
                <Layers size={12} aria-hidden="true" /> Split Boxes (max {maxSplits})
              </span>
              <input
                type="range"
                min={1}
                max={Math.max(1, maxSplits)}
                value={effectiveSplits}
                disabled={!splitEnabled || !splitsAllowed}
                onChange={(e) => setSplitCount(Number(e.target.value))}
                className="mt-2 w-full"
              />
              <span className="ny-num font-mono text-[11px] text-[var(--text-primary)]">
                {effectiveSplits} CREATE2 box{effectiveSplits > 1 ? 'es' : ''}
                {!splitsAllowed ? ' (min $4 to split)' : ''}
              </span>
            </label>

            <label className="block text-xs text-[var(--text-secondary)]">
              <span className="inline-flex items-center gap-1">
                <Clock size={12} aria-hidden="true" /> Random Delay (min)
              </span>
              <input
                type="range"
                min={0}
                max={10}
                value={randomDelayMin}
                disabled={!splitEnabled || !splitsAllowed}
                onChange={(e) => setRandomDelayMin(Number(e.target.value))}
                className="mt-2 w-full"
              />
              <span className="ny-num font-mono text-[11px] text-[var(--text-primary)]">
                0–{splitEnabled && splitsAllowed ? randomDelayMin : 0} min window
              </span>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="ny-seg-group" role="group" aria-label="Swap exit mode">
              <button
                type="button"
                data-active={exitMode === 'one_way' ? 'true' : 'false'}
                onClick={() => setExitMode('one_way')}
                className="ny-seg-pill text-[11px]"
              >
                Hold USD (1× swap)
              </button>
              <button
                type="button"
                data-active={exitMode === 'round_trip' ? 'true' : 'false'}
                onClick={() => setExitMode('round_trip')}
                className="ny-seg-pill text-[11px]"
              >
                Back to ZEC (2× swap)
              </button>
            </div>

            <button
              type="button"
              onClick={() => setSeed(randomSeed())}
              className="ny-btn ny-btn-secondary px-2.5 py-1 text-[11px]"
            >
              Re-roll split
            </button>
          </div>

          {/* Preview Slots */}
          <div className="ny-well space-y-1.5 p-3 text-[11px]">
            <div className="flex items-center justify-between text-[var(--text-muted)]">
              <span>Simulated BN254 field element preview</span>
              <span className="inline-flex items-center gap-1">
                <Lock size={11} aria-hidden="true" /> Pinned to note
              </span>
            </div>
            {slots.map((slot) => (
              <div
                key={slot.index}
                className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-1.5 font-mono"
              >
                <span className="text-[var(--text-primary)]">
                  #{slot.index} · <strong>${slot.amountUsd}</strong>
                </span>
                <span className="text-[var(--text-muted)]">+{slot.delaySeconds}s</span>
                <span className="text-[var(--text-secondary)]">pre {slot.preCommitmentShort}</span>
              </div>
            ))}
            {effectiveSplits > 1 && (
              <p className="pt-1 text-[10px] text-[var(--text-muted)]">
                Note: splitting into {effectiveSplits} boxes incurs {effectiveSplits}× Zcash TX
                fees &amp; BSC sweep/exit gas (~$0.05–$0.20 BSC gas total at 0.05 gwei).
              </p>
            )}
          </div>
        </div>

        {/* Honest Compounded Breakeven Comparison Table */}
        <div className="space-y-3 lg:col-span-7">
          <div className="overflow-x-auto rounded-xl border border-[var(--border-subtle)]">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--bg-subtle)] text-[var(--text-muted)]">
                <tr>
                  <th className="px-3 py-2 font-medium">Venue &amp; Chain</th>
                  <th className="px-3 py-2 font-medium">Live APY</th>
                  <th className="px-3 py-2 font-medium">Compounded Breakeven</th>
                  <th className="px-3 py-2 font-medium">Est. 1y Net</th>
                </tr>
              </thead>
              <tbody>
                {venues.map((v) => {
                  const m = computeCompoundedMetrics({
                    totalUsd,
                    apyPct: v.apy,
                    oneWaySpreadPct,
                    exitMode,
                    includesRelayerFee: v.includesRelayerFee,
                    appliesSwapSpread: v.appliesSwapSpread,
                  });
                  return (
                    <tr key={v.label} className="border-t border-[var(--border-subtle)]">
                      <td className="px-3 py-2.5">
                        <strong className="block text-[var(--text-primary)]">{v.label}</strong>
                        <span className="text-[11px] text-[var(--text-muted)]">{v.note}</span>
                      </td>
                      <td className="ny-num px-3 py-2.5 font-mono font-semibold text-[var(--text-primary)]">
                        {v.apy.toFixed(2)}%
                      </td>
                      <td className="ny-num px-3 py-2.5 font-mono text-[var(--text-secondary)]">
                        {m.days !== null ? `~${m.days}d` : '—'}
                        <span className="block text-[10px] text-[var(--text-muted)]">
                          {m.totalCostPct.toFixed(2)}% drag
                        </span>
                      </td>
                      <td
                        className={`ny-num px-3 py-2.5 font-mono font-medium ${
                          m.net1y >= 0 ? 'text-[var(--accent)]' : 'text-[var(--status-danger-text)]'
                        }`}
                      >
                        {m.net1y >= 0 ? '+' : ''}${m.net1y.toFixed(2)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="ny-amber-callout flex items-start gap-2 rounded-xl px-3.5 py-2.5 text-[11px]">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              <strong>Honest ZEC Price Risk &amp; Harvest Note:</strong> While funds sit in BSC{' '}
              <code>USDC/USDT</code>, your balance is <strong>USD-denominated</strong> (if ZEC
              pumps, you miss upside; if ZEC drops, USD protects you).{' '}
              <strong>Harvest Yield → Shielded ZEC (u1…)</strong> is recommended once accrued
              interest exceeds 1Click&apos;s minimum swap threshold (~$2–$5). Optional{' '}
              <code>1Click appFees</code> (when enabled via server env) adds to swap cost.
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
