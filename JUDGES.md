# JUDGES.md — NoirYield V4 Micro-Beta Verification & Claim Map

> **Track:** BNB Privacy Hackathon — Shielded Labs × NoirWallet (`Bringing ZEC to BNB Chain`)  
> **Network Status:** **4 Live BSC Mainnet (Chain 56) Venus Stablecoin Vaults (`13/13` Sourcify v2 `exact_match`)** — `vUSDC Core`, `vhUSDC Hub (ERC-4626)`, `vUSDT Core`, `vhUSDT Hub (ERC-4626)` — plus **BSC Testnet (Chain 97)** zero-wallet 60s `vBNB` Sandbox (`6/6` `exact_match`) and `dUSDC` Sandbox (`4/4` `exact_match`). **Single-contributor Phase-2 Groth16 beacon pending MPC — keep pilot deposits small (`$5–$50`).**  
> **Live App:** `https://noiryield-bnb-jusst.vercel.app` · **Proof Ledger:** `/proof` · **Visual Guide & Whitepaper:** `/docs#user-guide` · **Interactive Studio & 6/6 Security Lab:** `/app`

> **30-second judge path (no wallet needed):** [`/app?tab=attack`](https://noiryield-bnb-jusst.vercel.app/app?tab=attack) → run any Security Lab refusal check → [`/app?tab=audit`](https://noiryield-bnb-jusst.vercel.app/app?tab=audit) → click **Run 1-Click Demo Audit Proof** (0 balance needed) → [`/proof`](https://noiryield-bnb-jusst.vercel.app/proof) for **158/158** tests (`70/24/13/51`), **13/13** Mainnet Sourcify contracts, **6-TX Live Mainnet Zero-EOA E2E (`0x91f4…` / `628639…`)**, and **Live Fail-Safe `refundExpired` (`0x747a…`)**.

---

## 1. One-Command Zero-Key Verification

```bash
# 1. Run all 158 automated tests across 4 packages (contracts 70, circuits 24, zcash-core 13, web 51)
pnpm test && pnpm typecheck

# 1b. Replay BSC Mainnet Fork verification against all 4 real Venus markets (vUSDC, vUSDT, vhUSDC, vhUSDT)
pnpm --filter @noiryield/contracts test:fork:zap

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
| **BSC Mainnet V4 4-Vault Suite (`13/13` Sourcify v2 `exact_match`)** | `/proof#mainnet-microbeta` & manifests `bscMainnetUsdc.json`, `bscMainnetVhUsdc.json`, `bscMainnetUsdt.json`, `bscMainnetVhUsdt.json` — 5 shared core (`PoseidonT3/T4`, `SpendVerifier`, `AuditVerifier`, `ZapFactory`) + 4 Venus Core/Hub vaults | **VERIFIED (`13/13` `exact_match`)** |
| **Live BSC Mainnet × Zcash Mainnet Zero-EOA E2E (`vhUSDC Hub`, 31 Dec 2026)** | [`evidence/mainnet-e2e-vhusdc-proof.json`](./evidence/mainnet-e2e-vhusdc-proof.json) · Orchard send `93b131ab…` (`0.00800801 ZEC`, `0` transparent inputs) → 1Click `0x565e54bc…` (`7.934415 USDC` → CREATE2 `0x892D…33e9`) → Keeper sweep `0x8af4378e…` (leaf `#0`, `0` idle) → organic Venus yield **`+0.00001980 USDC`** → Groth16 gasless exit `0x91f479d4…` (`2,914 ms`, `50 bps`) → ZEC return `62863999…` (`0.00727671 ZEC` / `$7.55`, `-12 bps`) | **VERIFIED ON-CHAIN** |
| **Live Mainnet Fail-Safe Recovery (`vhUSDT` CREATE2 `refundExpired`)** | Expired ownerless CREATE2 box `0xF149…107A` recovered via permissionless `refundExpired()` TX `0x747a5434…` (Block `#142,582,094`, **`9.665218 USDT`**, `0 wei` stranded) — drove NoirWallet deterministic sign-in & 10s auto-sweep UX | **VERIFIED ON-CHAIN** |
| **Shielded ZEC → private Venus yield (stablecoin-first)** | HackQuest census (23 Dec 2026, dated): **324 total entries**, **22 ZEC/NoirWallet entries**. Yield-adjacent entries since include **ZecPledge, ZecCollat, ZecFuel Vault, ShadeZEC**, so “0 yield vaults” is withdrawn. Differentiator: Zero-EOA CREATE2 auto-deposit + Venus Core/Hub stablecoins + Groth16 partial harvest + viewing-key disclosure | QUALIFIED (census dated) |
| **Active Chain 97 `vBNB` Sandbox — V3.2 FINAL & Sourcify exact-match** | Chain 97 manifest [`packages/contracts/deployments/bscTestnet.json`](./packages/contracts/deployments/bscTestnet.json) — `NoirYieldVault` `0xe2b691930A35b048123Bd388e26ced1341738F8D`, `VenusVBNBAdapter` `0x7109863da48d0D92E36cCD650B73755553127C8A`, Sourcify v2 **6/6 `exact_match`** | VERIFIED (`pnpm verify:live` 33/33) |
| **Internal Security Review (`0` open findings)** | All V3.2 (`vBNB`), V3.3 (`NoirYieldERC20Vault` + `VenusERC20Adapter`), and V4 (`NoirYieldZapDeposit.sol` + `ERC4626YieldAdapter.sol`) contracts passed internal security review (`0C/0H/0M/0L` open); formal circuit audit in [`docs/CIRCUIT-AUDIT.md`](./docs/CIRCUIT-AUDIT.md) | **PASS (`0` open)** |
| **Multi-Asset Stablecoin Sandbox (Chain 97 `dUSDC`)** | [`bscTestnetUsdc.json`](./packages/contracts/deployments/bscTestnetUsdc.json) (`0xd35A24824Be52DEd73e6dfa19D8Bfe22d06E1384`, Sourcify **4/4 `exact_match`**; demo BEP-20 + mock Venus on Chain 97; real Venus is live on Chain 56 + fork-proven) | **VERIFIED (`4/4` `exact_match`)** |
| **Live BSC Mainnet Fork Proof (4 Markets)** | [`evidence/mainnet-fork-zap-proof.json`](./evidence/mainnet-fork-zap-proof.json) — real Venus **`vUSDC`**, **`vUSDT`**, **`vhUSDC`**, & **`vhUSDT`**: `idleAfter=0`, Groth16 partial harvest (`50 bps`) + full exit (`shares=0`) | **4/4 PASS** |
| **Formal ZK circuit audit + adversarial witness tests** | [`docs/CIRCUIT-AUDIT.md`](./docs/CIRCUIT-AUDIT.md) (`NoirYieldSpend` **5,664** constraints + `NoirYieldAudit` **1,240** constraints + `merkleTree.circom`) + [`circuits.test.mjs`](./packages/circuits/test/circuits.test.mjs) | **24/24 PASS** |
| **Interactive 6-Scenario Security Lab + 0-Balance Audit Proof + CSV Export** | Open `/app?tab=attack` (6 live refusal checks) & `/app?tab=audit` (**1-Click Demo Audit Proof** with 0 balance + JSON/Markdown/CSV tax export) | **LIVE** |
| **Visual Step-by-Step Guide & Redacted Mainnet Gallery** | Open `/docs#user-guide` for inline SVG flowcharts for all 5 Studio menus + 4 redacted live Mainnet screenshots | **LIVE** |
| **Multi-Zcash Wallet Support** | **NoirWallet** (Primary · 1-Click Deterministic Auto-Recovery), **Zashi / Mobile (WalletConnect)**, plus **universal ZIP-321 QR** (Zashi, YWallet, Zingo!, Nighthawk) | **LIVE** |
| **Hourly BSC Mainnet Leakage Accumulator & Yield Study** | VPS cron (`10 * * * *`) logged in [`evidence/bsc-mainnet-leakage.json`](./evidence/bsc-mainnet-leakage.json) — 90d avg: `vUSDC` **3.73%** (`2.74%` live), `vUSDT` **3.51%** (`2.54%` live), `slisBNB` **0.72%**, `vBNB` **0.0172%** vs **0%** shielded ZEC | ACTIVE |
| **Zcash Testnet (`TAZ`) `OP_SHA256` HTLC flow** | [`scripts/zcash-testnet-htlc.mjs`](./scripts/zcash-testnet-htlc.mjs) + [`evidence/zcash-testnet-htlc.json`](./evidence/zcash-testnet-htlc.json) — ZIP-225 v5 / ZIP-244 NU7 self-test **PASS** | SELF-TEST PASS / `awaiting_taz_funding` |

---

## 3. Honest Boundaries & Open Gates

1. **Micro-Beta Scope:** BSC Mainnet V4 vaults are live for small pilot deposits (`$5–$50`). Chain 97 `vBNB` and `dUSDC` remain dedicated zero-wallet judge sandboxes.
2. **Groth16 Phase-2 Setup:** Uses PSE Perpetual Powers of Tau (`ppot_0080_14.ptau`, 80+ contributions) with a single-contributor Phase-2 beacon for reproducibility; production scaling requires a public multi-party Phase-2 MPC ceremony.
3. **External Audit Gate:** All V3.2, V3.3, and V4 contracts passed internal security review (`0C/0H/0M/0L` open); an independent third-party external audit is scheduled in Phase 2 before lifting TVL caps.
4. **Honest Mainnet Yield, Spread & Price-Risk Reality:** Funds parked in `USDC`/`USDT` vaults are **USD-denominated** (not ZEC-denominated), and 1Click swaps carry **`~0.84%–1.2%`** spread per leg (plus `50 bps` permissionless relayer fee on gasless exits). `1Click` currently routes `USDC_TO_ZEC` to a `t1…` address (then 1-click Shield to Orchard in NoirWallet).
