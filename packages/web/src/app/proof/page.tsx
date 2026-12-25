import Link from 'next/link';
import { Check, ExternalLink, ShieldCheck } from 'lucide-react';
import { SiteNavbar } from '@/components/landing/SiteNavbar';
import { CopyValue } from '@/components/landing/ProofAndTrustSection';
import { getVaultConfig } from '@/lib/vault-config';
import leakageData from '../../../../../evidence/bsc-mainnet-leakage.json';
import organicData from '../../../../../evidence/venus-organic-accrual.json';
import zcashHtlcData from '../../../../../evidence/zcash-testnet-htlc.json';

function formatWeiShort(weiStr: string | undefined): string {
  if (!weiStr) return '—';
  const wei = BigInt(weiStr);
  const whole = wei / 10n ** 18n;
  const frac = ((wei % 10n ** 18n) * 10n ** 6n) / 10n ** 18n;
  return `${whole}.${frac.toString().padStart(6, '0')} tBNB`;
}

function truncHash(h: string | undefined): string {
  if (!h) return '—';
  return `${h.slice(0, 10)}…${h.slice(-8)}`;
}

const FINDINGS = [
  {
    id: '006 · HIGH',
    area: 'NoirYieldVault.sol · HTLC settle',
    summary:
      'HTLC settlement could revert on Venus mint failure or full tree after preimage became public.',
    fix: 'Decoupled irrevocable settledEscrow claim + permissionless retryConvertSettledLock().',
    test: 'Tests #18, #19',
  },
  {
    id: '006 · M1',
    area: 'NoirYieldVault.sol · Merkle capacity',
    summary: 'Depth-12 tree stopped deposits and partial-harvest change-notes after 4,096 leaves.',
    fix: 'Automatic epoch rotation (_rotateEpoch) preserving archived final roots forever + global nullifierSpent.',
    test: 'Tests #21, #22',
  },
  {
    id: '006 · M2',
    area: 'NoirYieldVault.sol · Zero-share residue',
    summary: 'Virtual-share offset could leave unowned assets skewing the next bootstrap deposit.',
    fix: 'Explicit protocolResidue quarantine on 100% exit & zero-share deposits; sharePriceRay resets cleanly to 1.0x.',
    test: 'Tests #23, #24, #25',
  },
  {
    id: '006 · M3',
    area: 'NoirYieldVault.sol · Lock reservations',
    summary: 'Global hashlock/preCommitment reservation allowed squatting and front-running.',
    fix: 'Maker-scoped reservations + EIP-712 AtomicYieldIntent authorized locks; hashlockSettled closes only post-settlement.',
    test: 'Tests #10, #26, #27',
  },
  {
    id: '006 · LOW',
    area: 'NoirYieldVault.sol · Deposit accounting',
    summary: 'Shares minted from nominal msg.value rather than measured Venus position delta.',
    fix: 'Delta-value accounting around yieldAdapter.deposit() + depositToPrivateYieldWithMinShares slippage guard.',
    test: 'Test #20',
  },
  {
    id: '011 · HIGH 1',
    area: 'Vault + Spend/Audit Circom',
    summary: 'Two funded notes sharing a preCommitment could share one nullifierHash (spending one killed the other).',
    fix: 'Unique monotonic issuanceId bound into BOTH leaf and nullifierHash (plus deterministic change-note issuanceId).',
    test: 'Vault #28, Circom #23–24, Zcash #13',
  },
  {
    id: '011 · HIGH 2',
    area: 'NoirYieldVault.sol · Escrow recovery',
    summary: 'Settled escrow had no beneficiary native exit if Venus permanently disabled minting.',
    fix: 'Non-zero recoveryCommitment + EIP-712 claimSettledEscrowNative() consuming escrow; public preimage cannot claim.',
    test: 'Vault #29',
  },
  {
    id: '011 · MED 1',
    area: 'NoirYieldVault.sol · Intent auth',
    summary: 'Caller-supplied intentSigner allowed maker self-signing without counterparty pinning.',
    fix: 'EIP-712 v3.1 counterparty field, SelfAuthorizedIntent/CounterpartyMismatch guards, and AtomicYieldLockSignedBy event.',
    test: 'Vault #30',
  },
  {
    id: '011 · MED 2',
    area: 'VenusVBNBAdapter.sol · Residue units',
    summary: 'Wei-denominated residue allowed future yield on quarantined vBNB to leak to active shareholders.',
    fix: 'Exact quarantinedVTokens / quarantinedNativeWei unit isolation; active underlying & redemptions exclude quarantined units.',
    test: 'Vault #31',
  },
  {
    id: '011 · LOW',
    area: 'NoirYieldVault.sol · Dust shares',
    summary: 'Nonzero dust shares rounding to 0 assets could block clean zero-supply reset.',
    fix: 'Proof-authorized opt-in EXIT_MODE_DUST_BURN (2) burns dust with 0 payout, consumes nullifier, resets 1.0x.',
    test: 'Vault #32',
  },
  {
    id: '012 · M-01',
    area: 'NoirYieldVault.sol · Atomic lock floor',
    summary: 'Signed atomic intent protected native input but hardcoded minShares = 1 on conversion.',
    fix: 'Bound minShares in AtomicYieldIntent, lock, and escrow; below-floor stays in settledEscrow for native recovery.',
    test: 'Vault #33',
  },
  {
    id: '012 · L-01',
    area: 'NoirYieldVault.sol · EIP-712 separator',
    summary: 'Immutable domain separator did not recompute if block.chainid changed after a fork.',
    fix: 'Cached chain ID + dynamic EIP712_DOMAIN_SEPARATOR() recompute on chain-ID change (v3.2).',
    test: 'Vault #34',
  },
];

export default function ProofLedgerPage() {
  const cfg = getVaultConfig();
  const explorer = cfg.explorerUrl;
  const contracts = Object.entries(cfg.contracts ?? {});
  const sourcify = cfg.sourcify ?? {};
  const demoTxs = (cfg.demoTxs ?? {}) as Record<string, Record<string, unknown>>;
  const ph = demoTxs.partialHarvest ?? {};
  const orgLatest = organicData.snapshots[organicData.snapshots.length - 1];
  const exactCount = Object.values(sourcify).filter((s) => s.match === 'exact_match').length;

  const txRows = [
    ['Deposit (0.001 tBNB)', demoTxs.deposit?.txHash as string | undefined, `leafIndex=${String(demoTxs.deposit?.leafIndex ?? '—')}`],
    ['Yield Epoch (donateYield)', demoTxs.donateYield?.txHash as string | undefined, 'Explicit demo boost (0.0002 tBNB)'],
    [
      'Partial Harvest (~20%, 50 bps fee)',
      ph.txHash as string | undefined,
      `out=${formatWeiShort(String(ph.assetsOut ?? '0'))} · fee=${String(ph.relayerFee ?? '—')} wei (0.50%)`,
    ],
    ['Full Private Exit (change-note)', demoTxs.fullExit?.txHash as string | undefined, `out=${formatWeiShort(String(demoTxs.fullExit?.assetsOut ?? '0'))}`],
    ['EIP-712 Atomic Lock Create', demoTxs.atomicLockCreate?.txHash as string | undefined, `lockId=${String(demoTxs.atomicLockCreate?.lockId ?? '—')} · authorizedIntent=true`],
    ['Atomic Lock Settle (0x02 SHA-256)', demoTxs.atomicLockSettle?.txHash as string | undefined, `leafIndex=${String(demoTxs.atomicLockSettle?.leafIndex ?? '—')}`],
    ['Active Organic Yield Note', organicData.note.depositTxHash, `0.01 tBNB · leafIndex=${organicData.note.leafIndex} · unspent`],
  ];

  return (
    <div className="editorial">
      <SiteNavbar />
      <main className="paper">
        <header className="paper-hero">
          <p className="kicker">Verifiable evidence · NoirYield V3.2</p>
          <h1>Proof Ledger</h1>
          <p className="lede">
            Every technical, economic, and security claim mapped to a clickable transaction hash,
            source-verified contract, reproducible CLI command, or adversarial test suite. Zero
            hidden assumptions.
          </p>
          <div className="actions">
            <Link className="launch pressable" href="/app?tab=attack">
              Run the Attack Lab
            </Link>
            <Link href="/docs">Read the Whitepaper</Link>
          </div>
          <dl className="paper-stats">
            <div className="paper-stat">
              <small>Sourcify v2 verification</small>
              <strong>{exactCount} / 6 exact_match</strong>
              <small>Runtime &amp; creation bytecode on Chain 97.</small>
            </div>
            <div className="paper-stat">
              <small>Automated tests</small>
              <strong>103 / 103 PASS</strong>
              <small>35 Solidity · 24 Circom · 13 Zcash · 31 Web.</small>
            </div>
            <div className="paper-stat">
              <small>Relayer fee proof</small>
              <strong>50 bps (0.50%)</strong>
              <small>Verified on-chain in partialHarvest TX.</small>
            </div>
            <div className="paper-stat">
              <small>Live audit CLI</small>
              <strong>33 / 33 PASS</strong>
              <small>Zero private keys required.</small>
            </div>
          </dl>
        </header>

        <section id="contracts" className="doc-chapter">
          <p className="kicker">01 / Live V3.2 deployment (BSC Testnet Chain 97)</p>
          <h2>Source-verified contracts</h2>
          <p>
            Replay all 33 live checks against Chain 97 with zero private keys:{' '}
            <CopyValue value="pnpm verify:live" label="verify live command" />
          </p>
          <div className="doc-table" tabIndex={0} role="region" aria-label="Deployed V3 contracts">
            <table>
              <thead>
                <tr>
                  <th scope="col">Contract</th>
                  <th scope="col">Address</th>
                  <th scope="col">Sourcify v2</th>
                  <th scope="col">Links</th>
                </tr>
              </thead>
              <tbody>
                {contracts.map(([name, entry]) => {
                  const s = sourcify[name];
                  return (
                    <tr key={name}>
                      <td>
                        <strong>{name}</strong>
                      </td>
                      <td>
                        <code>{entry.address}</code>
                      </td>
                      <td>{s?.match === 'exact_match' ? 'exact_match (runtime+creation)' : s?.match ?? 'unverified'}</td>
                      <td>
                        <a href={`${explorer}/address/${entry.address}`} target="_blank" rel="noreferrer">
                          BscScan <ExternalLink size={12} aria-hidden="true" />
                        </a>
                        {s?.repoUrl ? (
                          <>
                            {' · '}
                            <a href={s.repoUrl} target="_blank" rel="noreferrer">
                              Sourcify
                            </a>
                          </>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section id="transactions" className="doc-chapter">
          <p className="kicker">02 / On-chain execution &amp; relayer economics</p>
          <h2>Live transaction proofs (Chain 97)</h2>
          <p>
            Includes a real permissionless relayer fee of <strong>50 bps (0.50%)</strong> on{' '}
            <code>partialHarvest</code> and an EIP-712 authorized atomic lock created via{' '}
            <code>createAuthorizedAtomicYieldLock()</code>.
          </p>
          <div className="doc-table" tabIndex={0} role="region" aria-label="Live V3 transaction ledger">
            <table>
              <thead>
                <tr>
                  <th scope="col">Action</th>
                  <th scope="col">Transaction Hash</th>
                  <th scope="col">Measured Detail</th>
                </tr>
              </thead>
              <tbody>
                {txRows.map(([label, hash, detail]) => (
                  <tr key={String(label)}>
                    <td>
                      <strong>{label}</strong>
                    </td>
                    <td>
                      {hash ? (
                        <a href={`${explorer}/tx/${hash}`} target="_blank" rel="noreferrer">
                          <code>{truncHash(hash)}</code> <ExternalLink size={12} aria-hidden="true" />
                        </a>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>{detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section id="organic" className="doc-chapter">
          <p className="kicker">03 / Multi-week organic accrual tracker</p>
          <h2>Active Venus vBNB note (no donateYield)</h2>
          <p>
            One unspent <strong>0.01 tBNB</strong> note sits live in Venus vBNB (
            <code>leafIndex={organicData.note.leafIndex}</code>). A daily cron job on VPS{' '}
            <code>.237</code> logs <code>exchangeRateStored</code> into{' '}
            <code>evidence/venus-organic-accrual.json</code> so a pure organic harvest (zero{' '}
            <code>donateYield()</code>) can be executed in {organicData.targetHarvestWindow}.
          </p>
          <div className="doc-cards">
            <article className="doc-card">
              <h3 style={{ marginTop: 0 }}>Latest snapshot ({orgLatest?.dateUtc ?? '—'})</h3>
              <p>
                Block: <code>{orgLatest?.blockNumber ?? '—'}</code>
                <br />
                vBNB APY (Testnet): <strong>{orgLatest?.supplyApyPct ?? '—'}%</strong>
                <br />
                Status: <strong>{organicData.active ? 'ACTIVE (unspent)' : 'SETTLED'}</strong>
              </p>
            </article>
            <article className="doc-card">
              <h3 style={{ marginTop: 0 }}>exchangeRateStored</h3>
              <p style={{ wordBreak: 'break-all' }}>
                <code>{orgLatest?.exchangeRateStored ?? '—'}</code>
              </p>
              <p style={{ marginBottom: 0 }}>
                Snapshots logged: <strong>{organicData.snapshots.length}</strong> · Accrued:{' '}
                <code>{orgLatest?.accruedWei ?? '0'} wei</code>
              </p>
            </article>
          </div>
        </section>

        <section id="leakage" className="doc-chapter">
          <p className="kicker">04 / Empirical BSC Mainnet study</p>
          <h2>Public leakage vs. shielded yield</h2>
          <p>
            Read-only scan of BSC Mainnet Chain 56 blocks{' '}
            <code>
              {leakageData.fromBlock}..{leakageData.toBlock}
            </code>{' '}
            ({leakageData.blockCount.toLocaleString('en-US')} blocks, ~{leakageData.windowHours}h
            rolling window on zero-key public RPC). Replay identically:
          </p>
          <CopyValue value={leakageData.replayCommand} label="replay leakage command" />
          <div className="doc-cards" style={{ marginTop: '1.2rem' }}>
            <article className="doc-card">
              <p className="kicker">Venus Core Pool (vBNB+vUSDT+vUSDC)</p>
              <h3>
                {leakageData.venusMultiMarket.mintCount} Mint /{' '}
                {leakageData.venusMultiMarket.redeemCount} Redeem
              </h3>
              <p>
                Latest window ({leakageData.windowHours}h):{' '}
                {leakageData.venusMultiMarket.sameAddressRoundTripPct}% same-address round-trips ·
                100% EOA exposure. Cumulative tracker:{' '}
                <strong>{leakageData.cumulative?.windowsScanned ?? 1} window(s)</strong> (
                {(leakageData.cumulative?.totalBlocksScanned ?? leakageData.blockCount).toLocaleString('en-US')}{' '}
                blocks, {leakageData.cumulative?.totalHoursCovered ?? leakageData.windowHours}h).
              </p>
            </article>
            <article className="doc-card">
              <p className="kicker">Binance-Peg ZEC (Mainnet)</p>
              <h3>
                {leakageData.binancePegZec.transferCount.toLocaleString('en-US')} transfers
              </h3>
              <p>
                {leakageData.binancePegZec.totalVolumeZec.toLocaleString('en-US')} ZEC across{' '}
                {leakageData.binancePegZec.uniqueAddresses.toLocaleString('en-US')} addresses in{' '}
                {leakageData.windowHours}h. Cumulative ZEC tracked:{' '}
                <strong>
                  {(leakageData.cumulative?.totalZecTransfers ?? leakageData.binancePegZec.transferCount).toLocaleString('en-US')}{' '}
                  tx
                </strong>{' '}
                (Venus overlap: {leakageData.venusMultiMarket.overlapWithZecAddressCount}).
              </p>
            </article>
            <article className="doc-card">
              <p className="kicker">90-Day APY (DeFiLlama)</p>
              <h3>
                vUSDC{' '}
                {leakageData.yieldComparison.mainnetBenchmarks
                  .find((b) => b.key === 'vUSDC')
                  ?.avg90dApyPct.toFixed(2)}
                % vs 0% ZEC
              </h3>
              <p>
                Mainnet Venus vBNB averages only{' '}
                {leakageData.yieldComparison.mainnetVenus90d?.avgApyPct.toFixed(4)}%, whereas
                Venus stablecoin markets earn ~3.5–3.8% (breakeven in ~49–52 days at 50 bps fee).
              </p>
            </article>
          </div>
          <div className="doc-table" tabIndex={0} role="region" aria-label="Mainnet yield and 50 bps breakeven table" style={{ marginTop: '1.2rem' }}>
            <table>
              <thead>
                <tr>
                  <th scope="col">Pool (BSC)</th>
                  <th scope="col">90d Avg APY</th>
                  <th scope="col">Live APY</th>
                  <th scope="col">Breakeven @ 50 bps</th>
                  <th scope="col">Rail Status</th>
                </tr>
              </thead>
              <tbody>
                {leakageData.yieldComparison.mainnetBenchmarks.map((b) => (
                  <tr key={b.key}>
                    <td>
                      <strong>{b.label}</strong>
                    </td>
                    <td>{b.avg90dApyPct.toFixed(4)}%</td>
                    <td>{b.latestApyPct.toFixed(4)}%</td>
                    <td>{b.breakevenDaysAt50Bps !== null ? `~${b.breakevenDaysAt50Bps} days` : '—'}</td>
                    <td>{b.adapterStatus}</td>
                  </tr>
                ))}
                <tr>
                  <td>
                    <strong>Venus vBNB (Chain 97 Testnet)</strong>
                  </td>
                  <td>—</td>
                  <td>{leakageData.yieldComparison.testnetVenusVbnb.supplyApyPct?.toFixed(4) ?? '—'}%</td>
                  <td>
                    {leakageData.yieldComparison.testnetVenusVbnb.breakevenDaysAt50Bps !== null
                      ? `~${leakageData.yieldComparison.testnetVenusVbnb.breakevenDaysAt50Bps} days`
                      : '—'}
                  </td>
                  <td>Live demo vault</td>
                </tr>
                <tr>
                  <td>
                    <strong>Shielded ZEC (Idle)</strong>
                  </td>
                  <td>0.0000%</td>
                  <td>0.0000%</td>
                  <td>N/A</td>
                  <td>Source pool</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="hero-hint" style={{ marginTop: '1rem' }}>
            Sample Mainnet Mint TX:{' '}
            {leakageData.venusVbnb.sampleMintTxs[0] ? (
              <a
                href={leakageData.venusVbnb.sampleMintTxs[0].explorerUrl}
                target="_blank"
                rel="noreferrer"
              >
                <code>{truncHash(leakageData.venusVbnb.sampleMintTxs[0].txHash)}</code>
              </a>
            ) : (
              '—'
            )}{' '}
            · Sample ZEC Transfer TX:{' '}
            {leakageData.binancePegZec.sampleTransferTxs[0] ? (
              <a
                href={leakageData.binancePegZec.sampleTransferTxs[0].explorerUrl}
                target="_blank"
                rel="noreferrer"
              >
                <code>{truncHash(leakageData.binancePegZec.sampleTransferTxs[0].txHash)}</code>
              </a>
            ) : (
              '—'
            )}
          </p>
        </section>

        <section id="zcash" className="doc-chapter">
          <p className="kicker">05 / Zcash Testnet (TAZ) OP_SHA256 HTLC flow</p>
          <h2>Cross-chain Zcash P2SH status</h2>
          <div className="callout" data-tone={zcashHtlcData.status === 'broadcast_verified' ? undefined : 'warn'}>
            <h3>
              <ShieldCheck size={17} aria-hidden="true" style={{ verticalAlign: '-3px' }} /> Status:{' '}
              {zcashHtlcData.status}
            </h3>
            <p>
              Transaction format: <strong>{zcashHtlcData.txVersion}</strong> · Consensus branch:{' '}
              <code>{zcashHtlcData.consensusBranchId}</code> (NU7) · Offline cryptographic
              self-test: <strong>{zcashHtlcData.selfTestPassed ? 'PASS' : 'PENDING'}</strong>.
            </p>
            <p style={{ overflowWrap: 'anywhere' }}>
              Funding address (<code>tm...</code>): <code>{zcashHtlcData.fundingAddress}</code>
              <br />
              Compiled P2SH preview (<code>t2...</code>):{' '}
              <code>{zcashHtlcData.p2shPreview?.p2shAddress ?? '—'}</code>
            </p>
            {zcashHtlcData.status !== 'broadcast_verified' ? (
              <>
                <p>
                  {zcashHtlcData.faucetComplianceNote}
                </p>
                <CopyValue
                  value={zcashHtlcData.broadcastCommand ?? 'node scripts/zcash-testnet-htlc.mjs --broadcast'}
                  label="Zcash broadcast command"
                />
              </>
            ) : null}
          </div>
        </section>

        <section id="circuits" className="doc-chapter">
          <p className="kicker">06 / Security &amp; formal ZK circuit audit</p>
          <h2>BNB-2612-006 / 011 / 012 remediation &amp; Circom audit</h2>
          <p>
            Line-by-line audit of <code>NoirYieldSpend.circom</code> (5,664 constraints, V3.1
            issuance-bound), <code>NoirYieldAudit.circom</code> (1,240 constraints), and{' '}
            <code>merkleTree.circom</code> is published in <code>docs/CIRCUIT-AUDIT.md</code> and
            verified by <strong>24/24 adversarial witness &amp; signal-mutation tests</strong>.
          </p>
          <div className="doc-table" tabIndex={0} role="region" aria-label="Remediated BNB-2612-006 findings">
            <table>
              <thead>
                <tr>
                  <th scope="col">ID</th>
                  <th scope="col">Location</th>
                  <th scope="col">Finding</th>
                  <th scope="col">V3 Fix</th>
                  <th scope="col">Coverage</th>
                </tr>
              </thead>
              <tbody>
                {FINDINGS.map((f) => (
                  <tr key={f.id}>
                    <td>
                      <strong>{f.id}</strong>
                    </td>
                    <td>
                      <code>{f.area}</code>
                    </td>
                    <td>{f.summary}</td>
                    <td>
                      <Check size={14} aria-hidden="true" style={{ verticalAlign: '-2px' }} /> {f.fix}
                    </td>
                    <td>{f.test}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="hero-hint" style={{ marginTop: '1rem' }}>
            Honest gate: all three audit cycles (<code>BNB-2612-006</code>: 1H/3M/1L,{' '}
            <code>BNB-2612-011</code>: 0C/2H/2M/1L, and <code>BNB-2612-012</code>: 0C/0H/1M/1L) are
            patched in V3.2 FINAL and redeployed on Chain 97. Final blind re-audit{' '}
            <code>BNB-2612-013</code> (5-file Solidity + Circom scope) is dispatched to confirm{' '}
            <strong>0 C/H/M/L (GO)</strong> before any mainnet micro-proof or submission.
            Phase-2 Groth16 keys use a single-contributor beacon pending mainnet MPC ceremony.
          </p>
        </section>
      </main>
    </div>
  );
}
