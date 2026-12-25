import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { poseidon2 } from 'poseidon-lite';
import * as snarkjs from 'snarkjs';
import {
  deriveDepositIssuanceId,
  deriveChangeIssuanceId,
  deriveNoteKeys,
  DOMAIN_VK,
  DOMAIN_ISSUANCE_DEPOSIT,
  DOMAIN_ISSUANCE_CHANGE,
  BN254_R,
} from '@noiryield/zcash-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BUILD_DIR = path.resolve(__dirname, '../build');

const SPEND_WASM = path.join(BUILD_DIR, 'NoirYieldSpend_js', 'NoirYieldSpend.wasm');
const SPEND_ZKEY = path.join(BUILD_DIR, 'NoirYieldSpend_final.zkey');
const SPEND_VKEY_PATH = path.join(BUILD_DIR, 'NoirYieldSpend_vkey.json');

const AUDIT_WASM = path.join(BUILD_DIR, 'NoirYieldAudit_js', 'NoirYieldAudit.wasm');
const AUDIT_ZKEY = path.join(BUILD_DIR, 'NoirYieldAudit_final.zkey');
const AUDIT_VKEY_PATH = path.join(BUILD_DIR, 'NoirYieldAudit_vkey.json');

const TREE_DEPTH = 12;

const spendVkey = JSON.parse(await readFile(SPEND_VKEY_PATH, 'utf8'));
const auditVkey = JSON.parse(await readFile(AUDIT_VKEY_PATH, 'utf8'));

function buildMerkleProof(leaf, leafIndex, depth = TREE_DEPTH) {
  const pathElements = [];
  const pathIndices = [];
  let current = leaf;
  let index = leafIndex;

  for (let level = 0; level < depth; level++) {
    const bit = index & 1;
    // Deterministic non-zero sibling per level to exercise both left/right DualMux branches
    const sibling = poseidon2([BigInt(level + 100), BigInt(bit + 1)]);
    pathElements.push(sibling);
    pathIndices.push(bit);
    current = bit === 0 ? poseidon2([current, sibling]) : poseidon2([sibling, current]);
    index >>= 1;
  }

  return {
    root: current,
    pathElements,
    pathIndices,
  };
}

function makePartialSpendFixture(noteNonce = 1n) {
  const domain = 97001337n;
  const spendSecret = 123456789012345678901234567890n;
  const noteSalt = 98765432109876543210987654321n;
  const oldShares = 1_000_000_000_000_000_000n; // 1e18
  const withdrawnShares = 250_000_000_000_000_000n; // 0.25e18
  const changeShares = oldShares - withdrawnShares; // 0.75e18

  const newSpendSecret = 555666777888999000111222333n;
  const newNoteSalt = 444333222111000999888777666n;
  const extDataHash = 0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcn;

  const issuanceId = deriveDepositIssuanceId(noteNonce);
  const oldNote = deriveNoteKeys(spendSecret, noteSalt, oldShares, domain, issuanceId);
  const changeIssuanceId = deriveChangeIssuanceId(oldNote.nullifierHash);
  const newNote = deriveNoteKeys(newSpendSecret, newNoteSalt, changeShares, domain, changeIssuanceId);

  // Sanity-check domain constants parity with @noiryield/zcash-core
  assert.equal(DOMAIN_VK, 7771337n);
  assert.equal(DOMAIN_ISSUANCE_DEPOSIT, 7771338n);
  assert.equal(DOMAIN_ISSUANCE_CHANGE, 7771339n);

  // Use leaf index 0b101101 (45) so both s=0 and s=1 branches execute
  const merkle = buildMerkleProof(oldNote.leaf, 45, TREE_DEPTH);

  const input = {
    stateRoot: merkle.root.toString(),
    nullifierHash: oldNote.nullifierHash.toString(),
    withdrawnShares: withdrawnShares.toString(),
    newCommitment: newNote.leaf.toString(),
    extDataHash: extDataHash.toString(),
    domain: domain.toString(),
    spendSecret: spendSecret.toString(),
    noteSalt: noteSalt.toString(),
    issuanceId: issuanceId.toString(),
    oldShares: oldShares.toString(),
    pathElements: merkle.pathElements.map((x) => x.toString()),
    pathIndices: merkle.pathIndices.map((x) => x.toString()),
    newSpendSecret: newSpendSecret.toString(),
    newNoteSalt: newNoteSalt.toString(),
    changeShares: changeShares.toString(),
  };

  return {
    input,
    oldNote,
    newNote,
    issuanceId,
    changeIssuanceId,
    merkle,
    domain,
    oldShares,
    withdrawnShares,
    changeShares,
    extDataHash,
  };
}

async function assertConstraintFailure(input, wasmPath, zkeyPath, label) {
  await assert.rejects(
    async () => snarkjs.groth16.fullProve(input, wasmPath, zkeyPath),
    (err) => {
      const msg = String(err?.message ?? err);
      assert.match(msg, /Assert Failed|Error in template|constraint|line:/i, `${label}: unexpected error: ${msg}`);
      return true;
    },
    `${label}: expected witness/constraint rejection`,
  );
}

const SPEND_MAX_PROVE_MS = Number(process.env.SPEND_MAX_PROVE_MS ?? 15000);
const AUDIT_MAX_PROVE_MS = Number(process.env.AUDIT_MAX_PROVE_MS ?? 8000);

before(async () => {
  const issuanceId = deriveDepositIssuanceId(99n);
  const auditNote = deriveNoteKeys(1n, 2n, 3n, 97001337n, issuanceId);
  await snarkjs.groth16.fullProve(
    {
      viewingKey: auditNote.viewingKey.toString(),
      depositLeaf: auditNote.leaf.toString(),
      nullifierHash: auditNote.nullifierHash.toString(),
      shares: '3',
      domain: '97001337',
      spendSecret: '1',
      noteSalt: '2',
      issuanceId: issuanceId.toString(),
    },
    AUDIT_WASM,
    AUDIT_ZKEY,
  );
});

after(async () => {
  if (globalThis.curve_bn128) {
    await globalThis.curve_bn128.terminate();
  }
});

describe('NoirYield BN254 Groth16 circuits (V3.1 issuance-bound)', () => {
  it('1. proves and verifies valid partial yield harvest (changeShares > 0)', async () => {
    const { input, oldNote, newNote, merkle, domain, withdrawnShares, extDataHash } = makePartialSpendFixture();
    assert.notEqual(newNote.leaf, 0n);

    const start = performance.now();
    const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, SPEND_WASM, SPEND_ZKEY);
    const elapsedMs = performance.now() - start;

    assert.equal(publicSignals.length, 6);
    assert.deepEqual(publicSignals, [
      merkle.root.toString(),
      oldNote.nullifierHash.toString(),
      withdrawnShares.toString(),
      newNote.leaf.toString(),
      extDataHash.toString(),
      domain.toString(),
    ]);

    const ok = await snarkjs.groth16.verify(spendVkey, publicSignals, proof);
    assert.equal(ok, true, 'Groth16 verification must pass for valid partial harvest');

    const tamperedSignals = [...publicSignals];
    tamperedSignals[4] = (extDataHash + 1n).toString();
    const tamperedOk = await snarkjs.groth16.verify(spendVkey, tamperedSignals, proof);
    assert.equal(tamperedOk, false, 'Tampered extDataHash must fail Groth16 verification');

    console.log(`[bench] NoirYieldSpend partial harvest fullProve: ${elapsedMs.toFixed(1)} ms (VPS ceiling <${SPEND_MAX_PROVE_MS}ms)`);
    assert.ok(elapsedMs < SPEND_MAX_PROVE_MS, `NoirYieldSpend partial harvest took ${elapsedMs.toFixed(1)}ms (>= ${SPEND_MAX_PROVE_MS}ms)`);
  });

  it('2. proves and verifies valid full private exit (changeShares == 0, newCommitment == 0)', async () => {
    const base = makePartialSpendFixture();
    const input = {
      ...base.input,
      withdrawnShares: base.oldShares.toString(),
      changeShares: '0',
      newSpendSecret: '0',
      newNoteSalt: '0',
      newCommitment: '0',
    };

    const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, SPEND_WASM, SPEND_ZKEY);
    assert.deepEqual(publicSignals, [
      base.merkle.root.toString(),
      base.oldNote.nullifierHash.toString(),
      base.oldShares.toString(),
      '0',
      base.extDataHash.toString(),
      base.domain.toString(),
    ]);

    const ok = await snarkjs.groth16.verify(spendVkey, publicSignals, proof);
    assert.equal(ok, true, 'Groth16 verification must pass for valid full private exit');
  });

  it('3. proves and verifies valid NoirYieldAudit selective disclosure', async () => {
    const domain = 97001337n;
    const spendSecret = 31415926535897932384626433n;
    const noteSalt = 27182818284590452353602874n;
    const shares = 500_000_000_000_000_000n;
    const issuanceId = deriveDepositIssuanceId(3n);
    const note = deriveNoteKeys(spendSecret, noteSalt, shares, domain, issuanceId);

    const input = {
      viewingKey: note.viewingKey.toString(),
      depositLeaf: note.leaf.toString(),
      nullifierHash: note.nullifierHash.toString(),
      shares: shares.toString(),
      domain: domain.toString(),
      spendSecret: spendSecret.toString(),
      noteSalt: noteSalt.toString(),
      issuanceId: issuanceId.toString(),
    };

    const start = performance.now();
    const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, AUDIT_WASM, AUDIT_ZKEY);
    const elapsedMs = performance.now() - start;

    assert.equal(publicSignals.length, 5);
    assert.deepEqual(publicSignals, [
      note.viewingKey.toString(),
      note.leaf.toString(),
      note.nullifierHash.toString(),
      shares.toString(),
      domain.toString(),
    ]);

    const ok = await snarkjs.groth16.verify(auditVkey, publicSignals, proof);
    assert.equal(ok, true, 'Groth16 verification must pass for valid NoirYieldAudit proof');

    console.log(`[bench] NoirYieldAudit fullProve: ${elapsedMs.toFixed(1)} ms (VPS ceiling <${AUDIT_MAX_PROVE_MS}ms)`);
    assert.ok(elapsedMs < AUDIT_MAX_PROVE_MS, `NoirYieldAudit took ${elapsedMs.toFixed(1)}ms (>= ${AUDIT_MAX_PROVE_MS}ms)`);
  });

  it('4. rejects share inflation (withdrawnShares + changeShares !== oldShares)', async () => {
    const base = makePartialSpendFixture();
    await assertConstraintFailure(
      { ...base.input, withdrawnShares: (base.withdrawnShares + 1n).toString() },
      SPEND_WASM,
      SPEND_ZKEY,
      'share inflation',
    );
  });

  it('5. rejects 96-bit overflow (withdrawnShares = 2n ** 96n)', async () => {
    const domain = 97001337n;
    const spendSecret = 123456789012345678901234567890n;
    const noteSalt = 98765432109876543210987654321n;
    const overflowShares = 2n ** 96n;
    const issuanceId = deriveDepositIssuanceId(5n);
    const overflowNote = deriveNoteKeys(spendSecret, noteSalt, overflowShares, domain, issuanceId);
    const merkle = buildMerkleProof(overflowNote.leaf, 7, TREE_DEPTH);

    await assertConstraintFailure(
      {
        stateRoot: merkle.root.toString(),
        nullifierHash: overflowNote.nullifierHash.toString(),
        withdrawnShares: overflowShares.toString(),
        newCommitment: '0',
        extDataHash: '12345',
        domain: domain.toString(),
        spendSecret: spendSecret.toString(),
        noteSalt: noteSalt.toString(),
        issuanceId: issuanceId.toString(),
        oldShares: overflowShares.toString(),
        pathElements: merkle.pathElements.map((x) => x.toString()),
        pathIndices: merkle.pathIndices.map((x) => x.toString()),
        newSpendSecret: '0',
        newNoteSalt: '0',
        changeShares: '0',
      },
      SPEND_WASM,
      SPEND_ZKEY,
      '96-bit overflow',
    );
  });

  it('6. rejects newCommitment == 0 when changeShares > 0', async () => {
    const base = makePartialSpendFixture();
    await assertConstraintFailure(
      { ...base.input, newCommitment: '0' },
      SPEND_WASM,
      SPEND_ZKEY,
      'zero newCommitment with positive changeShares',
    );
  });

  it('7. rejects withdrawnShares == 0', async () => {
    const base = makePartialSpendFixture();
    const fullChangeNote = deriveNoteKeys(
      BigInt(base.input.newSpendSecret),
      BigInt(base.input.newNoteSalt),
      base.oldShares,
      base.domain,
      base.changeIssuanceId,
    );
    await assertConstraintFailure(
      {
        ...base.input,
        withdrawnShares: '0',
        changeShares: base.oldShares.toString(),
        newCommitment: fullChangeNote.leaf.toString(),
      },
      SPEND_WASM,
      SPEND_ZKEY,
      'zero withdrawnShares',
    );
  });

  it('8. rejects NoirYieldAudit with wrong spendSecret or mismatched depositLeaf / nullifierHash', async () => {
    const domain = 97001337n;
    const spendSecret = 31415926535897932384626433n;
    const noteSalt = 27182818284590452353602874n;
    const shares = 500_000_000_000_000_000n;
    const issuanceId = deriveDepositIssuanceId(8n);
    const note = deriveNoteKeys(spendSecret, noteSalt, shares, domain, issuanceId);

    const validInput = {
      viewingKey: note.viewingKey.toString(),
      depositLeaf: note.leaf.toString(),
      nullifierHash: note.nullifierHash.toString(),
      shares: shares.toString(),
      domain: domain.toString(),
      spendSecret: spendSecret.toString(),
      noteSalt: noteSalt.toString(),
      issuanceId: issuanceId.toString(),
    };

    await assertConstraintFailure(
      { ...validInput, spendSecret: (spendSecret + 1n).toString() },
      AUDIT_WASM,
      AUDIT_ZKEY,
      'audit wrong spendSecret',
    );
    await assertConstraintFailure(
      { ...validInput, depositLeaf: (note.leaf + 1n).toString() },
      AUDIT_WASM,
      AUDIT_ZKEY,
      'audit mismatched depositLeaf',
    );
    await assertConstraintFailure(
      { ...validInput, nullifierHash: (note.nullifierHash + 1n).toString() },
      AUDIT_WASM,
      AUDIT_ZKEY,
      'audit mismatched nullifierHash',
    );
  });

  it('9. rejects non-boolean pathIndices[0] = 2 even with algebraically forged root (DualMux)', async () => {
    const base = makePartialSpendFixture();
    const s = 2n;
    const in0 = base.oldNote.leaf;
    const in1 = BigInt(base.input.pathElements[0]);
    const forgedOut0 = ((in1 - in0) * s + in0 + BN254_R * 4n) % BN254_R;
    const forgedOut1 = ((in0 - in1) * s + in1 + BN254_R * 4n) % BN254_R;
    let cur = poseidon2([forgedOut0, forgedOut1]);
    for (let lvl = 1; lvl < TREE_DEPTH; lvl++) {
      const sib = BigInt(base.input.pathElements[lvl]);
      const bit = Number(base.input.pathIndices[lvl]);
      cur = bit === 0 ? poseidon2([cur, sib]) : poseidon2([sib, cur]);
    }
    const pathIndices = [...base.input.pathIndices];
    pathIndices[0] = '2';
    await assertConstraintFailure(
      { ...base.input, pathIndices, stateRoot: cur.toString() },
      SPEND_WASM,
      SPEND_ZKEY,
      'non-boolean pathIndices=2',
    );
  });

  it('10. rejects negative field pathIndices[0] = BN254_R - 1 (DualMux)', async () => {
    const base = makePartialSpendFixture();
    const pathIndices = [...base.input.pathIndices];
    pathIndices[0] = (BN254_R - 1n).toString();
    await assertConstraintFailure(
      { ...base.input, pathIndices },
      SPEND_WASM,
      SPEND_ZKEY,
      'negative field pathIndices=r-1',
    );
  });

  it('11. rejects fake stateRoot (root + 1)', async () => {
    const base = makePartialSpendFixture();
    await assertConstraintFailure(
      { ...base.input, stateRoot: ((base.merkle.root + 1n) % BN254_R).toString() },
      SPEND_WASM,
      SPEND_ZKEY,
      'fake stateRoot',
    );
  });

  it('12. rejects tampered pathElements[0]', async () => {
    const base = makePartialSpendFixture();
    const pathElements = [...base.input.pathElements];
    pathElements[0] = ((BigInt(pathElements[0]) + 1n) % BN254_R).toString();
    await assertConstraintFailure(
      { ...base.input, pathElements },
      SPEND_WASM,
      SPEND_ZKEY,
      'tampered pathElements[0]',
    );
  });

  it('13. rejects mismatched nullifierHash and wrong spendSecret', async () => {
    const base = makePartialSpendFixture();
    await assertConstraintFailure(
      { ...base.input, nullifierHash: ((base.oldNote.nullifierHash + 1n) % BN254_R).toString() },
      SPEND_WASM,
      SPEND_ZKEY,
      'mismatched nullifierHash',
    );
    await assertConstraintFailure(
      { ...base.input, spendSecret: (BigInt(base.input.spendSecret) + 1n).toString() },
      SPEND_WASM,
      SPEND_ZKEY,
      'wrong spendSecret',
    );
  });

  it('14. rejects wrong noteSalt', async () => {
    const base = makePartialSpendFixture();
    await assertConstraintFailure(
      { ...base.input, noteSalt: (BigInt(base.input.noteSalt) + 1n).toString() },
      SPEND_WASM,
      SPEND_ZKEY,
      'wrong noteSalt',
    );
  });

  it('15. rejects cross-domain mismatch (domain + 1)', async () => {
    const base = makePartialSpendFixture();
    await assertConstraintFailure(
      { ...base.input, domain: ((base.domain + 1n) % BN254_R).toString() },
      SPEND_WASM,
      SPEND_ZKEY,
      'cross-domain mismatch',
    );
  });

  it('16. rejects oldShares 96-bit overflow (oldShares = 2^96, withdrawn = 2^95, change = 2^95)', async () => {
    const domain = 97001337n;
    const spendSecret = 1616161616161616n;
    const noteSalt = 1717171717171717n;
    const oldShares = 2n ** 96n;
    const half = 2n ** 95n;
    const issuanceId = deriveDepositIssuanceId(16n);
    const oldNote = deriveNoteKeys(spendSecret, noteSalt, oldShares, domain, issuanceId);
    const changeIssuanceId = deriveChangeIssuanceId(oldNote.nullifierHash);
    const newNote = deriveNoteKeys(181818n, 191919n, half, domain, changeIssuanceId);
    const merkle = buildMerkleProof(oldNote.leaf, 3, TREE_DEPTH);
    await assertConstraintFailure(
      {
        stateRoot: merkle.root.toString(),
        nullifierHash: oldNote.nullifierHash.toString(),
        withdrawnShares: half.toString(),
        newCommitment: newNote.leaf.toString(),
        extDataHash: '12345',
        domain: domain.toString(),
        spendSecret: spendSecret.toString(),
        noteSalt: noteSalt.toString(),
        issuanceId: issuanceId.toString(),
        oldShares: oldShares.toString(),
        pathElements: merkle.pathElements.map((x) => x.toString()),
        pathIndices: merkle.pathIndices.map((x) => x.toString()),
        newSpendSecret: '181818',
        newNoteSalt: '191919',
        changeShares: half.toString(),
      },
      SPEND_WASM,
      SPEND_ZKEY,
      'oldShares 96-bit overflow',
    );
  });

  it('17. rejects BN254 modular underflow wrap-around (old=100, withdrawn=200, change=r-100)', async () => {
    const domain = 97001337n;
    const spendSecret = 17000170001n;
    const noteSalt = 17000170002n;
    const oldShares = 100n;
    const withdrawnShares = 200n;
    const wrappedChange = BN254_R - 100n;
    assert.equal((withdrawnShares + wrappedChange) % BN254_R, oldShares);
    const issuanceId = deriveDepositIssuanceId(17n);
    const oldNote = deriveNoteKeys(spendSecret, noteSalt, oldShares, domain, issuanceId);
    const changeIssuanceId = deriveChangeIssuanceId(oldNote.nullifierHash);
    const newNote = deriveNoteKeys(170003n, 170004n, wrappedChange, domain, changeIssuanceId);
    const merkle = buildMerkleProof(oldNote.leaf, 5, TREE_DEPTH);
    await assertConstraintFailure(
      {
        stateRoot: merkle.root.toString(),
        nullifierHash: oldNote.nullifierHash.toString(),
        withdrawnShares: withdrawnShares.toString(),
        newCommitment: newNote.leaf.toString(),
        extDataHash: '999',
        domain: domain.toString(),
        spendSecret: spendSecret.toString(),
        noteSalt: noteSalt.toString(),
        issuanceId: issuanceId.toString(),
        oldShares: oldShares.toString(),
        pathElements: merkle.pathElements.map((x) => x.toString()),
        pathIndices: merkle.pathIndices.map((x) => x.toString()),
        newSpendSecret: '170003',
        newNoteSalt: '170004',
        changeShares: wrappedChange.toString(),
      },
      SPEND_WASM,
      SPEND_ZKEY,
      'modular underflow wrap-around',
    );
  });

  it('18. rejects full exit (changeShares == 0) with non-zero newCommitment', async () => {
    const base = makePartialSpendFixture();
    await assertConstraintFailure(
      {
        ...base.input,
        withdrawnShares: base.oldShares.toString(),
        changeShares: '0',
        newSpendSecret: '0',
        newNoteSalt: '0',
        newCommitment: '1',
      },
      SPEND_WASM,
      SPEND_ZKEY,
      'full exit with non-zero newCommitment',
    );
  });

  it('19. rejects change-note commitment mismatch (wrong newSpendSecret, newNoteSalt, or changeShares)', async () => {
    const base = makePartialSpendFixture();
    await assertConstraintFailure(
      { ...base.input, newSpendSecret: (BigInt(base.input.newSpendSecret) + 1n).toString() },
      SPEND_WASM,
      SPEND_ZKEY,
      'wrong newSpendSecret',
    );
    await assertConstraintFailure(
      { ...base.input, newNoteSalt: (BigInt(base.input.newNoteSalt) + 1n).toString() },
      SPEND_WASM,
      SPEND_ZKEY,
      'wrong newNoteSalt',
    );
    const mismatchedLeaf = deriveNoteKeys(
      BigInt(base.input.newSpendSecret),
      BigInt(base.input.newNoteSalt),
      base.changeShares - 1n,
      base.domain,
      base.changeIssuanceId,
    ).leaf;
    await assertConstraintFailure(
      { ...base.input, newCommitment: mismatchedLeaf.toString() },
      SPEND_WASM,
      SPEND_ZKEY,
      'mismatched changeShares inside commitment',
    );
  });

  it('20. mutating each of the 6 NoirYieldSpend public signals by +1 mod r fails groth16.verify', async () => {
    const { input } = makePartialSpendFixture();
    const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, SPEND_WASM, SPEND_ZKEY);
    assert.equal(publicSignals.length, 6);
    assert.equal(await snarkjs.groth16.verify(spendVkey, publicSignals, proof), true);
    for (let i = 0; i < 6; i++) {
      const mutated = [...publicSignals];
      mutated[i] = ((BigInt(publicSignals[i]) + 1n) % BN254_R).toString();
      assert.equal(
        await snarkjs.groth16.verify(spendVkey, mutated, proof),
        false,
        `Spend public signal index ${i} must be constrained`,
      );
    }
  });

  it('21. rejects NoirYieldAudit with wrong shares, domain, noteSalt, viewingKey, or issuanceId', async () => {
    const domain = 97001337n;
    const spendSecret = 31415926535897932384626433n;
    const noteSalt = 27182818284590452353602874n;
    const shares = 500_000_000_000_000_000n;
    const issuanceId = deriveDepositIssuanceId(21n);
    const note = deriveNoteKeys(spendSecret, noteSalt, shares, domain, issuanceId);
    const valid = {
      viewingKey: note.viewingKey.toString(),
      depositLeaf: note.leaf.toString(),
      nullifierHash: note.nullifierHash.toString(),
      shares: shares.toString(),
      domain: domain.toString(),
      spendSecret: spendSecret.toString(),
      noteSalt: noteSalt.toString(),
      issuanceId: issuanceId.toString(),
    };
    await assertConstraintFailure({ ...valid, shares: (shares + 1n).toString() }, AUDIT_WASM, AUDIT_ZKEY, 'audit wrong shares');
    await assertConstraintFailure({ ...valid, domain: (domain + 1n).toString() }, AUDIT_WASM, AUDIT_ZKEY, 'audit wrong domain');
    await assertConstraintFailure({ ...valid, noteSalt: (noteSalt + 1n).toString() }, AUDIT_WASM, AUDIT_ZKEY, 'audit wrong noteSalt');
    await assertConstraintFailure({ ...valid, viewingKey: (note.viewingKey + 1n).toString() }, AUDIT_WASM, AUDIT_ZKEY, 'audit wrong viewingKey');
    await assertConstraintFailure({ ...valid, issuanceId: (issuanceId + 1n).toString() }, AUDIT_WASM, AUDIT_ZKEY, 'audit wrong issuanceId');
  });

  it('22. mutating each of the 5 NoirYieldAudit public signals by +1 mod r fails groth16.verify', async () => {
    const domain = 97001337n;
    const spendSecret = 31415926535897932384626433n;
    const noteSalt = 27182818284590452353602874n;
    const shares = 500_000_000_000_000_000n;
    const issuanceId = deriveDepositIssuanceId(22n);
    const note = deriveNoteKeys(spendSecret, noteSalt, shares, domain, issuanceId);
    const input = {
      viewingKey: note.viewingKey.toString(),
      depositLeaf: note.leaf.toString(),
      nullifierHash: note.nullifierHash.toString(),
      shares: shares.toString(),
      domain: domain.toString(),
      spendSecret: spendSecret.toString(),
      noteSalt: noteSalt.toString(),
      issuanceId: issuanceId.toString(),
    };
    const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, AUDIT_WASM, AUDIT_ZKEY);
    assert.equal(publicSignals.length, 5);
    assert.equal(await snarkjs.groth16.verify(auditVkey, publicSignals, proof), true);
    for (let i = 0; i < 5; i++) {
      const mutated = [...publicSignals];
      mutated[i] = ((BigInt(publicSignals[i]) + 1n) % BN254_R).toString();
      assert.equal(
        await snarkjs.groth16.verify(auditVkey, mutated, proof),
        false,
        `Audit public signal index ${i} must be constrained`,
      );
    }
  });

  it('23. rejects issuanceId == 0 in both NoirYieldSpend and NoirYieldAudit (HIGH 1)', async () => {
    const base = makePartialSpendFixture(23n);
    await assertConstraintFailure(
      { ...base.input, issuanceId: '0' },
      SPEND_WASM,
      SPEND_ZKEY,
      'spend zero issuanceId',
    );
    await assertConstraintFailure(
      {
        viewingKey: base.oldNote.viewingKey.toString(),
        depositLeaf: base.oldNote.leaf.toString(),
        nullifierHash: base.oldNote.nullifierHash.toString(),
        shares: base.oldShares.toString(),
        domain: base.domain.toString(),
        spendSecret: base.input.spendSecret,
        noteSalt: base.input.noteSalt,
        issuanceId: '0',
      },
      AUDIT_WASM,
      AUDIT_ZKEY,
      'audit zero issuanceId',
    );
  });

  it('24. same (spendSecret, noteSalt, shares, domain) with distinct issuanceIds yield distinct valid proofs and nullifiers (HIGH 1)', async () => {
    const note1 = makePartialSpendFixture(101n);
    const note2 = makePartialSpendFixture(102n);

    assert.equal(note1.oldNote.preCommitment, note2.oldNote.preCommitment);
    assert.notEqual(note1.oldNote.leaf, note2.oldNote.leaf);
    assert.notEqual(note1.oldNote.nullifierHash, note2.oldNote.nullifierHash);
    assert.notEqual(note1.changeIssuanceId, note2.changeIssuanceId);

    const p1 = await snarkjs.groth16.fullProve(note1.input, SPEND_WASM, SPEND_ZKEY);
    const p2 = await snarkjs.groth16.fullProve(note2.input, SPEND_WASM, SPEND_ZKEY);
    assert.equal(await snarkjs.groth16.verify(spendVkey, p1.publicSignals, p1.proof), true);
    assert.equal(await snarkjs.groth16.verify(spendVkey, p2.publicSignals, p2.proof), true);

    // Cross-swapping issuanceId must fail constraints
    await assertConstraintFailure(
      { ...note1.input, issuanceId: note2.issuanceId.toString() },
      SPEND_WASM,
      SPEND_ZKEY,
      'cross-swapped issuanceId',
    );
  });
});
