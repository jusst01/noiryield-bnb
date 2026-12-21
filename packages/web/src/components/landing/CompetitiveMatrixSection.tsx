'use client';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { Reveal } from '@/components/ui/primitives';

/* Compare section: interactive matrix. Pick a rival column to spotlight it
   next to NoirYield; the long honest disclosure lives in an accordion so
   the table stays readable, without removing a word of it. */
const u = 'Unverified';
const names = ['NoirYield', 'ZeroLine v3.4', 'ZecCollat BNB', 'NoirFuel BNB', 'Direct Public Venus Deposit'];
const rows: string[][] = [
  ['Real DeFi yield source', 'Pooled Venus vBNB', 'Fixed-denomination gas bridge', 'Toy zUSD; no lender liquidity', 'Wallet refuel', 'Venus vBNB'],
  ['Variable-amount partial harvest', 'Spend yield; keep a change-note', 'Fixed 0.002 BNB', u, u, 'Public redemption, no private change-note'],
  ['Selective viewing-key ZK audit', 'Proof of one note ownership', u, u, u, 'Position already public'],
  ['Real BSC smart contracts', 'Vault, adapter and verifiers on BSC Testnet Chain 97; Sourcify exact_match', 'Sourcify exact-match', 'Testnet collateral vault', 'None', 'Venus market'],
  ['Sticky BNB Chain TVL', 'Shares stay supplied between harvests', 'One-shot gas top-up', 'Collateral, not lender liquidity', 'No vault', 'Supplied until redemption'],
  ['Dual NoirWallet SDKs (Zcash + BSC EVM)', 'Both official SDKs', u, u, u, 'Not part of a direct deposit'],
  ['Trust / attestor assumptions', 'Venus market and Groth16 setup', 'Maker-blind ZK-HTLC', 'Single zcashAttestor; fixed $42 oracle', u, 'Venus market; public EOA'],
  ['Current limitations (short form)', 'Testnet-only demo. 3 MEDIUM red-team findings open; ZK circuits not assessed by that audit. Full text below.', 'Gas bootstrap, not a yield position', 'No liquidation', 'Refuel only', 'Wallet, timing and balance visible'],
];

export const SECURITY_DISCLOSURE =
  'Testnet-only demo: do not use with real funds. Independent red-team audit (BNB-2612-006) found 1 HIGH / 3 MEDIUM / 1 LOW. The HIGH (HTLC settlement could fail when the note tree is full or Venus rejects the deposit, after the preimage is already public) and the LOW (shares minted from nominal BNB instead of measured Venus delta) were patched in BNB-2612-009 on 21 Dec 2026: settlement is now decoupled into an irrevocable escrow claim with permissionless retry conversion, and deposits mint from measured delta assets with a minShares guard, covered by adversarial tests (21/21 contract tests passing). The 3 MEDIUM findings remain open, the ZK circuits were not assessed by that red-team, and the patched contracts were redeployed to BSC Testnet Chain 97 on 21 Dec 2026 (Sourcify v2 6/6 exact_match, verify:live 29/29 PASS). Depth-12 capacity: 4,096 notes. Single-contributor Phase-2 beacon pending mainnet MPC ceremony. Relayer required for zero-ETH private gas.';

export function CompetitiveMatrixSection() {
  const [rival, setRival] = useState(4);
  return (
    <section id="compare" className="chapter folio" aria-labelledby="compare-title">
      <div className="section-head">
        <p className="kicker">03 / Compare</p>
        <h2 id="compare-title">Where the yield stays</h2>
        <p className="section-lede">
          HackQuest snapshot, 20 Dec 2026: 14 entries in Shielded Labs x NoirWallet (226 total
          hackathon entries), 0 yield vaults. The crowded slots are checkout (5 projects) and
          refuel/swap (6 projects); none builds a shielded yield vault. Pick a rival to compare
          side by side. Unverified means the benchmark does not establish that capability.
        </p>
      </div>

      <div className="tour-nav" role="group" aria-label="Choose a rival to compare" style={{ marginTop: '1.6rem' }}>
        {names.slice(1).map((n, i) => (
          <button
            key={n}
            type="button"
            className="pressable"
            aria-pressed={rival === i + 1}
            onClick={() => setRival(i + 1)}
            style={
              rival === i + 1
                ? { borderColor: 'rgba(244,183,40,.5)', color: '#f4b728', background: 'rgba(244,183,40,.07)' }
                : undefined
            }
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

      <p className="hero-hint" style={{ marginTop: '1.2rem' }}>
        0 of 14 Shielded Labs x NoirWallet entries (226 total hackathon entries, snapshot 20 Dec
        2026) occupy the Shielded ZEC to Private Venus Yield Vault category.
      </p>

      <details className="ny-acc" style={{ marginTop: '1.4rem', background: '#11151e' }}>
        <summary>
          <span>Security disclosure, honest status (full text)</span>
          <ChevronDown size={18} aria-hidden="true" />
        </summary>
        <div className="ny-acc-body">
          <p style={{ color: '#c6cdd9', lineHeight: 1.7, maxWidth: '68ch' }}>{SECURITY_DISCLOSURE}</p>
        </div>
      </details>
    </section>
  );
}
