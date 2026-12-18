# NoirYield — Design Document (Builder-Checked v1.1)
**Track #1: Shielded Labs × NoirWallet — Bringing ZEC to BNB Chain (\$10,000)**  
**Event:** BNB Privacy Hackathon (HackQuest, closes 2027-01-16 06:59 WIB)  
**Date:** 2026-12-18  
**Status:** Builder-Checked — Ready for Jallu Approval (`ACC`)

---

## 1. Intent & The Why (Competitor-First & Judge-Viability Research)

### The Core Problem
Zcash holders holding shielded ZEC (`u1...` Orchard/Sapling) face two unsolved gaps:
1. **Zero Native DeFi Yield on Zcash:** Idle shielded ZEC earns **0% APY**.
2. **Privacy Destruction on BNB Chain DeFi:** Even after swapping shielded ZEC into BNB Chain via 1Click/RHEA or funding a NoirWallet EVM account, depositing into a BNB Chain yield protocol (such as **Venus Protocol**) from a public EOA exposes the depositor's full balance, entry timestamp, compounding history, and withdrawal address on BscScan — permanently linking their ZEC swap to their DeFi portfolio.

### Verified Live Market & Technical Proof (2026-12-18)
Before committing to this design, every critical assumption was verified live:
- **0 Direct Competitors Across All 150 HackQuest Projects:** Live GraphQL audit confirms **0** projects in Shielded Labs × NoirWallet (and 0 across all 150 hackathon entries) build a Shielded ZEC → Private BNB Chain Yield Vault.
- **Saturated / Occupied Slots Avoided:**
  - *Wallet Refueling / Bridge*: crowded by `ZeroLine v3.4` (452 likes, fixed-denomination Groth16), `NoirFuel BNB` (201 likes), `ZecTopUpBNB`.
  - *Swaps / Routing*: occupied by `StealthRoute BNB` (399 likes), `NoirFuel BNB`.
  - *ZEC-Backed Lending*: entered Dec 18 by `ZecCollat BNB` (479 likes, live BSC Testnet `zUSD` + 16-bit Sigma-OR) and `ZecBnb Shielded Desk` (88 likes).
- **Live Venus Protocol `vBNB` on BSC Testnet (Chain ID 97) Verified Active:**
  - Contract: `0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c` (Comptroller `0x94d1820b2d1c7c7452a163983dc888cec546b77d`).
  - Live telemetry (block `149,232,210`): `cash = 25.91 tBNB`, `totalBorrows = 7,675 tBNB`, `supplyRatePerBlock = 5,024,257,989` (**~5.28% live APY**), and `vBNB.mint{value: 0.001 tBNB}()` simulated **PASS (`result: 0x`)**.
- **Live Bidirectional 1Click Quotes Verified (`HTTP 201`, 0 paid API keys):**
  - `0.1 ZEC` (\$66.61) → `0.14976 BNB` (\$65.94) LIVE.
  - `0.2 BNB` (\$88.06) → `0.13177 ZEC` (\$87.77) LIVE.

### Direct 5/5 Alignment with Sponsor Judges
1. **Functionality:** Complete end-to-end verifiable flow — live 1Click ZEC↔BNB quotes, real Zcash `OP_SHA256` + `OP_CLTV` P2SH scripts, live **Venus `vBNB`** BSC Testnet yield, Sourcify exact-match contracts, and **2 real in-browser BN254 Groth16 WASM circuits** (`NoirYieldSpend` + `NoirYieldAudit`) verified on BSC `ecPairing (0x08)`.
2. **ZEC Adoption (Shielded Labs):** Solves ZEC's #1 utility gap (earning DeFi yield without exiting privacy) AND introduces **true cryptographic ZK Viewing-Key Selective Disclosure** (`NoirYieldAudit.circom`) — proving realized yield & deposit→harvest linkage to a tax auditor WITHOUT ever disclosing the spending secret!
3. **BNB Chain Value (BNB Chain):** Brings **sticky TVL & real composable DeFi liquidity** directly into Venus Protocol `vBNB` on BNB Chain — not disposable \$2 gas top-ups (`ZeroLine`/`NoirFuel`) and not isolated synthetic `zUSD` (`ZecCollat`).
4. **NoirWallet Showcase (NoirWallet):** First project in the hackathon combining **BOTH** official SDKs in full dual-chain flow: `@rhea-finance/zcash-wallet-adapter@0.2.12` (`fundingSource: 'shielded'`, `signingMode: 'derived'`, `WalletConnectZcashWalletAdapter` mobile QR) **AND** `@noir-wallet/sdk@2.1.0` (`chains/zcash` + `chains/evm` EIP-6963 for BSC 56/97 + `verifyMessageSignature`).
5. **Cryptographic Advancement Over Top Competitors:** Moves beyond `ZeroLine`'s fixed-denomination pool (impossible for dynamic yield) to a **Variable-Amount Yield-Bearing UTXO Note Pool** with 96-bit share conservation, atomic on-chain **change-note insertion** (private partial yield harvesting while principal stays compounding in Venus!), and **cryptographic ZK Viewing-Key audit proofs**.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Ship a **100% live, independently verifiable E2E protocol** on **BSC Testnet (Chain ID 97)** with **Sourcify exact-match** verification and live **Venus Protocol `vBNB`** yield composability.
- Ship **two true client-side in-browser Circom 2 BN254 Groth16 WASM provers** (`0` spending secret bytes ever leave Chrome RAM):
  1. `NoirYieldSpend.circom` (~5,600 constraints, `< 1.0s` prove): Private partial yield harvest (`change-note`) & full private exit.
  2. `NoirYieldAudit.circom` (~500 constraints, `< 150ms` prove): Zero-knowledge selective Viewing-Key disclosure proving deposit→harvest ownership & realized yield without exposing `spendSecret`.
- Support **both** live **1Click ZEC ↔ BNB/USDC** bidirectional quotes **and** zero-custody **Zcash P2SH `OP_SHA256` + `OP_CLTV`** atomic lock-to-yield settlement.
- Provide a **1-Click Judge Zero-Friction Mode** (via nonce-safe BSC Testnet-only `/api/judge-relay`) AND **true unlinkable relayer withdrawals** for connected wallet users (so connected wallets never leak depositor→recipient linkage on BscScan).
- Deliver all 4 HackQuest artifacts (public repo, live Vercel URL, video pitch, X post) gated behind Jallu's explicit ACC.

### Non-Goals
- **No BSC Mainnet real-money deployment or mainnet ZEC spend** during the hackathon.
- **No custom Zcash Equihash PoW light-client in Solidity.**
- **No multi-asset ERC-20 vault contracts in v1** (v1 vault is native `tBNB` ↔ live Venus `vBNB`; 1Click Quote Desk displays live quotes for `ZEC ↔ BNB / BSC USDC / BSC USDT`).
- **No server-side key custody or secret witness handling:** `/api/judge-relay` NEVER receives `spendSecret`, `noteSalt`, or Merkle paths — it signs ONLY public BSC Testnet relay/demo transactions for browser-generated commitments & Groth16 proofs.

### Anti-Goals (Failure Conditions)
- Fake/simulated yield numbers pretending to be on-chain DeFi (live Venus `vBNB` APY is read directly on-chain; demo yield epoch top-ups via `donateYield()` are explicitly labeled as real on-chain Venus yield epoch distributions).
- Mocked ZK verification or invalid ZIP-321 URIs (e.g., attaching encrypted ZIP-302 memos to transparent `t3`/`t2` P2SH addresses — strictly prohibited!).
- Sending BSC Testnet `tBNB` to a Mainnet-only 1Click deposit address and claiming real cross-chain settlement (test/mainnet boundaries are transparently badged).
- Touching forbidden VPS services (`antigravity-orch.service`, `ARTEX`, `bandar`, `omnibook`) or spending paid credits / publishing without Jallu's ACC.

---

## 3. Approaches Considered & Decision

| Approach | Summary | Decision |
|---|---|---|
| **Option A (`NoirYield`) — CHOSEN** | Shielded ZEC → Private ERC-4626 Venus Yield Vault + Groth16 UTXO Partial-Yield Harvest + ZK Viewing-Key Audit | **Selected by Jallu** — 0 competitors across all 150 projects, 5/5 judge fit, ~3–3.5d build. |
| **Option B (`ShieldEscrow`)** | Shielded ZEC Private DAO Payroll & Milestone Escrow | Not chosen — strong payments angle, lower DeFi TVL impact. |
| **Option C (`ZecCredit`)** | Real P2P ZEC Credit Market (upgraded lending) | Not chosen — direct head-to-head collision with `ZecCollat BNB` (479 likes, entered Dec 18). |

---

## 4. Technical Architecture & Resolved Engineering Decisions

*(Items marked **[Engineering Call]** resolve all 6 Builder Check review findings explicitly so builders never have to guess.)*

### 4.1 Monorepo & Deployment Target
- **Workspace on VPS `.237`:** `/home/antigravity-orch/projects/noiryield-bnb` (isolated from `agent-blackboard`).
- **Hosting Target [Engineering Call #6]:** **Vercel (Next.js 15 Node.js App Router)** — native Node.js routes for `/api/oneclick/*`, `/api/zcash/tx`, and `/api/judge-relay`, static `/public/zk/` WASM/zkey delivery with immutable cache headers, zero Edge-bundler friction.
```text
noiryield-bnb/
├── packages/
│   ├── zcash-core/        # TypeScript: ZIP-321/302 strict codec, Zcash P2SH OP_SHA256+CLTV compiler, 1Click client, Viewing-Key audit bundle + Noir SDK verify
│   ├── circuits/          # Circom 2: NoirYieldSpend.circom + NoirYieldAudit.circom, PSE pot14 build, WASM/zkey + Solidity verifiers
│   ├── contracts/         # Hardhat + Solidity 0.8.24: NoirYieldVault.sol, VenusVBNBAdapter.sol, Groth16 verifiers, PoseidonT3/T4, adversarial tests, BSC Testnet deploy + Sourcify verify
│   └── web/               # Next.js 15 + Tailwind + both Noir SDKs + snarkjs WASM provers + Vercel Node.js API routes
├── scripts/
│   └── verify-live-bsc.mjs # Zero-key judge verification CLI against live BSC Testnet + Venus vBNB
└── pnpm-workspace.yaml
```

### 4.2 Layer 1 — Zcash Core, Strict ZIP-321/302 & Cross-Chain Boundary (`packages/zcash-core`)
1. **Official Dual-SDK Integration [Engineering Call #1c]:**
   - `@rhea-finance/zcash-wallet-adapter@0.2.12`: Defaults to `NoirZcashWalletAdapter({ network: 'mainnet' })` (matching Chrome Web Store NoirWallet `u1...`/`t3...` + live 1Click Mainnet quotes; NEVER broadcasts mainnet spends without explicit user wallet approval), optional `WalletConnectZcashWalletAdapter` (mobile Zodl/Zashi QR when `NEXT_PUBLIC_REOWN_PROJECT_ID` is set), and `SandboxZcashAdapter` (subclassing `BaseWalletAdapter`, clearly badged `SANDBOX`). Strictly enforces `fundingSource: "shielded"` and `signingMode: "derived"`.
   - `@noir-wallet/sdk@2.1.0`: `chains/evm` (`detectEvmProvider()` EIP-6963 + `switchEvmChain` for BSC Testnet `0x61` / Mainnet `0x38`, with standard MetaMask EIP-1193 fallback) + `chains/zcash` (`verifyMessageSignature()` for derived-key audit attestation).
2. **Strict ZIP-321 & ZIP-302 Separation [Engineering Call #4]:**
   - **Shielded Payment/Lock-Intent URI (`zcash:<u1...|utest1...>?amount=...&memo=<unpadded_base64url>`):** Encodes 512-byte UTF-8 capped ZIP-302 JSON memo (`{ v: 1, kind: "NY_LOCK", preCommitment: "0x...", chainId: 97 }`, enforcing `BigInt(preCommitment) < BN254_R` and zero plaintext BSC address). **Unit-tested hard rule:** attaching `memo` to ANY transparent address (`t1`/`t3`/`tm`/`t2`) throws `TransparentMemoNotAllowedError` per Zcash consensus & ZIP-321!
   - **Transparent P2SH Atomic HTLC URI (`zcash:<t3...|t2...>?amount=...`):** Explicitly **omits `memo`** so real wallets (NoirWallet, Zashi, Zodl) scan & fund it cleanly from shielded pools (`fundingSource: "shielded"`). Also includes an opt-in ZIP-321 multi-output preview (`address=<t3>&amount=<amt>&address.1=<u1>&amount.1=0&memo.1=<NY_LOCK>`) clearly documented as an advanced multi-output standard.
3. **Native Zcash P2SH `OP_SHA256` + `OP_CLTV` RedeemScript Compiler:**
   - Compiles `OP_IF OP_SHA256 <H32> OP_EQUALVERIFY OP_DUP OP_HASH160 <makerPKH20> OP_EQUALVERIFY OP_CHECKSIG OP_ELSE <cltv4LE> OP_CHECKLOCKTIMEVERIFY OP_DROP OP_DUP OP_HASH160 <refundPKH20> OP_EQUALVERIFY OP_CHECKSIG OP_ENDIF`.
   - Enforces 32-bit Unix locktime (`500_000_000 <= cltv <= 0xFFFFFFFF`), asymmetric timelock safety (`T_ZEC >= T_BNB + 1800s`), and Base58Check encoding (`0x1CBD` → `t3...` Mainnet, `0x1CBA` → `t2...` Testnet).
4. **Honest Mainnet 1Click vs. BSC Testnet Vault Boundary [Engineering Call #1a & #1b]:**
   - `/api/oneclick/quote` and `/api/oneclick/status` proxy `https://1click.chaindefuser.com/v0/quote` & `/v0/status`.
   - **Entry:** Fetches live `dry: true` quotes for `ZEC ↔ BNB / BSC USDC / BSC USDT` (optional explicit user toggle for `dry: false` Mainnet quote inspection, clearly badged `MAINNET QUOTE — NO MAINNET SPEND REQUIRED FOR TESTNET DEMO`). Live on-chain vault entry executes on BSC Testnet Chain ID 97 (`depositToPrivateYield` or `createAtomicYieldLock` → `settleAtomicLockToYield`).
   - **Exit (`exitMode = 1` — "Private Exit Back to Shielded ZEC `u1...`"):** Fetches a **live `dry: true` 1Click `BNB → ZEC` quote** for the exact exited BNB amount, computes `zecMemoHash = keccak256(abi.encodePacked(targetShieldedZecAddress, quoteTimestamp, expectedZecOut))`, binds `zecMemoHash` inside the Groth16 `extDataHash`, and settles the BSC Testnet `tBNB` payout to the user's fresh 0-history BSC exit address (or testnet settlement receiver) — clearly displaying **"BSC Testnet ZK Exit Settled + Live 1Click ZEC Payout Bound via `zecMemoHash`"** (never burning testnet `tBNB` to an unwatched Mainnet 1Click address!).
   - **Atomic Lock Maker Role:** `/api/judge-relay` provides an automated **Testnet Maker** action (`action: "atomicLockDemo"`, capped `0.0005 tBNB`, atomically executing `createAtomicYieldLock` + `settleAtomicLockToYield` so sponsor `tBNB` is never frozen), AND connected wallet users can trigger `createAtomicYieldLock`, `settleAtomicLockToYield`, and `expireAtomicLock` / `claimRefund` directly from their own BSC Testnet wallet!
5. **Live Zcash Mainnet TX Verifier Proxy [Engineering Call #5]:**
   - Server-side route `/api/zcash/tx?txid=<hex>` queries public Zcash Mainnet explorers with graceful fallback + 60s cache (Primary: `https://api.blockchair.com/zcash/dashboards/transaction/{txid}`, Secondary: `https://mainnet.zcashexplorer.app/api/v1/tx/{txid}` / explorer link + offline hex/structure classifier), returning confirmation count, shielded vs. transparent exposure classification, and block height without browser CORS failures. Includes a live-verified Zcash Mainnet v5 Orchard shielded TX preset alongside free-form txid input.

### 4.3 Layer 2 — Dual BN254 Groth16 Circuits (`packages/circuits`) [Engineering Call #2]
Unified **Zcash-Style 2-Key Hierarchy** separating **Spend Authority** from **Read-Only Viewing Authority**:
- `DOMAIN_VK = 7771337` (constant domain tag)
- `viewingKey = Poseidon2(spendSecret, DOMAIN_VK)` *(safe to share with auditor — CANNOT recover `spendSecret`!)*
- `preCommitment = Poseidon2(viewingKey, noteSalt)` *(submitted at deposit)*
- `leaf = Poseidon3(preCommitment, shares, domain)` *(computed ON-CHAIN in `NoirYieldVault.sol`!)*
- `nullifierHash = Poseidon2(spendSecret, noteSalt)` *(emitted at spend — 100% unlinkable publicly from `preCommitment` and `leaf`!)*

#### Circuit 1: `NoirYieldSpend.circom` (~5,600 constraints, PSE `pot14`, `< 1.0s` Chrome WASM)
- **Public Signals (6):** `[stateRoot, nullifierHash, withdrawnShares, newCommitment, extDataHash, domain]`
- **Private Signals:** `spendSecret`, `noteSalt`, `oldShares`, `pathElements[12]`, `pathIndices[12]`, `newSpendSecret`, `newNoteSalt`, `changeShares`
- **Enforced Constraints:**
  1. `viewingKey = Poseidon2(spendSecret, DOMAIN_VK)`
  2. `oldPre = Poseidon2(viewingKey, noteSalt)`
  3. `oldLeaf = Poseidon3(oldPre, oldShares, domain)`
  4. Depth-12 Poseidon Merkle inclusion of `oldLeaf` === `stateRoot`
  5. `nullifierHash === Poseidon2(spendSecret, noteSalt)`
  6. `Num2Bits(96)` on `oldShares`, `withdrawnShares`, and `changeShares` (blocks BN254 modular overflow!)
  7. `oldShares === withdrawnShares + changeShares` AND `IsZero(withdrawnShares) === 0`
  8. `isZeroChange = IsZero(changeShares)`
  9. `newViewingKey = Poseidon2(newSpendSecret, DOMAIN_VK)`
  10. `newPre = Poseidon2(newViewingKey, newNoteSalt)`
  11. `rawNewLeaf = Poseidon3(newPre, changeShares, domain)`
  12. `newCommitment === (1 - isZeroChange) * rawNewLeaf`
  13. `extDataHashSq <== extDataHash * extDataHash`

#### Circuit 2: `NoirYieldAudit.circom` (~500 constraints, PSE `pot14`, `< 150ms` Chrome WASM)
- **Purpose:** True **Cryptographic ZK Selective Viewing-Key Disclosure**! Proves mathematically to a tax/compliance auditor that a specific `viewingKey` owns an on-chain `depositLeaf` AND generated an on-chain `nullifierHash` for `shares` — **WITHOUT revealing `spendSecret`** (so the auditor CANNOT spend any remaining `change-note`!).
- **Public Signals (5):** `[viewingKey, depositLeaf, nullifierHash, shares, domain]`
- **Private Signals (2):** `[spendSecret, noteSalt]`
- **Enforced Constraints:**
  1. `viewingKey === Poseidon2(spendSecret, DOMAIN_VK)`
  2. `depositLeaf === Poseidon3(Poseidon2(viewingKey, noteSalt), shares, domain)`
  3. `nullifierHash === Poseidon2(spendSecret, noteSalt)`
- **Verification:** Verified client-side via `snarkjs.groth16.verify(auditVkey, publicSignals, proof)` AND optionally on-chain via `NoirYieldAuditVerifier.sol` (`verifyProof` view call on BSC Testnet `0x08` ecPairing!), bundled inside the NoirWallet `signingMode: 'derived'` signed Audit Receipt (JSON + Markdown)!

### 4.4 Layer 3 — Smart Contracts on BSC Testnet Chain ID 97 (`packages/contracts`)
1. **`VenusVBNBAdapter.sol` (`IVenusYieldAdapter`):**
   - Points to **real Venus Protocol `vBNB`** (`0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c`) on BSC Testnet (`MockVenusVBNB` in local Hardhat tests).
   - `deposit()` payable → `vBNB.mint{value: msg.value}()`.
   - `withdraw(uint256 assets)` → calls `vBNB.redeemUnderlying(assets)`; if rounding/full-drain leaves <= 10 wei discrepancy or returns non-zero code, falls back safely to `vBNB.redeem(vBNB.balanceOf(address(this)))` and returns exact wei received.
   - `accrueInterest()` → calls `vBNB.accrueInterest()` before share pricing so live block-by-block Venus interest is always up-to-date.
   - `totalUnderlying()` → `vBNB.balanceOf(address(this)) * vBNB.exchangeRateStored() / 1e18` (+ any contract residual balance); `supplyRatePerBlock()` → live `vBNB.supplyRatePerBlock()`.
2. **`NoirYieldVault.sol` (Solidity `0.8.24`, ReentrancyGuard, Custom Errors):**
   - `TREE_DEPTH = 12` (4,096 leaves), `ROOT_HISTORY_SIZE = 256`, `VIRTUAL_SHARES = 1000`, `VIRTUAL_ASSETS = 1`, `MIN_DEPOSIT = 0.0005 ether`, `MAX_RELAYER_FEE_BPS = 500`, `MAX_SHARES_96 = (1 << 96) - 1`.
   - `immutable DOMAIN = PoseidonT3.hash([block.chainid, uint256(uint160(address(this)))])`.
   - **Functions:**
     - `depositToPrivateYield(uint256 preCommitment) external payable`
     - `createAtomicYieldLock(bytes32 hashlock, uint256 preCommitment, uint64 timelock) external payable`
     - `settleAtomicLockToYield(uint256 lockId, bytes32 preimage) external` (EVM `0x02` `sha256`, maker-blind on-chain leaf insertion into Venus!)
     - `expireAtomicLock(uint256 lockId) external` + `claimRefund() external` (pull-over-push immune to reverting makers!)
     - `privateWithdrawOrHarvest(a, b, c, root, nullifierHash, withdrawnShares, newCommitment, WithdrawExtData calldata ext) external` (EVM `0x08` `ecPairing` via `NoirYieldGroth16Verifier`, atomic `change-note` insertion, anti-MEV `extDataHash`, relayer fee enforcement, real Venus `vBNB` redemption!)
     - `donateYield() external payable` (permissionless real tBNB yield deposit straight into Venus `vBNB` without minting shares — transparent yield epoch distribution!)
     - View helpers: `totalManagedAssets()`, `sharePriceRay()`, `previewDeposit()`, `previewRedeem()`, `venusSupplyRatePerBlock()`, `isKnownRoot()`.
3. **Mandatory Adversarial Test Suite (>= 12 Automated Hardhat Tests):**
   - Full deposit → Venus interest accrual → partial yield harvest (`change-note`) → 2nd harvest/full exit using `change-note`!
   - `NoirYieldAudit` Groth16 proof passes for real owner & rejects wrong `viewingKey` / forged `depositLeaf` / mismatched `nullifierHash`!
   - Share inflation (`withdrawnShares + changeShares != oldShares` / `>= 2^96`) rejected by circuit!
   - Forged `newCommitment == 0` with `changeShares > 0` rejected by circuit!
   - MEV recipient hijack (1-bit mutation on `ext.recipient`) rejected by `ecPairing (0x08)`!
   - Relayer fee theft (`msg.sender != ext.relayer` when `relayerFeeBps > 0`) reverts `UnauthorizedRelayer`!
   - Double-spend `nullifierHash` reverts `NullifierAlreadySpent`!
   - Cross-domain replay (`domain` mismatch) reverts `InvalidProof`!
   - Re-used `hashlock` or `preCommitment` reverts!
   - Reverting Maker contract on expired lock still unblocked via pull-over-push `claimableRefunds`!
   - ERC-4626 first-depositor inflation donation attack neutralized by virtual offset!
   - 1-byte tampered NoirWallet derived-key audit signature rejected by `verifyMessageSignature`!

### 4.5 Layer 4 — `/api/judge-relay` & Award-Grade Frontend (`packages/web`) [Engineering Call #3 & #6]
- **`/api/judge-relay` (Strictly BSC Testnet Chain ID 97 Only, Nonce-Safe Queue + Pending-Nonce Retry):**
  - Never receives `spendSecret`, `noteSalt`, or Merkle paths!
  - Supported rate-limited actions (capped per IP & total daily testnet budget):
    1. `deposit`: sponsors `depositToPrivateYield(preCommitment)` with `0.001 tBNB` (wallet-less Judge Mode).
    2. `yieldEpoch`: sponsors `donateYield()` with `0.0002 tBNB` (**clearly labeled in UI as "On-Chain Venus Yield Epoch Boost (+20% demo epoch on top of Live ~5.28% Venus Base APY)"** so visible yield beats `vBNB` 1-unit rounding inside the 60s demo!).
    3. `relayWithdraw`: relays `privateWithdrawOrHarvest(...)` for **BOTH** wallet-less Judge Mode (`relayerFeeBps = 0`) **AND** connected MetaMask/NoirWallet users exiting to a **Fresh 0-History BSC Wallet** (`relayerFeeBps = 50` = 0.5%, giving connected users **true on-chain unlinkability** + exercising the on-chain relayer fee path!).
    4. `atomicLockDemo`: sponsors `createAtomicYieldLock` (`0.0005 tBNB`) + `settleAtomicLockToYield` (Testnet Maker demo — zero frozen tBNB!).
  - Concurrency safety: in-process promise mutex + `eth_getTransactionCount(..., "pending")` with up to 2 automatic retries on `nonce too low` / `replacement transaction underpriced`.
- **Frontend UX (4 Clean Workspaces + Persistent Privacy Boundary Telemetry Bar):**
  1. **Vault (Shield & Earn):** Dual-wallet header (NoirWallet Zcash + NoirWallet/MetaMask BSC + 1-Click Judge Mode), Deposit → Live Venus `vBNB` APY & Private Note Card → Partial Yield Harvest slider (`change-note`!) & Full Private Exit (Fresh BSC Wallet via Relayer OR Live 1Click ZEC Quote Bound via `zecMemoHash`).
  2. **Zcash Bridge & Script Desk:** Live bidirectional 1Click `ZEC ↔ BNB/USDC/USDT` quotes, strict ZIP-321 QR & 512B ZIP-302 memo inspector (with live transparent-memo rejection badge!), Zcash `OP_SHA256` + `OP_CLTV` P2SH `t3`/`t2` RedeemScript compiler + live BSC Testnet Atomic Lock Demo.
  3. **ZK Viewing-Key Audit:** One-click `NoirYieldAudit` Groth16 proof generation (`<150ms`, verified against on-chain `NoirYieldAuditVerifier` `ecPairing`!), NoirWallet `signingMode: 'derived'` attestation + 1-byte tamper verifier, exportable JSON/Markdown Tax Receipt, and live Zcash Mainnet (`/api/zcash/tx`) + BSC Testnet side-by-side TX inspector.
  4. **ZK Security & Attack Lab:** One-click live BSC Testnet `ecPairing (0x08)` negative controls (MEV Recipient Hijack, Double-Spend Nullifier, Invalid Merkle Root) + live Venus `vBNB` telemetry + Sourcify exact-match contract links.

---

## 5. Team Execution Plan & Hard Gates
- **Antigravity (Gemini 4 Neon XHigh — 0 ByKitsune credits):** Spec, Circom/Solidity architecture & review, full Next.js UI/UX polish (`impeccable` + `emil-design-eng` + `better-ui` + `better-colors` + `better-typography` + `animate`), live verification audit, Pitch & Demo Video Storyboard.
- **Hermes #1 (`.102`, `gpt-6.1-terra` default + `gpt-6-luna` sub-tasks, `max_turns 12`, strict `files_in_scope`):** Scoped build/compile/test mandates (`zcash-core` tests, Circom + `pot14` setup + `snarkjs` circuit tests, Hardhat adversarial contract tests, BSC Testnet deploy + Sourcify verification). Escalate to `gpt-6.2-sol` ONLY for targeted 1-shot hard ZK/Solidity debug.
- **Muse-2 (0 ByKitsune credits):** Independent blind QA review against HackQuest rubric before submission.
- **Hard Gates (Require Jallu's Explicit ACC):** (1) Approving this Design Doc, (2) Providing/approving BSC Testnet deployer/sponsor wallet (`0` mainnet cost) & Vercel deploy, (3) Public GitHub push, X post, and HackQuest submission.

## 6. What Is Left to the Builder
- Exact Solidity Poseidon library (`poseidon-solidity` vs `circomlibjs`-generated bytecode contract, provided outputs match `poseidon-lite` & Sourcify verifies exact-match cleanly).
- Exact Tailwind component composition, motion timings, and responsive layout polish within the obsidian + Zcash amber (`#F4B728`) + BNB gold (`#F0B90B`) design system.
- BSC Testnet faucet steps for funding the zero-value testnet deployer/relay wallet.
