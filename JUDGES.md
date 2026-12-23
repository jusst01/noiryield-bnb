# JUDGES.md — NoirYield V3 Verification & Claim Map

> **Track:** BNB Privacy Hackathon — Shielded Labs × NoirWallet (`Bringing ZEC to BNB Chain`)  
> **Network Status:** Live on **BSC Testnet (Chain ID 97)** using real Venus Protocol `vBNB` (`0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c`) + read-only BSC Mainnet (Chain 56) empirical leakage data. **Zero mainnet user funds at risk.**  
> **Live App:** `https://noiryield-bnb-jusst.vercel.app` · **Proof Ledger:** `/proof` · **Whitepaper:** `/docs` · **Interactive Studio & Attack Lab:** `/app`

---

## 1. One-Command Zero-Key Verification

```bash
# 1. Run all 93 automated tests across 4 packages (zcash-core 12, circuits 22, contracts 28, web 31)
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
| **Live V3 contracts & Sourcify exact-match** | Chain 97 manifest [`packages/contracts/deployments/bscTestnet.json`](./packages/contracts/deployments/bscTestnet.json) — `NoirYieldVault` `0x0699bFabDFdF6CAB53E621378dC41AC848D45256`, `VenusVBNBAdapter` `0x4Da5e89Feb0466cE6A70b4bAB604704F7C286185`, Sourcify v2 **6/6 `exact_match`** | VERIFIED (`pnpm verify:live`) |
| **Closed red-team findings (`BNB-2612-006`)** | 1 HIGH (decoupled HTLC escrow), 3 MEDIUM (M1 epoch rotation, M2 `protocolResidue` quarantine, M3 maker-scoped + EIP-712 intent locks), 1 LOW (delta-value accounting + `minShares`) — tests #10, #18–#27 in [`NoirYieldVault.test.ts`](./packages/contracts/test/NoirYieldVault.test.ts) | **28/28 PASS** |
| **Formal ZK circuit audit + adversarial witness tests** | Line-by-line audit [`docs/CIRCUIT-AUDIT.md`](./docs/CIRCUIT-AUDIT.md) (`NoirYieldSpend` 4,925 constraints + `NoirYieldAudit` 978 constraints + `merkleTree.circom`) + [`circuits.test.mjs`](./packages/circuits/test/circuits.test.mjs) | **22/22 PASS** |
| **Real on-chain relayer fee economics (50 bps)** | `partialHarvest` TX `0xd993df6299047fb9fa970e82e07415736cbcbee4a041f748e4706458a511bbc4` — `relayerFeeBps = 50` (0.50%), `relayerFee = 1199989036496 wei`, `assetsOut = 239997807299342 wei` | VERIFIED (`V3 Relayer fee (50 bps)`) |
| **EIP-712 authorized atomic lock (anti-squatting)** | `atomicLockCreate` TX `0xe2646d59a44fce1b0716b7a13276a9d35992e11d95ba04056a9b38fc224fee1` → `settle` TX `0x9981a7ec663f91902d827c80012cc50ca458b7b50d72bd53b6162ebb60516570` | VERIFIED (Chain 97) |
| **Real BSC Mainnet leakage study (reproducible)** | [`evidence/bsc-mainnet-leakage.json`](./evidence/bsc-mainnet-leakage.json) — blocks `140982169..140992168`: Venus vBNB `20 Mint / 3 Redeem` (**66.67%** same-address round-trips), Binance-Peg ZEC `5,329 Transfers` (`1,460.6115 ZEC`), 90-day DeFiLlama APY avg `0.0191%` vs `0%` idle ZEC | REPRODUCIBLE (`pnpm measure:leakage`) |
| **Multi-week organic yield accrual (no `donateYield`)** | Active `0.01 tBNB` deposit TX `0xa640c3f7079730b5466859c07474122d3192017958772ddeb2e5d4695352dde9` (`leafIndex = 3`) logged daily via VPS cron to [`evidence/venus-organic-accrual.json`](./evidence/venus-organic-accrual.json) for organic harvest Jan 12–13, 2027 | ACTIVE (`leafExists=true`, `nullifierSpent=false`) |
| **Zcash Testnet (`TAZ`) `OP_SHA256` HTLC flow** | [`scripts/zcash-testnet-htlc.mjs`](./scripts/zcash-testnet-htlc.mjs) + [`evidence/zcash-testnet-htlc.json`](./evidence/zcash-testnet-htlc.json) — ZIP-225 v5 / ZIP-244 NU7 (`0x77190ad9`) offline self-test **PASS**. Live broadcast awaits manual faucet funding (`tmHBWyLYPoDcYFE9Qg4MoCD7xL9BcDe43kt`) — automated Turnstile/PoW faucet bypass intentionally NOT performed. | SELF-TEST PASS / `awaiting_taz_funding` |
| **Interactive browser Attack Lab (negative controls)** | Open `/app?tab=attack` — runs MEV 1-bit recipient hijack, nullifier double-spend replay, and ghost-leaf viewing-key forgery against live Chain 97 verifiers | LIVE |

---

## 3. Honest Boundaries & Open Gates

1. **Testnet-Only Vault:** `NoirYieldVault` operates strictly on BSC Testnet (Chain 97). Do not deposit real mainnet funds.
2. **Groth16 Phase-2 Setup:** Uses PSE Perpetual Powers of Tau (`ppot_0080_14.ptau`, 80+ contributions) with a single-contributor Phase-2 beacon for reproducibility; production mainnet requires a multi-party Phase-2 MPC ceremony.
3. **Final Blind Re-Audit Gate:** A fresh, 5-file blind red-team re-audit (`NoirYieldVault.sol`, `VenusVBNBAdapter.sol`, `NoirYieldSpend.circom`, `NoirYieldAudit.circom`, `merkleTree.circom`) is dispatched to Hermes #1 Astra prior to any mainnet micro-proof or final submission.
4. **Mainnet RPC Window:** Zero-key public BSC Mainnet RPC (`bsc-rpc.publicnode.com`) caps `eth_getLogs` at ~10,000 blocks (~1.25h). Pass an archive RPC via `--rpc <URL>` to scan wider historical windows; 90-day APY data uses DeFiLlama's public chart API.
5. **Zcash Testnet Funding:** Public TAZ faucets require browser Turnstile CAPTCHA or Argon2id PoW. No bypass was attempted; once funded, run `node scripts/zcash-testnet-htlc.mjs --broadcast` to attach live clickable `testnet.cipherscan.app` & `zexplorer.app` TXIDs.
