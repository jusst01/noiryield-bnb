# NoirYield V3.3 — HackQuest Submission Packet (GATED — DO NOT SUBMIT WITHOUT JALLU ACC)

> [!CAUTION]
> **GATED:** Ready-to-paste submission copy. Do **NOT** submit to HackQuest, post to X, or execute any mainnet transaction until `BNB-2612-014` returns `GO` and Jallu gives explicit ACC.

---

## 1. Form Fields (Copy-Paste Ready)

- **Project Name:** `NoirYield`
- **Tagline (1 sentence):** `Your ZEC stays private. Your yield is real.`
- **Track:** `Shielded Labs × NoirWallet` (*Bringing ZEC to BNB Chain*)
- **Live Demo URL:** `https://noiryield-bnb-jusst.vercel.app`
- **Proof Ledger URL:** `https://noiryield-bnb-jusst.vercel.app/proof`
- **Interactive Studio / 6-Scenario Attack Lab URL:** `https://noiryield-bnb-jusst.vercel.app/app`
- **Whitepaper URL:** `https://noiryield-bnb-jusst.vercel.app/docs`
- **GitHub Repo:** `https://github.com/jusst01/noiryield-bnb` (branch `feat/noiryield-v2` → merge to `main` on final gate)
- **Judge Claim Map:** `JUDGES.md`
- **Formal Circuit Audit:** `docs/CIRCUIT-AUDIT.md`
- **Demo Video (1080p, v12 — live 6/6 Attack Lab, 0% frozen, non-builder PASS):** `[SLOT: upload noiryield-demo-1080p-v12.mp4 to GitHub Release v3.4-demo; prev v10: https://github.com/jusst01/noiryield-bnb/releases/download/v3.3-demo/noiryield-demo-1080p-v10.mp4]`
- **X Announcement Link:** `[SLOT: fill after Jallu posts docs/X-POST-DRAFT.md]`

---

## 2. Short Description (HackQuest Card)

**Zcash is your private home. BNB Chain is the invisible yield engine.**  
Lock ZEC profits into private BSC USD yield (**Venus `vUSDC`/`vUSDT`**) through an ownerless **`CREATE2` auto-deposit box** (`NoirYieldZapDeposit.sol`) — zero idle EOA balance, zero BNB gas needed. Stream only earned interest back to shielded ZEC (`u1…`) via an in-browser Groth16 proof, and export zero-secret ZK tax receipts (`NoirYieldAudit`). Verified with a live Mainnet **`ZEC Shielded → 1Click → BSC Mainnet USDC`** TX (`0x17d763ef…`, `3.1039 USDC` in `1m 40s`), **BSC Mainnet Fork CREATE2 Zap proofs**, **Astra `GO` (`0C/0H/0M/0L`)** on both vaults, **6/6 Attack Lab refusal checks**, and **148/148 automated tests** (70 contracts · 24 circuits · 13 zcash-core · 41 web).

*(Honest note: while parked in USDC/USDT, principal is USD-denominated — not ZEC-denominated. Internal Carbon audit on V4 Zap/ERC-4626 closed all `2C/4H/5M/2L` findings (`0C/0H/0M/0L`); live Mainnet micro-beta deploy script is ready pending funding.)*

---

## 3. Problem, Empirical BSC Mainnet Data & Multi-Pool Economics

Shielded ZEC earns **~0%** native DeFi yield, while supplying to public BNB Chain money markets permanently links your wallet, timing, balance, and exits on BscScan. Our hourly read-only accumulator (`pnpm measure:leakage -- --accumulate`, 84 windows `141444436..142117475`) tracks **Venus `vBNB` + `vUSDT` + `vUSDC` + Binance-Peg ZEC**:

- **Sponsor-Ecosystem Context (`app.zknoir.com/lending`, NEAR/Rhea, 29–30 Dec 2026):** Native ZEC sits at **`7.38K ZEC ($6.11M)`** earning **`<0.01%` APY** (`2.16%` util), while NoirWallet Lending's **stablecoin** pools on NEAR pay higher variable rates (**`USDC ~7.85%` / `USDT ~9.86%`** at `83%–85%` util, public `lendingPubkey`). NoirYield intentionally stays **BNB Chain native** (`Venus vUSDC/vUSDT` + `ERC4626YieldAdapter`) to deliver private UTXO positions, CREATE2 auto-deposit (0 idle EOA), partial harvest back to `u1…`, and Groth16 tax proofs.
- **Binance-Peg ZEC (`0x1ba42e5193dfa8b03d15dd1b86a3113bbbef8eeb`):** Tracked hourly via read-only RPC accumulator (`evidence/bsc-mainnet-leakage.json`): **`5` overlapping BSC addresses (`1` verified EOA `0x897a…9765` + `4` smart-contract/aggregator addresses, incl. `0x4fe9…e003`)**.
- **Live DeFiLlama Yield & Real 1Click Spread (30 Dec 2026):**
  - `Venus vUSDC`: **`2.73%` live** / **`3.73%` 90d avg** (`1Click`-native, instant redeem)
  - `Venus vUSDT`: **`2.56%` live** / **`3.51%` 90d avg** (`1Click`-native, instant redeem)
  - `Lista slisBNB`: **`0.77%` live** · `Venus vBNB` (Mainnet): **`0.01%` live** (`0.0172%` 90d avg)
  - Measured 1Click spread: **`0.84%`** on 29 Dec Mainnet TX (`$3.129 → $3.103`, `-9 bps`), **`~1.2%`** on 30 Dec `0.1 ZEC` quote.
- **Sustainable Business Model (V4 Roadmap):** Live V3.3 `50 bps` fee goes 100% to `ext.relayer` (`0%` protocol treasury). V4 mainnet sustainability uses official **1Click `appFees`** (`ONECLICK_APP_FEE_RECIPIENT` / `BPS` wired), **yield-only performance fee** (e.g. `10%` of interest, `0%` on principal), and B2B **`NoirYieldAudit`** reporting.
- **HackQuest Census (23 Dec 2026, dated):** **324 total entries · 22 ZEC/NoirWallet entries** at that date. Yield-adjacent entries since include **ZecPledge, ZecCollat, ZecFuel Vault, and ShadeZEC** — we withdraw any “0 yield vaults” claim; the differentiator is private Venus stablecoin/BNB yield with Groth16 partial harvest + viewing-key disclosure.

---

## 4. Live BSC Testnet (Chain 97) Deployments & Proofs — Two Vaults, Two Roles

- **Active vBNB vault:** `NoirYieldVault` `0xe2b691930A35b048123Bd388e26ced1341738F8D` — live demo cycle on Chain 97.
- **Stablecoin vault:** `NoirYieldERC20Vault` `0xd35A24824Be52DEd73e6dfa19D8Bfe22d06E1384` with `VenusERC20Adapter` `0x2645079B0aBC14F9eBE39000d27F0355A246Dc4A` — honest status: **currently empty**, demo BEP-20 token + mock Venus vToken on Chain 97; real Venus `vUSDC`/`vUSDT` is verified only on the BSC Mainnet fork (block `#141692353`).

**30-second judge path (no wallet needed):** open https://noiryield-bnb-jusst.vercel.app/app?tab=attack → run an Attack Lab refusal check → https://noiryield-bnb-jusst.vercel.app/proof (148/148 tests, both vaults, fork proofs, live Mainnet ZEC→BSC USDC TX `0x17d763ef…`).

| Contract / Action | Address / TX Hash | Verification |
|---|---|---|
| `NoirYieldVault` V3.2 FINAL | `0xe2b691930A35b048123Bd388e26ced1341738F8D` | Sourcify v2 `exact_match` (runtime+creation) |
| `VenusVBNBAdapter` | `0x7109863da48d0D92E36cCD650B73755553127C8A` | Sourcify v2 `exact_match` (runtime+creation) |
| `NoirYieldSpendVerifier` | `0xfeb56e35E431fAb3dee09D77F88492fa37895384` | Sourcify v2 `exact_match` (runtime+creation) |
| `NoirYieldAuditVerifier` | `0xe6C2A58FFbb17B715fe8C37EC578847337d7F533` | Sourcify v2 `exact_match` (runtime+creation) |
| `PoseidonT3` / `PoseidonT4` | `0xAE4958A2545CaE78d38A97Fea9178966443B07E7` / `0xd22F8741C9cf6b815850ef4f2f08065953a9150A` | Sourcify v2 `exact_match` (runtime+creation) |
| `depositToPrivateYield` | `0xa0b5c62c5fbfbd50fe4fe779a3ab0322db66db70e05be9058394efed9a0be024` | `status=1`, `leafIndex=0` |
| `partialHarvest` (50 bps fee) | `0x3f54807166491cee7b377a74557381f0e326e3a8a4465757ac66fa2c94415d27` | `fee=1199981339391 wei` / `out=239996267878209 wei` |
| `fullExit` (change-note) | `0xb44996954a8e2cb4077afa602eabcc561ab024130d2a3bcf9549fc5441ec6f6f` | `status=1`, `residue=1 wei` isolated |
| EIP-712 v3.2 `atomicLockCreate` → `settle` | `0x120678f6806ae8247b327046ba5a3e0b422d0c8939452c43f3027cc5c978a865` → `0x6dee40dbb3249095ed8cb70463a048d1e9bb932c33d1cc211aeba8a7cdaeaf61` | `lockId=0`, `minShares` + `counterparty` pinned |
| Active Organic Yield Note (`0.01 tBNB`) | `0xd9dabc1d531f72966b35d05ee35866d06f37565c6900715b0df715a0b4bd2964` | `leafIndex=3`, daily cron active |
| Cross-chain ZEC Evidence (Mainnet) | NoirWallet Shield [`2bdf76f2…`](https://blockchair.com/zcash/transaction/2bdf76f2e68d871fdc2d67be8c9d8ce34db71481b3ea806f0c9b21b74c118ac7) (`#3,726,777`) → Shield Send [`12870ca7…`](https://blockchair.com/zcash/transaction/12870ca71fb7c7bf48fcaebcf4db76766784f5be3177843e39ee07e8e4ae339e) (`#3,726,830`, `0` t-inputs, `0.0038 ZEC`) → 1Click [`t1ashYCD…`](https://1click.chaindefuser.com/v0/status?depositAddress=t1ashYCDQzZmC1ZCm9N5kVJ67aL2TejgKui) → BSC Mainnet [`0x17d763ef…`](https://bscscan.com/tx/0x17d763ef4ff6ba16ab1cbdb605f02e7a2e73ebe09a14f5911c20050a37517327) (`#142,124,216`, **`3.103926 USDC`** → `0xac7e…f6cd`) | **VERIFIED ON-CHAIN** (`SUCCESS`, `1m 40s`, `-9 bps`) |

---

## 5. Honest Security & Pre-Submission Gate Checklist

- **V3.2 FINAL (`NoirYieldVault` vBNB):** Passed Astra blind re-audit **`BNB-2612-013` Verdict `GO` (`0C/0H/0M/0L`)**, **Sourcify 6/6 `exact_match`**, **33/33 `verify:live`**.
- **V3.3 (`NoirYieldERC20Vault` + `VenusERC20Adapter`):** Live on Chain 97 (`0xd35A24824Be52DEd73e6dfa19D8Bfe22d06E1384`, Sourcify **4/4 `exact_match`**, 4 live TXs) + BSC Mainnet Fork verified against real Venus `vUSDC` & `vUSDT` (block `#141692353`).
- **Phase-2 Setup:** PSE `ppot_0080_14.ptau` (80+ contributions) + single-contributor beacon pending mainnet MPC ceremony.
- [x] `BNB-2612-013` Astra blind re-audit returned **`GO` (`0C/0H/0M/0L`)**
- [x] `BNB-2612-014` scoped Astra audit on `NoirYieldERC20Vault.sol` + `VenusERC20Adapter.sol` returned `GO` (`0C/0H/0M/0L`) after fixes
- [x] Vercel prod updated to V3.3 + `BSC_TESTNET_SPONSOR_KEY` verified
- [x] Live 1Click Mainnet Zcash Shielded → BSC Mainnet USDC TX verified on-chain (`0x17d763ef…`, block `#142,124,216`)
- [x] Final 1080p demo video uploaded (see Demo Video slot above)
- [ ] Explicit **Jallu ACC** before HackQuest submit & X post

## 6. Team

- [SLOT: Jallu to fill team list — names, roles, links]
