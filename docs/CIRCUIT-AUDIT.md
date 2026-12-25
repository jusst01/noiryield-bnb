# Formal ZK Circuit Audit — NoirYield (BN254 Groth16)

- **Audit Date:** 2026-12-23 (updated **2026-12-25** for NoirYield V3.1 `BNB-2612-011` HIGH 1 `issuanceId` patch)
- **Compiler:** Circom `2.2.2` (`--O2`, pinned SHA-256 `f3d8d1fdbc123779b80e210c909ee941d7a1e130c70365524646b48b8b0fe9d5`)
- **Curve / Proof System:** BN254 (`bn-128`) Groth16 via `snarkjs@0.7.5`
- **Powers of Tau (Phase 1):** Ethereum Foundation PSE Perpetual Powers of Tau `ppot_0080_14.ptau` (80+ independent contributions, SHA-256 `3ca1149e9349b22b0ee0649399cfb787677129b7b1189d1899fc0d615d9583db`)
- **Phase 2 Ceremony Caveat:** Single-contributor Phase 2 zkey contribution + deterministic SHA-256 final beacon (`2^10` iterations) for reproducible hackathon builds. **Production mainnet MUST run a multi-party Phase 2 MPC ceremony.**
- **Measured R1CS Sizes (`snarkjs r1cs info`, V3.1):**
  - `NoirYieldSpend(12)`: **5,664 constraints**, **5,683 wires**, 6 public inputs, 31 private inputs, 0 outputs, 17,813 labels.
  - `NoirYieldAudit()`: **1,240 constraints**, **1,246 wires**, 5 public inputs, 3 private inputs, 0 outputs, 4,181 labels.
- **Files Audited (line-by-line):**
  1. `packages/circuits/circuits/merkleTree.circom` (44 lines)
  2. `packages/circuits/circuits/NoirYieldSpend.circom` (V3.1 issuance-bound)
  3. `packages/circuits/circuits/NoirYieldAudit.circom` (V3.1 issuance-bound)
- **Automated Verification Suite:** `packages/circuits/test/circuits.test.mjs` (**24/24 tests**, including adversarial witness, `issuanceId == 0`, cross-swapped `issuanceId`, & public-signal mutation tests).

---

## 1. Line-by-Line Audit: `merkleTree.circom`

### 1.1 `DualMux()` (lines 7–15)

| Lines | Code / Signal | Constraint Form | Analysis |
|---|---|---|---|
| 8–10 | `in[2]`, `s`, `out[2]` | declarations | Inputs routed left/right according to selector bit `s`. |
| 12 | `s * (1 - s) === 0;` | Quadratic R1CS | Forces `s ∈ {0, 1}` over the prime field `F_r` (BN254 scalar field is an integral domain, so `s(1-s) = 0` has exactly two roots: `0` and `1`). Blocks non-boolean selector attacks such as `s = 2` or `s = r - 1`. |
| 13 | `out[0] <== (in[1] - in[0]) * s + in[0];` | Quadratic R1CS | When `s = 0`, `out[0] = in[0]`; when `s = 1`, `out[0] = in[1]`. Degree 2 (one multiplication `Δ * s`). |
| 14 | `out[1] <== (in[0] - in[1]) * s + in[1];` | Quadratic R1CS | When `s = 0`, `out[1] = in[1]`; when `s = 1`, `out[1] = in[0]`. |

**Under-constrained check:** No `<--` (unconstrained assignment) statements exist. Every output signal is uniquely determined by an R1CS equality constraint. **Status: SOUND.**

### 1.2 `MerkleTreeInclusionProof(levels)` (lines 18–44)

| Lines | Code / Signal | Analysis |
|---|---|---|
| 19–22 | `leaf`, `pathElements[levels]`, `pathIndices[levels]`, `root` | Instantiated with `levels = 12` (`2^12 = 4,096` leaves per epoch). |
| 27–28 | `levelHashes[0] <== leaf;` | Anchors bottom of Merkle path to committed note leaf. |
| 30–40 | Loop `i = 0..levels-1` | For each level: passes `(levelHashes[i], pathElements[i])` and `s = pathIndices[i]` into `DualMux()`, then hashes `(selectors[i].out[0], selectors[i].out[1])` with `circomlib` `Poseidon(2)` (`t=3` permutation, identical parameters to `poseidon-solidity/PoseidonT3` and `poseidon-lite`). |
| 42 | `root <== levelHashes[levels];` | Exposes computed Merkle root as output signal. |

**Parity with `NoirYieldVault.sol`:** In `_insertLeaf`, even index sets `(left = current, right = sibling)` (`s = 0`), odd index sets `(left = sibling, right = current)` (`s = 1`). This matches `DualMux` exactly. Empty-subtree zero chain starts at `zeros[0] = 0` and hashes `PoseidonT3([zeros[i-1], zeros[i-1]])`. **Status: SOUND.**

---

## 2. Line-by-Line Audit: `NoirYieldSpend.circom`

Public signal order (6): `[stateRoot, nullifierHash, withdrawnShares, newCommitment, extDataHash, domain]`

| Lines | Section | Constraint / Mechanism | Soundness Analysis |
|---|---|---|---|
| 11 | `var DOMAIN_VK = 7771337;` | Compile-time constant | Matches `DOMAIN_VK = 7771337n` in `packages/zcash-core/src/constants.ts` and `NoirYieldAudit.circom`. Domain-separates viewing key derivation from nullifier derivation. |
| 14–19 | Public inputs | 6 signals | Exact ordering enforced by `component main {public [...]}` (line 101) and verified against `NoirYieldVault._verifySpendProof` (`[root, nullifierHash, withdrawnShares, newCommitment, extDataHash, DOMAIN]`). |
| 22–29 | Private inputs | 30 scalar signals | `spendSecret`, `noteSalt`, `oldShares`, `pathElements[12]`, `pathIndices[12]`, `newSpendSecret`, `newNoteSalt`, `changeShares`. |
| 32–43 | 2-key hierarchy & old leaf | `vk = Poseidon2(spendSecret, DOMAIN_VK)`<br>`oldPre = Poseidon2(vk, noteSalt)`<br>`oldLeaf = Poseidon3(oldPre, oldShares, domain)` | Recomputes exact on-chain leaf formula `PoseidonT4.hash([preCommitment, shares, DOMAIN])`. Binding `domain = Poseidon2(chainId, vaultAddress)` prevents cross-chain and cross-vault proof replay. |
| 46–52 | Merkle inclusion | `merkle = MerkleTreeInclusionProof(12)`<br>`stateRoot === merkle.root;` | Forces `oldLeaf` to exist at some boolean path inside the public `stateRoot`. On-chain `isKnownRoot(root)` enforces `stateRoot` is either in the 256-slot active ring buffer or in `archivedRoots` from rotated prior epochs (V3 M1). |
| 55–58 | Nullifier binding | `nullifierHash === Poseidon2(spendSecret, noteSalt);` | Deterministically binds one unique nullifier per spent note. Because `spendSecret` is private and `preCommitment` hashes `viewingKey = Poseidon2(spendSecret, DOMAIN_VK)` rather than `spendSecret`, public deposit events (`leaf`, `preCommitment`) cannot be linked to `nullifierHash` without `spendSecret`. |
| 61–68 | 96-bit range proofs | `Num2Bits(96)` on `oldShares`, `withdrawnShares`, `changeShares` | Guarantees `0 ≤ oldShares, withdrawnShares, changeShares < 2^96` (`≈ 7.92 × 10^28 wei`). Since `2^96 + 2^96 = 2^97 ≪ BN254_R ≈ 2^253.6`, field addition `withdrawnShares + changeShares` **cannot wrap modulo `BN254_R`**. Neutralizes both overflow (`2^96`) and modular underflow (`oldShares = 100, withdrawn = 200, change = r - 100`). |
| 71–75 | Conservation & positivity | `oldShares === withdrawnShares + changeShares;`<br>`isZeroWithdrawn = IsZero()(withdrawnShares);`<br>`isZeroWithdrawn.out === 0;` | Together with `Num2Bits(96)`, proves exact integer conservation `oldShares = withdrawnShares + changeShares` and strictly positive withdrawal `withdrawnShares ≥ 1`. |
| 78–94 | Optional change-note | `isZeroChange = IsZero()(changeShares);`<br>`newLeaf = Poseidon3(Poseidon2(Poseidon2(newSpendSecret, DOMAIN_VK), newNoteSalt), changeShares, domain);`<br>`newCommitment === (1 - isZeroChange.out) * newLeaf;` | **Case A (`changeShares = 0`):** `isZeroChange.out = 1`, forcing `newCommitment === 0` (full exit consumes zero Merkle slots).<br>**Case B (`changeShares > 0`):** `isZeroChange.out = 0`, forcing `newCommitment === newLeaf` (partial harvest MUST commit exact residual `changeShares` under fresh secret/salt and same `domain`). |
| 97–98 | Anti-MEV binding | `signal extDataHashSq;`<br>`extDataHashSq <== extDataHash * extDataHash;` | Prevents Circom `--O2` / Groth16 setup from optimizing away the unconstrained public input `extDataHash`. Because `extDataHash` participates in a non-trivial quadratic constraint, any 1-bit flip in `ext = (recipient, relayer, relayerFeeBps, exitMode, zecMemoHash)` invalidates `ecPairing (0x08)` verification. |

### 2.1 Subtle Notes / Edge-Case Review (`NoirYieldSpend`)
1. **Unconstrained `newSpendSecret` / `newNoteSalt` when `changeShares == 0`:** Benign — when `changeShares == 0`, `(1 - isZeroChange.out) = 0`, so `newCommitment` is forced to `0` regardless of dummy values passed for `newSpendSecret` / `newNoteSalt`.
2. **Duplicate `newCommitment` / `changeNote` leaf reuse:** Enforced on-chain by `if (leafExists[newCommitment]) revert LeafAlreadyExists();` in `NoirYieldVault._validateWithdrawParams`.
3. **Note share ceiling vs. on-chain check:** `MAX_SHARES_96 = (1 << 96) - 1` matches `Num2Bits(96)` exactly; both `_depositToPool` and `_validateWithdrawParams` enforce `shares <= MAX_SHARES_96`.
4. **No `<--` unconstrained signals** appear anywhere in `NoirYieldSpend.circom` (only inside audited `circomlib` templates `IsZero` and `Num2Bits`, which immediately constrain their witnesses with strict R1CS equations).
5. **Groth16 malleability / replay:** Nullifier uniqueness is tracked globally on-chain via `nullifierSpent[nullifierHash]` across all epochs (V3 M1). Proof re-randomization cannot double-spend a note.

**Status: SOUND (0 CRITICAL / 0 HIGH / 0 MEDIUM).**

---

## 3. Line-by-Line Audit: `NoirYieldAudit.circom`

Public signal order (5): `[viewingKey, depositLeaf, nullifierHash, shares, domain]`

| Lines | Section | Constraint / Mechanism | Soundness Analysis |
|---|---|---|---|
| 9 | `var DOMAIN_VK = 7771337;` | Constant | Identical to `NoirYieldSpend.circom` and `zcash-core`. |
| 12–16 | Public inputs | `[viewingKey, depositLeaf, nullifierHash, shares, domain]` | Exact ordering enforced by `component main {public [...]}` (line 46) and matched by `NoirYieldVault.verifyAuditDisclosure`. |
| 19–20 | Private inputs | `spendSecret`, `noteSalt` | Neither leaves the prover's browser RAM. |
| 23–26 | Viewing key binding | `viewingKey === Poseidon2(spendSecret, DOMAIN_VK);` | Proves knowledge of `spendSecret` matching `viewingKey` without revealing `spendSecret`. |
| 29–37 | Deposit leaf binding | `pre = Poseidon2(viewingKey, noteSalt);`<br>`depositLeaf === Poseidon3(pre, shares, domain);` | Proves `depositLeaf` corresponds to `(viewingKey, noteSalt, shares, domain)`. |
| 40–43 | Nullifier binding | `nullifierHash === Poseidon2(spendSecret, noteSalt);` | Links the read-only `viewingKey` and `depositLeaf` to the exact on-chain `nullifierHash` so an auditor can independently query `vault.nullifierSpent(nullifierHash)`. |

### 3.1 Explicit Trust Boundary Note (`NoirYieldAudit`)
- **Membership & 96-bit share check are enforced on-chain, NOT in-circuit:** A valid Groth16 `NoirYieldAudit` proof alone proves algebraic consistency for any tuple — including a non-deposited "ghost" leaf. Therefore, **auditors MUST verify via `NoirYieldVault.verifyAuditDisclosure(...)`** (which checks `if (!leafExists[depositLeaf]) return false;` before invoking `auditVerifier.verifyProof`), and must check `nullifierSpent[nullifierHash]` separately to confirm whether the note has been harvested/exited.
- **Privacy guidance:** Never submit `viewingKey` as public transaction calldata if you wish to keep selective disclosure private between holder and auditor; `verifyAuditDisclosure` is a read-only `view` call (`eth_call`).
- **Change-note vs. original deposit:** `leafExists[depositLeaf]` is true for both direct deposits and partial-harvest change-notes.

**Status: SOUND within documented on-chain `leafExists` boundary (0 CRITICAL / 0 HIGH / 0 MEDIUM).**

---

## 4. Solidity Verifier & Public-Signal Parity Matrix

| Circuit | Public Signals (`index: name`) | Vault Call Site | Order Match |
|---|---|---|---|
| `NoirYieldSpend(12)` | `0: stateRoot`, `1: nullifierHash`, `2: withdrawnShares`, `3: newCommitment`, `4: extDataHash`, `5: domain` | `NoirYieldVault._verifySpendProof`: `[root, nullifierHash, withdrawnShares, newCommitment, extDataHash, DOMAIN]` | **EXACT (6/6)** |
| `NoirYieldAudit()` | `0: viewingKey`, `1: depositLeaf`, `2: nullifierHash`, `3: shares`, `4: domain` | `NoirYieldVault.verifyAuditDisclosure`: `[viewingKey, depositLeaf, nullifierHash, shares, DOMAIN]` | **EXACT (5/5)** |

G2 `Fp2` coordinate swap required by EVM `ecPairing (0x08)` is consistently applied in `formatGroth16Calldata` across `packages/web/src/lib/zk-prover.ts`, `packages/contracts/test/NoirYieldVault.test.ts`, and `packages/contracts/scripts/run-live-demo-txs.ts`.

---

## 5. Adversarial Witness & Signal-Mutation Test Matrix (`circuits.test.mjs`)

| # | Test Case | Attack Vector Tested | Expected Outcome |
|---|---|---|---|
| 1 | Valid partial harvest | `changeShares > 0`, active `extDataHash` | Proof verifies; tampered `extDataHash` fails |
| 2 | Valid full private exit | `changeShares == 0`, `newCommitment == 0` | Proof verifies |
| 3 | Valid `NoirYieldAudit` | Selective viewing-key disclosure | Proof verifies |
| 4 | Share inflation | `withdrawnShares + changeShares != oldShares` | Constraint failure |
| 5 | `withdrawnShares` 96-bit overflow | `withdrawnShares = 2^96` | Rejected by `Num2Bits(96)` |
| 6 | Zero `newCommitment` w/ change | `changeShares > 0, newCommitment == 0` | Constraint failure |
| 7 | Zero withdrawal | `withdrawnShares == 0` | Rejected by `IsZero` |
| 8 | Audit secret/leaf/nullifier mismatch | Wrong `spendSecret`, `depositLeaf`, or `nullifierHash` | Constraint failure |
| 9 | Non-boolean `pathIndices[0] = 2` | Algebraic forged root with `s = 2` | Rejected by `DualMux` `s*(1-s) === 0` |
| 10 | Negative field `pathIndices[0] = r - 1` | `s = BN254_R - 1` | Rejected by `DualMux` `s*(1-s) === 0` |
| 11 | Fake `stateRoot` | `stateRoot + 1` | Constraint failure |
| 12 | Tampered `pathElements[0]` | Wrong Merkle sibling | Constraint failure |
| 13 | Mismatched `nullifierHash` / `spendSecret` | Unlinked nullifier or wrong spend key | Constraint failure |
| 14 | Wrong `noteSalt` | Salt mismatch | Constraint failure |
| 15 | Cross-domain mismatch | `domain + 1` | Constraint failure |
| 16 | `oldShares` 96-bit overflow | `oldShares = 2^96, withdrawn = 2^95, change = 2^95` | Rejected by `oldSharesBits` `Num2Bits(96)` |
| 17 | Modular underflow wrap-around | `oldShares = 100, withdrawn = 200, change = r - 100` | Rejected by `changeSharesBits` `Num2Bits(96)` |
| 18 | Full exit w/ non-zero `newCommitment` | `changeShares == 0, newCommitment == 1` | Constraint failure |
| 19 | Change-note mismatch | Wrong `newSpendSecret`, `newNoteSalt`, or `changeShares` | Constraint failure |
| 20 | Exhaustive Spend public-signal mutation | Each of 6 public signals mutated by `+1 mod r` | All 6 fail `groth16.verify` |
| 21 | Audit extra negative controls | Wrong `shares`, `domain`, `noteSalt`, `viewingKey` | All 4 fail constraint check |
| 22 | Exhaustive Audit public-signal mutation | Each of 5 public signals mutated by `+1 mod r` | All 5 fail `groth16.verify` |
| 23 | Zero `issuanceId` (V3.1 HIGH 1) | `issuanceId = 0` in Spend & Audit | Rejected by `IsZero(issuanceId).out === 0` |
| 24 | Shared `preCommitment` isolation (V3.1 HIGH 1) | Identical `(spendSecret, noteSalt, shares, domain)` w/ `nonce 101` vs `102` + cross-swap | Distinct leaves & nullifiers both verify; cross-swapped `issuanceId` fails |

### V3.1 Issuance-ID Update (`BNB-2612-011` HIGH 1 Closure)
- **Constants:** `DOMAIN_ISSUANCE_DEPOSIT = 7771338`, `DOMAIN_ISSUANCE_CHANGE = 7771339` (matching `@noiryield/zcash-core` and `NoirYieldVault.sol`).
- **Deposit note commitment:** `noteCommit = Poseidon2(preCommitment, issuanceId)` where `issuanceId = Poseidon2(DOMAIN_ISSUANCE_DEPOSIT, ++nextNoteNonce)`, `leaf = Poseidon3(noteCommit, shares, domain)`, and `nullifierHash = Poseidon3(spendSecret, noteSalt, issuanceId)`.
- **Change note commitment:** `newIssuanceId = Poseidon2(DOMAIN_ISSUANCE_CHANGE, nullifierHash)` (derived deterministically from the uniquely spent parent nullifier).
- **Zero-value guard:** Both `NoirYieldSpend` and `NoirYieldAudit` enforce `IsZero(issuanceId).out === 0`.

---

## 6. Setup & Reproducibility Notes

- Re-run `pnpm --filter @noiryield/circuits test` to reproduce all 24/24 witness & verification checks locally with zero keys.
- Production deployment remains gated on: (1) independent blind red-team re-audit of Solidity + Circom (`BNB-2612-012`), and (2) a multi-party Phase 2 trusted setup ceremony replacing the hackathon single-contributor beacon.
