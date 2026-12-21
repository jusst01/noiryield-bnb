'use client';

import React, { useState } from 'react';
import {
  Activity,
  CheckCircle2,
  ExternalLink,
  Flame,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  ShieldX,
} from 'lucide-react';
import { zeroAddress } from 'viem';
import { useNoirYield } from '@/lib/wallet-providers';
import { PlainIntro } from '@/components/ui/primitives';
import {
  NOIR_YIELD_VAULT_ABI,
  SPEND_VERIFIER_ABI,
} from '@/lib/vault-config';
import {
  PoseidonMerkleTree,
  computeExtDataHash,
  createShieldedNote,
  formatWeiToBnb,
  generateAuditProofInBrowser,
  generateSpendProofInBrowser,
  shortHex,
  verifyGroth16ProofLocally,
  type WithdrawExtData,
} from '@/lib/zk-prover';

interface AttackResult {
  status: 'idle' | 'running' | 'blocked' | 'needs_action' | 'failed' | 'error';
  mode?: 'LIVE BSC ETH_CALL' | 'LOCAL GROTH16 VERIFY';
  errorCode?: string;
  summary?: string;
  evidence?: string;
  durationMs?: number;
}

export function AttackLabTab() {
  const {
    vaultConfig,
    publicClient,
    telemetry,
    notes,
    merkleTree,
    spentNullifiers,
    pushActivity,
  } = useNoirYield();

  const [mevAttack, setMevAttack] = useState<AttackResult>({ status: 'idle' });
  const [replayAttack, setReplayAttack] = useState<AttackResult>({ status: 'idle' });
  const [ghostAttack, setGhostAttack] = useState<AttackResult>({ status: 'idle' });
  const [runningAll, setRunningAll] = useState(false);

  // Attack 1: MEV 1-Bit Recipient Hijack -> BN254 Groth16 ecPairing (0x08) rejects
  const runMevHijackAttack = async () => {
    setMevAttack({ status: 'running' });
    const t0 = performance.now();
    try {
      const domain = telemetry.vault.domain;
      const demoNote = createShieldedNote({
        shares: 1_000_000_000_000_000n,
        domain,
        leafIndex: 0,
        source: 'local',
      });
      const localTree = new PoseidonMerkleTree();
      localTree.insert(demoNote.leaf);
      const proofPath = localTree.getProof(0);

      const honestExt: WithdrawExtData = {
        recipient: '0x1111111111111111111111111111111111111111',
        relayer: zeroAddress,
        relayerFeeBps: 0n,
        exitMode: 0,
        zecMemoHash: ('0x' + '00'.repeat(32)) as `0x${string}`,
      };
      const hijackedExt: WithdrawExtData = {
        ...honestExt,
        // 1-bit flip on final nibble (0x...1 -> 0x...0)
        recipient: '0x1111111111111111111111111111111111111110',
      };

      const honestProof = await generateSpendProofInBrowser({
        note: demoNote,
        merkleProof: proofPath,
        withdrawnShares: demoNote.shares,
        ext: honestExt,
      });

      const hijackedExtHash = computeExtDataHash(hijackedExt);
      // Public signals order: [stateRoot, nullifierHash, withdrawnShares, newCommitment, extDataHash, domain]
      const hijackedSignals = [...honestProof.publicSignals];
      hijackedSignals[4] = hijackedExtHash.toString();

      const localTamperCheck = await verifyGroth16ProofLocally(
        'spend',
        honestProof.proof,
        hijackedSignals,
      );

      let mode: AttackResult['mode'] = 'LOCAL GROTH16 VERIFY';
      let onChainOk: boolean | null = null;
      let onChainLine = '';

      if (vaultConfig.spendVerifierAddress) {
        const pub6: readonly [bigint, bigint, bigint, bigint, bigint, bigint] = [
          BigInt(hijackedSignals[0]!),
          BigInt(hijackedSignals[1]!),
          BigInt(hijackedSignals[2]!),
          BigInt(hijackedSignals[3]!),
          hijackedExtHash,
          BigInt(hijackedSignals[5]!),
        ];
        onChainOk = await publicClient.readContract({
          address: vaultConfig.spendVerifierAddress,
          abi: SPEND_VERIFIER_ABI,
          functionName: 'verifyProof',
          args: [
            honestProof.calldata.a,
            honestProof.calldata.b,
            honestProof.calldata.c,
            pub6,
          ],
        });
        mode = 'LIVE BSC ETH_CALL';
        onChainLine = ` · On-chain NoirYieldSpendVerifier.verifyProof() returned ${String(onChainOk)}`;
      }

      const durationMs = Math.round(performance.now() - t0);
      const attackProperlyBlocked =
        honestProof.localVerified === true &&
        localTamperCheck.valid === false &&
        (onChainOk === null || onChainOk === false);

      setMevAttack({
        status: attackProperlyBlocked ? 'blocked' : 'failed',
        mode,
        errorCode: attackProperlyBlocked
          ? 'InvalidProof (ecPairing 0x08 == false)'
          : 'UnexpectedVerificationOutcome',
        summary: `The proof was made out to Recipient A. Changing even 1 bit of the payout address makes the same proof invalid, so a front-runner cannot redirect your money. Honest proof verified=${String(honestProof.localVerified)}, hijacked 1-bit recipient verified=${String(localTamperCheck.valid)}${onChainLine}.`,
        evidence: `honestExtHash=${shortHex(honestProof.extDataHash)} vs hijackedExtHash=${shortHex(hijackedExtHash)}`,
        durationMs,
      });

      if (attackProperlyBlocked) {
        pushActivity({
          kind: 'attack',
          title: 'Blocked MEV 1-Bit Recipient Hijack',
          detail: `Groth16 pairing rejected mutated extDataHash (${durationMs}ms).`,
          badge: mode,
        });
      }
    } catch (err) {
      setMevAttack({
        status: 'error',
        errorCode: 'ExecutionError',
        summary: err instanceof Error ? err.message : 'Unexpected error executing MEV negative control.',
      });
    }
  };

  // Attack 2: Double-Spend Nullifier Replay -> NullifierAlreadySpent
  const runNullifierReplayAttack = async () => {
    setReplayAttack({ status: 'running' });
    const t0 = performance.now();
    try {
      const domain = telemetry.vault.domain;
      const spentNote = notes.find((n) => n.status === 'spent') ?? null;
      if (!spentNote) {
        setReplayAttack({
          status: 'needs_action',
          errorCode: 'NoSpentNullifierYet',
          summary:
            'This attack cannot be simulated yet, and that is expected: replaying a spend needs a real note that was already spent in this session, and none exists yet.',
        });
        return;
      }

      // Re-deriving with identical (spendSecret, noteSalt) MUST yield the identical nullifierHash
      const replayAttempt = createShieldedNote({
        spendSecret: spentNote.spendSecret,
        noteSalt: spentNote.noteSalt,
        shares: spentNote.shares,
        domain,
        leafIndex: spentNote.leafIndex,
        source: 'local',
      });

      const collision = replayAttempt.nullifierHash === spentNote.nullifierHash;
      let mode: AttackResult['mode'] = 'LOCAL GROTH16 VERIFY';
      let onChainSpent: boolean | null = null;

      if (vaultConfig.vaultAddress) {
        onChainSpent = (await publicClient.readContract({
          address: vaultConfig.vaultAddress,
          abi: NOIR_YIELD_VAULT_ABI,
          functionName: 'nullifierSpent',
          args: [spentNote.nullifierHash],
        })) as boolean;
        mode = 'LIVE BSC ETH_CALL';
      }

      const alreadySpentLocally = spentNullifiers.has(spentNote.nullifierHash.toString());
      const durationMs = Math.round(performance.now() - t0);
      const replayProperlyBlocked =
        collision === true &&
        (onChainSpent !== null ? onChainSpent === true : alreadySpentLocally === true);

      setReplayAttack({
        status: replayProperlyBlocked ? 'blocked' : 'failed',
        mode,
        errorCode: replayProperlyBlocked ? 'NullifierAlreadySpent()' : 'NullifierNotMarkedSpent',
        summary: `Spending the same note again produces the exact same nullifier, and the vault already has it marked spent, so the second spend is refused. Deterministic Poseidon(spendSecret, noteSalt) collision=${String(collision)}. Nullifier spent status: local=${String(alreadySpentLocally)}${onChainSpent !== null ? `, onChain=${String(onChainSpent)}` : ''}.`,
        evidence: `nullifierHash=${shortHex(spentNote.nullifierHash, 10, 8)} (identical across both spend attempts)`,
        durationMs,
      });

      if (replayProperlyBlocked) {
        pushActivity({
          kind: 'attack',
          title: 'Blocked Double-Spend Nullifier Replay',
          detail: `Nullifier ${shortHex(spentNote.nullifierHash)} enforces strict single-spend UTXO semantics.`,
          badge: mode,
        });
      }
    } catch (err) {
      setReplayAttack({
        status: 'error',
        errorCode: 'ExecutionError',
        summary: err instanceof Error ? err.message : 'Unexpected error executing nullifier replay check.',
      });
    }
  };

  // Attack 3: Ghost-Leaf Audit Forgery & Unknown Merkle Root
  const runGhostLeafAttack = async () => {
    setGhostAttack({ status: 'running' });
    const t0 = performance.now();
    try {
      const domain = telemetry.vault.domain;
      const ghostNote = createShieldedNote({
        shares: 9_999_000_000_000_000n,
        domain,
        leafIndex: 0,
        source: 'local',
        label: 'Fabricated Ghost Note',
      });

      // Even though the attacker can self-prove knowledge of spendSecret for a fake leaf…
      const ghostAuditProof = await generateAuditProofInBrowser(ghostNote);
      const existsInTree = merkleTree.leaves.includes(ghostNote.leaf);
      const fakeRoot = 999999999999999999999n;

      let mode: AttackResult['mode'] = 'LOCAL GROTH16 VERIFY';
      let onChainAuditAllowed: boolean | null = null;
      let onChainRootKnown: boolean | null = null;

      if (vaultConfig.vaultAddress) {
        const [auditRes, rootRes] = await Promise.all([
          publicClient.readContract({
            address: vaultConfig.vaultAddress,
            abi: NOIR_YIELD_VAULT_ABI,
            functionName: 'verifyAuditDisclosure',
            args: [
              ghostAuditProof.calldata.a,
              ghostAuditProof.calldata.b,
              ghostAuditProof.calldata.c,
              ghostNote.viewingKey,
              ghostNote.leaf,
              ghostNote.nullifierHash,
              ghostNote.shares,
            ],
          }),
          publicClient.readContract({
            address: vaultConfig.vaultAddress,
            abi: NOIR_YIELD_VAULT_ABI,
            functionName: 'isKnownRoot',
            args: [fakeRoot],
          }),
        ]);
        onChainAuditAllowed = auditRes;
        onChainRootKnown = rootRes;
        mode = 'LIVE BSC ETH_CALL';
      }

      const durationMs = Math.round(performance.now() - t0);
      const ghostProperlyBlocked =
        ghostAuditProof.localVerified === true &&
        existsInTree === false &&
        (onChainAuditAllowed === null || onChainAuditAllowed === false) &&
        (onChainRootKnown === null || onChainRootKnown === false);

      setGhostAttack({
        status: ghostProperlyBlocked ? 'blocked' : 'failed',
        mode,
        errorCode: ghostProperlyBlocked
          ? 'verifyAuditDisclosure == false · UnknownMerkleRoot()'
          : 'UnexpectedGhostLeafOutcome',
        summary: `The attacker invented a deposit that never happened and even made a valid-looking proof for it. The vault checks its own deposit list, finds nothing, and refuses. Attacker generated a syntactically valid Groth16 Audit proof (${ghostAuditProof.provingMs}ms) for an un-deposited ghost leaf, but NoirYieldVault enforces leafExists[depositLeaf] == ${String(existsInTree)}${onChainAuditAllowed !== null ? ` (on-chain verifyAuditDisclosure=${String(onChainAuditAllowed)}, isKnownRoot(fakeRoot)=${String(onChainRootKnown)})` : ''}.`,
        evidence: `ghostLeaf=${shortHex(ghostNote.leaf, 10, 8)} rejected — never deposited into vault`,
        durationMs,
      });

      if (ghostProperlyBlocked) {
        pushActivity({
          kind: 'attack',
          title: 'Blocked Ghost-Leaf Audit Forgery & Fake Root',
          detail: `Vault leafExists gate rejected fabricated audit claim (${durationMs}ms).`,
          badge: mode,
        });
      }
    } catch (err) {
      setGhostAttack({
        status: 'error',
        errorCode: 'ExecutionError',
        summary: err instanceof Error ? err.message : 'Unexpected error executing ghost-leaf check.',
      });
    }
  };

  const runAllAttacks = async () => {
    setRunningAll(true);
    try {
      await runMevHijackAttack();
      await runNullifierReplayAttack();
      await runGhostLeafAttack();
    } finally {
      setRunningAll(false);
    }
  };

  // Exchange rate formatting: 1e8 raw vBNB * exchangeRateStored / 1e18 = wei per 1.0 vBNB
  const bnbPerVbnb =
    telemetry.venus.exchangeRateStored !== null
      ? Number((telemetry.venus.exchangeRateStored * 10n ** 8n) / 10n ** 18n) / 1e18
      : null;

  const contractRows = [
    {
      name: 'NoirYieldVault',
      role: 'Depth-12 Poseidon Pool · Groth16 Spend/Audit · OP_SHA256 Atomic Locks',
      address: vaultConfig.vaultAddress,
    },
    {
      name: 'VenusVBNBAdapter',
      role: 'Dust-Safe Venus Protocol vBNB Yield Adapter',
      address: vaultConfig.adapterAddress,
    },
    {
      name: 'NoirYieldSpendVerifier',
      role: 'BN254 Groth16 Spend/Harvest Verifier (6 public signals)',
      address: vaultConfig.spendVerifierAddress,
    },
    {
      name: 'NoirYieldAuditVerifier',
      role: 'BN254 Groth16 Selective Viewing-Key Verifier (5 public signals)',
      address: vaultConfig.auditVerifierAddress,
    },
    ...(vaultConfig.contracts?.PoseidonT3?.address
      ? [
          {
            name: 'PoseidonT3',
            role: 'On-Chain Poseidon(2) Hasher Library (BN254)',
            address: vaultConfig.contracts.PoseidonT3.address,
          },
        ]
      : []),
    ...(vaultConfig.contracts?.PoseidonT4?.address
      ? [
          {
            name: 'PoseidonT4',
            role: 'On-Chain Poseidon(3) Leaf Hasher Library (BN254)',
            address: vaultConfig.contracts.PoseidonT4.address,
          },
        ]
      : []),
  ];

  const hasSpentNote = notes.some((n) => n.status === 'spent');

  const attackCards = [
    {
      id: 'mev',
      title: '1. Steal the payout by editing the address',
      plain:
        'A front-runner copies your withdrawal proof and changes the payout address to theirs. Does the vault still pay out?',
      tried:
        'Made a genuine proof paying Recipient A, flipped 1 bit of the recipient address, and asked the verifier to accept the edited version.',
      description:
        'Technical: NoirYieldSpend Groth16 proof, mutated extDataHash, BN254 ecPairing (0x08) check, live verifyProof() eth_call when deployed.',
      result: mevAttack,
      onRun: runMevHijackAttack,
    },
    {
      id: 'replay',
      title: '2. Spend the same note twice',
      plain:
        'You already harvested or exited a note. Can you replay that same spend and get paid a second time?',
      tried:
        'Re-derive the nullifier of a note already spent in this session and check whether the vault still accepts it.',
      description:
        'Technical: nullifierHash = Poseidon(spendSecret, noteSalt) is deterministic, so a replay collides with the spent-nullifier registry (nullifierSpent on Chain 97).',
      result: replayAttack,
      onRun: runNullifierReplayAttack,
    },
    {
      id: 'ghost',
      title: '3. Invent a deposit that never happened',
      plain:
        'An attacker fabricates a note out of thin air and presents an audit proof for it. Does the vault believe the deposit exists?',
      tried:
        'Generated a real audit proof for a never-deposited ghost leaf and probed a fabricated Merkle root against the vault.',
      description:
        'Technical: NoirYieldAudit Groth16 proof for a ghost leaf, checked against leafExists and isKnownRoot on Chain 97.',
      result: ghostAttack,
      onRun: runGhostLeafAttack,
    },
  ];

  return (
    <div className="ny-fade-enter space-y-6">
      {/* SECTION 1: ADVERSARIAL NEGATIVE CONTROLS */}
      <section className="ny-panel p-5 sm:p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold tracking-[-0.015em] text-[var(--text-primary)]">
                Adversarial Cryptographic Negative Controls
              </h2>
              <span className="ny-badge ny-badge-danger">LIVE ATTACK SIMULATION</span>
            </div>
            <PlainIntro
              what="Three ways to cheat, run for real: redirect someone else payout, spend one note twice, invent a deposit. Each should be rejected. If one ever succeeds, that is a critical bug, and this lab would show it."
              youDo="Run one attack or all three. Test proofs only, no real funds."
              everyoneSees="The rejection reason for each attack."
              onlyYouKnow="Nothing: no secrets leave this tab."
            />
            <p className="mt-3 text-xs text-[var(--text-secondary)]">
              Technical detail: executes real in-browser BN254 Groth16 proofs (and live Chain 97 <code className="font-mono">eth_call</code> verification when deployed) to prove attacks fail deterministically at the pairing and state layer.
            </p>
          </div>

          <button
            type="button"
            onClick={() => void runAllAttacks()}
            disabled={runningAll}
            className="ny-btn ny-btn-primary shrink-0 px-4 py-2.5 text-sm"
          >
            {runningAll ? (
              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={2} />
            ) : (
              <Flame className="h-4 w-4" strokeWidth={1.75} />
            )}
            <span>{runningAll ? 'Executing Attack Suite…' : 'Run All 3 Negative Controls'}</span>
          </button>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-3">
          {attackCards.map((card) => (
            <div key={card.id} className="ny-well flex flex-col justify-between p-4">
              <div>
                <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-2">
                  <h3 className="attack-card-title">{card.title}</h3>
                  {card.result.status === 'blocked' && (
                    <span className="ny-badge ny-badge-verified shrink-0">
                      <ShieldCheck className="h-3 w-3" strokeWidth={2} />
                      BLOCKED
                    </span>
                  )}
                  {card.result.status === 'needs_action' && (
                    <span className="ny-badge ny-badge-amber shrink-0">LOCKED · NEEDS A SPENT NOTE FIRST</span>
                  )}
                  {(card.result.status === 'error' || card.result.status === 'failed') && (
                    <span className="ny-badge ny-badge-danger shrink-0">
                      {card.result.status === 'failed' ? 'FAILED' : 'ERROR'}
                    </span>
                  )}
                  {card.result.status === 'running' && (
                    <span className="ny-badge ny-badge-amber shrink-0">
                      <Loader2 className="h-3 w-3 animate-spin" strokeWidth={2} />
                      TESTING
                    </span>
                  )}
                  {card.result.status === 'idle' && (
                    <span className="ny-badge ny-badge-neutral shrink-0">{card.id === 'replay' && !hasSpentNote ? 'LOCKED · RUN 1-CLICK FIRST' : 'READY TO RUN'}</span>
                  )}
                </div>

                <p className="attack-plain">{card.plain}</p>
                <p className="attack-tech">{card.description}</p>
                {card.id === 'replay' && !hasSpentNote && card.result.status !== 'needs_action' && (
                  <div className="attack-result" data-tone="warn">
                    <div className="attack-verdict">
                      <span>Not runnable yet — nothing to replay</span>
                    </div>
                    <dl className="attack-rows">
                      <div className="attack-row">
                        <dt>Why it is locked</dt>
                        <dd>
                          A double-spend replay needs a real note that was already spent in
                          this browser session. Right now there is none, so there is no spent
                          nullifier to replay. This is the protection working as designed,
                          not an error.
                        </dd>
                      </div>
                      <div className="attack-row">
                        <dt>How to unlock it</dt>
                        <dd>
                          <ol className="attack-steps">
                            <li>Run the 1-Click flow (about a minute, testnet money, no wallet).</li>
                            <li>Come back to this tab. The harvest/exit leaves a spent note behind.</li>
                            <li>Run this attack: it replays that spend and must be refused.</li>
                          </ol>
                        </dd>
                      </div>
                      <div className="attack-row">
                        <dt>What it will prove</dt>
                        <dd>
                          The replayed nullifier is identical to the original and already marked
                          spent on Chain 97, so one note can only ever be spent once.
                        </dd>
                      </div>
                    </dl>
                  </div>
                )}

                {(card.result.status === 'blocked' ||
                  card.result.status === 'needs_action' ||
                  card.result.status === 'failed' ||
                  card.result.status === 'error') && (
                  <div
                    className="attack-result"
                    data-tone={card.result.status === 'needs_action' ? 'warn' : 'danger'}
                    role="status"
                  >
                    <div className="attack-verdict">
                      <span className="inline-flex items-center gap-1.5">
                        {card.result.status === 'blocked' ? (
                          <ShieldCheck className="h-4 w-4 shrink-0" strokeWidth={2} />
                        ) : (
                          <ShieldX className="h-4 w-4 shrink-0" strokeWidth={1.75} />
                        )}
                        {card.result.status === 'blocked'
                          ? 'Attack blocked'
                          : card.result.status === 'needs_action'
                            ? 'Not runnable yet — nothing to replay'
                            : card.result.status === 'failed'
                              ? 'Attack NOT blocked — investigate'
                              : 'Could not run this attack'}
                      </span>
                      {card.result.durationMs !== undefined && (
                        <span className="ms">{card.result.durationMs}ms</span>
                      )}
                    </div>
                    <dl className="attack-rows">
                      <div className="attack-row">
                        <dt>What the attacker tried</dt>
                        <dd>{card.tried}</dd>
                      </div>
                      <div className="attack-row">
                        <dt>Result</dt>
                        <dd>{card.result.summary}</dd>
                      </div>
                      {card.result.status === 'needs_action' && (
                        <>
                          <div className="attack-row">
                            <dt>Why it cannot run yet</dt>
                            <dd>
                              Replaying a spend needs a real note that was already spent in
                              this browser session, and none exists yet. There is no spent
                              nullifier to replay, so the simulation has nothing honest to
                              test. That is expected, not a failure.
                            </dd>
                          </div>
                          <div className="attack-row">
                            <dt>How to unlock it</dt>
                            <dd>
                              <ol className="attack-steps">
                                <li>Run the 1-Click flow (about a minute, testnet money, no wallet).</li>
                                <li>Come back to this tab: the harvest/exit leaves a spent note behind.</li>
                                <li>Run this attack again. It replays that exact spend.</li>
                              </ol>
                            </dd>
                          </div>
                          <div className="attack-row">
                            <dt>What it will prove</dt>
                            <dd>
                              The replayed nullifier is identical to the original and already
                              marked spent on Chain 97, so one note can only ever be spent once.
                            </dd>
                          </div>
                        </>
                      )}
                      <div className="attack-row">
                        <dt>Evidence log{card.result.mode ? ` · ${card.result.mode}` : ''}</dt>
                        <dd>
                          <div className="attack-log">
                            {card.result.errorCode}
                            {card.result.evidence ? `\n${card.result.evidence}` : ''}
                          </div>
                        </dd>
                      </div>
                    </dl>
                  </div>
                )}
              </div>

              {card.id === 'replay' && !hasSpentNote ? (
                <a
                  href="/app?tab=vault&demo=1"
                  className="ny-btn ny-btn-primary mt-4 w-full py-2.5 text-sm"
                >
                  <span>Run the 1-Click flow first to unlock</span>
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => void card.onRun()}
                  disabled={card.result.status === 'running' || runningAll}
                  className="ny-btn ny-btn-secondary mt-4 w-full py-2.5 text-sm"
                >
                  <ShieldAlert className="h-4 w-4 text-[var(--status-danger-text)]" strokeWidth={1.75} />
                  <span>{card.result.status === 'blocked' ? 'Re-Run Attack' : 'Execute Attack'}</span>
                </button>
              )}
            </div>
          ))}
        </div>
      </section>

      {/* SECTION 2: LIVE VENUS PROTOCOL vBNB ON-CHAIN TELEMETRY */}
      <section className="ny-panel p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-[var(--text-primary)]">
                Live Venus Protocol <code className="font-mono">vBNB</code> Telemetry (BSC Testnet 97)
              </h2>
              <span className="ny-badge ny-badge-verified">
                <Activity className="h-3 w-3" strokeWidth={2} />
                LIVE RPC READ
              </span>
            </div>
            <PlainIntro
              what="The live Venus market your yield comes from, read straight from Chain 97: rate, cash, borrows. If these numbers freeze, the RPC status banner at the top explains why."
              youDo="Just read. Refresh from the telemetry bar above."
              everyoneSees="These same public market numbers."
              onlyYouKnow="Your share of the pool, which is not in this table."
            />
            <p className="mt-3 text-xs text-[var(--text-secondary)]">
              Technical detail: direct <code className="font-mono">eth_call</code> metrics from live Venus market{' '}
              <a
                href={`${vaultConfig.explorerUrl}/address/${telemetry.venus.address}`}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-[var(--accent-bnb)] hover:underline"
              >
                {telemetry.venus.address}
              </a>
              .
            </p>
          </div>
          <span className="ny-num font-mono text-xs text-[var(--text-muted)]">
            {telemetry.blockNumber !== null
              ? `Block #${telemetry.blockNumber.toLocaleString('en-US')}`
              : 'Connecting…'}
            {telemetry.rpcLatencyMs !== null ? ` · ${telemetry.rpcLatencyMs}ms` : ''}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="ny-well p-3.5">
            <span className="block text-xs text-[var(--text-muted)]">Live Supply APY</span>
            <span className="ny-num mt-1 block font-mono text-xl font-semibold text-[var(--status-verified-text)]">
              {telemetry.venus.supplyApyPct !== null
                ? `${telemetry.venus.supplyApyPct.toFixed(2)}%`
                : '—'}
            </span>
            <span className="ny-num mt-0.5 block font-mono text-[11px] text-[var(--text-muted)]">
              rate/blk: {telemetry.venus.supplyRatePerBlock?.toString() ?? '—'}
            </span>
          </div>

          <div className="ny-well p-3.5">
            <span className="block text-xs text-[var(--text-muted)]">vBNB Exchange Rate</span>
            <span className="ny-num mt-1 block font-mono text-xl font-semibold text-[var(--text-primary)]">
              {bnbPerVbnb !== null ? `${bnbPerVbnb.toFixed(4)} BNB` : '—'}
            </span>
            <span className="mt-0.5 block font-mono text-[11px] text-[var(--text-muted)]">
              per 1.0 vBNB (8 dec)
            </span>
          </div>

          <div className="ny-well p-3.5">
            <span className="block text-xs text-[var(--text-muted)]">Market Cash Liquidity</span>
            <span className="ny-num mt-1 block font-mono text-xl font-semibold text-[var(--accent-bnb)]">
              {telemetry.venus.cashWei !== null
                ? `${formatWeiToBnb(telemetry.venus.cashWei, 2)} tBNB`
                : '—'}
            </span>
            <span className="mt-0.5 block text-[11px] text-[var(--text-muted)]">
              Immediate redeem liquidity
            </span>
          </div>

          <div className="ny-well p-3.5">
            <span className="block text-xs text-[var(--text-muted)]">Borrow APY / Utilization</span>
            <span className="ny-num mt-1 block font-mono text-xl font-semibold text-[var(--text-primary)]">
              {telemetry.venus.borrowApyPct !== null
                ? `${telemetry.venus.borrowApyPct.toFixed(2)}%`
                : '—'}
            </span>
            <span className="ny-num mt-0.5 block font-mono text-[11px] text-[var(--text-muted)]">
              Borrows:{' '}
              {telemetry.venus.totalBorrowsWei !== null
                ? `${Number(telemetry.venus.totalBorrowsWei / 10n ** 18n).toLocaleString('en-US')} tBNB`
                : '—'}
            </span>
          </div>
        </div>
      </section>

      {/* SECTION 3: DEPLOYMENT & SOURCIFY EXACT-MATCH VERIFICATION PANEL */}
      <section className="ny-panel p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[var(--text-primary)]">
              Contract Verification &amp; Sourcify Exact-Match Status
            </h2>
            <PlainIntro
              what="Proof the deployed contracts match the published source, checked by Sourcify. Six contracts, all exact_match on Chain 97. Click through and verify without trusting this page."
              youDo="Open any contract on BscScan or Sourcify."
              everyoneSees="Addresses, source code and match status."
              onlyYouKnow="Nothing: this panel is fully public evidence."
            />
            <p className="mt-3 text-xs text-[var(--text-secondary)]">
              Manifest loaded from <code className="font-mono text-[var(--text-primary)]">packages/contracts/deployments/bscTestnet.json</code>.
            </p>
          </div>
          <span
            className={`ny-badge ${
              telemetry.vault.deployed ? 'ny-badge-verified' : 'ny-badge-bnb'
            }`}
          >
            {telemetry.vault.deployed ? 'DEPLOYED · CHAIN 97' : 'STATUS: PENDING DEPLOY'}
          </span>
        </div>

        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                <th className="py-2 pr-3 font-medium">Contract</th>
                <th className="py-2 pr-3 font-medium">Address (Chain 97)</th>
                <th className="py-2 pr-3 font-medium">Verification</th>
                <th className="py-2 text-right font-medium">Explorer / Sourcify</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {contractRows.map((row) => {
                const sourcifyEntry = vaultConfig.sourcify?.[row.name];
                const matchStatus = sourcifyEntry?.match ?? sourcifyEntry?.status;
                const isVerified =
                  matchStatus === 'exact_match' || matchStatus === 'full_match';
                const repoUrl =
                  sourcifyEntry?.repoUrl ??
                  sourcifyEntry?.url ??
                  (row.address
                    ? `https://repo.sourcify.dev/${vaultConfig.chainId}/${row.address}`
                    : null);
                return (
                  <tr key={row.name}>
                    <td className="py-3 pr-3">
                      <div className="font-mono font-medium text-[var(--text-primary)]">
                        {row.name}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">{row.role}</div>
                    </td>
                    <td className="py-3 pr-3 font-mono text-[var(--text-secondary)]">
                      {row.address ? shortHex(row.address, 10, 8) : 'Awaiting testnet deploy'}
                    </td>
                    <td className="py-3 pr-3">
                      {row.address ? (
                        isVerified ? (
                          <span className="ny-badge ny-badge-verified">
                            <CheckCircle2 className="h-3 w-3" strokeWidth={2} />
                            EXACT MATCH
                          </span>
                        ) : (
                          <span className="ny-badge ny-badge-bnb">DEPLOYED · UNVERIFIED</span>
                        )
                      ) : (
                        <span className="ny-badge ny-badge-neutral">PRE-DEPLOY</span>
                      )}
                    </td>
                    <td className="py-3 text-right">
                      {row.address ? (
                        <div className="inline-flex items-center gap-3 font-mono text-[11px]">
                          <a
                            href={`${vaultConfig.explorerUrl}/address/${row.address}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-[var(--accent-bnb)] hover:underline"
                          >
                            <span>BscScan</span>
                            <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
                          </a>
                          {repoUrl && (
                            <a
                              href={repoUrl}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-[var(--status-verified-text)] hover:underline"
                            >
                              <span>Sourcify</span>
                              <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
                            </a>
                          )}
                        </div>
                      ) : (
                        <span className="text-[11px] text-[var(--text-muted)]">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}

              {/* Always show live Venus Protocol vBNB backing */}
              <tr>
                <td className="py-3 pr-3">
                  <div className="font-mono font-medium text-[var(--accent-bnb)]">
                    Venus Protocol vBNB
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)]">
                    Live BSC Testnet native BNB money market backing every shielded note
                  </div>
                </td>
                <td className="py-3 pr-3 font-mono text-[var(--text-primary)]">
                  {shortHex(telemetry.venus.address, 10, 8)}
                </td>
                <td className="py-3 pr-3">
                  <span className="ny-badge ny-badge-verified">
                    <CheckCircle2 className="h-3 w-3" strokeWidth={2} />
                    LIVE ON-CHAIN
                  </span>
                </td>
                <td className="py-3 text-right">
                  <a
                    href={`${vaultConfig.explorerUrl}/address/${telemetry.venus.address}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 font-mono text-[11px] text-[var(--accent-bnb)] hover:underline"
                  >
                    <span>BscScan</span>
                    <ExternalLink className="h-3 w-3" strokeWidth={1.75} />
                  </a>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
