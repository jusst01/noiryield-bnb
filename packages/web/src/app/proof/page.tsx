import Link from 'next/link';
import { Check, ExternalLink, ShieldCheck } from 'lucide-react';
import { SiteNavbar } from '@/components/landing/SiteNavbar';
import { CopyValue } from '@/components/landing/ProofAndTrustSection';
import { LiveCounters } from '@/components/proof/LiveCounters';
import {
  getMainnetCoreManifest,
  getMainnetUsdtManifest,
  getMainnetVhUsdcManifest,
  getMainnetVhUsdtManifest,
  getUsdcVaultConfig,
  getVaultConfig,
} from '@/lib/vault-config';
import leakageData from '../../../../../evidence/bsc-mainnet-leakage.json';
import organicData from '../../../../../evidence/venus-organic-accrual.json';
import zcashHtlcData from '../../../../../evidence/zcash-testnet-htlc.json';
import forkData from '../../../../../evidence/mainnet-fork-vusdc-proof.json';
import forkZapData from '../../../../../evidence/mainnet-fork-zap-proof.json';
import mainnetBridgeData from '../../../../../evidence/mainnet-1click-proof.json';
import mainnetE2eData from '../../../../../evidence/mainnet-e2e-vhusdc-proof.json';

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
  const usdcCfg = getUsdcVaultConfig();
  const mainnetCore = getMainnetCoreManifest();
  const mainnetHub = getMainnetVhUsdcManifest();
  const mainnetUsdt = getMainnetUsdtManifest();
  const mainnetVhUsdt = getMainnetVhUsdtManifest();
  const mainnetExplorer = mainnetCore.explorerUrl || 'https://bscscan.com';
  const explorer = cfg.explorerUrl;
  const contracts = Object.entries(cfg.contracts ?? {});
  const usdcContracts = Object.entries(usdcCfg.contracts ?? {});
  const sourcify = cfg.sourcify ?? {};
  const usdcSourcify = (usdcCfg.sourcify ?? {}) as Record<string, { match?: string; repoUrl?: string }>;
  const mainnetCoreSourcify = (mainnetCore.sourcify ?? {}) as Record<string, { match?: string; repoUrl?: string }>;
  const mainnetHubSourcify = (mainnetHub.sourcify ?? {}) as Record<string, { match?: string; repoUrl?: string }>;
  const mainnetUsdtSourcify = (mainnetUsdt.sourcify ?? {}) as Record<string, { match?: string; repoUrl?: string }>;
  const mainnetVhUsdtSourcify = (mainnetVhUsdt.sourcify ?? {}) as Record<string, { match?: string; repoUrl?: string }>;
  const mainnetRows: Array<{ group: string; name: string; address: string; match: string; repoUrl: string | null }> = [
    ...Object.entries(mainnetCore.contracts ?? {}).map(([name, entry]) => ({
      group: name === 'VenusERC20Adapter' || name === 'NoirYieldERC20Vault' ? 'Vault #1 · vUSDC Core' : 'Shared Core (Chain 56)',
      name,
      address: (entry as { address: string }).address,
      match: mainnetCoreSourcify[name]?.match ?? 'unverified',
      repoUrl: mainnetCoreSourcify[name]?.repoUrl ?? null,
    })),
    ...Object.entries(mainnetHub.contracts ?? {}).map(([name, entry]) => ({
      group: 'Vault #2 · vhUSDC Hub',
      name,
      address: (entry as { address: string }).address,
      match: mainnetHubSourcify[name]?.match ?? 'unverified',
      repoUrl: mainnetHubSourcify[name]?.repoUrl ?? null,
    })),
    ...Object.entries(mainnetUsdt.contracts ?? {}).map(([name, entry]) => ({
      group: 'Vault #3 · vUSDT Core',
      name,
      address: (entry as { address: string }).address,
      match: mainnetUsdtSourcify[name]?.match ?? 'unverified',
      repoUrl: mainnetUsdtSourcify[name]?.repoUrl ?? null,
    })),
    ...Object.entries(mainnetVhUsdt.contracts ?? {}).map(([name, entry]) => ({
      group: 'Vault #4 · vhUSDT Hub',
      name,
      address: (entry as { address: string }).address,
      match: mainnetVhUsdtSourcify[name]?.match ?? 'unverified',
      repoUrl: mainnetVhUsdtSourcify[name]?.repoUrl ?? null,
    })),
  ];
  const mainnetExactCount = mainnetRows.filter((r) => r.match === 'exact_match').length;
  const demoTxs = (cfg.demoTxs ?? {}) as Record<string, Record<string, unknown>>;
  const ph = demoTxs.partialHarvest ?? {};
  const orgLatest = organicData.snapshots[organicData.snapshots.length - 1];
  const exactCount = Object.values(sourcify).filter((s) => s.match === 'exact_match').length;
  const usdcExactCount = Object.values(usdcSourcify).filter((s) => s.match === 'exact_match').length;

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
          <p className="kicker">Verifiable evidence · NoirYield V4 Micro-Beta (Chain 56 + Chain 97)</p>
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
            <Link href="/verify">Verify a receipt yourself</Link>
          </div>
          <dl className="paper-stats">
            <div className="paper-stat">
              <small>Sourcify v2 verification</small>
              <strong>{mainnetExactCount}/13 Mainnet · {exactCount}/6 + {usdcExactCount}/4 Testnet</strong>
              <small>Chain 56 4-Vault Suite + Chain 97 sandboxes.</small>
            </div>
            <div className="paper-stat">
              <small>Automated tests</small>
              <strong>158 / 158 PASS</strong>
              <small>70 Solidity · 24 Circom · 13 Zcash · 51 Web.</small>
            </div>
            <div className="paper-stat">
              <small>Internal security review</small>
              <strong>0 Open Findings</strong>
              <small>External 3rd-party audit + MPC planned before TVL scale.</small>
            </div>
            <div className="paper-stat">
              <small>BSC Mainnet fork proof</small>
              <strong>4 / 4 Markets PASS</strong>
              <small>vUSDC + vUSDT + vhUSDC + vhUSDT (#{forkZapData.forkBlockNumber.toLocaleString('en-US')}).</small>
            </div>
          </dl>
        </header>

        <section id="mainnet-microbeta" className="doc-chapter">
          <p className="kicker">01a / Live BSC Mainnet Micro-Beta (Chain 56 · 4 Stablecoin Vaults)</p>
          <h2>13/13 Sourcify exact_match Mainnet contracts</h2>
          <div className="callout" style={{ marginBottom: '1rem' }}>
            <h3>
              <ShieldCheck size={17} aria-hidden="true" style={{ verticalAlign: '-3px' }} /> VERIFIED
              LIVE ON-CHAIN · Full BSC Mainnet × Zcash Mainnet Zero-EOA Cycle (31 Dec 2026)
            </h3>
            <p style={{ marginBottom: '0.75rem' }}>
              End-to-end real-money cycle through <strong>{mainnetE2eData.vault.name}</strong> —{' '}
              <strong>0 personal BSC wallet used</strong>, <strong>0 user BNB gas spent</strong>,{' '}
              <strong>0 idle balance left in CREATE2 box</strong>, and{' '}
              <strong>0 yield donation</strong>.
            </p>
            <div className="doc-table" tabIndex={0} role="region" aria-label="Full live BSC Mainnet and Zcash Mainnet E2E cycle">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Leg</th>
                    <th scope="col">Verified Details</th>
                    <th scope="col">Explorer / API</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><strong>1 · Zcash Orchard Send</strong></td>
                    <td>
                      <code>{mainnetE2eData.leg1ZcashShieldedSend.transparentInputs}</code> transparent inputs ·{' '}
                      <code>{mainnetE2eData.leg1ZcashShieldedSend.orchardActions}</code> Orchard action ·{' '}
                      <strong>{mainnetE2eData.leg1ZcashShieldedSend.amountInZec} ZEC</strong> (~${mainnetE2eData.leg1ZcashShieldedSend.amountInUsd})
                    </td>
                    <td>
                      <a href={mainnetE2eData.leg1ZcashShieldedSend.explorerUrl} target="_blank" rel="noreferrer">
                        <code>{truncHash(mainnetE2eData.leg1ZcashShieldedSend.txid)}</code>{' '}
                        <ExternalLink size={12} aria-hidden="true" />
                      </a>
                    </td>
                  </tr>
                  <tr>
                    <td><strong>2 · 1Click BSC Settlement</strong></td>
                    <td>
                      <strong>{Number(mainnetE2eData.leg2OneClickBscSettlement.settledUsdcFormatted).toFixed(6)} USDC</strong>{' '}
                      → ownerless CREATE2 box <code>{truncHash(mainnetE2eData.leg2OneClickBscSettlement.recipientCreate2Box)}</code>
                    </td>
                    <td>
                      <a href={mainnetE2eData.leg2OneClickBscSettlement.explorerUrl} target="_blank" rel="noreferrer">
                        <code>{truncHash(mainnetE2eData.leg2OneClickBscSettlement.bscTxHash)}</code>{' '}
                        <ExternalLink size={12} aria-hidden="true" />
                      </a>
                    </td>
                  </tr>
                  <tr>
                    <td><strong>3 · Keeper Sweep Deposit</strong></td>
                    <td>
                      Block <code>#{mainnetE2eData.leg3KeeperSweepDeposit.blockNumber.toLocaleString('en-US')}</code> · leaf{' '}
                      <code>#{mainnetE2eData.leg3KeeperSweepDeposit.leafIndex}</code> · box idle{' '}
                      <code>{mainnetE2eData.leg3KeeperSweepDeposit.boxIdleAfterSweepWei} wei</code>
                    </td>
                    <td>
                      <a href={mainnetE2eData.leg3KeeperSweepDeposit.explorerUrl} target="_blank" rel="noreferrer">
                        <code>{truncHash(mainnetE2eData.leg3KeeperSweepDeposit.bscTxHash)}</code>{' '}
                        <ExternalLink size={12} aria-hidden="true" />
                      </a>
                    </td>
                  </tr>
                  <tr>
                    <td><strong>4 · Organic Venus Yield</strong></td>
                    <td>
                      <strong>+{Number(mainnetE2eData.leg4OrganicVenusYield.organicYieldUsdcFormatted).toFixed(8)} USDC</strong>{' '}
                      accrued over ~{mainnetE2eData.leg4OrganicVenusYield.durationMinutes} min (<code>0</code> donation)
                    </td>
                    <td>
                      <span>vhUSDC Hub live rate</span>
                    </td>
                  </tr>
                  <tr>
                    <td><strong>5 · Groth16 Gasless Exit</strong></td>
                    <td>
                      Block <code>#{mainnetE2eData.leg5Groth16GaslessExit.blockNumber.toLocaleString('en-US')}</code> ·{' '}
                      <code>{mainnetE2eData.leg5Groth16GaslessExit.browserProvingMs}ms</code> browser prove ·{' '}
                      <code>exitMode={mainnetE2eData.leg5Groth16GaslessExit.exitMode}</code> ·{' '}
                      <code>{mainnetE2eData.leg5Groth16GaslessExit.relayerFeeBps} bps</code> relayer fee
                    </td>
                    <td>
                      <a href={mainnetE2eData.leg5Groth16GaslessExit.explorerUrl} target="_blank" rel="noreferrer">
                        <code>{truncHash(mainnetE2eData.leg5Groth16GaslessExit.bscTxHash)}</code>{' '}
                        <ExternalLink size={12} aria-hidden="true" />
                      </a>
                    </td>
                  </tr>
                  <tr>
                    <td><strong>6 · Zcash Return Settlement</strong></td>
                    <td>
                      1Click <strong>{mainnetE2eData.leg6ZcashReturnSettlement.status}</strong> ·{' '}
                      <strong>{mainnetE2eData.leg6ZcashReturnSettlement.amountOutZec} ZEC</strong> (~${mainnetE2eData.leg6ZcashReturnSettlement.amountOutUsd}) ·{' '}
                      <code>{mainnetE2eData.leg6ZcashReturnSettlement.slippageBps} bps</code> slippage →{' '}
                      <code>{mainnetE2eData.leg6ZcashReturnSettlement.recipientRedacted}</code>
                    </td>
                    <td>
                      <a href={mainnetE2eData.leg6ZcashReturnSettlement.explorerUrl} target="_blank" rel="noreferrer">
                        <code>{truncHash(mainnetE2eData.leg6ZcashReturnSettlement.zcashTxid)}</code>{' '}
                        <ExternalLink size={12} aria-hidden="true" />
                      </a>
                      {' · '}
                      <a href={mainnetE2eData.leg6ZcashReturnSettlement.oneClickStatusUrl} target="_blank" rel="noreferrer">
                        1Click API
                      </a>
                    </td>
                  </tr>
                  <tr>
                    <td><strong>Fail-Safe · Expired Box Refund</strong></td>
                    <td>
                      <strong>{mainnetE2eData.failSafeRecoveryProof.refundedUsdtFormatted} USDT</strong>{' '}
                      recovered from expired <code>vhUSDT</code> CREATE2 box{' '}
                      <code>{truncHash(mainnetE2eData.failSafeRecoveryProof.create2BoxAddress)}</code>{' '}
                      (Block <code>#{mainnetE2eData.failSafeRecoveryProof.refundBlockNumber.toLocaleString('en-US')}</code>,{' '}
                      <code>{mainnetE2eData.failSafeRecoveryProof.boxRemainingAfterRefundWei} wei</code> stranded)
                    </td>
                    <td>
                      <a href={mainnetE2eData.failSafeRecoveryProof.explorerUrl} target="_blank" rel="noreferrer">
                        <code>{truncHash(mainnetE2eData.failSafeRecoveryProof.refundTxHash)}</code>{' '}
                        <ExternalLink size={12} aria-hidden="true" />
                      </a>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div className="callout" style={{ marginBottom: '1rem' }}>
            <h3>Micro-Beta Notice — Single-Contributor Phase-2 Beacon</h3>
            <p style={{ marginBottom: 0 }}>
              All four BSC Mainnet stablecoin vaults — <strong>vUSDC Core</strong>,{' '}
              <strong>vhUSDC Liquidity Hub (ERC-4626)</strong>, <strong>vUSDT Core</strong>, and{' '}
              <strong>vhUSDT Liquidity Hub (ERC-4626)</strong> — share 5 core contracts
              (PoseidonT3, PoseidonT4, SpendVerifier, AuditVerifier, NoirYieldZapFactory).
              Groth16 Phase-2 keys currently use a single-contributor beacon pending MPC ceremony.
              Non-Prime vaults earn pure base APY (<code>vhUSDT</code> 12.52% badge requires XVS
              staking). Keep pilot deposits small ($5–$50).
            </p>
          </div>
          <div className="doc-table" tabIndex={0} role="region" aria-label="Deployed BSC Mainnet Chain 56 contracts">
            <table>
              <thead>
                <tr>
                  <th scope="col">Group</th>
                  <th scope="col">Contract</th>
                  <th scope="col">Address</th>
                  <th scope="col">Sourcify v2</th>
                  <th scope="col">Links</th>
                </tr>
              </thead>
              <tbody>
                {mainnetRows.map((row) => (
                  <tr key={`${row.group}-${row.address}`}>
                    <td>{row.group}</td>
                    <td><strong>{row.name}</strong></td>
                    <td><code>{row.address}</code></td>
                    <td>{row.match === 'exact_match' ? 'exact_match (runtime+creation)' : row.match}</td>
                    <td>
                      <a href={`${mainnetExplorer}/address/${row.address}`} target="_blank" rel="noreferrer">
                        BscScan <ExternalLink size={12} aria-hidden="true" />
                      </a>
                      {row.repoUrl ? (
                        <>
                          {' · '}
                          <a href={row.repoUrl} target="_blank" rel="noreferrer">
                            Sourcify
                          </a>
                        </>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="doc-cards" style={{ marginTop: '1.2rem' }}>
            {forkZapData.markets.map((m) => (
              <article key={m.predictedCreate2Box} className="doc-card">
                <p className="kicker">CREATE2 Zap Fork #{forkZapData.forkBlockNumber.toLocaleString('en-US')}</p>
                <h3 style={{ marginTop: '0.2rem' }}>{m.market}</h3>
                <p style={{ marginBottom: 0 }}>
                  Adapter: <code>{m.adapterKind}</code> · idle after sweep: <code>{m.boxIdleBalanceAfterSweep}</code>
                  <br />
                  Total out (25 USDC dep): <strong>{Number(m.totalRecipientOutFormatted).toFixed(8)}</strong> · shares: <code>{m.remainingShares}</code>
                  <br />
                  Gas: sweep <code>{m.sweepAndDepositGas}</code> · harvest <code>{m.partialHarvestGas}</code> · exit <code>{m.fullExitGas}</code>
                </p>
              </article>
            ))}
          </div>
        </section>

        <section id="live-counters" className="doc-chapter">
          <p className="kicker">00 / Live machine counters (Chain 97, read now)</p>
          <h2>Vault activity, counted from its own events</h2>
          <p>
            No user traction is claimed. These are machine counters summed server-side from
            the vault&apos;s own <code>PrivateYieldDeposit</code> /{' '}
            <code>PrivateYieldExit</code> events since deployment, plus the organic
            note&apos;s age. Every figure can be re-derived from the raw JSON or checked
            independently at <Link href="/verify">/verify</Link>.
          </p>
          <LiveCounters
            organicNoteDepositedAt={organicData.note.depositedAt}
            organicLeafIndex={organicData.note.leafIndex}
          />
        </section>

        <section id="contracts" className="doc-chapter">
          <p className="kicker">01 / BSC Testnet Chain 97 · Sandbox #1: vBNB 60s Demo (0xe2b6…8F8D)</p>
          <h2>Source-verified contracts</h2>
          <p>
            Chain 97 hosts two separate sandbox vaults — <strong>vBNB 60s Demo</strong>{' '}
            (<code>0xe2b6…8F8D</code>, powers the zero-wallet walkthrough &amp;{' '}
            <code>/api/vault/merkle</code>) and <strong>dUSDC ERC-20 Demo</strong>{' '}
            (<code>0xd35A…1384</code> in Section 01b below) — distinct from the 4 live BSC Mainnet
            (Chain 56) vaults in Section 01a above.
          </p>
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

        <section id="erc20-vault" className="doc-chapter">
          <p className="kicker">01b / BSC Testnet Chain 97 · Sandbox #2: dUSDC Demo (0xd35A…1384) &amp; Mainnet Fork Proof</p>
          <h2>NoirYieldERC20Vault &amp; BSC Mainnet fork proof</h2>
          <p>
            Reuses the exact same Groth16 circuits &amp; verifiers from Chain 97 for BEP-20
            stablecoins so holders can access Venus{' '}
            <strong>
              vUSDC (
              {leakageData.yieldComparison.mainnetBenchmarks
                .find((b) => b.key === 'vUSDC')
                ?.latestApyPct.toFixed(2)}
              % live /{' '}
              {leakageData.yieldComparison.mainnetBenchmarks
                .find((b) => b.key === 'vUSDC')
                ?.avg90dApyPct.toFixed(2)}
              % 90d avg)
            </strong>{' '}
            and{' '}
            <strong>
              vUSDT (
              {leakageData.yieldComparison.mainnetBenchmarks
                .find((b) => b.key === 'vUSDT')
                ?.latestApyPct.toFixed(2)}
              % live /{' '}
              {leakageData.yieldComparison.mainnetBenchmarks
                .find((b) => b.key === 'vUSDT')
                ?.avg90dApyPct.toFixed(2)}
              % 90d avg)
            </strong>{' '}
            plus instant-redeem ERC-4626 adapters (e.g. 0xbow <code>ppUSDT</code>). Replay the
            live BSC Mainnet fork proof with zero keys:{' '}
            <CopyValue value={forkData.replayCommand} label="mainnet fork replay command" />
          </p>
          <div className="doc-cards" style={{ marginTop: '1rem' }}>
            {forkData.markets.map((m) => (
              <article key={m.vToken} className="doc-card">
                <p className="kicker">Mainnet fork block #{forkData.forkBlockNumber.toLocaleString('en-US')}</p>
                <h3 style={{ marginTop: '0.2rem' }}>{m.market} — {m.status}</h3>
                <p style={{ marginBottom: 0 }}>
                  vToken: <code>{truncHash(m.vToken)}</code> · minted <code>{m.vTokensMinted}</code>
                  <br />
                  Organic rate delta ({m.blocksMined} blocks): <code>+{m.exchangeRateDelta}</code>
                  <br />
                  30% harvest fee (50 bps): <strong>{Number(m.relayerFeePaidFormatted).toFixed(6)}</strong> · full exit:{' '}
                  <strong>{Number(m.totalRecipientOutFormatted).toFixed(6)}</strong> · shares:{' '}
                  <code>{m.remainingShares}</code>
                </p>
              </article>
            ))}
          </div>
          <div className="doc-table" tabIndex={0} role="region" aria-label="Deployed V3.3 ERC-20 contracts" style={{ marginTop: '1.2rem' }}>
            <table>
              <thead>
                <tr>
                  <th scope="col">Contract (Chain 97)</th>
                  <th scope="col">Address</th>
                  <th scope="col">Sourcify v2</th>
                  <th scope="col">Links</th>
                </tr>
              </thead>
              <tbody>
                {usdcContracts.map(([name, entry]) => {
                  const s = usdcSourcify[name];
                  return (
                    <tr key={name}>
                      <td><strong>{name}</strong></td>
                      <td><code>{entry.address}</code></td>
                      <td>{s?.match === 'exact_match' ? 'exact_match (runtime+creation)' : s?.match ?? 'unverified'}</td>
                      <td>
                        <a href={`${explorer}/address/${entry.address}`} target="_blank" rel="noreferrer">
                          BscScan <ExternalLink size={12} aria-hidden="true" />
                        </a>
                        {s?.repoUrl ? (
                          <>
                            {' · '}
                            <a href={s.repoUrl} target="_blank" rel="noreferrer">Sourcify</a>
                          </>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {usdcCfg.demoTxs ? (
            <p className="hero-hint" style={{ marginTop: '0.85rem' }}>
              Chain 97 dUSDC TXs:{' '}
              <a href={`${explorer}/tx/${usdcCfg.demoTxs.deposit.txHash}`} target="_blank" rel="noreferrer">deposit 100</a> ·{' '}
              <a href={`${explorer}/tx/${usdcCfg.demoTxs.donateYield.txHash}`} target="_blank" rel="noreferrer">yield +3.77</a> ·{' '}
              <a href={`${explorer}/tx/${usdcCfg.demoTxs.partialHarvest.txHash}`} target="_blank" rel="noreferrer">harvest 50 bps</a> ·{' '}
              <a href={`${explorer}/tx/${usdcCfg.demoTxs.fullExit.txHash}`} target="_blank" rel="noreferrer">full exit (shares=0, residue=1 wei)</a>.
            </p>
          ) : null}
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
                (Venus overlap:{' '}
                {leakageData.cumulative?.overlapWithZecAddressCount ??
                  leakageData.venusMultiMarket.overlapWithZecAddressCount}
                ).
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
                    <strong>NoirWallet Lending (app.zknoir.com/lending)</strong>
                  </td>
                  <td>—</td>
                  <td>{mainnetBridgeData.noirWalletLendingSnapshot.zecSupplyApyDisplay}</td>
                  <td>—</td>
                  <td>
                    {mainnetBridgeData.noirWalletLendingSnapshot.zecSupplied} ({mainnetBridgeData.noirWalletLendingSnapshot.zecSuppliedUsd}) supplied ·{' '}
                    {mainnetBridgeData.noirWalletLendingSnapshot.zecUtilizationPct}% util · ${mainnetBridgeData.noirWalletLendingSnapshot.platformDailyRewardsUsd} rewards (29 Dec 2026)
                  </td>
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
          <p className="hero-hint" style={{ marginTop: '0.85rem' }}>
            Collaborative sponsor context:{' '}
            <a href={mainnetBridgeData.noirWalletLendingSnapshot.sourceUrl} target="_blank" rel="noreferrer">
              app.zknoir.com/lending
            </a>{' '}
            (NEAR / Rhea Lending) shows{' '}
            <strong>{mainnetBridgeData.noirWalletLendingSnapshot.zecSupplied} ({mainnetBridgeData.noirWalletLendingSnapshot.zecSuppliedUsd})</strong>{' '}
            native ZEC supplied at <strong>{mainnetBridgeData.noirWalletLendingSnapshot.zecSupplyApyDisplay}</strong> APY
            ({mainnetBridgeData.noirWalletLendingSnapshot.zecUtilizationPct}% util), while its stablecoin markets pay higher variable rates (~7.85% USDC / ~9.86% USDT at 83–85% utilization, observed 30 Dec 2026) publicly tied to <code>lendingPubkey</code> on NEAR. NoirYield targets <strong>BNB Chain</strong> directly with private UTXO positions, CREATE2 auto-deposit, partial harvest back to <code>u1…</code>, and Groth16 tax proofs.
          </p>
          <p className="hero-hint" style={{ marginTop: '1rem' }}>
            Sample Mainnet Mint TX:{' '}
            {(() => {
              const sampleMint = (leakageData.venusVbnb.sampleMintTxs as Array<{ explorerUrl: string; txHash: string }>)[0];
              return sampleMint ? (
                <a href={sampleMint.explorerUrl} target="_blank" rel="noreferrer">
                  <code>{truncHash(sampleMint.txHash)}</code>
                </a>
              ) : (
                '—'
              );
            })()}{' '}
            · Sample ZEC Transfer TX:{' '}
            {(() => {
              const sampleZec = (leakageData.binancePegZec.sampleTransferTxs as Array<{ explorerUrl: string; txHash: string }>)[0];
              return sampleZec ? (
                <a href={sampleZec.explorerUrl} target="_blank" rel="noreferrer">
                  <code>{truncHash(sampleZec.txHash)}</code>
                </a>
              ) : (
                '—'
              );
            })()}
          </p>
        </section>

        <section id="zcash" className="doc-chapter">
          <p className="kicker">05 / Live Mainnet cross-chain execution &amp; Zcash P2SH</p>
          <h2>Live Mainnet ZEC → BSC USDC Proof &amp; Zcash P2SH Status</h2>
          <div className="callout">
            <h3>
              <ShieldCheck size={17} aria-hidden="true" style={{ verticalAlign: '-3px' }} /> VERIFIED
              ON-CHAIN · Live Mainnet Zcash Shielded → BSC Mainnet USDC
            </h3>
            <p>
              Executed end-to-end on <strong>29 Dec 2026</strong> via{' '}
              <strong>NoirWallet Shielded ZEC → NEAR Intents 1Click (<code>dry: false</code>) → BSC Mainnet USDC (Chain 56)</strong>.
              Zero placeholder quotes — every leg settles with public explorer proofs:
            </p>
            <div className="doc-table" tabIndex={0} role="region" aria-label="Verified Mainnet ZEC to BSC USDC execution trail">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Stage</th>
                    <th scope="col">Verified Details</th>
                    <th scope="col">Explorer / API</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>
                      <strong>1 · NoirWallet Shielding</strong>
                    </td>
                    <td>
                      Zcash v6 · Block{' '}
                      <code>#{mainnetBridgeData.stage1ZcashShielding.blockHeight.toLocaleString('en-US')}</code> ·{' '}
                      <code>+{mainnetBridgeData.stage1ZcashShielding.shieldedValueDeltaZatoshis.toLocaleString('en-US')}</code>{' '}
                      zatoshis into shielded pool
                    </td>
                    <td>
                      <a
                        href={mainnetBridgeData.stage1ZcashShielding.explorerUrls.blockchair}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <code>{truncHash(mainnetBridgeData.stage1ZcashShielding.txid)}</code>{' '}
                        <ExternalLink size={12} aria-hidden="true" />
                      </a>
                      {' · '}
                      <a
                        href={mainnetBridgeData.stage1ZcashShielding.explorerUrls.privateZecblock}
                        target="_blank"
                        rel="noreferrer"
                      >
                        zecblock
                      </a>
                    </td>
                  </tr>
                  <tr>
                    <td>
                      <strong>2 · Shield Send → 1Click</strong>
                    </td>
                    <td>
                      Zcash v6 Orchard (<code>{mainnetBridgeData.stage2ZcashShieldSendTo1Click.sizeBytes}B</code>,{' '}
                      <strong>{mainnetBridgeData.stage2ZcashShieldSendTo1Click.transparentInputs} transparent inputs</strong>) ·
                      Block{' '}
                      <code>#{mainnetBridgeData.stage2ZcashShieldSendTo1Click.blockHeight.toLocaleString('en-US')}</code> ·{' '}
                      <code>{mainnetBridgeData.stage2ZcashShieldSendTo1Click.amountInFormatted} ZEC</code>{' '}
                      (${Number(mainnetBridgeData.stage2ZcashShieldSendTo1Click.amountInUsd).toFixed(2)}) →{' '}
                      <code>{truncHash(mainnetBridgeData.stage2ZcashShieldSendTo1Click.depositAddress)}</code>
                    </td>
                    <td>
                      <a
                        href={mainnetBridgeData.stage2ZcashShieldSendTo1Click.explorerUrls.blockchair}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <code>{truncHash(mainnetBridgeData.stage2ZcashShieldSendTo1Click.txid)}</code>{' '}
                        <ExternalLink size={12} aria-hidden="true" />
                      </a>
                      {' · '}
                      <a
                        href={mainnetBridgeData.stage2ZcashShieldSendTo1Click.explorerUrls.zcashexplorer}
                        target="_blank"
                        rel="noreferrer"
                      >
                        zcashexplorer
                      </a>
                    </td>
                  </tr>
                  <tr>
                    <td>
                      <strong>3 · BSC Mainnet Settlement</strong>
                    </td>
                    <td>
                      1Click <strong>{mainnetBridgeData.stage3OneClickAndBscMainnetSettlement.status}</strong> in{' '}
                      <strong>1m 40s</strong> (<code>{mainnetBridgeData.stage3OneClickAndBscMainnetSettlement.slippageBps} bps</code>{' '}
                      positive slippage) · Block{' '}
                      <code>#{mainnetBridgeData.stage3OneClickAndBscMainnetSettlement.bscBlockNumber.toLocaleString('en-US')}</code>{' '}
                      (<code>status: {mainnetBridgeData.stage3OneClickAndBscMainnetSettlement.bscReceiptStatus}</code>) ·{' '}
                      <strong>
                        {Number(mainnetBridgeData.stage3OneClickAndBscMainnetSettlement.amountOutFormatted).toFixed(6)}{' '}
                        {mainnetBridgeData.stage3OneClickAndBscMainnetSettlement.assetSymbol}
                      </strong>{' '}
                      → <code>{truncHash(mainnetBridgeData.stage3OneClickAndBscMainnetSettlement.recipient)}</code>
                    </td>
                    <td>
                      <a
                        href={mainnetBridgeData.stage3OneClickAndBscMainnetSettlement.bscExplorerUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <code>{truncHash(mainnetBridgeData.stage3OneClickAndBscMainnetSettlement.bscTxHash)}</code>{' '}
                        <ExternalLink size={12} aria-hidden="true" />
                      </a>
                      {' · '}
                      <a
                        href={mainnetBridgeData.stage3OneClickAndBscMainnetSettlement.oneClickStatusUrl}
                        target="_blank"
                        rel="noreferrer"
                      >
                        1Click API
                      </a>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div className="doc-cards" style={{ marginTop: '1.2rem' }}>
            <article className="doc-card">
              <p className="kicker">Optional Zcash Testnet (TAZ) OP_SHA256 P2SH HTLC</p>
              <h3 style={{ marginTop: '0.2rem' }}>
                Status: {zcashHtlcData.status} (Self-test {zcashHtlcData.selfTestPassed ? 'PASS' : 'PENDING'})
              </h3>
              <p>
                Format: <strong>{zcashHtlcData.txVersion}</strong> · Branch:{' '}
                <code>{zcashHtlcData.consensusBranchId}</code> (NU7).
                <br />
                Funding (<code>tm...</code>): <code>{zcashHtlcData.fundingAddress}</code>
                <br />
                P2SH (<code>t2...</code>): <code>{zcashHtlcData.p2shPreview?.p2shAddress ?? '—'}</code>
              </p>
              {zcashHtlcData.status !== 'broadcast_verified' ? (
                <>
                  <p style={{ marginBottom: '0.6rem' }}>{zcashHtlcData.faucetComplianceNote}</p>
                  <CopyValue
                    value={zcashHtlcData.broadcastCommand ?? 'node scripts/zcash-testnet-htlc.mjs --broadcast'}
                    label="Zcash broadcast command"
                  />
                </>
              ) : null}
            </article>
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
            Honest gate: <strong>V3.2 FINAL (<code>NoirYieldVault</code> vBNB) passed internal
            security review (<code>BNB-2612-013</code>, 0 CRITICAL | 0 HIGH | 0 MEDIUM | 0 LOW)</strong>{' '}
            after closing all three cycles (006, 011, 012). V3.3 adds the modular BEP-20 stablecoin
            vault (<code>NoirYieldERC20Vault</code> + <code>VenusERC20Adapter</code>), verified by
            19 adversarial unit tests, live BSC Mainnet Fork proof against real Venus{' '}
            <code>vUSDC</code>/<code>vUSDT</code>, and Chain 97 Sourcify 4/4{' '}
            <code>exact_match</code>; internal review <code>BNB-2612-014</code> (1 Medium / 2 Low)
            is fixed — exact-receipt withdrawal/payout checks, exact redemption acceptance,
            liability-tracked surplus recovery pinned to the deployer — returning 0 open findings
            before any mainnet micro-proof. Independent third-party external audit and public
            Phase-2 MPC ceremony remain required before scaling TVL.
          </p>
        </section>
      </main>
    </div>
  );
}
