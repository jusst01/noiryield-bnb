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
  ['Current limitations (short form)', 'Testnet-only demo. BNB-2612-006 (1H/3M/1L) patched in V3 + formal circuit audit (22/22 tests). Final blind re-audit queued. Full text below.', 'Gas bootstrap, not a yield position', 'No liquidation', 'Refuel only', 'Wallet, timing and balance visible'],
];

export const SECURITY_DISCLOSURE =
  'Testnet-only demo: do not use with real funds. Independent red-team audit (BNB-2612-006) found 1 HIGH / 3 MEDIUM / 1 LOW. All 5 findings are now patched in NoirYield V3 (23 Dec 2026): HIGH (decoupled irrevocable HTLC escrow + permissionless retry conversion), M1 (automatic Merkle epoch rotation after 4,096 leaves with archived final roots valid permanently and global nullifiers), M2 (explicit protocolResidue quarantine on 100% exit + clean 1.0x re-bootstrap neutralizing pre-bootstrap direct vBNB transfers), M3 (maker-scoped hashlock/preCommitment reservations + EIP-712 AtomicYieldIntent authorized locks), and LOW (delta-value share minting + minShares slippage guard). Formal line-by-line circuit audit is published in docs/CIRCUIT-AUDIT.md (22/22 adversarial Groth16 tests). Contract suite passes 28/28 adversarial Hardhat tests. Independent blind re-audit by Hermes #1 Astra covering both Solidity and Circom is queued before any mainnet micro-proof. Single-contributor Phase-2 beacon pending mainnet MPC ceremony.';

export function CompetitiveMatrixSection() {
  const [rival, setRival] = useState(4);
  return (
    <section id="compare" className="chapter folio" aria-labelledby="compare-title">
      <div className="section-head">
        <p className="kicker">03 / Compare</p>
        <h2 id="compare-title">Where the yield stays</h2>
        <p className="section-lede">
          HackQuest live census, 23 Dec 2026: <strong>324 total hackathon entries</strong>, 22
          ZEC/NoirWallet entries, and <strong>0 yield vaults</strong>. Crowded slots are
          refuel/swap (9 projects), checkout (4 projects), and lending (4 projects). Pick a rival to
          compare side by side. Unverified means the benchmark does not establish that capability.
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
        0 of 22 ZEC/NoirWallet entries (324 total hackathon entries, live census 23 Dec 2026)
        occupy the Shielded ZEC to Private Venus Yield Vault category.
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
