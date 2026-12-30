'use client';

import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, ShieldAlert } from 'lucide-react';
import { VAULT_APY_CONSTANTS } from '@/config/deployments.v4';

const FUNDING_REGIMES = [
  {
    id: 'positive',
    label: 'Positive (+0.01%/8h)',
    ratePer8h: 0.0001,
    aprLabel: '~10.95% APR cost',
    guardActive: false,
    guardText: 'Guard PAUSES Synthetic Long (Negative Carry)',
  },
  {
    id: 'neutral',
    label: 'Neutral (0.00%/8h)',
    ratePer8h: 0,
    aprLabel: '0.00% APR cost',
    guardActive: true,
    guardText: 'Guard ACTIVE (+2.02% net APR)',
  },
  {
    id: 'negative',
    label: 'Negative (-0.005%/8h)',
    ratePer8h: -0.00005,
    aprLabel: 'shorts pay +5.48% APR',
    guardActive: true,
    guardText: 'Guard ACTIVE (+7.49% net APR)',
  },
] as const;

const PRICE_PRESETS = [-50, -30, -20, -10, 0, 10, 20, 30, 50] as const;
const DEPOSIT_PRESETS = [1_000, 10_000, 25_000] as const;
const REF_ZEC_PRICE = 1_000;
const DAYS = 30;
const INTERVALS_8H = DAYS * 3; // 90 intervals per 30 days
const VH_USDT_APY = VAULT_APY_CONSTANTS.vhUSDT.basePct / 100; // 0.0252 (2.52% pure base)

function fmtUsd(n: number): string {
  const sign = n < 0 ? '-' : '';
  return `${sign}$${Math.round(Math.abs(n)).toLocaleString('en-US')}`;
}

export function DeltaMatchedSimulator() {
  const [principalUsd, setPrincipalUsd] = useState<number>(10_000);
  const [priceChangePct, setPriceChangePct] = useState<number>(20);
  const [regimeId, setRegimeId] = useState<(typeof FUNDING_REGIMES)[number]['id']>('positive');

  const regime = FUNDING_REGIMES.find((r) => r.id === regimeId) ?? FUNDING_REGIMES[0];

  const sim = useMemo(() => {
    const startZec = principalUsd / REF_ZEC_PRICE;
    const endPrice = REF_ZEC_PRICE * (1 + priceChangePct / 100);
    const ratio = endPrice / REF_ZEC_PRICE;
    const periodFactor = DAYS / 365;

    // Strategy 1: Hold Shielded ZEC (0% yield)
    const holdUsd = principalUsd * ratio;
    const holdZec = startZec;

    // Strategy 2: 100% vhUSDT Stable Yield Vault (Live V4)
    const stableYield30d = principalUsd * VH_USDT_APY * periodFactor;
    const stableUsd = principalUsd + stableYield30d;
    const stableZec = stableUsd / endPrice;

    // Strategy 3: 70% Native Shielded ZEC + 30% vhUSDT Reserve Split (Live V4)
    const splitZecPartUsd = principalUsd * 0.7 * ratio;
    const splitUsdtPartUsd = principalUsd * 0.3 * (1 + VH_USDT_APY * periodFactor);
    const splitUsd = splitZecPartUsd + splitUsdtPartUsd;
    const splitZec = splitUsd / endPrice;

    // Strategy 4: Delta-Matched (80% vhUSDT + 20% 5x Long ZECUSDT perp = 1x ZEC notional)
    const vaultBase = principalUsd * 0.8;
    const vhUsdtYield30d = vaultBase * VH_USDT_APY * periodFactor;
    const fundingCost30d = principalUsd * regime.ratePer8h * INTERVALS_8H;
    const netCarry30d = vhUsdtYield30d - fundingCost30d;
    const perpPnl = principalUsd * (ratio - 1);
    const deltaUsd = Math.max(0, principalUsd + perpPnl + netCarry30d);
    const deltaZec = deltaUsd / endPrice;
    const isolatedLiquidationRisk = priceChangePct <= -18;

    return {
      startZec,
      endPrice,
      vhUsdtYield30d,
      fundingCost30d,
      netCarry30d,
      isolatedLiquidationRisk,
      rows: [
        {
          id: 'hold',
          name: 'Hold Shielded ZEC',
          status: 'Baseline · 0% yield',
          usd: holdUsd,
          pnlUsd: holdUsd - principalUsd,
          zec: holdZec,
          note: 'Full upside & downside. No smart contract or bridge exposure.',
        },
        {
          id: 'stable',
          name: '100% vhUSDT Hub',
          status: 'Live V4',
          usd: stableUsd,
          pnlUsd: stableUsd - principalUsd,
          zec: stableZec,
          note: 'USD profit-lock + 2.52% base APY. More ZEC if price drops; misses ZEC rallies.',
        },
        {
          id: 'split',
          name: 'Reserve Split (70% ZEC / 30% vhUSDT)',
          status: 'Live V4',
          usd: splitUsd,
          pnlUsd: splitUsd - principalUsd,
          zec: splitZec,
          note: 'Balanced exposure — 70% stays native shielded in NoirWallet.',
        },
        {
          id: 'delta',
          name: 'Delta-Matched (80% vhUSDT + 20% 5× Long)',
          status: 'V2 Aster DEX',
          usd: deltaUsd,
          pnlUsd: deltaUsd - principalUsd,
          zec: deltaZec,
          note: `~1× ZEC exposure inside deep BSC USDT liquidity. 30d net carry: ${netCarry30d >= 0 ? '+' : ''}${fmtUsd(netCarry30d)}.`,
          warn: isolatedLiquidationRisk,
        },
      ],
    };
  }, [principalUsd, priceChangePct, regime.ratePer8h]);

  return (
    <section
      className="ny-panel"
      style={{ marginTop: '3.5rem', padding: '1.5rem' }}
      aria-labelledby="delta-sim-title"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="delta-sim-title" style={{ margin: 0, fontSize: '1.15rem' }}>
              V2 Delta-Matched Synthetic ZEC Simulator
            </h3>
            <span className="ny-badge ny-badge-amber">
              Preview · Not Yet Live On-Chain
            </span>
          </div>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            30-day comparison at ref <code>$1,000/ZEC</code> ({sim.startZec.toFixed(2)} ZEC start)
            using Venus <code>vhUSDT</code> pure base APY (<code>{(VH_USDT_APY * 100).toFixed(2)}%</code>).
            Formula: <code>Net Carry ≈ (0.8 × APY_vhUSDT) − Funding_ZECUSDT</code>.
          </p>
        </div>

        <div className="ny-seg-group" role="group" aria-label="Initial deposit size">
          {DEPOSIT_PRESETS.map((amt) => (
            <button
              key={amt}
              type="button"
              data-active={principalUsd === amt ? 'true' : 'false'}
              onClick={() => setPrincipalUsd(amt)}
              className="ny-seg-pill ny-num text-xs"
            >
              ${amt.toLocaleString('en-US')}
            </button>
          ))}
        </div>
      </div>

      {/* CONTROLS */}
      <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="ny-well p-4">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-[var(--text-primary)]">
              30-Day ZEC Price Change
            </span>
            <strong className="ny-num font-mono text-sm text-[var(--accent-zcash)]">
              {priceChangePct > 0 ? `+${priceChangePct}%` : `${priceChangePct}%`} (→ $
              {Math.round(sim.endPrice).toLocaleString('en-US')})
            </strong>
          </div>
          <input
            type="range"
            min={-50}
            max={50}
            step={5}
            value={priceChangePct}
            onChange={(e) => setPriceChangePct(Number(e.target.value))}
            className="ny-range mt-3 w-full"
            aria-label="Simulated 30-day ZEC price change percentage"
          />
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {PRICE_PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPriceChangePct(p)}
                className={`ny-btn min-h-6 px-2 py-0.5 font-mono text-[10px] ${
                  priceChangePct === p ? 'ny-btn-primary' : 'ny-btn-secondary'
                }`}
              >
                {p > 0 ? `+${p}%` : `${p}%`}
              </button>
            ))}
          </div>
        </div>

        <div className="ny-well flex flex-col justify-between p-4">
          <div>
            <span className="block text-xs font-medium text-[var(--text-primary)]">
              Aster DEX <code>ZECUSDT</code> Funding Regime (Auto-Funding Guard)
            </span>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {FUNDING_REGIMES.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setRegimeId(r.id)}
                  className={`ny-btn min-h-7 px-2.5 py-1 text-[11px] ${
                    regimeId === r.id ? 'ny-btn-primary' : 'ny-btn-secondary'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          <div
            className={`mt-3 flex items-center gap-2 rounded-lg border px-3 py-2 text-[11px] ${
              regime.guardActive
                ? 'border-[var(--status-verified-border)] bg-[var(--status-verified-bg)] text-[var(--status-verified-text)]'
                : 'border-[var(--accent-zcash-border)] bg-[var(--accent-zcash-bg)] text-[var(--accent-zcash)]'
            }`}
          >
            {regime.guardActive ? (
              <CheckCircle2 size={14} className="shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle size={14} className="shrink-0" aria-hidden="true" />
            )}
            <span>
              <strong>{regime.guardText}</strong> · {regime.aprLabel} (30d carry:{' '}
              {sim.netCarry30d >= 0 ? '+' : ''}
              {fmtUsd(sim.netCarry30d)})
            </span>
          </div>
        </div>
      </div>

      {/* LIQUIDATION HONEST CALLOUT */}
      {sim.isolatedLiquidationRisk && (
        <div
          role="note"
          className="mt-3 flex items-start gap-2 rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-bg)] px-3.5 py-2.5 text-xs text-[var(--status-danger-text)]"
        >
          <ShieldAlert size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
          <span>
            <strong>Isolated 5× liquidation warning (≤ -18%):</strong> With 20% margin isolated, a{' '}
            {priceChangePct}% drop liquidates the perp leg near <strong>-18%</strong> unless the{' '}
            <strong>80% vhUSDT reserve</strong> auto-rebalances as cross-margin buffer. The table
            shows the reserve-buffered cross-margin outcome.
          </span>
        </div>
      )}

      {/* COMPARISON TABLE */}
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[600px] border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
              <th className="py-2 pr-3 font-medium">Strategy</th>
              <th className="py-2 px-3 font-medium">Status</th>
              <th className="py-2 px-3 text-right font-medium">End Balance (USD)</th>
              <th className="py-2 px-3 text-right font-medium">30d PnL</th>
              <th className="py-2 pl-3 text-right font-medium">End ZEC Equiv.</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {sim.rows.map((row) => (
              <tr key={row.id}>
                <td className="py-2.5 pr-3">
                  <strong className="block text-[var(--text-primary)]">{row.name}</strong>
                  <span className="text-[11px] text-[var(--text-secondary)]">{row.note}</span>
                </td>
                <td className="py-2.5 px-3">
                  <span
                    className={`ny-badge whitespace-nowrap text-[10px] ${
                      row.status === 'Live V4'
                        ? 'ny-badge-verified'
                        : row.status === 'V2 Aster DEX'
                          ? 'ny-badge-amber'
                          : 'ny-badge-neutral'
                    }`}
                  >
                    {row.status}
                  </span>
                </td>
                <td className="ny-num py-2.5 px-3 text-right font-mono font-semibold text-[var(--text-primary)]">
                  {fmtUsd(row.usd)}
                </td>
                <td
                  className={`ny-num py-2.5 px-3 text-right font-mono ${
                    row.pnlUsd >= 0
                      ? 'text-[var(--status-verified-text)]'
                      : 'text-[var(--status-danger-text)]'
                  }`}
                >
                  {row.pnlUsd >= 0 ? `+${fmtUsd(row.pnlUsd)}` : fmtUsd(row.pnlUsd)}
                </td>
                <td className="ny-num py-2.5 pl-3 text-right font-mono text-[var(--text-primary)]">
                  {row.zec.toFixed(2)} ZEC
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="mt-3 flex items-start gap-1.5 text-[11px] text-[var(--text-muted)]">
        <Info size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
        <span>
          Illustrative math only — excludes 1Click cross-chain swap spread (~0.84%–1.2% per leg),
          perp trading fees, and 50 bps relayer exit fee. Live V4 uses stablecoin vaults &amp;
          Reserve Split only; Delta-Matched is planned for V2 after external audit.
        </span>
      </p>
    </section>
  );
}
