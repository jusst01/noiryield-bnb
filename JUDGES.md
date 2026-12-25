# JUDGES.md — NoirYield V3.1 Verification & Claim Map

> **Track:** BNB Privacy Hackathon — Shielded Labs × NoirWallet (`Bringing ZEC to BNB Chain`)  
> **Network Status:** Live on **BSC Testnet (Chain ID 97)** using real Venus Protocol `vBNB` (`0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c`) + read-only BSC Mainnet (Chain 56) empirical leakage data. **Zero mainnet user funds at risk.**  
> **Live App:** `https://noiryield-bnb-jusst.vercel.app` · **Proof Ledger:** `/proof` · **Whitepaper:** `/docs` · **Interactive Studio & Attack Lab:** `/app`

---

## 1. One-Command Zero-Key Verification

```bash
# 1. Run all 101 automated tests across 4 packages (zcash-core 13, circuits 24, contracts 33, web 31)
pnpm test && pnpm typecheck

# 2. Replay 33 live checks against BSC Testnet Chain 97 (0 private keys required)
pnpm verify:live

# 3. Replay BSC Mainnet empirical privacy-leakage study (Venus vBNB + Binance-Peg ZEC)
pnpm measure:leakage -- --replay-from 140982169 --replay-to 140992168

# 4. Run offline Zcash Testnet (TAZ) ZIP-225 v5 / ZIP-244 OP_SHA256 HTLC self-test
node scripts/zcash-testnet-htlc.mjs --self-test
```

---

## 2. Claim → Verifiable Evidence Matrix

| Claim | Where to Verify (1-Click / CLI) | Status |
|---|---|---|
| **Only shielded ZEC → private Venus yield vault in track** | HackQuest census (23 Dec 2026): **324 total entries**, **22 ZEC/NoirWallet entries**, **0 yield vaults** — see `/` `#compare` | VERIFIED |
| **Live V3.1 contracts & Sourcify exact-match** | Chain 97 manifest [`packages/contracts/deployments/bscTestnet.json`](./packages/contracts/deployments/bscTestnet.json) — `NoirYieldVault` `0x40418430C9da9A54d3a2a2c3b281D64b7C6D765a`, `VenusVBNBAdapter` `0x223260690eDe78787C9C5bF6066cdE3A6e78c3Fb`, Sourcify v2 **6/6 `exact_match`** | VERIFIED (`pnpm verify:live`) |
| **Closed red-team Cycle 1 (`BNB-2612-006`)** | 1 HIGH (decoupled HTLC escrow), 3 MEDIUM (M1 epoch rotation, M2 residue quarantine, M3 maker-scoped + EIP-712 intent locks), 1 LOW (delta-value accounting + `minShares`) — tests #10, #18–#27 | **PASS** |
| **Closed Astra 6.2 Cycle 2 (`BNB-2612-011`: 0C/2H/2M/1L)** | HIGH 1 (unique `issuanceId` bound into leaf + nullifier), HIGH 2 (`claimSettledEscrowNative` recovery credential), MED 1 (`counterparty` pinning + `SelfAuthorizedIntent` + `AtomicYieldLockSignedBy`), MED 2 (live `quarantinedVTokens`/`quarantinedNativeWei` token-unit isolation), LOW (opt-in `EXIT_MODE_DUST_BURN = 2`) — tests #28–#32 | **33/33 PASS** |
| **Formal ZK circuit audit + adversarial witness tests** | Line-by-line audit [`docs/CIRCUIT-AUDIT.md`](./docs/CIRCUIT-AUDIT.md) (`NoirYieldSpend` **5,664** constraints + `NoirYieldAudit` **1,240** constraints + `merkleTree.circom`) + [`circuits.test.mjs`](./packages/circuits/test/circuits.test.mjs) | **24/24 PASS** |
| **Real on-chain relayer fee economics (50 bps)** | `partialHarvest` TX `0x7af1b253ef482a36476e0974641af0c5efcfac8251885246cef8d3974202497f` — `relayerFeeBps = 50` (0.50%), `relayerFee = 1099990734194 wei`, `assetsOut = 219998146838851 wei` | VERIFIED (`V3 Relayer fee (50 bps)`) |
| **EIP-712 v3.1 authorized atomic lock (counterparty-pinned)** | `atomicLockCreate` TX `0xe946685aa945f52835078d0e1b7960897e7604cef173cbd06ef7689c92c3c589` → `settle` TX `0x816d4d311eaafd3003df883ce4760a0d080ff6e26810bf41a8a3c0440102c6cd` | VERIFIED (Chain 97) |
| **Real BSC Mainnet leakage study (reproducible)** | [`evidence/bsc-mainnet-leakage.json`](./evidence/bsc-mainnet-leakage.json) — blocks `140982169..140992168`: Venus vBNB `20 Mint / 3 Redeem` (**66.67%** same-address round-trips), Binance-Peg ZEC `5,329 Transfers` (`1,460.6115 ZEC`), 90-day DeFiLlama APY avg `0.0191%` vs `0%` idle ZEC | REPRODUCIBLE (`pnpm measure:leakage`) |
| **Multi-week organic yield accrual (no `donateYield`)** | Active `0.01 tBNB` deposit TX `0x6be311bcdfd1c550047671ccad1aefe4501a8e9985f219cd1e6ff5f8867bb8c4` (`leafIndex = 4`) logged daily via VPS cron to [`evidence/venus-organic-accrual.json`](./evidence/venus-organic-accrual.json) for organic harvest Jan 12–13, 2027 (prior V3 note also verified `+21.63e12 wei` natural accrual across Dec 23–25) | ACTIVE (`leafExists=true`, `nullifierSpent=false`) |
| **Zcash Testnet (`TAZ`) `OP_SHA256` HTLC flow** | [`scripts/zcash-testnet-htlc.mjs`](./scripts/zcash-testnet-htlc.mjs) + [`evidence/zcash-testnet-htlc.json`](./evidence/zcash-testnet-htlc.json) — ZIP-225 v5 / ZIP-244 NU7 (`0x77190ad9`) offline self-test **PASS**. Live broadcast awaits manual faucet funding (`tmHBWyLYPoDcYFE9Qg4MoCD7xL9BcDe43kt`) — automated Turnstile/PoW faucet bypass intentionally NOT performed. | SELF-TEST PASS / `awaiting_taz_funding` |
| **Interactive browser Attack Lab (negative controls)** | Open `/app?tab=attack` — runs MEV 1-bit recipient hijack, nullifier double-spend replay, and ghost-leaf viewing-key forgery against live Chain 97 verifiers | LIVE |

---

## 3. Honest Boundaries & Open Gates

1. **Testnet-Only Vault:** `NoirYieldVault` V3.1 operates strictly on BSC Testnet (Chain 97). Do not deposit real mainnet funds.
2. **Groth16 Phase-2 Setup:** Uses PSE Perpetual Powers of Tau (`ppot_0080_14.ptau`, 80+ contributions) with a single-contributor Phase-2 beacon for reproducibility; production mainnet requires a multi-party Phase-2 MPC ceremony.
3. **Final Blind Re-Audit Gate (`BNB-2612-012`):** Following closure of all 5 `BNB-2612-011` Astra 6.2 findings (0C/2H/2M/1L), a fresh 5-file blind re-audit (`NoirYieldVault.sol`, `VenusVBNBAdapter.sol`, `NoirYieldSpend.circom`, `NoirYieldAudit.circom`, `merkleTree.circom`) is dispatched before any mainnet micro-proof or final submission.
4. **Mainnet RPC Window:** Zero-key public BSC Mainnet RPC (`bsc-rpc.publicnode.com`) caps `eth_getLogs` at ~10,000 blocks (~1.25h). Pass an archive RPC via `--rpc <URL>` to scan wider historical windows; 90-day APY data uses DeFiLlama's public chart API.
5. **Zcash Testnet Funding:** Public TAZ faucets require browser Turnstile CAPTCHA or Argon2id PoW. No bypass was attempted.
