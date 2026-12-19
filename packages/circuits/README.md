# `@noiryield/circuits`

Dual BN254 Groth16 circuits powering **NoirYield**'s Zcash-style 2-key hierarchy (`viewingKey` read-only disclosure vs `spendSecret` spend authority), compiled with **Circom v2.2.2 (`--O2`)** and **snarkjs v0.7.6**.

## Key Hierarchy (Shared with `@noiryield/zcash-core`)

- `DOMAIN_VK = 7771337`
- `viewingKey = Poseidon(2)(spendSecret, DOMAIN_VK)`
- `preCommitment = Poseidon(2)(viewingKey, noteSalt)`
- `leaf = Poseidon(3)(preCommitment, shares, domain)`
- `nullifierHash = Poseidon(2)(spendSecret, noteSalt)`

## Circuits & Exact Constraint Counts (`circom 2.2.2 --O2`)

| Circuit | Non-linear Constraints | Linear Constraints | Wires | Public Inputs | Private Inputs | Solidity Verifier |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| `NoirYieldSpend(12)` | **4,925** | 0 | 4,943 | 6 | 30 | `build/NoirYieldSpendVerifier.sol` (`contract NoirYieldSpendVerifier`, `pragma solidity ^0.8.24;`) |
| `NoirYieldAudit()` | **978** | 0 | 983 | 5 | 2 | `build/NoirYieldAuditVerifier.sol` (`contract NoirYieldAuditVerifier`, `pragma solidity ^0.8.24;`) |

> Note: Both circuits use `--O2` full linear simplification, which eliminates all redundant linear constraints while preserving every R1CS constraint (including the quadratic `extDataHashSq <== extDataHash * extDataHash` binding and 96-bit `Num2Bits(96)` range checks on `oldShares`, `withdrawnShares`, and `changeShares`).

## Pinned Public Signal Orders

### `NoirYieldSpend(12)` (`_pubSignals` length 6)
`[stateRoot, nullifierHash, withdrawnShares, newCommitment, extDataHash, domain]`

### `NoirYieldAudit()` (`_pubSignals` length 5)
`[viewingKey, depositLeaf, nullifierHash, shares, domain]`

## Trusted Setup Provenance

### Phase 1 (Powers of Tau)
- Source: Ethereum Foundation **PSE Perpetual Powers of Tau** (`pot28_0080`, power `14`, supports up to 16,384 constraints)
- File: `ptau/ppot_0080_14.ptau` (18,967,698 bytes, gitignored)
- URL: `https://pse-trusted-setup-ppot.s3.eu-central-1.amazonaws.com/pot28_0080/ppot_0080_14.ptau`

### Phase 2 (Circuit-Specific Groth16 Setup)
- Executed via `scripts/build-circuits.sh` using `snarkjs groth16 setup`, one random 32-byte `crypto.randomBytes(32)` contribution (`"NoirYield-BNB Hackathon Phase2 Contributor 1"`), and a deterministic final public beacon:
  - Beacon seed string: `NoirYield-BNB-2026-12-18-Phase2-Final-Beacon`
  - Beacon SHA-256 hex: `665fdfef85756ba269e5ad722de656bd3241dd2fabe3c45047638f58575d4841`
  - Beacon exponent: `10` ($2^{10}$ iterations)
  - Both final zkeys verified against R1CS and `ppot_0080_14.ptau` (`snarkjs zkey verify` → `ZKey Ok!`).
- **Hackathon disclaimer:** This is a single-contributor Phase 2 ceremony for testnet/hackathon verification. Production mainnet deployment should run a multi-party Phase 2 ceremony with independent contributors.

### Tracked vs Ignored Build Artifacts
- **Tracked in git:**
  - `build/NoirYieldSpend_js/NoirYieldSpend.wasm` (2.1M) + JS witness helpers
  - `build/NoirYieldSpend_final.zkey` (2.9M)
  - `build/NoirYieldSpend_vkey.json` (3.8K)
  - `build/NoirYieldSpendVerifier.sol` (8.8K)
  - `build/NoirYieldAudit_js/NoirYieldAudit.wasm` (2.1M) + JS witness helpers
  - `build/NoirYieldAudit_final.zkey` (551K)
  - `build/NoirYieldAudit_vkey.json` (3.6K)
  - `build/NoirYieldAuditVerifier.sol` (8.5K)
- **Gitignored:** `.bin/`, `ptau/`, `build/*.r1cs`, `build/*.sym`, `build/*_0000.zkey`, `build/*_0001.zkey`.

## Circuit Hashes & Contribution Hashes

- **`NoirYieldSpend`**
  - Circuit hash: `65244b8c 5a599a2f fde11471 e98dc428 a53be05e 0c99709f e20df66f 49bae319 e84959a4 8448d5cb 6665c65b 1af7acf9 56b0b47d f410d4c1 4250ad84 4f668f47`
  - Contribution #1 hash: `1a6fef69 c3b8dff6 3c624f2d fabafd18 d6ec0244 57e677ee db938372 92a1fb55 4eb96287 2e1454d6 643bde4b e8f41949 f1a44bad b7b7e0e2 9a678261 1dbcb7e5`
  - Contribution #2 (Final Beacon) hash: `fc997ced cd05d2f8 a82dbec8 cd7b1f34 9bf7ff09 f0fc3d6a e473d192 c0da3f84 bdfdde7d caf8c832 f256b21f a4c1d760 82455119 ed5a59cc 2fa197f5 2c070e7d`
- **`NoirYieldAudit`**
  - Circuit hash: `08fa0ab5 c5fa349d 360f7a50 dce15c0f 82aa26c8 c53c7d7e cbc64236 183d14eb 38e1466c 7395f88d 74f00f50 a0107c77 315671bb c5eb51d7 1e2c3724 7d740503`
  - Contribution #1 hash: `5a28a3de 594a89d8 9337caea 7fce776e 04a52b0e 343c1359 3db2032e f171853a 37776290 689693ef 4b5b7165 6faf461d 56125d5b fb458ae6 3b095c21 33234e20`
  - Contribution #2 (Final Beacon) hash: `16f64fad 88bdd9df a99a0c14 83a896e3 43890aef 96e2c995 3b07cf79 0f77a09c 86bba9fb 1cb0296f e233445a 3f00d96d 833b4250 9633cba0 25163791 7f5cb207`

## Commands

```bash
# Recompile circuits, run Phase 2 setup, verify zkeys, and export Solidity verifiers
pnpm --filter @noiryield/circuits build

# Run all 8 Groth16 proving, verification, and negative constraint tests
pnpm --filter @noiryield/circuits test
```
