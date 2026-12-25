# NoirYield — Shielded ZEC → Private BNB Chain Yield Vault

> **BNB Privacy Hackathon · Shielded Labs × NoirWallet Track (`Bringing ZEC to BNB Chain`)**  
> Turn idle shielded Zcash (`u1…`) into real BNB Chain DeFi yield (**Venus Protocol `vBNB`**) without linking your Zcash identity or exposing your compounding position — powered by **dual in-browser BN254 Groth16 WASM circuits** (`NoirYieldSpend` UTXO partial yield harvest + `NoirYieldAudit` cryptographic viewing-key disclosure), **both official NoirWallet SDKs**, **live 1Click ZEC↔BNB quotes**, and **native Zcash `OP_SHA256` + `OP_CLTV` P2SH atomic locks**.

---

## Why NoirYield?

Holding shielded ZEC today forces an all-or-nothing trade-off:
1. **0% Native DeFi Yield on Zcash:** Shielded ZEC sits idle unless unwrapped through a KYC exchange.
2. **Instant Doxxing on BNB Chain DeFi:** Even after routing shielded ZEC to BNB via 1Click or funding a NoirWallet EVM account, depositing into Venus or any BNB Chain money market from a public EOA permanently exposes your balance, deposit timing, compounding trajectory, and exit wallet on BscScan.
3. **Fixed-Denomination Mixers Cannot Accrue Dynamic Yield:** Classic fixed-amount pools (`0.002 BNB` in → `0.002 BNB` out) cannot handle continuously growing ERC-4626/Venus share prices, partial yield harvests, or tax/compliance selective disclosure.

### Competitive snapshot & security disclosure (23 Dec 2026)

- **HackQuest live census 23 Dec 2026:** 324 total hackathon entries · 22 ZEC/NoirWallet entries · **0 Yield Vaults**. Crowded slots are refuel/swap (9 projects), checkout (4 projects), and lending (4 projects); no other entry builds a shielded ZEC → private Venus yield vault.
- **Security disclosure (honest status — NoirYield V3.2 FINAL):** Testnet-only demo — do not use with real funds. Three sequential red-team/Astra audit cycles are **all patched in V3.2 FINAL (25 Dec 2026)**: Cycle 1 (`BNB-2612-006`: 1H/3M/1L), Cycle 2 (`BNB-2612-011`: 0C/2H/2M/1L — unique `issuanceId` bound into leaf & nullifierHash, `claimSettledEscrowNative` recovery credential, counterparty pinning, token-unit `quarantinedVTokens`/`quarantinedNativeWei` isolation, opt-in `EXIT_MODE_DUST_BURN = 2`), and Cycle 3 (`BNB-2612-012`: 0C/0H/1M/1L — beneficiary-authorized `minShares` on atomic lock conversion/escrow + fork-safe dynamic `EIP712_DOMAIN_SEPARATOR()`). Covered by **35/35 adversarial Hardhat tests**, **24/24 Groth16 circuit tests** ([`docs/CIRCUIT-AUDIT.md`](./docs/CIRCUIT-AUDIT.md)), **13/13 zcash-core tests**, **31/31 web tests** (**103/103 total**), and **6/6 interactive Attack Lab refusal scenarios**. Redeployed on BSC Testnet Chain 97 on 25 Dec 2026 (Sourcify v2 **6/6 `exact_match`**, `pnpm verify:live` **33/33 PASS**, 50 bps relayer fee verified on-chain, active organic yield note). Final blind re-audit `BNB-2612-013` is dispatched to confirm `GO`. Single-contributor Phase-2 beacon pending mainnet MPC ceremony. See [`JUDGES.md`](./JUDGES.md) for the complete claim-to-evidence map.

**NoirYield closes that gap end-to-end:**
- **Sticky DeFi TVL for BNB Chain:** Pooled deposits enter **real Venus Protocol `vBNB`** (`0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c` on BSC Testnet Chain ID 97 — live positive APY) via `VenusVBNBAdapter` with ERC-4626 virtual-share accounting.
- **Variable-Amount Yield-Bearing UTXO Notes (`NoirYieldSpend.circom`, 5,664 constraints):** Users own private issuance-bound share notes inside a Depth-12 Poseidon Merkle tree (`4,096` leaves per epoch, auto-rotating epochs with archived roots, `256`-root ring history). Harvest **only the earned yield** privately while an atomic **change-note** keeps principal compounding in Venus — or exit 100% principal + yield to a fresh 0-history BSC address or bound 1Click ZEC exit quote.
- **True Cryptographic Viewing-Key Selective Disclosure (`NoirYieldAudit.circom`, 1,240 constraints):** Zcash-style 2-key hierarchy (`viewingKey = Poseidon2(spendSecret, 7771337)`) lets holders generate a client-side Groth16 proof proving deposit→harvest ownership and realized yield to a tax/compliance auditor (verified on-chain via `NoirYieldVault.verifyAuditDisclosure()` including `leafExists[depositLeaf]`) **without ever disclosing `spendSecret`**.
- **First Dual-SDK NoirWallet Multichain Showcase:** Integrates **both** `@rhea-finance/zcash-wallet-adapter@0.2.12` (`fundingSource: 'shielded'`, `signingMode: 'derived'`, `WalletConnectZcashWalletAdapter` for mobile Zodl/Zashi, plus clearly badged `SandboxZcashAdapter`) **and** `@noir-wallet/sdk@2.1.0` (`chains/evm` EIP-6963 for BSC 97/56 + `chains/zcash` `verifyMessageSignature`).

---

## Architecture

```mermaid
flowchart LR
    U["ZEC Holder<br/>NoirWallet (u1… Shielded)<br/>@rhea-finance/zcash-wallet-adapter"] -->|"1Click ZEC↔BNB Live Quote<br/>OR Zcash OP_SHA256 P2SH (t3/t2)<br/>fundingSource: 'shielded'"| B["BSC Entry Rail<br/>NoirWallet EVM (EIP-6963) /<br/>Atomic Lock (EVM 0x02 SHA-256)"]
    B -->|"preCommitment = Poseidon2(vk, salt)<br/>On-Chain leaf = Poseidon3(pre, shares, DOMAIN)"| V["NoirYieldVault.sol<br/>(BSC Testnet Chain ID 97)<br/>Depth-12 Poseidon Merkle Tree"]
    V <-->|"mint() / redeem() / redeemUnderlying()<br/>Dust-Safe ~2.2e26 vBNB Full-Drain"| VEN["Real Venus Protocol vBNB<br/>0x2E7222e5…92CDe62c<br/>Live On-Chain APY"]
    V -->|"NoirYieldSpend Groth16 (4,925 constraints)<br/>ecPairing (0x08) · 340,555 gas full exit"| E["Fresh 0-History BSC Wallet<br/>(or 1Click BNB→ZEC zecMemoHash)"]
    V -.->|"Atomic Change-Note (Partial Harvest)"| V
    U -.->|"NoirYieldAudit Groth16 (978 constraints)<br/>0 spendSecret disclosed"| A["Selective Viewing-Key<br/>Tax / Compliance Auditor"]
```

For full cryptographic invariants, circuit wire specifications, Venus `2.2e26` exchange-rate full-drain math, and security hardening details, see [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md).

---

## Measured Benchmarks & Verification Evidence

| Component | Metric / Proof | Status |
|---|---|---|
| `@noiryield/zcash-core` | Strict ZIP-321/302 (512B pass / 513B reject, transparent-memo `TransparentMemoNotAllowedError`), Zcash P2SH `OP_SHA256`+`OP_CLTV` (`t3`/`t2`, CScriptNum 32-bit locktime), Noir SDK `verifyMessageSignature` + 1-byte tamper reject, V3.1 `issuanceId` helpers | **13/13 Vitest PASS** |
| `@noiryield/circuits` | `NoirYieldSpend(12)` (**5,664** `--O2` constraints), `NoirYieldAudit()` (**1,240** `--O2` constraints), PSE `ppot_0080_14.ptau` (`ZKey Ok!`), Circom `2.2.2`, formal audit [`docs/CIRCUIT-AUDIT.md`](./docs/CIRCUIT-AUDIT.md) | **24/24 Groth16 PASS** |
| `@noiryield/contracts` | `NoirYieldVault` V3.2 FINAL + `VenusVBNBAdapter` + verifiers + `PoseidonT3/T4` (Solidity `0.8.24`, `paris`, `viaIR: false`): closes ALL `BNB-2612-006`, `011`, and `012` findings; full exit **379,500 gas**, partial harvest + change-note **880,492 gas**, deposit **888,873 gas**, atomic lock settle **924,538 gas** | **35/35 Adversarial Hardhat PASS** |
| `@noiryield/web` | Next.js 15 App Router + `/proof` Proof Ledger + 6/6 Attack Lab + CSV/JSON/MD tax export + `/api/oneclick/*` + `/api/zcash/tx` + nonce-safe `/api/judge-relay` + browser WASM provers | **31/31 Vitest PASS**, `next build` exit 0 |
| Live E2E Audit CLI | `deploy-bsc-testnet.ts` → `run-live-demo-txs.ts` → `scripts/verify-live-bsc.mjs` (0 keys; includes 50 bps relayer fee, V3.2 epoch/nonce/token-unit residue check, organic yield note, multi-market leakage snapshot) | **33/33 live checks PASS** (Chain 97, 25 Dec 2026) |
| BSC Mainnet Leakage Study | `pnpm measure:leakage -- --accumulate` — hourly accumulator scanning `vBNB + vUSDT + vUSDC + Binance-Peg ZEC` + 4 DeFiLlama 90d APY & 50 bps breakeven benchmarks (`vUSDC 3.78% ~49d`, `vUSDT 3.54% ~52d`, `slisBNB 0.73% ~251d`, `vBNB 0.0185%`) | **VERIFIED** (`REPLAY_MATCH: true`) |

---

## Deployment Status & One-Command BSC Testnet Broadcast

- **Current Manifest:** [`packages/contracts/deployments/bscTestnet.json`](./packages/contracts/deployments/bscTestnet.json) (`chainId: 97`, live Venus `vBNB`: `0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c`, status: `deployed`). Contract addresses, Sourcify `exact_match` status and demo transaction hashes are recorded in the manifest; the NoirYieldVault address is listed below after each redeploy.
- **NoirYieldVault (Chain 97, V3.2 FINAL redeployed 25 Dec 2026):** `0xe2b691930A35b048123Bd388e26ced1341738F8D`
- **VenusVBNBAdapter (Chain 97):** `0x7109863da48d0D92E36cCD650B73755553127C8A`
- **Sourcify v2:** 6/6 contracts `exact_match` (runtime + creation). **Live audit:** `pnpm verify:live` → ALL LIVE CHECKS PASS (33/33).
- **Deploy, Verify Sourcify API v2 Exact-Match, Run Live Demo TXs & Audit (0 Mainnet Cost):**

```bash
export BSC_TESTNET_DEPLOYER_KEY="0x..." # Zero-value BSC Testnet burner (~0.05 free tBNB)
pnpm --filter @noiryield/contracts deploy:testnet
pnpm --filter @noiryield/contracts verify:sourcify
pnpm --filter @noiryield/contracts demo:testnet
pnpm verify:live
```

Once deployed, `packages/web` automatically activates live BSC Testnet vault calls, `/api/judge-relay` 1-click sponsorship, on-chain `verifyAuditDisclosure()`, and live Attack Lab `ecPairing (0x08)` negative controls.

---

## Quickstart & Independent Verification (Zero Keys Needed)

Requires Node.js `>= 22` and `pnpm >= 10`.

```bash
# 1. Install workspace dependencies
pnpm install

# 2. Build shared Zcash core package (runs automatically during @noiryield/web build on Vercel)
pnpm --filter @noiryield/zcash-core build

# 3. Run all 103 automated tests & strict TypeScript checks across all 4 packages
pnpm test
pnpm typecheck

# 4. Replay the BSC Mainnet leakage study snapshot (read-only, zero keys)
pnpm measure:leakage -- --replay-from 140982169 --replay-to 140992168

# 5. Verify Sourcify API v2 standard-JSON payload generation (6/6 contracts)
node packages/contracts/scripts/verify-sourcify.mjs --dry-run

# 6. Build and run the Next.js 15 Privacy DeFi Studio locally
pnpm --filter @noiryield/web build
pnpm --filter @noiryield/web start -p 3000
```

To independently audit a live BSC Testnet deployment with **zero private keys**:

```bash
pnpm verify:live
```

---

## Privacy & Trust-Boundary Disclosure

- **Private (Strictly Browser RAM / Zcash Shielded Pool — 0 Bytes Sent to Any Server):** `spendSecret`, `noteSalt`, Merkle paths (`pathElements`, `pathIndices`), Zcash Unified Address (`u1…`), new change-note secrets, and ephemeral demo recipient keys. `/api/judge-relay` recursively rejects any JSON payload containing secret field names (`HTTP 400 PrivateSecretForbidden`).
- **Public on BSC Testnet (Chain ID 97):** `preCommitment`, on-chain computed `leaf`, `stateRoot`, `nullifierHash`, `withdrawnShares`, `newCommitment`, `extDataHash`, relayer/recipient addresses, and pooled Venus `vBNB` TVL/APY.
- **Honest Cross-Chain Testnet/Mainnet Boundary:**
  - `NoirYieldVault` executes live on **BSC Testnet (Chain ID 97)** using real Venus Protocol `vBNB` (`0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c`) — zero mainnet funds are ever spent during demos.
  - 1Click quotes (`/api/oneclick/quote`) query live Mainnet `ZEC ↔ BNB / BSC USDC / BSC USDT` solver rates (`dry: true` by default). On `exitMode = 1`, the live 1Click ZEC exit quote is cryptographically bound via `zecMemoHash` inside Groth16 `extDataHash`, while BSC Testnet `tBNB` settles safely to the user's fresh 0-history BSC exit wallet (never burning testnet `tBNB` to an unwatched Mainnet deposit address).
  - Real Venus `vBNB` accrues live block-by-block APY (5.28% when measured on 18 Dec 2026; the current live rate is shown in the studio and whitepaper header); the optional `donateYield()` step in the 60-second Judge Mode is transparently labeled as a real on-chain Venus yield epoch distribution so judges can observe unmistakable positive realized profit within 1 block.
  - Groth16 Phase 2 keys use Ethereum Foundation's PSE Perpetual Powers of Tau (`ppot_0080_14.ptau`, 80+ contributions) with a documented single-contributor Phase 2 beacon for hackathon reproducibility; production mainnet requires a multi-party Phase 2 ceremony.

---

## License

[MIT](./LICENSE)
