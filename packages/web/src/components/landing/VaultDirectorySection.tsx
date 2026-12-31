'use client';

import Link from 'next/link';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { useNoirYield } from '@/lib/wallet-providers';
import { AnimatedNumber } from '@/components/ui/primitives';
import forkData from '../../../../../evidence/mainnet-fork-vusdc-proof.json';
import leakageData from '../../../../../evidence/bsc-mainnet-leakage.json';

const vUsdcBench = leakageData.yieldComparison.mainnetBenchmarks.find((b) => b.key === 'vUSDC');
const vUsdtBench = leakageData.yieldComparison.mainnetBenchmarks.find((b) => b.key === 'vUSDT');
const vBnbBench = leakageData.yieldComparison.mainnetBenchmarks.find((b) => b.key === 'vBNB');
const testnetVbnbBreakeven = leakageData.yieldComparison.testnetVenusVbnb.breakevenDaysAt50Bps;

export function VaultDirectorySection() {
  const { telemetry } = useNoirYield();
  const liveBnbApy =
    telemetry.venus.supplyApyPct !== null && Number.isFinite(telemetry.venus.supplyApyPct)
      ? telemetry.venus.supplyApyPct
      : null;

  return (
    <section id="vaults" className="band-elevated" aria-labelledby="vaults-title">
      <div className="chapter folio">
      <div className="vault-dir-head">
        <div>
          <h2 id="vaults-title">Shielded yield markets</h2>
          <p className="section-lede">
            Four live BSC Mainnet stablecoin vaults (<strong>USDC &amp; USDT × Venus Core &amp;
            Liquidity Hub</strong>) sharing the same Groth16 partial-harvest circuits and ownerless
            CREATE2 Zap factory — plus the zero-wallet Chain 97 <code>vBNB</code> demo.
          </p>
        </div>
        <Link href="/proof#mainnet-microbeta" className="vault-text-link">
          Inspect 13/13 Mainnet proofs <ArrowRight size={15} aria-hidden="true" />
        </Link>
      </div>

      <div className="vault-dir-wrap" role="region" aria-label="NoirYield vaults directory" tabIndex={0}>
        <table className="vault-dir-table">
          <thead>
            <tr>
              <th scope="col">Vault</th>
              <th scope="col">Strategy &amp; Market</th>
              <th scope="col">APY</th>
              <th scope="col">Risk / Liquidity</th>
              <th scope="col">Verification</th>
              <th scope="col" className="text-right">
                Action
              </th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <div className="vault-cell-asset">
                  <span className="vault-asset-badge" data-asset="usdc" aria-hidden="true">
                    U
                  </span>
                  <div>
                    <strong>USDC · Liquidity Hub</strong>
                    <small>ERC4626YieldAdapter · Chain 56</small>
                  </div>
                </div>
              </td>
              <td>
                <span>Venus Hub vhUSDC (ERC-4626)</span>
                <small className="block text-[var(--text-muted)]">Core + Flux + FRV + Spoke (0x9D2D…4617)</small>
              </td>
              <td>
                <strong className="vault-apy-num">4.29%</strong>
                <small className="block text-[var(--text-muted)]">Pure base · no XVS/Prime</small>
              </td>
              <td className="ny-num">
                Auto-routed
                <small className="block text-[var(--text-muted)]">~$1.36M instant liq.</small>
              </td>
              <td>
                <span className="ny-badge ny-badge-verified">
                  <ShieldCheck size={12} aria-hidden="true" /> Chain 56 Live · Sourcify
                </span>
              </td>
              <td className="text-right">
                <Link href="/app?tab=vault&pool=vhusdc" className="vault-row-cta vault-row-cta-primary pressable">
                  Open vhUSDC <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </td>
            </tr>

            <tr>
              <td>
                <div className="vault-cell-asset">
                  <span className="vault-asset-badge" data-asset="usdc" aria-hidden="true">
                    U
                  </span>
                  <div>
                    <strong>USDC · Core Pool</strong>
                    <small>VenusERC20Adapter · Chain 56</small>
                  </div>
                </div>
              </td>
              <td>
                <span>Venus Core Pool vUSDC</span>
                <small className="block text-[var(--text-muted)]">Single-market (0xecA8…67C8)</small>
              </td>
              <td>
                <strong className="vault-apy-num">{(vUsdcBench?.latestApyPct ?? 2.74).toFixed(2)}%</strong>
                <small className="block text-[var(--text-muted)]">
                  Live · {(vUsdcBench?.avg90dApyPct ?? 3.73).toFixed(2)}% 90d avg
                </small>
              </td>
              <td className="ny-num">
                Conservative
                <small className="block text-[var(--text-muted)]">$28.35M Core TVL</small>
              </td>
              <td>
                <span className="ny-badge ny-badge-verified">
                  <ShieldCheck size={12} aria-hidden="true" /> Chain 56 Live · Sourcify
                </span>
              </td>
              <td className="text-right">
                <Link href="/app?tab=vault&pool=vusdc" className="vault-row-cta pressable">
                  Open vUSDC <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </td>
            </tr>

            <tr>
              <td>
                <div className="vault-cell-asset">
                  <span className="vault-asset-badge" data-asset="usdt" aria-hidden="true">
                    T
                  </span>
                  <div>
                    <strong>USDT · Core Pool</strong>
                    <small>VenusERC20Adapter · Chain 56</small>
                  </div>
                </div>
              </td>
              <td>
                <span>Venus Core Pool vUSDT</span>
                <small className="block text-[var(--text-muted)]">Single-market (0xfD58…0255)</small>
              </td>
              <td>
                <strong className="vault-apy-num">{(vUsdtBench?.latestApyPct ?? 2.54).toFixed(2)}%</strong>
                <small className="block text-[var(--text-muted)]">
                  Live · {(vUsdtBench?.avg90dApyPct ?? 3.51).toFixed(2)}% 90d avg
                </small>
              </td>
              <td className="ny-num">
                Conservative
                <small className="block text-[var(--text-muted)]">$139.6M (#1 BSC)</small>
              </td>
              <td>
                <span className="ny-badge ny-badge-verified">
                  <ShieldCheck size={12} aria-hidden="true" /> Chain 56 Live · Sourcify
                </span>
              </td>
              <td className="text-right">
                <Link href="/app?tab=vault&pool=vusdt" className="vault-row-cta pressable">
                  Open vUSDT <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </td>
            </tr>

            <tr>
              <td>
                <div className="vault-cell-asset">
                  <span className="vault-asset-badge" data-asset="usdt" aria-hidden="true">
                    T
                  </span>
                  <div>
                    <strong>USDT · Liquidity Hub</strong>
                    <small>ERC4626YieldAdapter · Chain 56</small>
                  </div>
                </div>
              </td>
              <td>
                <span>Venus Hub vhUSDT (ERC-4626)</span>
                <small className="block text-[var(--text-muted)]">Core + Flux + FRV + Spoke (0x18Af…7226)</small>
              </td>
              <td>
                <strong className="vault-apy-num">2.52%</strong>
                <small className="block text-[var(--text-muted)]">Base (12.52% needs Prime)</small>
              </td>
              <td className="ny-num">
                Auto-routed
                <small className="block text-[var(--text-muted)]">$15.44M liq. (94%)</small>
              </td>
              <td>
                <span className="ny-badge ny-badge-verified">
                  <ShieldCheck size={12} aria-hidden="true" /> Chain 56 Live · Sourcify
                </span>
              </td>
              <td className="text-right">
                <Link href="/app?tab=vault&pool=vhusdt" className="vault-row-cta pressable">
                  Open vhUSDT <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </td>
            </tr>

            <tr>
              <td>
                <div className="vault-cell-asset">
                  <span className="vault-asset-badge" data-asset="bnb" aria-hidden="true">
                    B
                  </span>
                  <div>
                    <strong>BNB Shielded Vault</strong>
                    <small>NoirYieldVault V3.2 · Native</small>
                  </div>
                </div>
              </td>
              <td>
                <span>Venus vBNB</span>
                <small className="block text-[var(--text-muted)]">Live Chain 97 sandbox</small>
              </td>
              <td>
                <strong className="vault-apy-num">
                  {liveBnbApy !== null ? (
                    <AnimatedNumber value={liveBnbApy} format={(n) => `${n.toFixed(2)}%`} />
                  ) : (
                    'Live RPC'
                  )}
                </strong>
                <small className="block text-[var(--text-muted)]">Testnet live APY</small>
              </td>
              <td className="ny-num">
                ~{testnetVbnbBreakeven ?? 34}d Testnet*
                <small className="block text-[var(--text-muted)]">
                  Mainnet ~{(vBnbBench?.avg90dApyPct ?? 0.0172).toFixed(4)}%
                </small>
              </td>
              <td>
                <span className="ny-badge ny-badge-verified">
                  <ShieldCheck size={12} aria-hidden="true" /> 6/6 Sourcify · 6/6 Attack Lab
                </span>
              </td>
              <td className="text-right">
                <Link href="/app?tab=vault&demo=1" className="vault-row-cta pressable">
                  Try 60s demo <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <p className="vault-dir-footnote">
        *Micro-beta disclosure: BSC Mainnet (Chain 56) hosts <strong>all 4 live stablecoin vaults</strong>{' '}
        (<code>vUSDC</code>, <code>vhUSDC</code>, <code>vUSDT</code>, <code>vhUSDT</code>) with{' '}
        <strong>13/13 Sourcify v2 exact_match</strong> contracts. Groth16 Phase-2 keys currently use
        a single-contributor beacon pending MPC ceremony. Non-Prime vaults earn pure base APY
        (Prime 12.52% badge on <code>vhUSDT</code> requires XVS staking). Fork proof verified at
        block <code>#{(forkData.forkBlockNumber).toLocaleString('en-US')}</code>.
      </p>
      </div>
    </section>
  );
}
