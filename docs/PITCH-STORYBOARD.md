# NoirYield V3.3 — 2m45s HackQuest Pitch & Demo Video Storyboard

**Target Length:** 2:45 (1080p, 60fps screen capture + crisp voiceover)  
**Target Judges:** Shielded Labs, NoirWallet (Eureka Labs / Rhea), and BNB Chain  
**Judging Pillars Hit:** Functionality · ZEC Adoption · BNB Chain Value · User Experience · Adoption Potential  
**Pre-Record Gate:** Confirm Vercel prod serves V3.3 (`/proof` HTTP 200, Impact section on `/`, Pool Selector in `/app`) and `BNB-2612-014` returns `GO`.

---

## Beat 1 — The Problem, Mainnet Data & Blue Ocean Hook (0:00 – 0:30)
- **Visual:** Open NoirYield landing `/` showing tagline *"Your ZEC stays private. Your yield is real."*, **Ecosystem Impact & Interactive Yield Calculator (`#impact`)** (`~$9.5M/day` ZEC on BSC, `46.67%` Venus round-trips, `0x4fe9…e003` real overlap, `vUSDC 3.77%` / `vUSDT 3.54%` ~49–52d breakeven @ 50 bps), and `#compare` census (**23 Dec 2026 census (dated): 324 total · 22 ZEC/NoirWallet; yield-adjacent entries since include ZecPledge/ZecCollat/ZecFuel Vault/ShadeZEC — no “0 yield vaults” claim**).
- **Voiceover:** *"Shielded ZEC earns 0% yield. Over 16 hours of live BSC Mainnet logs, we tracked 64,390 Binance-Peg ZEC transfers — roughly $9.5 million per day — while 46.67% of Venus users round-trip from the same wallet. Yield-adjacent entries exist (ZecPledge, ZecCollat, ZecFuel Vault, ShadeZEC); NoirYield's edge is private Venus stablecoin/BNB yield with Groth16 partial harvest. Meet **NoirYield V3.3**: private positions across BOTH native BNB and BEP-20 stablecoins."*

## Beat 2 — Dual-SDK NoirWallet + Strict Zcash Rails (0:30 – 0:55)
- **Visual:** Switch to `/app` → **Zcash Bridge & Script Desk** tab.
  1. Show live **1Click `ZEC ↔ BNB / USDC / USDT`** bidirectional quotes (`HTTP 201`).
  2. Show canonical **ZIP-321 QR + 512-byte UTF-8 ZIP-302 Memo meter** (`fundingSource: 'shielded'`).
  3. Click **Test Transparent-Memo Rejection Guard** → confirms transparent `t3`/`tm` addresses refuse ZIP-302 memos per Zcash consensus.
  4. Show **Native Zcash `OP_SHA256` + `OP_CLTV` P2SH (`t3`/`t2`) RedeemScript** compiler + EIP-712 authorized atomic lock demo (`createAuthorizedAtomicYieldLock` → EVM `0x02` SHA-256 settlement directly into Venus `vBNB`).
- **Voiceover:** *"NoirYield integrates both official NoirWallet SDKs — `@rhea-finance/zcash-wallet-adapter` with `fundingSource: 'shielded'`, plus `@noir-wallet/sdk` EVM EIP-6963 for BSC. Enter via live 1Click liquidity or EIP-712 authorized `OP_SHA256` atomic locks with maker-scoped anti-squatting protection."*

## Beat 3 — Live Private Yield, 50 bps Relayer Fee & Organic Accrual (0:55 – 1:45)
- **Visual:** Switch to **Vault (Shield & Earn)** tab.
  1. Run **1-Click Judge Live BSC Testnet Flow** (or walk through recorded V3 Chain 97 TXs):
     - **Step 1 (Deposit):** Browser RAM generates `(spendSecret, noteSalt)` → deposits into `NoirYieldVault` V3 (`0x0699bFab...`) → mints real **Venus `vBNB`** using delta-value accounting + `minShares` guard.
     - **Step 2 (Yield Accrual):** Show live Venus `vBNB` APY + labeled `donateYield()` demo boost **AND** highlight the active `0.01 tBNB` organic note (`leafIndex = 3`) logged daily via VPS cron into `evidence/venus-organic-accrual.json` for pure organic harvest on Jan 12–13.
     - **Step 3 (Partial Harvest + Real 50 bps Relayer Fee — KILLER FEATURE!):** Browser WASM proves **`NoirYieldSpend` (4,925 constraints, 96-bit share conservation)** → **`876,152 gas`** → withdraws ~20% with a **verified on-chain `50 bps` (0.50%) relayer fee** (`relayerFee=1199989036496 wei`) while inserting an unlinkable `change-note`.
     - **Step 4 (Full Private Exit):** Exits `change-note` (**`370,528 gas`**) to a brand-new 0-history wallet (or `exitMode = 1` bound to a live 1Click `BNB → ZEC` quote via `zecMemoHash`).
  2. Flash BscScan link showing zero linkage between depositor and recipient + `[SLOT: live ZEC TX explorer link if approved]`.
- **Voiceover:** *"In one in-browser Groth16 proof, you harvest only your earned yield through a permissionless relayer taking an exact 50 bps on-chain fee, while an atomic change-note keeps your principal compounding privately. A live 0.01 tBNB note is already accruing daily organic Venus yield on Chain 97."*

## Beat 4 — Cryptographic ZK Viewing-Key Tax/Audit Disclosure (1:45 – 2:10)
- **Visual:** Switch to **ZK Viewing-Key Audit** tab.
  1. Generate **`NoirYieldAudit` Groth16 proof** (`978` constraints, `<1s` in browser) → live on-chain `vault.verifyAuditDisclosure()` returns **`true`** (enforces `leafExists[depositLeaf]` without disclosing `spendSecret`).
  2. Run **Sign & 1-Byte Tamper Test** (`@noir-wallet/sdk` `verifyMessageSignature` passes original, rejects 1-byte mutation).
- **Voiceover:** *"Inspired by Zcash viewing keys, our second Groth16 circuit lets holders prove deposit-to-harvest yield history to a tax auditor on-chain without ever exposing their spending key."*

## Beat 5 — Proof Ledger (`/proof`), Circuit Audit & Attack Lab (2:10 – 2:45)
- **Visual:**
  1. Open **`/proof` Proof Ledger** → scroll past: (a) Sourcify v2 **6/6 `exact_match`** table, (b) live V3 TX ledger with 50 bps fee, (c) organic accrual snapshot & leakage study replay command, (d) closed **`BNB-2612-006`** table (**HIGH, M1, M2, M3, LOW** all patched + `docs/CIRCUIT-AUDIT.md` 24/24 tests) + `[SLOT: BNB-2612-011 Astra verdict]`.
  2. Flash **Attack Lab** (`/app?tab=attack`): all **6/6 live refusal scenarios** **BLOCKED** + toggle **USDC Shielded Vault** in `/app` showing live **BSC Mainnet Fork proof** against real Venus `vUSDC`/`vUSDT` (block `#141692353`).
  3. Terminal split showing `pnpm verify:live` → **`ALL LIVE CHECKS PASS (33/33)`**, **`124/124` tests green (54/24/13/33)**, and **Astra `BNB-2612-013` `GO` (`0C/0H/0M/0L`)**.
- **Voiceover:** *"All 5 findings from our red-team audit are closed with adversarial tests — epoch rotation, zero-share residue quarantine, EIP-712 anti-squatting locks, plus a formal line-by-line audit of all three Circom circuits. 124/124 tests (54 contracts, 24 circuits, 13 zcash-core, 33 web), Sourcify 6/6 exact-match, and 33/33 live zero-key checks. Open `/proof` and verify every claim yourself."*
