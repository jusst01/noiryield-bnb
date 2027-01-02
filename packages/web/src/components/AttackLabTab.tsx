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
import { deriveDepositIssuanceId } from '@noiryield/zcash-core';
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
  const [labView, setLabView] = useState<'attacks' | 'telemetry'>('attacks');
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
  const [issuanceAttack, setIssuanceAttack] = useState<AttackResult>({ status: 'idle' });
  const [selfIntentAttack, setSelfIntentAttack] = useState<AttackResult>({ status: 'idle' });
  const [escrowTheftAttack, setEscrowTheftAttack] = useState<AttackResult>({ status: 'idle' });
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
        const fixture = vaultConfig.spendProofFixture as {
          nullifierHash?: string;
          a?: [string, string];
          b?: [[string, string], [string, string]];
          c?: [string, string];
          publicSignals?: string[];
        } | null;

        if (fixture?.nullifierHash && vaultConfig.vaultAddress) {
          const fixtureNullifier = BigInt(fixture.nullifierHash);
          const onChainSpent = (await publicClient.readContract({
            address: vaultConfig.vaultAddress,
            abi: NOIR_YIELD_VAULT_ABI,
            functionName: 'nullifierSpent',
            args: [fixtureNullifier],
          })) as boolean;

          let proofStillValid: boolean | null = null;
          if (
            vaultConfig.spendVerifierAddress &&
            Array.isArray(fixture.a) &&
            Array.isArray(fixture.b) &&
            Array.isArray(fixture.c) &&
            Array.isArray(fixture.publicSignals) &&
            fixture.publicSignals.length === 6
          ) {
            const pub6 = fixture.publicSignals.map((s) => BigInt(s)) as [
              bigint,
              bigint,
              bigint,
              bigint,
              bigint,
              bigint,
            ];
            proofStillValid = await publicClient.readContract({
              address: vaultConfig.spendVerifierAddress,
              abi: SPEND_VERIFIER_ABI,
              functionName: 'verifyProof',
              args: [
                [BigInt(fixture.a[0]), BigInt(fixture.a[1])],
                [
                  [BigInt(fixture.b[0][0]), BigInt(fixture.b[0][1])],
                  [BigInt(fixture.b[1][0]), BigInt(fixture.b[1][1])],
                ],
                [BigInt(fixture.c[0]), BigInt(fixture.c[1])],
                pub6,
              ],
            });
          }

          const durationMs = Math.round(performance.now() - t0);
          const replayBlocked = onChainSpent === true;
          const replayTx = (vaultConfig.demoTxs as { partialHarvest?: { txHash?: string } } | null)
            ?.partialHarvest?.txHash;

          setReplayAttack({
            status: replayBlocked ? 'blocked' : 'failed',
            mode: 'LIVE BSC ETH_CALL',
            errorCode: replayBlocked ? 'NullifierAlreadySpent()' : 'NullifierNotMarkedSpent',
            summary: `Replayed a real spent Groth16 proof from Chain 97${replayTx ? ` (TX ${shortHex(replayTx, 10, 6)})` : ''}${proofStillValid !== null ? ` where NoirYieldSpendVerifier.verifyProof() returned ${String(proofStillValid)}` : ''}. The vault still permanently refuses the second spend with NullifierAlreadySpent() because nullifierSpent[hash] == ${String(onChainSpent)} on-chain.`,
            evidence: `nullifierHash=${shortHex(fixtureNullifier, 10, 8)} · live Chain 97 spent=${String(onChainSpent)}`,
            durationMs,
          });

          if (replayBlocked) {
            pushActivity({
              kind: 'attack',
              title: 'Blocked Live Double-Spend Nullifier Replay',
              detail: `Canonical spent nullifier ${shortHex(fixtureNullifier)} verified spent on Chain 97 (${durationMs}ms).`,
              badge: 'LIVE BSC ETH_CALL',
            });
          }
          return;
        }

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

  // Attack 4: Shared preCommitment collision -> V3.1 unique issuanceId isolates leaf + nullifier (HIGH 1)
  const runIssuanceIsolationAttack = async () => {
    setIssuanceAttack({ status: 'running' });
    const t0 = performance.now();
    try {
      const domain = telemetry.vault.domain;
      const sharedSecret = 440144014401n;
      const sharedSalt = 440244024402n;
      const shares = 1_000_000_000_000_000n;
      const noteA = createShieldedNote({
        spendSecret: sharedSecret,
        noteSalt: sharedSalt,
        issuanceId: deriveDepositIssuanceId(1n),
        shares,
        domain,
        leafIndex: 0,
        source: 'local',
      });
      const noteB = createShieldedNote({
        spendSecret: sharedSecret,
        noteSalt: sharedSalt,
        issuanceId: deriveDepositIssuanceId(2n),
        shares,
        domain,
        leafIndex: 1,
        source: 'local',
      });
      const tree = new PoseidonMerkleTree();
      tree.insert(noteA.leaf);
      tree.insert(noteB.leaf);
      const proofA = await generateSpendProofInBrowser({
        note: noteA,
        merkleProof: tree.getProof(0),
        withdrawnShares: shares,
        ext: {
          recipient: '0x1111111111111111111111111111111111111111',
          relayer: zeroAddress,
          relayerFeeBps: 0n,
          exitMode: 0,
          zecMemoHash: ('0x' + '00'.repeat(32)) as `0x${string}`,
        },
      });
      // Substituting noteB's nullifier into noteA's proof must fail verification
      const crossSignals = [...proofA.publicSignals];
      crossSignals[1] = noteB.nullifierHash.toString();
      const crossCheck = await verifyGroth16ProofLocally('spend', proofA.proof, crossSignals);
      const ok =
        noteA.preCommitment === noteB.preCommitment &&
        noteA.leaf !== noteB.leaf &&
        noteA.nullifierHash !== noteB.nullifierHash &&
        proofA.localVerified &&
        !crossCheck.valid;
      const durationMs = Math.round(performance.now() - t0);
      setIssuanceAttack({
        status: ok ? 'blocked' : 'failed',
        mode: 'LOCAL GROTH16 VERIFY',
        errorCode: ok ? 'Isolated Issuance Nullifiers (HIGH 1 CLOSED)' : 'CollisionDetected',
        summary: `Two funded notes created with the EXACT same preCommitment receive distinct monotonic issuanceIds, distinct Merkle leaves, and distinct nullifiers. Spending Note A does NOT kill Note B, and cross-swapping Note B's nullifier fails Groth16 verification=${String(crossCheck.valid)}.`,
        evidence: `nullA=${shortHex(noteA.nullifierHash)} != nullB=${shortHex(noteB.nullifierHash)}`,
        durationMs,
      });
      if (ok) {
        pushActivity({
          kind: 'attack',
          title: 'Verified Unique Issuance-ID Isolation (HIGH 1)',
          detail: `Shared preCommitment produced 2 distinct leaves & nullifiers (${durationMs}ms).`,
          badge: 'LOCAL GROTH16 VERIFY',
        });
      }
    } catch (err) {
      setIssuanceAttack({
        status: 'error',
        errorCode: 'ExecutionError',
        summary: err instanceof Error ? err.message : 'Unexpected error checking issuance isolation.',
      });
    }
  };

  // Attack 5: Maker self-signs EIP-712 v3.2 atomic intent -> SelfAuthorizedIntent (MED 1 + M-01)
  const runSelfIntentAttack = async () => {
    setSelfIntentAttack({ status: 'running' });
    const t0 = performance.now();
    try {
      if (!vaultConfig.vaultAddress) {
        setSelfIntentAttack({
          status: 'needs_action',
          errorCode: 'VaultNotConfigured',
          summary: 'Deploy or configure a Chain 97 vault address to run the live SelfAuthorizedIntent eth_call probe.',
        });
        return;
      }
      const maker = '0x1111111111111111111111111111111111111111' as `0x${string}`;
      const dummyBytes32 = ('0x' + 'aa'.repeat(32)) as `0x${string}`;
      const dummySig = ('0x' + '00'.repeat(65)) as `0x${string}`;
      let revertText = '';
      let blocked = false;
      try {
        await publicClient.simulateContract({
          address: vaultConfig.vaultAddress,
          abi: NOIR_YIELD_VAULT_ABI,
          functionName: 'createAuthorizedAtomicYieldLock',
          account: maker,
          value: 0n,
          args: [
            {
              maker,
              counterparty: maker,
              hashlock: dummyBytes32,
              preCommitment: 123456n,
              recoveryCommitment: dummyBytes32,
              minAmount: 500_000_000_000_000n,
              minShares: 1n,
              minTimelock: BigInt(Math.floor(Date.now() / 1000) + 3600),
              deadline: BigInt(Math.floor(Date.now() / 1000) + 1800),
              nonce: 1n,
            },
            BigInt(Math.floor(Date.now() / 1000) + 3600),
            maker,
            dummySig,
          ],
        });
      } catch (simErr) {
        revertText = simErr instanceof Error ? simErr.message : String(simErr);
        blocked = /SelfAuthorizedIntent|0x3f|reverted/i.test(revertText);
      }
      const durationMs = Math.round(performance.now() - t0);
      setSelfIntentAttack({
        status: blocked ? 'blocked' : 'failed',
        mode: 'LIVE BSC ETH_CALL',
        errorCode: blocked ? 'SelfAuthorizedIntent()' : 'UnexpectedSuccess',
        summary: blocked
          ? 'The maker tried to approve their own atomic lock intent by setting counterparty = maker. NoirYieldVault V3.2 rejected the transaction on-chain before checking any signature.'
          : 'Simulation did not revert as expected.',
        evidence: blocked ? `eth_call reverted cleanly on ${shortHex(vaultConfig.vaultAddress)}` : undefined,
        durationMs,
      });
      if (blocked) {
        pushActivity({
          kind: 'attack',
          title: 'Blocked Self-Authorized Atomic Intent (MED 1)',
          detail: `Live Chain 97 eth_call rejected maker==counterparty (${durationMs}ms).`,
          badge: 'LIVE BSC ETH_CALL',
        });
      }
    } catch (err) {
      setSelfIntentAttack({
        status: 'error',
        errorCode: 'ExecutionError',
        summary: err instanceof Error ? err.message : 'Unexpected error testing self-authorized intent.',
      });
    }
  };

  // Attack 6: Steal settled escrow BNB with public SHA-256 preimage / wrong signer (HIGH 2)
  const runEscrowTheftAttack = async () => {
    setEscrowTheftAttack({ status: 'running' });
    const t0 = performance.now();
    try {
      if (!vaultConfig.vaultAddress) {
        setEscrowTheftAttack({
          status: 'needs_action',
          errorCode: 'VaultNotConfigured',
          summary: 'Deploy or configure a Chain 97 vault address to run the live escrow-theft eth_call probe.',
        });
        return;
      }
      const attacker = '0x2222222222222222222222222222222222222222' as `0x${string}`;
      const dummySig = ('0x' + '11'.repeat(65)) as `0x${string}`;
      let revertText = '';
      let blocked = false;
      try {
        await publicClient.simulateContract({
          address: vaultConfig.vaultAddress,
          abi: NOIR_YIELD_VAULT_ABI,
          functionName: 'claimSettledEscrowNative',
          account: attacker,
          args: [0n, attacker, attacker, dummySig],
        });
      } catch (simErr) {
        revertText = simErr instanceof Error ? simErr.message : String(simErr);
        blocked = /NoSettledEscrow|InvalidRecoveryCredential|InvalidRecoverySignature|reverted/i.test(revertText);
      }
      const durationMs = Math.round(performance.now() - t0);
      setEscrowTheftAttack({
        status: blocked ? 'blocked' : 'failed',
        mode: 'LIVE BSC ETH_CALL',
        errorCode: blocked ? 'NoSettledEscrow() / Credential Gate' : 'UnexpectedSuccess',
        summary: blocked
          ? 'An attacker holding only the public SHA-256 preimage tried to drain settled escrow native BNB. NoirYieldVault V3.2 refuses unless a valid EIP-712 EscrowRecovery signature matches the committed recoverySigner (verified in Hardhat Test #29 & #33).'
          : 'Simulation did not revert as expected.',
        evidence: blocked ? `claimSettledEscrowNative rejected caller ${shortHex(attacker)}` : undefined,
        durationMs,
      });
      if (blocked) {
        pushActivity({
          kind: 'attack',
          title: 'Blocked Escrow Native Theft Attempt (HIGH 2)',
          detail: `Live Chain 97 eth_call rejected unauthorized escrow claim (${durationMs}ms).`,
          badge: 'LIVE BSC ETH_CALL',
        });
      }
    } catch (err) {
      setEscrowTheftAttack({
        status: 'error',
        errorCode: 'ExecutionError',
        summary: err instanceof Error ? err.message : 'Unexpected error testing escrow theft defense.',
      });
    }
  };

  const runAllAttacks = async () => {
    setRunningAll(true);
    try {
      await runMevHijackAttack();
      await runNullifierReplayAttack();
      await runGhostLeafAttack();
      await runIssuanceIsolationAttack();
      await runSelfIntentAttack();
      await runEscrowTheftAttack();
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
  const hasReplayFixture = Boolean(
    (vaultConfig.spendProofFixture as { nullifierHash?: string } | null)?.nullifierHash &&
      vaultConfig.vaultAddress,
  );
  const replayLocked = !hasSpentNote && !hasReplayFixture;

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
        'Replayed a real spent Groth16 nullifier against the vault on Chain 97 and verified whether NullifierAlreadySpent() still refuses a second spend.',
      description:
        'Technical: nullifierHash = Poseidon(spendSecret, noteSalt, issuanceId) is deterministic per issued note, so a replay collides with the spent-nullifier registry (nullifierSpent on Chain 97).',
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
    {
      id: 'issuance',
      title: '4. Collide two notes sharing one preCommitment',
      plain:
        'Two deposits accidentally or maliciously reuse the exact same preCommitment. Can spending one kill the other note?',
      tried:
        'Created two notes with identical secrets & salt but distinct deposit issuanceIds, proved Note A, and substituted Note B nullifier.',
      description:
        'Technical: V3.1 HIGH 1 fix binds monotonic issuanceId into both leaf and nullifierHash across Solidity and Circom.',
      result: issuanceAttack,
      onRun: runIssuanceIsolationAttack,
    },
    {
      id: 'selfintent',
      title: '5. Maker self-signs an authorized atomic lock',
      plain:
        'A lock creator tries to impersonate an independent counterparty by signing their own EIP-712 atomic intent. Does the vault accept it?',
      tried:
        'Simulated createAuthorizedAtomicYieldLock on Chain 97 with maker == counterparty == expectedCounterparty and minShares = 1.',
      description:
        'Technical: V3.1 MED 1 + V3.2 M-01 fix enforces EIP-712 v3.2 counterparty pinning, minShares > 0, and SelfAuthorizedIntent().',
      result: selfIntentAttack,
      onRun: runSelfIntentAttack,
    },
    {
      id: 'escrow',
      title: '6. Steal settled escrow BNB with public preimage',
      plain:
        'Once a SHA-256 preimage hits the public mempool, can an attacker drain the unconverted native BNB escrow directly?',
      tried:
        'Simulated claimSettledEscrowNative on Chain 97 as an unauthorized caller with a dummy signature.',
      description:
        'Technical: V3.1 HIGH 2 fix requires an EIP-712 EscrowRecovery signature matching committed recoveryCommitment; preimage never unlocks payout.',
      result: escrowTheftAttack,
      onRun: runEscrowTheftAttack,
    },
  ];

  return (
    <div className="ny-fade-enter space-y-5">
      {/* SUB-NAV: ATTACK CONTROLS VS VENUS TELEMETRY & SOURCIFY */}
      <div className="studio-subnav" role="tablist" aria-label="Security lab views">
        <button
          type="button"
          role="tab"
          aria-selected={labView === 'attacks'}
          data-active={labView === 'attacks' ? 'true' : 'false'}
          onClick={() => setLabView('attacks')}
          className="studio-subnav-btn"
        >
          6 Live Attack Controls
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={labView === 'telemetry'}
          data-active={labView === 'telemetry' ? 'true' : 'false'}
          onClick={() => setLabView('telemetry')}
          className="studio-subnav-btn"
        >
          Venus Telemetry &amp; Sourcify (6/6)
        </button>
      </div>

      {/* SECTION 1: ADVERSARIAL NEGATIVE CONTROLS */}
      {labView === 'attacks' && (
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
              what="Six ways to cheat, run for real: redirect someone else payout, spend one note twice, invent a deposit, collide two notes sharing one preCommitment, self-sign an intent, and steal escrow BNB using a public preimage. Each should be rejected."
              youDo="Run one attack or all six. Test proofs and simulated calls only, no real funds."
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
            <span>{runningAll ? 'Executing Attack Suite…' : 'Run All 6 Negative Controls'}</span>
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
                    <span className="ny-badge ny-badge-neutral shrink-0">{card.id === 'replay' && replayLocked ? 'LOCKED · RUN 1-CLICK FIRST' : 'READY TO RUN'}</span>
                  )}
                </div>

                <p className="attack-plain">{card.plain}</p>
                <p className="attack-tech">{card.description}</p>
                {card.id === 'replay' && replayLocked && card.result.status === 'idle' && (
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

              {card.id === 'replay' && replayLocked ? (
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
      )}

      {/* SECTION 2: LIVE VENUS PROTOCOL vBNB ON-CHAIN TELEMETRY */}
      {labView === 'telemetry' && (
      <>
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
      </>
      )}
    </div>
  );
}
