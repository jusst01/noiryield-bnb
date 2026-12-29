# JUDGES.md — NoirYield V3.3 (Multi-Asset BNB + USDC/USDT) Verification & Claim Map

> **Track:** BNB Privacy Hackathon — Shielded Labs × NoirWallet (`Bringing ZEC to BNB Chain`)  
> **Network Status:** Live on **BSC Testnet (Chain ID 97)** using real Venus Protocol `vBNB` (`0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c`) + hourly read-only BSC Mainnet (Chain 56) multi-market leakage & yield study (`vBNB + vUSDT + vUSDC + Binance-Peg ZEC`). **Zero mainnet user funds at risk.**  
> **Live App:** `https://noiryield-bnb-jusst.vercel.app` · **Proof Ledger:** `/proof` · **Whitepaper:** `/docs` · **Interactive Studio & 6/6 Attack Lab:** `/app`

> **30-second judge path (no wallet needed):** [`/app?tab=attack`](https://noiryield-bnb-jusst.vercel.app/app?tab=attack) → run an Attack Lab refusal check → [`/proof`](https://noiryield-bnb-jusst.vercel.app/proof) for 129/129 tests (54/24/13/38), both vaults, fork block `#141692353`, and verified live Mainnet ZEC→BSC USDC TX (`0x17d763ef…`).

---

## 1. One-Command Zero-Key Verification

```bash
# 1. Run all 129 automated tests across 4 packages (contracts 54, circuits 24, zcash-core 13, web 38)
pnpm test && pnpm typecheck

# 1b. Replay BSC Mainnet Fork verification against real Venus vUSDC & vUSDT (zero keys)
pnpm --filter @noiryield/contracts test:fork:vusdc

# 2. Replay 33 live checks against BSC Testnet Chain 97 (0 private keys required)
pnpm verify:live

# 3. Replay BSC Mainnet multi-market empirical snapshot (vBNB+vUSDT+vUSDC+Binance-Peg ZEC)
pnpm measure:leakage -- --replay-from 141444436 --replay-to 141454435

# 4. Run offline Zcash Testnet (TAZ) ZIP-225 v5 / ZIP-244 OP_SHA256 HTLC self-test
node scripts/zcash-testnet-htlc.mjs --self-test
```

---

## 2. Claim → Verifiable Evidence Matrix

| Claim | Where to Verify (1-Click / CLI) | Status |
|---|---|---|
| **Shielded ZEC → private Venus yield (stablecoin-first)** | HackQuest census (23 Dec 2026): **324 total entries**, **22 ZEC/NoirWallet entries** at that date — now stale as a uniqueness claim: yield-adjacent entries since include **ZecPledge, ZecCollat, ZecFuel Vault, ShadeZEC**, so “0 yield vaults” is withdrawn. Differentiator: private Venus stablecoin/BNB yield with Groth16 partial harvest + viewing-key disclosure — see `/` `#compare` | QUALIFIED (census dated) |
| **Active vBNB vault — live V3.2 FINAL contracts & Sourcify exact-match** | Chain 97 manifest [`packages/contracts/deployments/bscTestnet.json`](./packages/contracts/deployments/bscTestnet.json) — `NoirYieldVault` `0xe2b691930A35b048123Bd388e26ced1341738F8D`, `VenusVBNBAdapter` `0x7109863da48d0D92E36cCD650B73755553127C8A`, Sourcify v2 **6/6 `exact_match`** | VERIFIED (`pnpm verify:live`) |
| **Astra Final Audit (`BNB-2612-013`) — V3.2 `vBNB` Vault** | All 3 cycles (`006` + `011` + `012`) closed; blind re-audit `BNB-2612-013` returned **Verdict `GO` (`0 CRITICAL | 0 HIGH | 0 MEDIUM | 0 LOW`)** | **GO** (`0C/0H/0M/0L`) |
| **Multi-Asset Stablecoin Vault (`NoirYieldERC20Vault` V3.3)** | Reuses locked Groth16 verifiers for BEP-20 `USDC`/`USDT` + fee-on-transfer rejection. Live Chain 97 [`bscTestnetUsdc.json`](./packages/contracts/deployments/bscTestnetUsdc.json) (`0xd35A24824Be52DEd73e6dfa19D8Bfe22d06E1384`, adapter `VenusERC20Adapter` `0x2645079B0aBC14F9eBE39000d27F0355A246Dc4A`, Sourcify **4/4 `exact_match`**; honest status: currently empty, demo BEP-20 token + mock Venus vToken on Chain 97 — real Venus is fork-proven only) + **19/19** adversarial unit tests | **19/19 PASS** / Audit `BNB-2612-014` fix + re-audit `GO` `0C/0H/0M/0L`, fixed bytecode redeployed Chain 97 28 Dec 2026 |
| **Live BSC Mainnet Fork Proof (`vUSDC` & `vUSDT`)** | [`evidence/mainnet-fork-vusdc-proof.json`](./evidence/mainnet-fork-vusdc-proof.json) — fork block `#141692353`, real Venus **`vUSDC`** (`0xecA8…67C8`) & **`vUSDT`** (`0xfD58…0255`): organic `exchangeRateStored` accrual + Groth16 30% harvest (`50 bps` fee) + full exit (`shares=0`) | **VERIFIED** (`pnpm --filter @noiryield/contracts test:fork:vusdc`) |
| **Measured Ecosystem Impact & Demand Sizing** | Hourly cron (`10 * * * *`) across 84 windows / 840,000 blocks / 105.05h: **`357,386` ZEC TXs (`41,176.39 ZEC`)**, **`9,542` unique addrs**, **`28.17%` Venus round-trips**, **4 real ZEC∩Venus overlaps** (`0x4fe9…e003`, `0x897a…9765`, etc.). Plus **`app.zknoir.com/lending`** (29 Dec 2026): **`7.38K ZEC ($6.11M)` @ `<0.01%` APY** (`2.16%` util, `$0` daily rewards) — see `/` `#impact` | ACTIVE (hourly cron) |
| **Formal ZK circuit audit + adversarial witness tests** | Line-by-line audit [`docs/CIRCUIT-AUDIT.md`](./docs/CIRCUIT-AUDIT.md) (`NoirYieldSpend` **5,664** constraints + `NoirYieldAudit` **1,240** constraints + `merkleTree.circom`) + [`circuits.test.mjs`](./packages/circuits/test/circuits.test.mjs) | **24/24 PASS** |
| **Real on-chain relayer fee economics (50 bps)** | `partialHarvest` TX `0x3f54807166491cee7b377a74557381f0e326e3a8a4465757ac66fa2c94415d27` — `relayerFeeBps = 50` (0.50%), `relayerFee = 1199981339391 wei`, `assetsOut = 239996267878209 wei` | VERIFIED (`V3 Relayer fee (50 bps)`) |
| **Multi-pool Mainnet Yield & 50 bps Breakeven Table** | `/proof#leakage` & [`evidence/bsc-mainnet-leakage.json`](./evidence/bsc-mainnet-leakage.json) — 90-day DeFiLlama averages: `vUSDC` **3.7764%** (~49d breakeven), `vUSDT` **3.5446%** (~52d), `slisBNB` **0.7272%** (~251d), `vBNB` **0.0185%** (~9,865d) vs **0%** shielded ZEC | REPRODUCIBLE (`pnpm measure:leakage`) |
| **Hourly BSC Mainnet Leakage Accumulator** | VPS cron (`10 * * * *`) scanning `vBNB + vUSDT + vUSDC + Binance-Peg ZEC` (`--accumulate`). 84 windows / 840,000 blocks (`141444436..142117475`): `357,386 ZEC transfers` (`41,176.39 ZEC`, `9,542` addrs) | ACTIVE (hourly cron) |
| **EIP-712 v3.2 counterparty-pinned atomic lock** | `atomicLockCreate` TX `0x120678f6806ae8247b327046ba5a3e0b422d0c8939452c43f3027cc5c978a865` → `settle` TX `0x6dee40dbb3249095ed8cb70463a048d1e9bb932c33d1cc211aeba8a7cdaeaf61` | VERIFIED (Chain 97) |
| **Active organic yield note (no `donateYield`)** | `0.01 tBNB` deposit TX `0xd9dabc1d531f72966b35d05ee35866d06f37565c6900715b0df715a0b4bd2964` (`leafIndex = 3`) logged daily via VPS cron to [`evidence/venus-organic-accrual.json`](./evidence/venus-organic-accrual.json) | ACTIVE (`leafExists=true`, `nullifierSpent=false`) |
| **Interactive 6-Scenario Attack Lab + CSV Tax Export** | Open `/app?tab=attack` (6 live refusal checks: MEV hijack, replay, ghost leaf, shared `preCommitment` isolation, self-signed intent, escrow theft) & `/app?tab=audit` (JSON / Markdown / CSV Tax export with zero-secret guard) | LIVE |
| **Live Mainnet Zcash Shielded → BSC Mainnet USDC (`1Click dry: false`)** | [`evidence/mainnet-1click-proof.json`](./evidence/mainnet-1click-proof.json) — NoirWallet Shield `2bdf76f2…` (`#3,726,777`, v6) → Shield Send `12870ca7…` (`#3,726,830`, v6 `9,200`B, **0 transparent inputs**, `0.0038 ZEC`) → 1Click `t1ashYCD…` (`SUCCESS`, `1m 40s`, `-9 bps`) → BSC Mainnet `0x17d763ef…` (`#142,124,216`, **`3.103926 USDC`** → `0xac7e…f6cd`) | **VERIFIED ON-CHAIN** |
| **Zcash Testnet (`TAZ`) `OP_SHA256` HTLC flow** | [`scripts/zcash-testnet-htlc.mjs`](./scripts/zcash-testnet-htlc.mjs) + [`evidence/zcash-testnet-htlc.json`](./evidence/zcash-testnet-htlc.json) — ZIP-225 v5 / ZIP-244 NU7 (`0x77190ad9`) offline self-test **PASS**. Automated CAPTCHA/PoW bypass intentionally NOT performed. | SELF-TEST PASS / `awaiting_taz_funding` |

---

## 3. Honest Boundaries & Open Gates

1. **Testnet-Only Vault:** `NoirYieldVault` V3.2 FINAL operates strictly on BSC Testnet (Chain 97). Do not deposit real mainnet funds.
2. **Groth16 Phase-2 Setup:** Uses PSE Perpetual Powers of Tau (`ppot_0080_14.ptau`, 80+ contributions) with a single-contributor Phase-2 beacon for reproducibility; production mainnet requires a multi-party Phase-2 MPC ceremony.
3. **Audit Gate:** V3.2 FINAL (`NoirYieldVault` vBNB) passed Astra **`BNB-2612-013`** with **Verdict `GO` (`0C/0H/0M/0L`)**. Scoped Astra blind audit **`BNB-2612-014`** covers only the two new V3.3 production contracts (`NoirYieldERC20Vault.sol` + `VenusERC20Adapter.sol`) before any mainnet micro-proof or final submission.
4. **Honest Mainnet Yield Reality:** `Venus vBNB` on BSC Mainnet yields ~`0.0181%` (90d avg), so `50 bps` relayer fee economics target BEP-20 stablecoin Venus markets (`vUSDC` `3.77%` / `vUSDT` `3.54%`, ~49–52d breakeven) — now supported natively by **`NoirYieldERC20Vault`** and paired with live 1Click `ZEC → USDC/USDT` rails.
