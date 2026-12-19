import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { poseidon2 } from 'poseidon-lite';
import * as snarkjs from 'snarkjs';
import { deriveNoteKeys, DOMAIN_VK } from '@noiryield/zcash-core';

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

function makePartialSpendFixture() {
  const domain = 97001337n;
  const spendSecret = 123456789012345678901234567890n;
  const noteSalt = 98765432109876543210987654321n;
  const oldShares = 1_000_000_000_000_000_000n; // 1e18
  const withdrawnShares = 250_000_000_000_000_000n; // 0.25e18
  const changeShares = oldShares - withdrawnShares; // 0.75e18

  const newSpendSecret = 555666777888999000111222333n;
  const newNoteSalt = 444333222111000999888777666n;
  const extDataHash = 0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcn;

  const oldNote = deriveNoteKeys(spendSecret, noteSalt, oldShares, domain);
  const newNote = deriveNoteKeys(newSpendSecret, newNoteSalt, changeShares, domain);

  // Sanity-check DOMAIN_VK parity with @noiryield/zcash-core
  assert.equal(DOMAIN_VK, 7771337n);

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
    oldShares: oldShares.toString(),
    pathElements: merkle.pathElements.map((x) => x.toString()),
    pathIndices: merkle.pathIndices.map((x) => x.toString()),
    newSpendSecret: newSpendSecret.toString(),
    newNoteSalt: newNoteSalt.toString(),
    changeShares: changeShares.toString(),
  };

  return { input, oldNote, newNote, merkle, domain, oldShares, withdrawnShares, changeShares, extDataHash };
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

// Note: on this shared 4-vCPU Haswell (no TSX) VPS, warm snarkjs Groth16 proving
// runs ~1.5-2.5s (NoirYieldSpend) and ~0.5-1.1s (NoirYieldAudit) sequentially,
// or ~4-5s / ~2.5s when `pnpm -r test` saturates all 4 vCPUs concurrently.
// Enforce generous non-flaky ceilings by default (override via env for strict bench).
const SPEND_MAX_PROVE_MS = Number(process.env.SPEND_MAX_PROVE_MS ?? 15000);
const AUDIT_MAX_PROVE_MS = Number(process.env.AUDIT_MAX_PROVE_MS ?? 8000);

before(async () => {
  // Pre-warm ffjavascript/wasmcurves BN128 worker pool so cold startup (~1.2s)
  // is not charged to the first benchmarked proof.
  const auditNote = deriveNoteKeys(1n, 2n, 3n, 97001337n);
  await snarkjs.groth16.fullProve(
    {
      viewingKey: auditNote.viewingKey.toString(),
      depositLeaf: auditNote.leaf.toString(),
      nullifierHash: auditNote.nullifierHash.toString(),
      shares: '3',
      domain: '97001337',
      spendSecret: '1',
      noteSalt: '2',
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

describe('NoirYield BN254 Groth16 circuits', () => {
  it('1. proves and verifies valid partial yield harvest (changeShares > 0)', async () => {
    const { input, oldNote, newNote, merkle, domain, withdrawnShares, extDataHash } = makePartialSpendFixture();
    assert.notEqual(newNote.leaf, 0n);

    // Warm up BN254 curve context is excluded only if needed; measure real fullProve wall-clock time
    const start = performance.now();
    const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, SPEND_WASM, SPEND_ZKEY);
    const elapsedMs = performance.now() - start;

    assert.equal(publicSignals.length, 6);
    // Exact public signal order: [stateRoot, nullifierHash, withdrawnShares, newCommitment, extDataHash, domain]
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

    // Ensure extDataHash is actively constrained (tampering public signal fails verification)
    const tamperedSignals = [...publicSignals];
    tamperedSignals[4] = (extDataHash + 1n).toString();
    const tamperedOk = await snarkjs.groth16.verify(spendVkey, tamperedSignals, proof);
    assert.equal(tamperedOk, false, 'Tampered extDataHash must fail Groth16 verification');

    console.log(`[bench] NoirYieldSpend partial harvest fullProve: ${elapsedMs.toFixed(1)} ms (target desktop <2000ms, VPS ceiling <${SPEND_MAX_PROVE_MS}ms)`);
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
    const note = deriveNoteKeys(spendSecret, noteSalt, shares, domain);

    const input = {
      viewingKey: note.viewingKey.toString(),
      depositLeaf: note.leaf.toString(),
      nullifierHash: note.nullifierHash.toString(),
      shares: shares.toString(),
      domain: domain.toString(),
      spendSecret: spendSecret.toString(),
      noteSalt: noteSalt.toString(),
    };

    const start = performance.now();
    const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, AUDIT_WASM, AUDIT_ZKEY);
    const elapsedMs = performance.now() - start;

    assert.equal(publicSignals.length, 5);
    // Exact public signal order: [viewingKey, depositLeaf, nullifierHash, shares, domain]
    assert.deepEqual(publicSignals, [
      note.viewingKey.toString(),
      note.leaf.toString(),
      note.nullifierHash.toString(),
      shares.toString(),
      domain.toString(),
    ]);

    const ok = await snarkjs.groth16.verify(auditVkey, publicSignals, proof);
    assert.equal(ok, true, 'Groth16 verification must pass for valid NoirYieldAudit proof');

    console.log(`[bench] NoirYieldAudit fullProve: ${elapsedMs.toFixed(1)} ms (target desktop <500ms, VPS ceiling <${AUDIT_MAX_PROVE_MS}ms)`);
    assert.ok(elapsedMs < AUDIT_MAX_PROVE_MS, `NoirYieldAudit took ${elapsedMs.toFixed(1)}ms (>= ${AUDIT_MAX_PROVE_MS}ms)`);
  });

  it('4. rejects share inflation (withdrawnShares + changeShares !== oldShares)', async () => {
    const base = makePartialSpendFixture();
    const inflatedWithdrawn = base.withdrawnShares + 1n;
    const input = {
      ...base.input,
      withdrawnShares: inflatedWithdrawn.toString(),
    };

    await assertConstraintFailure(input, SPEND_WASM, SPEND_ZKEY, 'share inflation');
  });

  it('5. rejects 96-bit overflow (withdrawnShares = 2n ** 96n)', async () => {
    const domain = 97001337n;
    const spendSecret = 123456789012345678901234567890n;
    const noteSalt = 98765432109876543210987654321n;
    const overflowShares = 2n ** 96n;

    // Even when the Merkle leaf and sum match 2^96, Num2Bits(96) must reject it
    const overflowNote = deriveNoteKeys(spendSecret, noteSalt, overflowShares, domain);
    const merkle = buildMerkleProof(overflowNote.leaf, 7, TREE_DEPTH);

    const input = {
      stateRoot: merkle.root.toString(),
      nullifierHash: overflowNote.nullifierHash.toString(),
      withdrawnShares: overflowShares.toString(),
      newCommitment: '0',
      extDataHash: '12345',
      domain: domain.toString(),
      spendSecret: spendSecret.toString(),
      noteSalt: noteSalt.toString(),
      oldShares: overflowShares.toString(),
      pathElements: merkle.pathElements.map((x) => x.toString()),
      pathIndices: merkle.pathIndices.map((x) => x.toString()),
      newSpendSecret: '0',
      newNoteSalt: '0',
      changeShares: '0',
    };

    await assertConstraintFailure(input, SPEND_WASM, SPEND_ZKEY, '96-bit overflow');
  });

  it('6. rejects newCommitment == 0 when changeShares > 0', async () => {
    const base = makePartialSpendFixture();
    assert.ok(base.changeShares > 0n);
    const input = {
      ...base.input,
      newCommitment: '0',
    };

    await assertConstraintFailure(input, SPEND_WASM, SPEND_ZKEY, 'zero newCommitment with positive changeShares');
  });

  it('7. rejects withdrawnShares == 0', async () => {
    const base = makePartialSpendFixture();
    const fullChangeNote = deriveNoteKeys(
      BigInt(base.input.newSpendSecret),
      BigInt(base.input.newNoteSalt),
      base.oldShares,
      base.domain,
    );
    const input = {
      ...base.input,
      withdrawnShares: '0',
      changeShares: base.oldShares.toString(),
      newCommitment: fullChangeNote.leaf.toString(),
    };

    await assertConstraintFailure(input, SPEND_WASM, SPEND_ZKEY, 'zero withdrawnShares');
  });

  it('8. rejects NoirYieldAudit with wrong spendSecret or mismatched depositLeaf / nullifierHash', async () => {
    const domain = 97001337n;
    const spendSecret = 31415926535897932384626433n;
    const noteSalt = 27182818284590452353602874n;
    const shares = 500_000_000_000_000_000n;
    const note = deriveNoteKeys(spendSecret, noteSalt, shares, domain);

    const validInput = {
      viewingKey: note.viewingKey.toString(),
      depositLeaf: note.leaf.toString(),
      nullifierHash: note.nullifierHash.toString(),
      shares: shares.toString(),
      domain: domain.toString(),
      spendSecret: spendSecret.toString(),
      noteSalt: noteSalt.toString(),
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
});
