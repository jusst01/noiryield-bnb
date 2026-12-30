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
    <section id="vaults" className="chapter folio" aria-labelledby="vaults-title">
      <div className="vault-dir-head">
        <div>
          <h2 id="vaults-title">Shielded yield markets</h2>
          <p className="section-lede">
            Three Venus-backed vaults sharing the same Groth16 partial-harvest circuits. Pick an
            asset pool to deposit privately, compound in place, or harvest only the interest.
          </p>
        </div>
        <Link href="/proof#leakage" className="vault-text-link">
          Inspect Mainnet fork proof <ArrowRight size={15} aria-hidden="true" />
        </Link>
      </div>

      <div className="vault-dir-wrap" role="region" aria-label="NoirYield vaults directory" tabIndex={0}>
        <table className="vault-dir-table">
          <thead>
            <tr>
              <th scope="col">Vault</th>
              <th scope="col">Strategy &amp; Market</th>
              <th scope="col">APY</th>
              <th scope="col">50 bps Breakeven</th>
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
                    <strong>USDC Shielded Vault</strong>
                    <small>NoirYieldERC20Vault · BEP-20</small>
                  </div>
                </div>
              </td>
              <td>
                <span>Venus Core Pool</span>
                <small className="block text-[var(--text-muted)]">vUSDC (0xecA8…67C8)</small>
              </td>
              <td>
                <strong className="vault-apy-num">{(vUsdcBench?.latestApyPct ?? 2.74).toFixed(2)}%</strong>
                <small className="block text-[var(--text-muted)]">
                  Live · {(vUsdcBench?.avg90dApyPct ?? 3.73).toFixed(2)}% 90d avg
                </small>
              </td>
              <td className="ny-num">~{vUsdcBench?.breakevenDaysAt50Bps ?? 49}d (50 bps)*</td>
              <td>
                <span className="ny-badge ny-badge-verified">
                  <ShieldCheck size={12} aria-hidden="true" /> Astra GO · CREATE2 Zap
                </span>
              </td>
              <td className="text-right">
                <Link href="/app?tab=vault" className="vault-row-cta pressable">
                  Open vault <ArrowRight size={14} aria-hidden="true" />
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
                    <strong>USDT Shielded Vault</strong>
                    <small>NoirYieldERC20Vault · BEP-20</small>
                  </div>
                </div>
              </td>
              <td>
                <span>Venus vUSDT / ERC-4626</span>
                <small className="block text-[var(--text-muted)]">vUSDT (0xfD58…0255) · ERC-4626 adapter ready</small>
              </td>
              <td>
                <strong className="vault-apy-num">{(vUsdtBench?.latestApyPct ?? 2.54).toFixed(2)}%</strong>
                <small className="block text-[var(--text-muted)]">
                  Live · {(vUsdtBench?.avg90dApyPct ?? 3.51).toFixed(2)}% 90d avg
                </small>
              </td>
              <td className="ny-num">~{vUsdtBench?.breakevenDaysAt50Bps ?? 52}d (50 bps)*</td>
              <td>
                <span className="ny-badge ny-badge-verified">
                  <ShieldCheck size={12} aria-hidden="true" /> Mainnet fork verified (vUSDT)
                </span>
              </td>
              <td className="text-right">
                <Link href="/app?tab=vault" className="vault-row-cta pressable">
                  Open vault <ArrowRight size={14} aria-hidden="true" />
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
                <small className="block text-[var(--text-muted)]">Live Chain 97 market</small>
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
                  <ShieldCheck size={12} aria-hidden="true" /> Astra GO · 6/6 Sourcify
                </span>
              </td>
              <td className="text-right">
                <Link href="/app?tab=vault&demo=1" className="vault-row-cta vault-row-cta-primary pressable">
                  Try 60s demo <ArrowRight size={14} aria-hidden="true" />
                </Link>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <p className="vault-dir-footnote">
        *Honest market note: Chain 97 hosts the active native <code>vBNB</code> demo vault and a
        demo BEP-20 <code>USDC</code> pool; real Venus <code>vUSDC</code> / <code>vUSDT</code>{' '}
        execution is fork-proven against BSC Mainnet block{' '}
        <code>#{(forkData.forkBlockNumber).toLocaleString('en-US')}</code>. Mainnet{' '}
        <code>vBNB</code> averages ~{(vBnbBench?.avg90dApyPct ?? 0.0172).toFixed(4)}% (90d), which is why stablecoin pools carry the
        production fee economics.
      </p>
    </section>
  );
}
