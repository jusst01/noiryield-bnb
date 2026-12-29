'use client';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Reveal } from '@/components/ui/primitives';

const u = 'Unverified';
const names = [
  'NoirYield',
  'ZeroLine v3.4',
  'ZecCollat BNB',
  'NoirFuel BNB',
  'Direct Public Venus Deposit',
];
const rows: string[][] = [
  ['Real DeFi yield source', 'Venus vBNB + BEP-20 vUSDC / vUSDT', 'Fixed-denomination gas bridge', 'Toy zUSD; no lender liquidity', 'Wallet refuel', 'Venus Core Pool'],
  ['Multi-asset stablecoin vault', 'NoirYieldERC20Vault (USDC/USDT; BSC Mainnet fork verified)', u, u, u, 'Public BEP-20 deposit'],
  ['Variable-amount partial harvest', 'Spend yield; keep a change-note', 'Fixed 0.002 BNB', u, u, 'Public redemption, no private change-note'],
  ['Selective viewing-key ZK audit', 'Proof of one note ownership + CSV tax export', u, u, u, 'Position already public'],
  ['Real BSC smart contracts', 'Vault, ERC-20 Vault, adapters & verifiers on Chain 97; Sourcify exact_match', 'Sourcify exact-match', 'Testnet collateral vault', 'None', 'Venus market'],
  ['Sticky BNB Chain TVL', 'Shares stay supplied between harvests', 'One-shot gas top-up', 'Collateral, not lender liquidity', 'No vault', 'Supplied until redemption'],
  ['Dual NoirWallet SDKs (Zcash + BSC EVM)', 'Both official SDKs', u, u, u, 'Not part of a direct deposit'],
  ['Trust / attestor assumptions', 'Venus market and Groth16 setup', 'Maker-blind ZK-HTLC', 'Single zcashAttestor; fixed $42 oracle', u, 'Venus market; public EOA'],
  ['Current limitations (short form)', 'Testnet-only demo. V3.2 BNB vault cleared Astra BNB-2612-013 GO (0C/0H/0M/0L). V3.3 ERC-20 vault audit BNB-2612-014 fixed & re-audited GO (0C/0H/0M/0L), live on Chain 97.', 'Gas bootstrap, not a yield position', 'No liquidation', 'Refuel only', 'Wallet, timing and balance visible'],
];

export const SECURITY_DISCLOSURE =
  'Testnet-only demo: do not use with real funds. NoirYield V3.2 FINAL (NoirYieldVault vBNB) passed Astra blind re-audit BNB-2612-013 with Verdict GO (0 CRITICAL | 0 HIGH | 0 MEDIUM | 0 LOW), Sourcify v2 6/6 exact_match on Chain 97, and 33/33 zero-key live checks after closing all three cycles (006, 011, 012). V3.3 adds the modular NoirYieldERC20Vault + VenusERC20Adapter for BEP-20 USDC/USDT (reusing the exact same Groth16 circuits), verified by 19 adversarial unit tests, a live BSC Mainnet Fork proof against real Venus vUSDC (0xecA8…67C8) and vUSDT (0xfD58…0255), Chain 97 deployment (currently empty; demo token + mock Venus there, real Venus fork-proven at block #141692353) with Sourcify exact_match, 128/128 tests (54/24/13/37), and scoped Astra audit BNB-2612-014 findings fixed with re-audit GO (0C/0H/0M/0L), fixed bytecode redeployed on Chain 97. Single-contributor Phase-2 beacon pending mainnet MPC ceremony.';

export function CompetitiveMatrixSection() {
  const [rival, setRival] = useState(4);
  return (
    <section id="compare" className="chapter folio" aria-labelledby="compare-title">
      <div className="section-head">
        <h2 id="compare-title">Where the yield stays</h2>
        <p className="section-lede">
          HackQuest census, 23 Dec 2026 (dated): <strong>324 total entries</strong>, 22
          ZEC/NoirWallet entries at that snapshot. Yield-adjacent entries since include ZecPledge,
          ZecCollat, ZecFuel Vault, and ShadeZEC — we no longer claim “0 yield vaults.” Our edge is
          private Venus stablecoin/BNB yield with Groth16 partial harvest and viewing-key
          disclosure.
        </p>
      </div>

      <div className="compare-picker" role="group" aria-label="Choose a rival to compare">
        {names.slice(1).map((n, i) => (
          <button
            key={n}
            type="button"
            className="compare-pill pressable"
            aria-pressed={rival === i + 1}
            data-active={rival === i + 1 ? 'true' : 'false'}
            onClick={() => setRival(i + 1)}
          >
            vs {n}
          </button>
        ))}
      </div>

      <Reveal>
        <div className="compare-wrap">
          <div className="compare-scroll" tabIndex={0} role="region" aria-label="Scrollable competitive comparison">
            <table className="compare-table" style={{ minWidth: '34rem' }}>
              <thead>
                <tr>
                  <th scope="col">Capability</th>
                  <th scope="col" className="ours">NoirYield</th>
                  <th scope="col">{names[rival]}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(([title, ours, ...rest]) => (
                  <tr key={title}>
                    <th scope="row">{title}</th>
                    <td className="ours">
                      <span className="yes">{ours}</span>
                    </td>
                    <td className={rest[rival - 1] === u ? 'no' : undefined}>{rest[rival - 1]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Reveal>

      <details className="ny-acc disclosure-acc">
        <summary>
          <span>Security disclosure, honest status (full text)</span>
          <ChevronDown size={18} aria-hidden="true" />
        </summary>
        <div className="ny-acc-body">
          <p className="disclosure-copy">{SECURITY_DISCLOSURE}</p>
        </div>
      </details>
    </section>
  );
}
