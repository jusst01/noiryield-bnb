# NoirYield — Shielded ZEC → Private BNB Chain Yield Vault

> **BNB Privacy Hackathon · Shielded Labs × NoirWallet Track (`Bringing ZEC to BNB Chain`)**  
> Turn idle shielded Zcash (`u1…`) into real BNB Chain DeFi yield (**Venus Protocol `vBNB`**) without linking your Zcash identity or exposing your compounding position — powered by **dual in-browser BN254 Groth16 WASM circuits** (`NoirYieldSpend` UTXO partial yield harvest + `NoirYieldAudit` cryptographic viewing-key disclosure), **both official NoirWallet SDKs**, **live 1Click ZEC↔BNB quotes**, and **native Zcash `OP_SHA256` + `OP_CLTV` P2SH atomic locks**.

> **Demo video (1080p, v12 — Attack Lab 6/6 live, 0% frozen, non-builder PASS):** `[upload noiryield-demo-1080p-v12.mp4 to GitHub Release v3.4-demo; previous v10: https://github.com/jusst01/noiryield-bnb/releases/download/v3.3-demo/noiryield-demo-1080p-v10.mp4]`
>
> **30-second judge path (no wallet needed):** open [`/app?tab=attack`](https://noiryield-bnb-jusst.vercel.app/app?tab=attack) → run any Attack Lab refusal check (no wallet connection required) → follow the Proof Ledger link to [`/proof`](https://noiryield-bnb-jusst.vercel.app/proof) and check the **148/148** tests (`70` contracts · `24` circuits · `13` zcash-core · `41` web), both vaults, Mainnet fork proofs, and verified live Mainnet ZEC→BSC USDC TX (`0x17d763ef…`).

---

## Why NoirYield?

Holding shielded ZEC today forces an all-or-nothing trade-off:
1. **0% Native DeFi Yield on Zcash:** Shielded ZEC sits idle unless unwrapped through a KYC exchange.
2. **Instant Doxxing on BNB Chain DeFi:** Even after routing shielded ZEC to BNB via 1Click or funding a NoirWallet EVM account, depositing into Venus or any BNB Chain money market from a public EOA permanently exposes your balance, deposit timing, compounding trajectory, and exit wallet on BscScan.
3. **Fixed-Denomination Mixers Cannot Accrue Dynamic Yield:** Classic fixed-amount pools (`0.002 BNB` in → `0.002 BNB` out) cannot handle continuously growing ERC-4626/Venus share prices, partial yield harvests, or tax/compliance selective disclosure.

### Addressable Market, Ecosystem Impact & Unit Economics

Live hourly read-only RPC accumulation on BSC Mainnet (`pnpm measure:leakage -- --accumulate`, `84` rolling windows / `840,000` blocks / `105.05h`) quantifies real demand and privacy exposure directly on-chain:
- **Measured ZEC Liquidity on BNB Chain:** **`357,386` Binance-Peg ZEC transfers** (**`41,176.39 ZEC`**) across **`9,542` unique public addresses**.
- **Measured Public Venus Exposure:** Hourly BSC Mainnet RPC accumulator (`evidence/bsc-mainnet-leakage.json`) tracks Binance-Peg ZEC transfers and Venus Core Pool round-trips — identifying **`5` overlapping BSC addresses (`1` verified EOA `0x897a…9765` + `4` smart-contract/aggregator addresses, incl. `0x4fe9…e003`)**.
- **Honest Sponsor-Ecosystem Comparison (`app.zknoir.com/lending`, NEAR/Rhea, 29–30 Dec 2026):** Native ZEC supplied sits at **`7.38K ZEC ($6.11M)`** earning **`<0.01%` APY** (`2.16%` utilization, `$0` daily rewards), while its **stablecoin** markets pay higher variable rates (**`USDC ~7.85%` / `USDT ~9.86%`** at `83%–85%` utilization, publicly linked to `lendingPubkey` on NEAR). NoirYield is **not** a ZEC-lending replacement or wrapper over NEAR — it runs **directly on BNB Chain** with private UTXO positions, ownerless **`CREATE2` auto-deposit** (`NoirYieldZapDeposit.sol`, 0 idle EOA, 0 user BNB gas), Groth16 partial harvest back to `u1…`, and viewing-key tax proofs.
- **Honest ZEC Price Risk:** While funds sit in BSC `USDC`/`USDT` vaults, principal is **USD-denominated** (not ZEC-denominated). Users choose NoirYield for **private USD profit-locking & yield**, not as a zero-risk ZEC-denominated savings account.
- **Three Target User Segments:** (1) **ZEC Profit-Lock & Private USD Yield** (`ZEC → CREATE2 Zap → Venus vUSDC 2.74% live / 3.73% 90d avg`, `vUSDT 2.54% live / 3.51% 90d avg` — **honest 1Click spread `~0.84%–1.2%` per leg**), (2) **ZEC BNB / LST Holders** (`NoirYieldVault` `vBNB` demo on Chain 97), and (3) **Tax-Compliant Traders & Treasuries** (Groth16 `NoirYieldAudit` viewing-key proofs + zero-secret CSV tax ledger).
- **Sustainable Business Model (V4 Roadmap — Distinct from Live V3.3 Relayer Fee):** Live V3.3 charges **`50 bps` on `ext.relayer`** (permissionless gas reimbursement, `0%` protocol treasury). V4 mainnet monetization uses: (1) official **NEAR Intents 1Click `appFees`** (wired via opt-in `ONECLICK_APP_FEE_RECIPIENT` + `ONECLICK_APP_FEE_BPS` env vars), (2) **yield-only performance fee** (e.g. `10%` of earned interest, `0%` on principal), and (3) B2B **`NoirYieldAudit`** compliance/tax reporting.
- **Three-Sided Sponsor Flywheel:** **Shielded Labs / Zcash** keeps capital ZEC-aligned (yield flows back to shielded `u1…` instead of permanent capital flight); **NoirWallet** gains daily shielded-yield utility beyond 0% cold storage; **BNB Chain / Venus** captures net-new privacy-preserving TVL.

### Competitive snapshot & security disclosure (26 Dec 2026)

- **HackQuest live census 23 Dec 2026:** 324 total hackathon entries · 22 ZEC/NoirWallet entries at that date. That census is now stale as a uniqueness claim: yield-adjacent entries since include **ZecPledge, ZecCollat, ZecFuel Vault, and ShadeZEC**, so we no longer claim “0 yield vaults.” NoirYield's differentiator is the specific combination: shielded ZEC → private Venus stablecoin/BNB yield with Groth16 partial harvest and viewing-key disclosure.
- **Security disclosure (honest status — NoirYield V4 Pre-Mainnet):** Testnet-only demo — do not use with real funds. **`NoirYieldVault` V3.2 FINAL (`vBNB`, `0xe2b691930A35b048123Bd388e26ced1341738F8D`) PASSED final Astra blind re-audit `BNB-2612-013` (`GO`, `0C/0H/0M/0L`)**. **V3.3** `NoirYieldERC20Vault` + `VenusERC20Adapter` passed scoped Astra re-audit **`BNB-2612-014` (`GO`, `0C/0H/0M/0L`)**. **V4** adds ownerless **`NoirYieldZapDeposit.sol`** (`CREATE2` auto-deposit) & **`ERC4626YieldAdapter.sol`**, audited internally by **Carbon (`2C/4H/5M/2L` → ALL CLOSED, `0C/0H/0M/0L`)**. Covered by **148/148 automated tests** (**70/70 Solidity**, **24/24 Circom**, **13/13 zcash-core**, **41/41 web**), and **6/6 Attack Lab refusal scenarios**. Single-contributor Phase-2 beacon pending mainnet MPC ceremony. See [`JUDGES.md`](./JUDGES.md).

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
    V -->|"NoirYieldSpend Groth16 (5,664 constraints)<br/>ecPairing (0x08) · 340,555 gas full exit"| E["Fresh 0-History BSC Wallet<br/>(or 1Click BNB→ZEC zecMemoHash)"]
    V -.->|"Atomic Change-Note (Partial Harvest)"| V
    U -.->|"NoirYieldAudit Groth16 (1,240 constraints)<br/>0 spendSecret disclosed"| A["Selective Viewing-Key<br/>Tax / Compliance Auditor"]
```

For full cryptographic invariants, circuit wire specifications, Venus `2.2e26` exchange-rate full-drain math, and security hardening details, see [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md).

---

## Measured Benchmarks & Verification Evidence

| Component | Metric / Proof | Status |
|---|---|---|
| `@noiryield/zcash-core` | Strict ZIP-321/302 (512B pass / 513B reject, transparent-memo `TransparentMemoNotAllowedError`), Zcash P2SH `OP_SHA256`+`OP_CLTV` (`t3`/`t2`, CScriptNum 32-bit locktime), Noir SDK `verifyMessageSignature` + 1-byte tamper reject, V3.1 `issuanceId` helpers | **13/13 Vitest PASS** |
| `@noiryield/circuits` | `NoirYieldSpend(12)` (**5,664** `--O2` constraints), `NoirYieldAudit()` (**1,240** `--O2` constraints), PSE `ppot_0080_14.ptau` (`ZKey Ok!`), Circom `2.2.2`, formal audit [`docs/CIRCUIT-AUDIT.md`](./docs/CIRCUIT-AUDIT.md) | **24/24 Groth16 PASS** |
| `@noiryield/contracts` | `NoirYieldVault` V3.2 (`BNB-2612-013` **GO**) + `NoirYieldERC20Vault` V3.3 (`BNB-2612-014` **GO**) + **`NoirYieldZapDeposit.sol`** (**10/10**) + **`ERC4626YieldAdapter.sol`** (**6/6**), Carbon internal audit **`0C/0H/0M/0L`** | **70/70 Adversarial Hardhat PASS** |
| BSC Mainnet Fork (`vUSDC`/`vUSDT`) | `pnpm --filter @noiryield/contracts test:fork:vusdc` — live BSC Mainnet fork block `#141692353` against real Venus **`vUSDC`** (`0xecA8…67C8`) & **`vUSDT`** (`0xfD58…0255`): organic `exchangeRateStored` accrual + Groth16 30% harvest (`50 bps` fee) + full exit (`shares=0`) | **2/2 Real Pools VERIFIED** ([`evidence/mainnet-fork-vusdc-proof.json`](./evidence/mainnet-fork-vusdc-proof.json)) |
| `@noiryield/web` | Next.js 15 App Router + `PrivateYieldZapPlanner` + bidirectional `1Click` (`USDC/USDT ↔ ZEC`) + `appFees` + rate-limited proxy + `/proof` + 6/6 Attack Lab | **41/41 Vitest PASS**, `next build` exit 0 |
| Live E2E Audit CLI | `pnpm verify:live` (0 keys) on locked V3.2 `vBNB` Chain 97 vault + live Chain 97 `dUSDC` TXs (`bscTestnetUsdc.json`) | **33/33 live checks PASS** |
| Live Mainnet Cross-Chain Proof (`ZEC → BSC USDC`) | NoirWallet Shield `2bdf76f2…` (`#3,726,777`, v6) → Shield Send `12870ca7…` (`#3,726,830`, v6, **0 transparent inputs**, `0.0038 ZEC`) → 1Click `t1ashYCD…` (`SUCCESS`, `1m 40s`, `-9 bps`) → BSC Mainnet `0x17d763ef…` (`#142,124,216`, **`3.103926 USDC`** → `0xac7e…f6cd`) | **VERIFIED ON-CHAIN** ([`evidence/mainnet-1click-proof.json`](./evidence/mainnet-1click-proof.json)) |
| BSC Mainnet Leakage Study | `pnpm measure:leakage -- --accumulate` — hourly rolling RPC accumulator (`evidence/bsc-mainnet-leakage.json`): DeFiLlama 90d avg (`vUSDC 3.73%`, `vUSDT 3.51%`, `slisBNB 0.72%`, `vBNB 0.0172%`) & live (`vUSDC 2.74%`, `vUSDT 2.54%`) | **VERIFIED** (`REPLAY_MATCH: true`) |

---

## Deployment Status & One-Command BSC Testnet Broadcast

- **Current Manifest:** [`packages/contracts/deployments/bscTestnet.json`](./packages/contracts/deployments/bscTestnet.json) (`chainId: 97`, live Venus `vBNB`: `0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c`, status: `deployed`). Contract addresses, Sourcify `exact_match` status and demo transaction hashes are recorded in the manifest; the NoirYieldVault address is listed below after each redeploy.
- **Active vBNB vault — `NoirYieldVault` (Chain 97, V3.2 FINAL — LOCKED, Astra `BNB-2612-013` GO):** `0xe2b691930A35b048123Bd388e26ced1341738F8D` (Sourcify v2 **6/6 `exact_match`**, `pnpm verify:live` **33/33 PASS**). This is the vault with the live demo cycle on Chain 97.
- **VenusVBNBAdapter (Chain 97):** `0x7109863da48d0D92E36cCD650B73755553127C8A`
- **Stablecoin vault — `NoirYieldERC20Vault` (Chain 97, V3.3 BEP-20 `USDC`/`USDT` — [`bscTestnetUsdc.json`](./packages/contracts/deployments/bscTestnetUsdc.json)):** `0xd35A24824Be52DEd73e6dfa19D8Bfe22d06E1384` (Sourcify v2 **4/4 `exact_match`**; reuses locked `PoseidonT3/T4` & Groth16 verifiers). Honest status: this Chain 97 instance is **currently empty** and runs on a **demo BEP-20 token + mock Venus vToken** (Chain 97 Venus stablecoin markets pay 0); the real-Venus `vUSDC`/`vUSDT` verification is the BSC Mainnet fork proof at block `#141692353`, not live Chain 97 yield.
- **VenusERC20Adapter (Chain 97):** `0x2645079B0aBC14F9eBE39000d27F0355A246Dc4A` (paired with `NoirYieldERC20Vault` `0xd35A24824Be52DEd73e6dfa19D8Bfe22d06E1384` in `bscTestnetUsdc.json`)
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

# 3. Run all 129 automated tests (contracts 54, circuits 24, zcash-core 13, web 38) & strict TypeScript checks across all 4 packages
pnpm test
pnpm typecheck

# 3b. Replay BSC Mainnet fork verification against real Venus vUSDC & vUSDT (zero keys)
pnpm --filter @noiryield/contracts test:fork:vusdc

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
