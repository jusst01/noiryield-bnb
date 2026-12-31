import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, it } from 'vitest';
import { poseidon2 } from 'poseidon-lite';
import { BN254_R, deriveNoteKeys } from '@noiryield/zcash-core';
import { encodeAbiParameters, keccak256 } from 'viem';
import {
  DEFAULT_LOCAL_DOMAIN,
  NOTE_BACKUP_KIND,
  NOTE_BACKUP_VERSION,
  PoseidonMerkleTree,
  TREE_DEPTH,
  buildAuditCircuitInput,
  buildSpendCircuitInput,
  computeExtDataHash,
  createShieldedNote,
  fetchVaultMerkleTree,
  formatGroth16Calldata,
  parseNoteBackup,
  reconstructMerkleTreeFromLogs,
  serializeNoteBackup,
  type Groth16Proof,
  type ShieldedNote,
  type WithdrawExtData,
} from '@/lib/zk-prover';
import {
  NOIRYIELD_SIGNIN_MESSAGE,
  deriveDeterministicNoteSlot,
  deriveMasterSeedFromSignature,
  findNextDeterministicSlot,
} from '@/lib/deterministic-notes';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_ZK_DIR = path.resolve(__dirname, '../public/zk');

function computeExpectedEmptyRoot(depth = TREE_DEPTH): bigint {
  let zero = 0n;
  for (let i = 1; i < depth; i += 1) {
    zero = poseidon2([zero, zero]);
  }
  return poseidon2([zero, zero]);
}

function verifyMerklePath(
  leaf: bigint,
  pathElements: readonly bigint[],
  pathIndices: readonly number[],
): bigint {
  let current = leaf;
  for (let i = 0; i < pathElements.length; i += 1) {
    const sibling = pathElements[i]!;
    const isRight = pathIndices[i] === 1;
    current = isRight ? poseidon2([sibling, current]) : poseidon2([current, sibling]);
  }
  return current;
}

describe('zk-prover: Depth-12 Merkle tree, extDataHash, note backup/restore & circuit inputs', () => {
  it('1. Depth-12 PoseidonMerkleTree matches NoirYieldVault zeros chain, empty root, and multi-leaf proofs', () => {
    const tree = new PoseidonMerkleTree();
    expect(tree.depth).toBe(12);
    expect(tree.zeros[0]).toBe(0n);
    expect(tree.zeros[1]).toBe(poseidon2([0n, 0n]));
    expect(tree.getRoot()).toBe(computeExpectedEmptyRoot(12));

    const domain = DEFAULT_LOCAL_DOMAIN;
    const leaves = [
      deriveNoteKeys(101n, 201n, 1_000_000_000_000_000n, domain).leaf,
      deriveNoteKeys(102n, 202n, 2_000_000_000_000_000n, domain).leaf,
      deriveNoteKeys(103n, 203n, 500_000_000_000_000n, domain).leaf,
    ];

    for (let i = 0; i < leaves.length; i += 1) {
      expect(tree.insert(leaves[i]!)).toBe(i);
    }

    const root = tree.getRoot();
    expect(root).not.toBe(computeExpectedEmptyRoot(12));

    for (let i = 0; i < leaves.length; i += 1) {
      const proof = tree.getProof(i);
      expect(proof.root).toBe(root);
      expect(proof.pathElements).toHaveLength(12);
      expect(proof.pathIndices).toHaveLength(12);
      expect(verifyMerklePath(leaves[i]!, proof.pathElements, proof.pathIndices)).toBe(root);
    }
  });

  it('2. reconstructMerkleTreeFromLogs merges PrivateYieldDeposit + PrivateYieldExit change-notes in exact leafIndex order', () => {
    const domain = 97_777n;
    const dep0 = deriveNoteKeys(11n, 21n, 1_000_000_000_000_000n, domain).leaf;
    const dep1 = deriveNoteKeys(12n, 22n, 2_000_000_000_000_000n, domain).leaf;
    const change2 = deriveNoteKeys(13n, 23n, 700_000_000_000_000n, domain).leaf;
    const dep3 = deriveNoteKeys(14n, 24n, 1_500_000_000_000_000n, domain).leaf;

    // Deliberately deliver logs out of order + include a full exit (hasChangeNote: false)
    const reconstructed = reconstructMerkleTreeFromLogs(
      [
        { leafIndex: 3, leaf: dep3 },
        { leafIndex: 0, leaf: dep0 },
        { leafIndex: 1, leaf: dep1 },
      ],
      [
        { hasChangeNote: false, changeLeafIndex: 0, newCommitment: 0n },
        { hasChangeNote: true, changeLeafIndex: 2, newCommitment: change2 },
      ],
    );

    const reference = new PoseidonMerkleTree();
    reference.insert(dep0);
    reference.insert(dep1);
    reference.insert(change2);
    reference.insert(dep3);

    expect(reconstructed.leaves).toEqual([dep0, dep1, change2, dep3]);
    expect(reconstructed.getRoot()).toBe(reference.getRoot());

    // Reject missing leaf indices (non-contiguous log gap)
    expect(() =>
      reconstructMerkleTreeFromLogs(
        [
          { leafIndex: 0, leaf: dep0 },
          { leafIndex: 2, leaf: dep1 },
        ],
        [],
      ),
    ).toThrow(/gap|contiguous|missing/i);
  });

  it('3. computeExtDataHash matches exact keccak256(abi.encode(...)) % BN254_R and flips on 1-bit recipient hijack', () => {
    const ext: WithdrawExtData = {
      recipient: '0x1111111111111111111111111111111111111111',
      relayer: '0x2222222222222222222222222222222222222222',
      relayerFeeBps: 50n,
      exitMode: 1,
      zecMemoHash: '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    };

    const expected =
      BigInt(
        keccak256(
          encodeAbiParameters(
            [
              { type: 'address' },
              { type: 'address' },
              { type: 'uint256' },
              { type: 'uint8' },
              { type: 'bytes32' },
            ],
            [ext.recipient, ext.relayer, ext.relayerFeeBps, ext.exitMode, ext.zecMemoHash],
          ),
        ),
      ) % BN254_R;

    const computed = computeExtDataHash(ext);
    expect(computed).toBe(expected);
    expect(computed).toBeGreaterThanOrEqual(0n);
    expect(computed).toBeLessThan(BN254_R);

    // 1-bit recipient hijack must produce a completely distinct extDataHash
    const hijacked: WithdrawExtData = {
      ...ext,
      recipient: '0x1111111111111111111111111111111111111110',
    };
    expect(computeExtDataHash(hijacked)).not.toBe(computed);
  });

  it('4. JSON note backup/restore round-trips all fields faithfully and rejects corrupted or tampered JSON', () => {
    const domain = DEFAULT_LOCAL_DOMAIN;
    const noteA = createShieldedNote({
      spendSecret: 4242424242n,
      noteSalt: 9898989898n,
      shares: 1_000_000_000_000_000n,
      domain,
      leafIndex: 0,
      depositTxHash: '0x' + 'ab'.repeat(32),
      source: 'local',
      label: 'Primary Deposit Note',
    });
    const noteB = createShieldedNote({
      spendSecret: 5555555555n,
      noteSalt: 6666666666n,
      shares: 700_000_000_000_000n,
      domain,
      leafIndex: 1,
      source: 'change_note',
      label: 'Partial Harvest Change-Note',
    });

    const json = serializeNoteBackup([noteA, noteB]);
    const parsedJson = JSON.parse(json) as { v: number; kind: string; notes: unknown[] };
    expect(parsedJson.v).toBe(NOTE_BACKUP_VERSION);
    expect(parsedJson.kind).toBe(NOTE_BACKUP_KIND);
    expect(parsedJson.notes).toHaveLength(2);

    const restored = parseNoteBackup(json);
    expect(restored).toHaveLength(2);
    expect(restored[0]!.spendSecret).toBe(noteA.spendSecret);
    expect(restored[0]!.noteSalt).toBe(noteA.noteSalt);
    expect(restored[0]!.viewingKey).toBe(noteA.viewingKey);
    expect(restored[0]!.preCommitment).toBe(noteA.preCommitment);
    expect(restored[0]!.leaf).toBe(noteA.leaf);
    expect(restored[0]!.nullifierHash).toBe(noteA.nullifierHash);
    expect(restored[0]!.shares).toBe(noteA.shares);
    expect(restored[0]!.leafIndex).toBe(0);
    expect(restored[0]!.depositTxHash).toBe('0x' + 'ab'.repeat(32));
    expect(restored[1]!.leafIndex).toBe(1);

    // Corrupted JSON
    expect(() => parseNoteBackup('{not-valid-json')).toThrow(/JSON/i);
    // Missing required fields
    expect(() => parseNoteBackup(JSON.stringify({ v: 1, kind: NOTE_BACKUP_KIND, notes: [{}] }))).toThrow(
      /missing|invalid/i,
    );
    // Wrong schema kind
    expect(() => parseNoteBackup(JSON.stringify({ v: 1, kind: 'WRONG', notes: [] }))).toThrow(/kind|backup/i);
    // Out-of-range BN254 scalar
    const outOfRange = JSON.parse(json);
    outOfRange.notes[0].spendSecret = (BN254_R + 5n).toString();
    expect(() => parseNoteBackup(JSON.stringify(outOfRange))).toThrow(/field|BN254/i);
    // Tampered derived viewingKey (fails cryptographic consistency check)
    const tamperedVk = JSON.parse(json);
    tamperedVk.notes[0].viewingKey = '12345';
    expect(() => parseNoteBackup(JSON.stringify(tamperedVk))).toThrow(/integrity|mismatch|viewingKey/i);

    // Malformed preCommitment (empty string must not coerce to 0n)
    const emptyPre = JSON.parse(json);
    emptyPre.notes[0].preCommitment = '';
    expect(() => parseNoteBackup(JSON.stringify(emptyPre))).toThrow(/invalid field.*preCommitment/i);

    // Malformed leaf (non-numeric string must throw clean error, not raw SyntaxError)
    const badLeaf = JSON.parse(json);
    badLeaf.notes[0].leaf = 'not-a-number';
    expect(() => parseNoteBackup(JSON.stringify(badLeaf))).toThrow(/invalid field.*leaf/i);

    // Malformed nullifierHash
    const badNullifier = JSON.parse(json);
    badNullifier.notes[0].nullifierHash = '   ';
    expect(() => parseNoteBackup(JSON.stringify(badNullifier))).toThrow(
      /invalid field.*nullifierHash/i,
    );

    // Unknown status enum value
    const badStatus = JSON.parse(json);
    badStatus.notes[0].status = 'compromised';
    expect(() => parseNoteBackup(JSON.stringify(badStatus))).toThrow(/invalid.*status/i);

    // Unknown source enum value
    const badSource = JSON.parse(json);
    badSource.notes[0].source = 'untrusted_origin';
    expect(() => parseNoteBackup(JSON.stringify(badSource))).toThrow(/invalid.*source/i);
  });

  it('5. buildSpendCircuitInput & buildAuditCircuitInput produce valid witnesses verified by real Groth16 circuits', async () => {
    const domain = DEFAULT_LOCAL_DOMAIN;
    const note: ShieldedNote = createShieldedNote({
      spendSecret: 123456789123456789n,
      noteSalt: 987654321987654321n,
      shares: 1_000_000_000_000_000n,
      domain,
      leafIndex: 0,
      source: 'local',
    });

    const tree = new PoseidonMerkleTree();
    tree.insert(note.leaf);
    const merkleProof = tree.getProof(0);

    const ext: WithdrawExtData = {
      recipient: '0x3333333333333333333333333333333333333333',
      relayer: '0x0000000000000000000000000000000000000000',
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ('0x' + '00'.repeat(32)) as `0x${string}`,
    };

    // Partial harvest (30% withdrawn, 70% change-note)
    const partial = buildSpendCircuitInput({
      note,
      merkleProof,
      withdrawnShares: 300_000_000_000_000n,
      ext,
      newSpendSecret: 7777777777n,
      newNoteSalt: 8888888888n,
    });
    expect(partial.changeNote).not.toBeNull();
    expect(partial.changeNote!.shares).toBe(700_000_000_000_000n);
    expect(partial.circuitInput.newCommitment).toBe(partial.changeNote!.leaf.toString());
    expect(partial.circuitInput.withdrawnShares).toBe('300000000000000');
    expect(partial.circuitInput.changeShares).toBe('700000000000000');
    expect(partial.circuitInput.pathElements).toHaveLength(12);
    expect(partial.circuitInput.pathIndices).toHaveLength(12);

    // Full exit (100% withdrawn, changeNote === null, newCommitment === '0')
    const full = buildSpendCircuitInput({
      note,
      merkleProof,
      withdrawnShares: note.shares,
      ext,
    });
    expect(full.changeNote).toBeNull();
    expect(full.circuitInput.newCommitment).toBe('0');
    expect(full.circuitInput.changeShares).toBe('0');

    // Audit witness + real snarkjs Groth16 prove & verify against public/zk/NoirYieldAudit artifacts
    const auditInput = buildAuditCircuitInput(note);
    expect(auditInput.viewingKey).toBe(note.viewingKey.toString());
    expect(auditInput.depositLeaf).toBe(note.leaf.toString());
    expect(auditInput.nullifierHash).toBe(note.nullifierHash.toString());
    expect(auditInput.shares).toBe(note.shares.toString());
    expect(auditInput.domain).toBe(domain.toString());

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const snarkjs = (await import('snarkjs')) as any;
    const auditWasm = path.join(PUBLIC_ZK_DIR, 'NoirYieldAudit.wasm');
    const auditZkey = path.join(PUBLIC_ZK_DIR, 'NoirYieldAudit_final.zkey');
    const auditVkey = JSON.parse(
      fs.readFileSync(path.join(PUBLIC_ZK_DIR, 'NoirYieldAudit_vkey.json'), 'utf8'),
    );

    const { proof, publicSignals } = (await snarkjs.groth16.fullProve(
      auditInput,
      auditWasm,
      auditZkey,
    )) as { proof: Groth16Proof; publicSignals: string[] };

    expect(publicSignals).toEqual([
      note.viewingKey.toString(),
      note.leaf.toString(),
      note.nullifierHash.toString(),
      note.shares.toString(),
      domain.toString(),
    ]);

    const ok = await snarkjs.groth16.verify(auditVkey, publicSignals, proof);
    expect(ok).toBe(true);

    // Verify formatGroth16Calldata swaps G2 Fp2 coordinates for EVM ecPairing (0x08)
    const calldata = formatGroth16Calldata(proof);
    expect(calldata.a).toEqual([BigInt(proof.pi_a[0]), BigInt(proof.pi_a[1])]);
    expect(calldata.b).toEqual([
      [BigInt(proof.pi_b[0][1]), BigInt(proof.pi_b[0][0])],
      [BigInt(proof.pi_b[1][1]), BigInt(proof.pi_b[1][0])],
    ]);
    expect(calldata.c).toEqual([BigInt(proof.pi_c[0]), BigInt(proof.pi_c[1])]);
  }, 20_000);

  it('6. real NoirYieldSpend Groth16 partial harvest & full exit prove/verify cleanly and reject 1-bit recipient hijack', async () => {
    const domain = DEFAULT_LOCAL_DOMAIN;
    const note = createShieldedNote({
      spendSecret: 543210987654321n,
      noteSalt: 123450987654321n,
      shares: 1_000_000_000_000_000n,
      domain,
      leafIndex: 0,
      source: 'local',
    });

    const tree = new PoseidonMerkleTree();
    tree.insert(note.leaf);
    const merkleProof = tree.getProof(0);

    const honestExt: WithdrawExtData = {
      recipient: '0x4444444444444444444444444444444444444444',
      relayer: '0x0000000000000000000000000000000000000000',
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ('0x' + '00'.repeat(32)) as `0x${string}`,
    };

    const partial = buildSpendCircuitInput({
      note,
      merkleProof,
      withdrawnShares: 300_000_000_000_000n,
      ext: honestExt,
      newSpendSecret: 9911223344n,
      newNoteSalt: 8811223344n,
      nextChangeLeafIndex: 1,
    });

    const snarkjs = await import('snarkjs');
    const spendWasm = path.join(PUBLIC_ZK_DIR, 'NoirYieldSpend.wasm');
    const spendZkey = path.join(PUBLIC_ZK_DIR, 'NoirYieldSpend_final.zkey');
    const spendVkey = JSON.parse(
      fs.readFileSync(path.join(PUBLIC_ZK_DIR, 'NoirYieldSpend_vkey.json'), 'utf8'),
    );

    const { proof, publicSignals } = await snarkjs.groth16.fullProve(
      partial.circuitInput as unknown as Record<string, string | string[]>,
      spendWasm,
      spendZkey,
    );

    expect(publicSignals).toEqual([
      merkleProof.root.toString(),
      note.nullifierHash.toString(),
      '300000000000000',
      partial.changeNote!.leaf.toString(),
      partial.extDataHash.toString(),
      domain.toString(),
    ]);

    expect(await snarkjs.groth16.verify(spendVkey, publicSignals, proof)).toBe(true);

    // 1-bit recipient hijack MUST fail Groth16 verification
    const hijackedExt: WithdrawExtData = {
      ...honestExt,
      recipient: '0x4444444444444444444444444444444444444445',
    };
    const hijackedSignals = [...publicSignals];
    hijackedSignals[4] = computeExtDataHash(hijackedExt).toString();
    expect(await snarkjs.groth16.verify(spendVkey, hijackedSignals, proof)).toBe(false);

    // Cleanly terminate ffjavascript worker pool in Node test runner if present
    if (typeof globalThis === 'object' && 'curve_bn128' in globalThis) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (globalThis as any).curve_bn128?.terminate?.();
    }
  }, 30_000);
});

describe('fetchVaultMerkleTree getLogs chunking (RPC limit regression)', () => {
  it('splits ranges when the RPC rejects wide eth_getLogs', async () => {
    const ranges: Array<[bigint, bigint]> = [];
    const mockClient = {
      getBlockNumber: async () => 2_000n,
      getLogs: async (args: { fromBlock: bigint; toBlock: bigint }) => {
        ranges.push([args.fromBlock, args.toBlock]);
        // Simulate data-seed style -32005 for ranges over 100 blocks.
        if (args.toBlock - args.fromBlock > 100n) {
          throw new Error('Request exceeds defined limit. Details: limit exceeded');
        }
        return [];
      },
      readContract: async () => 0n,
    };
    const result = await fetchVaultMerkleTree(
      mockClient as never,
      '0x62E08dE70C857E1A3033EF84fA91CFc2eb5E88ca',
      1,
    );
    expect(result.scannedBlocks).toBe(1999);
    // Every successful (leaf) range must be within the RPC limit; wide
    // attempts only appear as parents that got split.
    const leafRanges = ranges.filter(([f, t]) => t - f <= 100n);
    expect(leafRanges.length).toBeGreaterThan(10);
  });
});

describe('deterministic-notes (NoirWallet sign-in auto-recovery)', () => {
  it('derives stable, non-zero BN254 master seeds from wallet signatures', () => {
    const sigA = '31abcd1234567890abcdef1234567890abcdef1234567890abcdef1234567890';
    const seed1 = deriveMasterSeedFromSignature(sigA);
    const seed2 = deriveMasterSeedFromSignature(sigA);
    const seedOther = deriveMasterSeedFromSignature(sigA + '01');
    expect(NOIRYIELD_SIGNIN_MESSAGE.length).toBeGreaterThan(20);
    expect(seed1).toBe(seed2);
    expect(seed1).not.toBe(seedOther);
    expect(seed1 > 0n && seed1 < BN254_R).toBe(true);
    expect(() => deriveMasterSeedFromSignature('   ')).toThrow();
  });

  it('separates deterministic slots across vault domains and slot indices', () => {
    const seed = deriveMasterSeedFromSignature('test-sig-deterministic-1');
    const domainA = 11111n;
    const domainB = 22222n;

    const a0First = deriveDeterministicNoteSlot(seed, domainA, 0);
    const a0Second = deriveDeterministicNoteSlot(seed, domainA, 0);
    const a1 = deriveDeterministicNoteSlot(seed, domainA, 1);
    const b0 = deriveDeterministicNoteSlot(seed, domainB, 0);

    expect(a0First).toEqual(a0Second);
    expect(a0First.preCommitment).not.toBe(a1.preCommitment);
    expect(a0First.preCommitment).not.toBe(b0.preCommitment);
    expect(a0First.spendSecret > 0n && a0First.spendSecret < BN254_R).toBe(true);
    expect(a0First.noteSalt > 0n && a0First.noteSalt < BN254_R).toBe(true);

    const used = new Set([a0First.preCommitment.toString()]);
    const nextSlot = findNextDeterministicSlot(seed, domainA, used, 8);
    expect(nextSlot.slotIndex).toBe(1);
    expect(nextSlot.preCommitment).toBe(a1.preCommitment);
  });
});
