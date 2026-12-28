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
- **Demo Video (1080p):** https://github.com/jusst01/noiryield-bnb/releases/download/v3.3-demo/noiryield-demo-1080p-v10.mp4
- **X Announcement Link:** `[SLOT: fill after Jallu posts docs/X-POST-DRAFT.md]`

---

## 2. Short Description (HackQuest Card)

NoirYield lets shielded ZEC earn **private stablecoin yield** (`USDC`/`USDT` via Venus Core Pool) — and native BNB yield (`Venus vBNB`) — without exposing your identity or compounding balance. NoirYield V3.3 combines dual in-browser BN254 Groth16 circuits (`NoirYieldSpend` issuance-bound partial harvest with atomic change-notes + `NoirYieldAudit` viewing-key disclosure & CSV/JSON/MD tax exports), both official NoirWallet SDKs, EIP-712 v3.2 counterparty-pinned `OP_SHA256` atomic locks with `minShares` protection & beneficiary native recovery, token-unit residue isolation, and a live 50 bps permissionless relayer — verified by **124/124 automated tests (54 contracts · 24 circuits · 13 zcash-core · 33 web)**, **6/6 Attack Lab refusal checks**, **Sourcify v2 6/6 + 4/4 `exact_match`**, **live BSC Mainnet Fork proofs against real Venus `vUSDC`/`vUSDT`**, **Astra `BNB-2612-013` `GO` (`0C/0H/0M/0L`)**, and **33/33 zero-key live checks**.

---

## 3. Problem, Empirical BSC Mainnet Data & Multi-Pool Economics

Shielded ZEC earns **0%** native DeFi yield, while supplying to public BNB Chain money markets permanently links your wallet, timing, balance, and exits on BscScan. Our hourly read-only accumulator (`pnpm measure:leakage -- --accumulate`, latest window `141444436..141454435`) tracks **Venus `vBNB` + `vUSDT` + `vUSDC` + Binance-Peg ZEC**:

- **Binance-Peg ZEC (`0x1ba42e5193dfa8b03d15dd1b86a3113bbbef8eeb`):** **`64,390+` transfers** (`8,111.84+ ZEC`, **`~$9.5M/day` run-rate**, `2,864+` unique addresses) tracked across 13 rolling hourly windows (16.25h). **`46.67%` Venus round-trips** and **1 real BSC Mainnet ZEC∩Venus overlap (`0x4fe9…e003`)** captured directly from public RPC logs.
- **90-Day Yield & 50 bps Relayer Breakeven (DeFiLlama):**
  - `Venus vUSDC`: **`3.7764%`** (~49 days breakeven — 1Click `ZEC→USDC` ready)
  - `Venus vUSDT`: **`3.5446%`** (~52 days breakeven — 1Click `ZEC→USDT` ready)
  - `Lista slisBNB`: **`0.7272%`** (~251 days breakeven)
  - `Venus vBNB` (Mainnet): **`0.0185%`** (honestly noted vs `5.42%` Chain 97 Testnet demo rate)
  - Idle shielded ZEC: **`0.0000%`**
- **HackQuest Census (23 Dec 2026, dated):** **324 total entries · 22 ZEC/NoirWallet entries** at that date. Yield-adjacent entries since include **ZecPledge, ZecCollat, ZecFuel Vault, and ShadeZEC** — we withdraw any “0 yield vaults” claim; the differentiator is private Venus stablecoin/BNB yield with Groth16 partial harvest + viewing-key disclosure.

---

## 4. Live BSC Testnet (Chain 97) Deployments & Proofs — Two Vaults, Two Roles

- **Active vBNB vault:** `NoirYieldVault` `0xe2b691930A35b048123Bd388e26ced1341738F8D` — live demo cycle on Chain 97.
- **Stablecoin vault:** `NoirYieldERC20Vault` `0xd35A24824Be52DEd73e6dfa19D8Bfe22d06E1384` with `VenusERC20Adapter` `0x2645079B0aBC14F9eBE39000d27F0355A246Dc4A` — honest status: **currently empty**, demo BEP-20 token + mock Venus vToken on Chain 97; real Venus `vUSDC`/`vUSDT` is verified only on the BSC Mainnet fork (block `#141692353`).

**30-second judge path (no wallet needed):** open https://noiryield-bnb-jusst.vercel.app/app?tab=attack → run an Attack Lab refusal check → https://noiryield-bnb-jusst.vercel.app/proof (124/124 tests, both vaults, fork block).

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
| Cross-chain ZEC Evidence | `[SLOT: optional live 1Click $5 mainnet TX with Jallu ACC]` | Offline ZIP-225/244 self-test PASS |

---

## 5. Honest Security & Pre-Submission Gate Checklist

- **V3.2 FINAL (`NoirYieldVault` vBNB):** Passed Astra blind re-audit **`BNB-2612-013` Verdict `GO` (`0C/0H/0M/0L`)**, **Sourcify 6/6 `exact_match`**, **33/33 `verify:live`**.
- **V3.3 (`NoirYieldERC20Vault` + `VenusERC20Adapter`):** Live on Chain 97 (`0xd35A24824Be52DEd73e6dfa19D8Bfe22d06E1384`, Sourcify **4/4 `exact_match`**, 4 live TXs) + BSC Mainnet Fork verified against real Venus `vUSDC` & `vUSDT` (block `#141692353`).
- **Phase-2 Setup:** PSE `ppot_0080_14.ptau` (80+ contributions) + single-contributor beacon pending mainnet MPC ceremony.
- [x] `BNB-2612-013` Astra blind re-audit returned **`GO` (`0C/0H/0M/0L`)**
- [x] `BNB-2612-014` scoped Astra audit on `NoirYieldERC20Vault.sol` + `VenusERC20Adapter.sol` returned `GO` (`0C/0H/0M/0L`) after fixes
- [ ] Vercel prod updated to V3.3 + `BSC_TESTNET_SPONSOR_KEY` verified
- [ ] Optional: attach 1 live `$5` 1Click Mainnet ZEC→BNB TX (Jallu ACC)
- [x] Final 1080p demo video uploaded (see Demo Video slot above)
- [ ] Explicit **Jallu ACC** before HackQuest submit & X post

## 6. Team

- [SLOT: Jallu to fill team list — names, roles, links]
