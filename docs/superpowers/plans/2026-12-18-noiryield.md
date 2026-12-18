# NoirYield Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` (recommended) or `superpowers:executing-plans` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and verify **NoirYield** — a live BSC Testnet Shielded ZEC → Private Venus `vBNB` Yield Vault with dual in-browser BN254 Groth16 WASM circuits (`NoirYieldSpend` UTXO partial harvest + `NoirYieldAudit` cryptographic viewing-key disclosure), dual official Noir SDKs, live 1Click ZEC↔BNB quotes, and Sourcify exact-match contracts.

**Architecture:** Isolated pnpm monorepo at `/home/antigravity-orch/projects/noiryield-bnb` comprising 4 packages (`zcash-core`, `circuits`, `contracts`, `web`) plus a zero-key independent verification CLI (`scripts/verify-live-bsc.mjs`). Zcash-style 2-key hierarchy (`viewingKey = Poseidon2(spendSecret, 7771337)`, `preCommitment = Poseidon2(viewingKey, noteSalt)`, `nullifierHash = Poseidon2(spendSecret, noteSalt)`) binds browser-RAM private notes to on-chain Poseidon Depth-12 Merkle leaves backed by live Venus Protocol `vBNB` on BSC Testnet (Chain ID 97).

**Tech Stack:** TypeScript, Node 22.14, pnpm 10.34, Vitest, Circom 2.2.2 (`circomlib`, PSE `ppot_0080_14.ptau`), `snarkjs`, `poseidon-lite`, Solidity 0.8.24, Hardhat 2, `ethers v6`, `viem`, Next.js 15 App Router (Vercel Node.js runtime), Tailwind CSS, `@rhea-finance/zcash-wallet-adapter@0.2.12`, `@noir-wallet/sdk@2.1.0`.

**Spec:** [noiryield-design.md](file:///home/antigravity-orch/.gemini/antigravity/brain/ea178d4a-4d24-45c4-af9d-1988ceef00e5/noiryield-design.md)

## Global Constraints
- Workspace path: `/home/antigravity-orch/projects/noiryield-bnb` (do NOT touch `agent-blackboard` product files, `antigravity-orch.service`, `ARTEX`, `bandar`, or `omnibook`).
- Network targets: BSC Testnet Chain ID `97`, live Venus `vBNB` at `0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c`; zero BSC Mainnet or Zcash Mainnet spends.
- Cryptographic constants pinned across all packages: `BN254_R = 21888242871839275222246405745257275088548364400416034343698204186575808495617`, `DOMAIN_VK = 7771337`, `TREE_DEPTH = 12`, `ROOT_HISTORY_SIZE = 256`, `VIRTUAL_SHARES = 1000`, `VIRTUAL_ASSETS = 1`, `MIN_DEPOSIT = 0.0005 ether`, `MAX_RELAYER_FEE_BPS = 500`, `MAX_SHARES_96 = (1 << 96) - 1`.
- Official SDK versions pinned: `@rhea-finance/zcash-wallet-adapter@0.2.12` (`fundingSource: 'shielded'`, `signingMode: 'derived'`, default `network: 'mainnet'`) and `@noir-wallet/sdk@2.1.0` (`chains/zcash` + `chains/evm`).
- Zero private secrets (`spendSecret`, `noteSalt`, Merkle paths) may ever be transmitted to any server route.
- Zero external publishing (public GitHub push, Vercel production deploy, X post, HackQuest submit) or paid credit spend without Jallu's explicit ACC.

## Review Focus
1. **Venus `vBNB` integer-rounding dust on full vault redemption:** When the final holder redeems 100% of `totalShares`, `vBNB.redeemUnderlying(assetsOut)` may fail or short-deliver by 1–10 wei due to Venus exchange-rate truncation; `VenusVBNBAdapter.withdraw` must fall back cleanly to `vBNB.redeem(vBalance)` and cap payout to actual received wei (pinned in Task 3).
2. **Non-canonical BN254 field elements (`0` or `>= BN254_R`):** Malformed ZIP-302 memos or direct contract calls with `preCommitment == 0` or `>= BN254_R` must reject before hashing/insertion (pinned in Tasks 1 & 3).
3. **Invalid Zcash ZIP-321 inputs (transparent address + memo, >8-decimal ZEC amounts, negative/zero/over-21M ZEC, >512B UTF-8 memo):** Must reject deterministically so real Zcash wallets never receive un-scannable QR codes (pinned in Task 1).
4. **Concurrent `/api/judge-relay` requests causing EVM `nonce too low` or sponsor drain:** Simultaneous judge clicks must serialize through a promise queue with pending-nonce retry and strict per-TX / daily tBNB caps (pinned in Task 5).
5. **Evicted Merkle roots (>256 deposits) & browser note recovery:** Contract must reject roots evicted past `ROOT_HISTORY_SIZE = 256`, and frontend must export/import JSON note backups + resync Merkle leaves from BSC event logs cleanly (pinned in Tasks 3 & 6).

---

### Task 1: Monorepo Bootstrap & `packages/zcash-core`

**Files:**
- Create: `/home/antigravity-orch/projects/noiryield-bnb/package.json`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/pnpm-workspace.yaml`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/tsconfig.base.json`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/.gitignore`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/zcash-core/package.json`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/zcash-core/src/constants.ts`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/zcash-core/src/zip321.ts`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/zcash-core/src/p2sh.ts`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/zcash-core/src/audit.ts`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/zcash-core/src/oneclick.ts`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/zcash-core/src/index.ts`
- Test: `/home/antigravity-orch/projects/noiryield-bnb/packages/zcash-core/test/zcash-core.test.ts`

**Interfaces:**
- Consumes: `@noir-wallet/sdk@2.1.0` (`verifyMessageSignature`), `poseidon-lite`, `qrcode`, `@noble/hashes` (sha256, ripemd160).
- Produces (`@noiryield/zcash-core`):
  - `BN254_R: bigint`, `DOMAIN_VK: bigint` (`7771337n`), `MAX_ZIP302_MEMO_BYTES = 512`
  - `deriveNoteKeys(spendSecret: bigint, noteSalt: bigint, shares: bigint, domain: bigint): { viewingKey: bigint; preCommitment: bigint; leaf: bigint; nullifierHash: bigint }`
  - `encodeZip302Memo(payload: NyLockMemo): { utf8Bytes: number; base64url: string }` (validates `<= 512` bytes & `0n < preCommitment < BN254_R`)
  - `buildZip321Uri(input: { address: string; amountZec: string; memo?: string }): string` (throws `TransparentMemoNotAllowedError` if `memo` set on `t1`/`t3`/`tm`/`t2`; throws `InvalidZecAmountError` if invalid decimal / `> 8` decimals / `<= 0` / `> 21_000_000`)
  - `buildMultiOutputZip321Uri(input: { p2shAddress: string; amountZec: string; shieldedMemoAddress: string; memo: string }): string`
  - `compileZcashHtlcP2sh(input: { hashlockHex: string; makerPkhHex: string; refundPkhHex: string; locktimeUnix: number; bscTimelockUnix: number; network: 'mainnet' | 'testnet' }): { redeemScriptHex: string; scriptHashHex: string; p2shAddress: string; zip321Uri: string }`
  - `buildSignedAuditReceipt(input: AuditReceiptInput): AuditReceiptBundle` & `verifyAuditReceiptSignature(bundle: AuditReceiptBundle): { valid: boolean; recoveredAddress: string; error?: string }`
  - `buildOneClickQuoteRequest(input: OneClickQuoteInput): Record<string, unknown>`

- [ ] **Step 1: Scaffold pnpm workspace and `@noiryield/zcash-core` package config**
  Initialize git repo at `/home/antigravity-orch/projects/noiryield-bnb`, copy design doc & plan into `docs/superpowers/`, configure workspace packages (`packages/*`) and install `vitest`, `typescript`, `poseidon-lite`, `@noble/hashes`, `qrcode`, `@noir-wallet/sdk@2.1.0`.
- [ ] **Step 2: Write failing Vitest suite in `packages/zcash-core/test/zcash-core.test.ts`**
  Cover all 10 cases:
  1. `deriveNoteKeys` produces deterministic `viewingKey`, `preCommitment`, `leaf`, `nullifierHash` all `< BN254_R` with `nullifierHash !== preCommitment`.
  2. `encodeZip302Memo` passes at exact `512` UTF-8 bytes and throws `MemoTooLongError` at `513` bytes; rejects `preCommitment = 0n` and `preCommitment = BN254_R`.
  3. `buildZip321Uri` encodes valid `u1...` shielded URI with unpadded Base64URL memo.
  4. `buildZip321Uri` throws `TransparentMemoNotAllowedError` when `memo` is passed with `t1`/`t3`/`tm`/`t2`.
  5. `buildZip321Uri` throws `InvalidZecAmountError` on `"0"`, `"-0.1"`, `"0.123456789"`, `"21000001"`, `"NaN"`.
  6. `compileZcashHtlcP2sh` compiles valid `t3...` (mainnet) and `t2...` (testnet) Base58Check P2SH addresses with `OP_SHA256` (`0xa8`) and `OP_CHECKLOCKTIMEVERIFY` (`0xb1`), and produces a **memo-free** `zip321Uri`.
  7. `compileZcashHtlcP2sh` rejects `locktimeUnix < 500_000_000`, `> 0xFFFFFFFF`, or `< bscTimelockUnix + 1800`.
  8. `buildMultiOutputZip321Uri` places `amount` on P2SH output `0` (no memo) and `amount.1=0&memo.1=...` on shielded output `1`.
  9. `verifyAuditReceiptSignature` validates a real secp256k1/Zcash message signature via `@noir-wallet/sdk`'s `verifyMessageSignature` and returns `valid: false` on a 1-byte tampered receipt payload.
  10. `buildOneClickQuoteRequest` produces valid `nep141:zec.omft.near` ↔ `nep141:bnb.omdep.near` payloads for both directions.
- [ ] **Step 3: Run tests to verify failure**
  Run: `pnpm --filter @noiryield/zcash-core test`
  Expected: FAIL (modules not yet implemented).
- [ ] **Step 4: Implement `constants.ts`, `zip321.ts`, `p2sh.ts`, `audit.ts`, `oneclick.ts`, and `index.ts`**
  Follow exact signatures and error classes pinned in Interfaces & Step 2. Use pure `@noble/hashes` + `poseidon-lite` so `zcash-core` runs identically in Node.js and browser bundles.
- [ ] **Step 5: Run Vitest & TypeScript check to verify pass**
  Run: `pnpm --filter @noiryield/zcash-core test && pnpm --filter @noiryield/zcash-core typecheck`
  Expected: `10 passed`, `0` TS errors.
- [ ] **Step 6: Commit**
  `git add . && git commit -m "feat(zcash-core): add strict ZIP-321/302 codec, P2SH OP_SHA256 compiler, and viewing-key audit helpers"`

---

### Task 2: Dual BN254 Groth16 Circuits (`packages/circuits`)

**Files:**
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/circuits/package.json`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/circuits/circuits/merkleTree.circom`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/circuits/circuits/NoirYieldSpend.circom`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/circuits/circuits/NoirYieldAudit.circom`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/circuits/scripts/build-circuits.sh`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/circuits/README.md`
- Test: `/home/antigravity-orch/projects/noiryield-bnb/packages/circuits/test/circuits.test.mjs`

**Interfaces:**
- Consumes: `circomlib` (`poseidon.circom`, `bitify.circom`, `comparators.circom`), `circom v2.2.2` Linux x86_64 binary, PSE `ppot_0080_14.ptau`, `snarkjs`, `@noiryield/zcash-core` (`deriveNoteKeys`, `DOMAIN_VK`).
- Produces (`packages/circuits/build/`):
  - `NoirYieldSpend_js/NoirYieldSpend.wasm`, `NoirYieldSpend_final.zkey`, `NoirYieldSpend_vkey.json`, `NoirYieldSpendVerifier.sol` (public signals order: `[stateRoot, nullifierHash, withdrawnShares, newCommitment, extDataHash, domain]`)
  - `NoirYieldAudit_js/NoirYieldAudit.wasm`, `NoirYieldAudit_final.zkey`, `NoirYieldAudit_vkey.json`, `NoirYieldAuditVerifier.sol` (public signals order: `[viewingKey, depositLeaf, nullifierHash, shares, domain]`)

- [ ] **Step 1: Install `circom v2.2.2` locally into `packages/circuits/.bin/circom` (gitignored) & download PSE `ppot_0080_14.ptau` into `packages/circuits/ptau/` (gitignored)**
  Verify `circom --version` outputs `2.2.2` and `ppot_0080_14.ptau` size `> 18 MB`.
- [ ] **Step 2: Write `merkleTree.circom`, `NoirYieldSpend.circom`, and `NoirYieldAudit.circom`**
  - `NoirYieldSpend(12)`: enforces `viewingKey = Poseidon(2)(spendSecret, 7771337)`, `oldPre = Poseidon(2)(viewingKey, noteSalt)`, `oldLeaf = Poseidon(3)(oldPre, oldShares, domain)`, Depth-12 Merkle root === `stateRoot`, `nullifierHash === Poseidon(2)(spendSecret, noteSalt)`, `Num2Bits(96)` on `oldShares`, `withdrawnShares`, `changeShares`, `oldShares === withdrawnShares + changeShares`, `IsZero(withdrawnShares) === 0`, `isZeroChange = IsZero(changeShares)`, `newCommitment === (1 - isZeroChange) * Poseidon(3)(Poseidon(2)(Poseidon(2)(newSpendSecret, 7771337), newNoteSalt), changeShares, domain)`, and `extDataHashSq <== extDataHash * extDataHash`.
  - `NoirYieldAudit()`: enforces `viewingKey === Poseidon(2)(spendSecret, 7771337)`, `depositLeaf === Poseidon(3)(Poseidon(2)(viewingKey, noteSalt), shares, domain)`, `nullifierHash === Poseidon(2)(spendSecret, noteSalt)`.
- [ ] **Step 3: Write `scripts/build-circuits.sh` and compile both circuits + Phase 2 Groth16 setup**
  Run: `pnpm --filter @noiryield/circuits build`
  Expected: `NoirYieldSpend` constraints `< 10000`, `NoirYieldAudit` constraints `< 1200`, both `.wasm`, `_final.zkey`, `_vkey.json`, and Solidity verifiers generated with unique contract names (`NoirYieldSpendVerifier`, `NoirYieldAuditVerifier`).
- [ ] **Step 4: Write failing-then-passing circuit test suite `packages/circuits/test/circuits.test.mjs`**
  Assert all 8 cases using `snarkjs.groth16.fullProve` + `verify`:
  1. Valid partial yield harvest (`changeShares > 0`, `newCommitment !== 0n`) passes & proves in `< 2000ms`.
  2. Valid full private exit (`changeShares == 0n`, `newCommitment == 0n`) passes.
  3. Valid `NoirYieldAudit` selective disclosure proof passes & proves in `< 500ms`.
  4. Rejects share inflation (`withdrawnShares + changeShares !== oldShares`).
  5. Rejects 96-bit overflow (`withdrawnShares = 2n**96n`).
  6. Rejects `newCommitment == 0n` when `changeShares > 0n`.
  7. Rejects `withdrawnShares == 0n`.
  8. Rejects `NoirYieldAudit` with wrong `spendSecret` or mismatched `depositLeaf` / `nullifierHash`.
- [ ] **Step 5: Run circuit verification tests**
  Run: `pnpm --filter @noiryield/circuits test`
  Expected: `8 passed`.
- [ ] **Step 6: Commit**
  `git add packages/circuits && git commit -m "feat(circuits): add NoirYieldSpend UTXO harvest and NoirYieldAudit Groth16 circuits"`

---

### Task 3: Smart Contracts & Adversarial Suite (`packages/contracts`)

**Files:**
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/contracts/package.json`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/contracts/hardhat.config.ts`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/contracts/contracts/interfaces/IVenusYieldAdapter.sol`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/contracts/contracts/interfaces/IGroth16Verifiers.sol`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/contracts/contracts/adapters/VenusVBNBAdapter.sol`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/contracts/contracts/NoirYieldVault.sol`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/contracts/contracts/verifiers/NoirYieldSpendVerifier.sol` (copied from Task 2)
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/contracts/contracts/verifiers/NoirYieldAuditVerifier.sol` (copied from Task 2)
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/contracts/contracts/mocks/MockVenusVBNB.sol`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/contracts/contracts/mocks/RevertingMaker.sol`
- Test: `/home/antigravity-orch/projects/noiryield-bnb/packages/contracts/test/NoirYieldVault.test.ts`

**Interfaces:**
- Consumes: `NoirYieldSpendVerifier.sol`, `NoirYieldAuditVerifier.sol`, WASM/zkeys from Task 2, `@noiryield/zcash-core` (`deriveNoteKeys`), `poseidon-solidity` (or `circomlibjs`-verified `PoseidonT3` / `PoseidonT4` matching `poseidon-lite` 100%).
- Produces:
  - `VenusVBNBAdapter(address vbnb)` with `setVault(address)` one-time setter, `deposit() payable`, `withdraw(uint256 assets) returns (uint256 actualOut)`, `accrueInterest()`, `totalUnderlying() view returns (uint256)`, `supplyRatePerBlock() view returns (uint256)`.
  - `NoirYieldVault(address spendVerifier, address auditVerifier, address yieldAdapter)` exposing `DOMAIN()`, `depositToPrivateYield(uint256 preCommitment)`, `createAtomicYieldLock(bytes32 hashlock, uint256 preCommitment, uint64 timelock)`, `settleAtomicLockToYield(uint256 lockId, bytes32 preimage)`, `expireAtomicLock(uint256 lockId)`, `claimRefund()`, `privateWithdrawOrHarvest(a, b, c, root, nullifierHash, withdrawnShares, newCommitment, WithdrawExtData calldata ext)`, `donateYield()`, `totalManagedAssets()`, `sharePriceRay()`, `previewDeposit(uint256)`, `previewRedeem(uint256)`, `venusSupplyRatePerBlock()`, `isKnownRoot(uint256)`, `getLastRoot()`, `nextLeafIndex()`.

- [ ] **Step 1: Configure Hardhat (`Solidity 0.8.24`, optimizer enabled, BSC Testnet network 97) and verify Poseidon Solidity parity**
  Verify in a sanity check that on-chain `PoseidonT3([a, b])` and `PoseidonT4([a, b, c])` equal `poseidon2([a, b])` and `poseidon3([a, b, c])` from `poseidon-lite` bit-for-bit.
- [ ] **Step 2: Implement `IVenusYieldAdapter.sol`, `VenusVBNBAdapter.sol`, `MockVenusVBNB.sol`, `RevertingMaker.sol`, and `NoirYieldVault.sol`**
  Include dust-safe fallback in `VenusVBNBAdapter.withdraw` (if `redeemUnderlying(assets)` returns non-zero or short-delivers on full drain, redeem full `vBNB` balance and return `actualOut`), pull-over-push `claimableRefunds`, `ReentrancyGuard`, virtual offset `(totalShares + 1000)` / `(totalManagedAssets() + 1)`, and `DOMAIN = PoseidonT3([block.chainid, uint256(uint160(address(this)))])`.
- [ ] **Step 3: Write comprehensive 14-test adversarial E2E Hardhat suite (`test/NoirYieldVault.test.ts`)**
  Using REAL `snarkjs` proofs generated against Task 2 WASM/zkeys:
  1. Full lifecycle: deposit → `MockVenusVBNB` accrues yield + `donateYield()` → Groth16 partial yield harvest (`change-note` inserted!) → 2nd Groth16 full exit spending the `change-note` with positive realized profit!
  2. Full vault redemption dust safety: final depositor redeems 100% of `totalShares` even with simulated `vBNB` 5-wei truncation rounding (`actualOut > 0`, no revert).
  3. On-chain `NoirYieldAuditVerifier.verifyProof` returns `true` for genuine owner's viewing-key disclosure proof and `false` for forged `depositLeaf` or wrong `nullifierHash`.
  4. Rejects `preCommitment == 0` and `preCommitment >= BN254_R` with `InvalidFieldElement`.
  5. MEV recipient hijack: mutating 1 bit of `ext.recipient` on a valid Groth16 proof reverts `InvalidProof` (`ecPairing 0x08`).
  6. Relayer fee theft: calling `privateWithdrawOrHarvest` from non-relayer when `relayerFeeBps = 50` reverts `UnauthorizedRelayer`; calling from `ext.relayer` pays exact 0.5% fee to relayer and 99.5% to fresh `ext.recipient`.
  7. Double-spend replay of spent `nullifierHash` reverts `NullifierAlreadySpent`.
  8. Cross-domain replay (proof generated for wrong `domain`) reverts `InvalidProof`.
  9. Atomic Zcash `OP_SHA256` lock lifecycle: `createAtomicYieldLock` → `settleAtomicLockToYield(lockId, preimage)` inserts leaf into Venus vault → fresh recipient withdraws via Groth16 without maker ever learning recipient!
  10. Rejects duplicate `hashlock` (`HashlockAlreadyUsed`) and duplicate `preCommitment` (`PreCommitmentAlreadyUsed`).
  11. Reverting Maker contract (`RevertingMaker`) on expired lock: `expireAtomicLock` still succeeds (credits `claimableRefunds`), then `claimRefund` works via pull pattern.
  12. ERC-4626 first-depositor inflation donation attack neutralized (attacker donating `1 ether` before victim deposits `0.001 ether` cannot steal victim shares).
  13. Evicted Merkle root test: advancing past `256` roots causes withdrawal against root `#0` to revert `UnknownMerkleRoot`.
  14. `exitMode = 1` with `zecMemoHash` binds target shielded ZEC quote hash inside `extDataHash`; mutating `zecMemoHash` by 1 bit reverts `InvalidProof`.
- [ ] **Step 4: Compile & run all 14 Hardhat adversarial tests**
  Run: `pnpm --filter @noiryield/contracts test`
  Expected: `14 passing`, `0 failing`.
- [ ] **Step 5: Commit**
  `git add packages/contracts && git commit -m "feat(contracts): implement NoirYieldVault, VenusVBNBAdapter, and 14 adversarial Groth16 tests"`

---

### Task 4: BSC Testnet Deployment, Sourcify Exact-Match & Live Judge Audit CLI *(GATED on Testnet Burner Wallet)*

**Files:**
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/contracts/scripts/deploy-bsc-testnet.ts`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/contracts/scripts/verify-sourcify.mjs`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/contracts/scripts/run-live-demo-txs.ts`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/contracts/deployments/bscTestnet.json`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/scripts/verify-live-bsc.mjs`

**Interfaces:**
- Consumes: Compiled artifacts from Task 3, WASM/zkeys from Task 2, live BSC Testnet RPC (`https://data-seed-prebsc-1-s1.bnbchain.org:8545`), live Venus `vBNB` (`0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c`), and `BSC_TESTNET_DEPLOYER_KEY` (zero-value testnet burner funded via free BSC Testnet faucet with Jallu's ACC).
- Produces: Deployed & Sourcify exact-match verified addresses in `deployments/bscTestnet.json`, real live BSC Testnet TX hashes (Deposit → Venus `vBNB` Mint → `donateYield()` → Groth16 Partial Harvest → Change-Note Exit + Atomic Lock `0x02` Settle), and zero-key CLI `node scripts/verify-live-bsc.mjs`.

- [ ] **Step 1: Write deployment, Sourcify v2 API verification, live demo TX runner, and zero-key `scripts/verify-live-bsc.mjs` scripts**
  `verify-live-bsc.mjs` requires zero private keys: reads live `NoirYieldVault` + live Venus `vBNB` (`supplyRatePerBlock`, `totalManagedAssets`, `sharePriceRay`), confirms all recorded demo TX receipts succeeded (`status == 1`), verifies Sourcify exact-match status via `https://sourcify.dev/server/check-all-by-addresses`, and executes live `eth_call` negative controls (MEV recipient hijack → `InvalidProof`, spent nullifier → `NullifierAlreadySpent`, `NoirYieldAuditVerifier` valid `true` vs forged `false`).
- [ ] **Step 2: Gate check with Jallu — confirm BSC Testnet burner deployer wallet & faucet tBNB (~0.05 tBNB, \$0 cost)**
- [ ] **Step 3: Deploy all contracts to BSC Testnet Chain ID 97 and verify Sourcify Exact-Match**
  Run: `pnpm --filter @noiryield/contracts deploy:testnet && pnpm --filter @noiryield/contracts verify:sourcify`
  Expected: `deployments/bscTestnet.json` populated; Sourcify returns `"perfect"` (exact match) for `NoirYieldVault`, `VenusVBNBAdapter`, `NoirYieldSpendVerifier`, and `NoirYieldAuditVerifier`.
- [ ] **Step 4: Execute live E2E BSC Testnet lifecycle TXs and verify via zero-key CLI**
  Run: `pnpm --filter @noiryield/contracts demo:testnet && node scripts/verify-live-bsc.mjs`
  Expected: All live TXs confirmed on Chain ID 97; `verify-live-bsc.mjs` exits `0` with `ALL LIVE CHECKS PASS`.
- [ ] **Step 5: Commit**
  `git add packages/contracts/scripts packages/contracts/deployments scripts/verify-live-bsc.mjs && git commit -m "deploy(bsc-testnet): deploy NoirYield v1 to Chain 97 with Venus vBNB and Sourcify exact-match"`

---

### Task 5: Next.js 15 Backend API Routes (`packages/web` — 1Click, Zcash TX Proxy, Nonce-Safe Judge Relay)

**Files:**
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/web/package.json`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/web/next.config.ts`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/web/src/lib/relay-queue.ts`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/web/src/lib/vault-config.ts`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/web/src/app/api/oneclick/quote/route.ts`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/web/src/app/api/oneclick/status/route.ts`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/web/src/app/api/zcash/tx/route.ts`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/web/src/app/api/judge-relay/route.ts`
- Test: `/home/antigravity-orch/projects/noiryield-bnb/packages/web/test/api-routes.test.ts`

**Interfaces:**
- Consumes: `deployments/bscTestnet.json` (Task 4), `@noiryield/zcash-core` (Task 1), `viem`.
- Produces:
  - `POST /api/oneclick/quote` (proxies live `https://1click.chaindefuser.com/v0/quote`, validates direction & ZEC/BSC assets)
  - `GET /api/oneclick/status?depositAddress=...` (proxies `https://1click.chaindefuser.com/v0/status`)
  - `GET /api/zcash/tx?txid=<64-hex>` (multi-provider fallback Blockchair → ZcashExplorer with 60s cache + shielded/transparent exposure classifier)
  - `POST /api/judge-relay` (strictly `chainId === 97`, actions: `'deposit' | 'yieldEpoch' | 'relayWithdraw' | 'atomicLockDemo'`, in-process promise mutex + `pending` nonce retry up to 2×, IP rate limit + `0.002 tBNB` per-call cap, rejects any payload containing forbidden keys `spendSecret` or `noteSalt`).

- [ ] **Step 1: Scaffold Next.js 15 App Router package (`packages/web`) and copy compiled WASM + zkeys + vkeys into `packages/web/public/zk/`**
  Configure `next.config.ts` with `Cache-Control: public, max-age=31536000, immutable` for `/zk/*`.
- [ ] **Step 2: Write failing Vitest route tests in `packages/web/test/api-routes.test.ts`**
  Test:
  1. `relay-queue` serializes 3 concurrent async calls strictly in FIFO order and retries once on simulated `nonce too low` error.
  2. `/api/judge-relay` rejects payloads containing `spendSecret` or `noteSalt` (`HTTP 400`), rejects amounts `> 0.002 tBNB`, rejects non-testnet chain config, and enforces rate limits.
  3. `/api/zcash/tx` rejects non-64-hex `txid` (`HTTP 400`), returns cached result on repeat call, and falls back gracefully when primary explorer returns HTTP 429.
  4. `/api/oneclick/quote` validates direction (`ZEC_TO_BNB` / `BNB_TO_ZEC` / `ZEC_TO_USDC` / `ZEC_TO_USDT`) and parses mocked 201 quote response cleanly.
- [ ] **Step 3: Run tests to verify failure**
  Run: `pnpm --filter @noiryield/web test`
  Expected: FAIL.
- [ ] **Step 4: Implement `relay-queue.ts`, `vault-config.ts`, and all 4 API route handlers**
- [ ] **Step 5: Run tests to verify pass**
  Run: `pnpm --filter @noiryield/web test`
  Expected: All route tests PASS.
- [ ] **Step 6: Commit**
  `git add packages/web && git commit -m "feat(web): add 1Click proxy, Zcash TX verifier, and nonce-safe BSC Testnet judge-relay API"`

---

### Task 6: Award-Grade Privacy DeFi Frontend (`packages/web`)

**Files:**
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/web/src/lib/zk-prover.ts` (browser-RAM `snarkjs` WASM prover for `NoirYieldSpend` & `NoirYieldAudit`, Depth-12 Merkle builder from BSC `PrivateYieldDeposit` + `PrivateYieldExit` logs, JSON note backup/restore)
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/web/src/lib/wallet-providers.tsx` (`@rhea-finance/zcash-wallet-adapter@0.2.12` `WalletStore` + `NoirZcashWalletAdapter` + optional `WalletConnectZcashWalletAdapter` + `SandboxZcashAdapter`, plus `@noir-wallet/sdk@2.1.0` `detectEvmProvider` EIP-6963 BSC 97/56 + MetaMask fallback)
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/web/src/components/PrivacyTelemetryBar.tsx`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/web/src/components/VaultWorkspace.tsx`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/web/src/components/BridgeScriptDesk.tsx`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/web/src/components/ViewingKeyAuditTab.tsx`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/packages/web/src/components/AttackLabTab.tsx`
- Modify: `/home/antigravity-orch/projects/noiryield-bnb/packages/web/src/app/layout.tsx`
- Modify: `/home/antigravity-orch/projects/noiryield-bnb/packages/web/src/app/page.tsx`
- Modify: `/home/antigravity-orch/projects/noiryield-bnb/packages/web/src/app/globals.css`
- Test: `/home/antigravity-orch/projects/noiryield-bnb/packages/web/test/zk-prover.test.ts`

**Interfaces:**
- Consumes: `@noiryield/zcash-core`, `/public/zk/*.wasm`, `/public/zk/*_final.zkey`, `/public/zk/*_vkey.json`, API routes from Task 5, `@rhea-finance/zcash-wallet-adapter@0.2.12`, `@noir-wallet/sdk@2.1.0`, `viem`, `snarkjs`, `poseidon-lite`.
- Produces: Complete production Next.js 15 app (obsidian `#0B0D12` surfaces, Zcash amber `#F4B728`, BNB gold `#F0B90B`, Emerald `#10B981`, tabular monospace numbers, 0 console errors, responsive 1440px & 390px) crafted with frontend design skills (`impeccable`, `emil-design-eng`, `better-ui`, `better-colors`, `better-typography`, `animate`).

- [ ] **Step 1: Write unit test `packages/web/test/zk-prover.test.ts` for note backup/restore serialization & Merkle tree reconstruction from contract events**
  Verify JSON round-trip preserves `spendSecret`, `noteSalt`, `viewingKey`, `shares`, `leafIndex`, and rejects corrupted JSON cleanly; verify incremental Merkle tree matches `NoirYieldVault.getLastRoot()`.
- [ ] **Step 2: Implement `zk-prover.ts` and `wallet-providers.tsx`**
  Ensure zero spending secrets leave browser memory, explicit `SANDBOX` vs `LIVE TESTNET` vs `MAINNET QUOTE` badges, and clean root resync on `UnknownMerkleRoot`.
- [ ] **Step 3: Apply design skills (`impeccable`, `emil-design-eng`, `better-ui`, `better-colors`, `better-typography`, `animate`) and build `PrivacyTelemetryBar` + all 4 workspaces**
  1. `VaultWorkspace`: 1-Click Judge Live Testnet Flow + connected NoirWallet/MetaMask deposit → live Venus `vBNB` APY & note balance → Partial Yield Harvest slider (with live `change-note` generation & backup download!) & Full Private Exit (Fresh BSC Wallet via Relayer OR Live 1Click ZEC Quote Bound via `zecMemoHash`).
  2. `BridgeScriptDesk`: Live bidirectional 1Click `ZEC ↔ BNB/USDC/USDT` quotes, strict ZIP-321 QR + 512B ZIP-302 UTF-8 byte counter (live transparent-memo rejection badge), Zcash `OP_SHA256`+`OP_CLTV` P2SH `t3`/`t2` compiler + 1-click live BSC Testnet Atomic Lock Demo.
  3. `ViewingKeyAuditTab`: 1-click `<150ms` `NoirYieldAudit` Groth16 proof generator + live on-chain `NoirYieldAuditVerifier` `eth_call` verify, NoirWallet `signingMode: 'derived'` attestation + 1-byte tamper reject test, JSON/Markdown export, side-by-side live Zcash Mainnet (`/api/zcash/tx`) + BSC Testnet TX inspector.
  4. `AttackLabTab`: 1-click live BSC Testnet `ecPairing (0x08)` negative controls (MEV Recipient Hijack, Nullifier Double-Spend, Invalid Root) + live Venus `vBNB` telemetry + Sourcify exact-match links.
- [ ] **Step 4: Run full web tests, TypeScript check, and production build**
  Run: `pnpm --filter @noiryield/web test && pnpm --filter @noiryield/web typecheck && pnpm --filter @noiryield/web build`
  Expected: All unit tests PASS, `0` TS errors, Next.js production build succeeds cleanly.
- [ ] **Step 5: Run live local server smoke verification (0 console errors, all 4 tabs & API routes returning 200)**
  Verify `GET /`, `POST /api/oneclick/quote`, `GET /api/zcash/tx` live against local `next start`, confirming zero SSR hydration errors and responsive layout checks.
- [ ] **Step 6: Commit**
  `git add packages/web && git commit -m "feat(web): build NoirYield Next.js 15 privacy DeFi studio with in-browser Groth16 provers"`

---

### Task 7: Documentation, Independent Verification, Muse-2 Blind Audit & Submission Pack *(GATED)*

**Files:**
- Create: `/home/antigravity-orch/projects/noiryield-bnb/README.md`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/docs/ARCHITECTURE.md`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/docs/PITCH-STORYBOARD.md`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/docs/X-POST-DRAFT.md`
- Create: `/home/antigravity-orch/projects/noiryield-bnb/.github/workflows/ci.yml`

**Interfaces:**
- Consumes: All verified addresses, live TX hashes, test counts, and `verify-live-bsc.mjs` output from Tasks 1–6.
- Produces: Complete HackQuest submission package (GitHub CI green README, 2–3 min demo video storyboard + narration script, X post draft, and blind QA audit ticket for Muse-2 on Blackboard — 0 ByKitsune credits).

- [ ] **Step 1: Run complete workspace verification suite (evidence before claims)**
  Run: `pnpm -r test && pnpm -r typecheck && pnpm --filter @noiryield/web build && node scripts/verify-live-bsc.mjs`
  Expected: 100% green across all 4 packages + live BSC Testnet verifier.
- [ ] **Step 2: Author `README.md`, `docs/ARCHITECTURE.md`, `.github/workflows/ci.yml`, `docs/PITCH-STORYBOARD.md` (2m45s judge video script), and `docs/X-POST-DRAFT.md`**
  Include only measured, verified TX hashes, gas numbers, prove times, Sourcify exact-match links, and honest Testnet/Mainnet privacy boundary disclosure.
- [ ] **Step 3: Open blind QA audit ticket for Muse-2 (0 ByKitsune credits) and resolve any findings**
- [ ] **Step 4: Present final Submission Checklist to Jallu for explicit ACC**
  Hold ALL external actions (Vercel production deploy, public GitHub push, X post, HackQuest submit) until Jallu explicitly approves each item.
