# NoirYield V3 — X (Twitter) Announcement Draft (GATED — DO NOT POST WITHOUT JALLU ACC)

> [!CAUTION]
> **GATED:** Do NOT post until (1) `BNB-2612-011` Astra audit returns clean `0 C/H/M`, (2) `feat/noiryield-v2` is merged/promoted to Vercel prod so `/proof` returns HTTP 200, and (3) Jallu gives explicit ACC.

---

## Option 1 — Single post (recommended for the HackQuest X link)

Introducing **NoirYield V3** for the @BNBCHAIN Privacy Hackathon (Shielded Labs × NoirWallet track).

Your ZEC stays private. Your yield is real.

Shielded ZEC earns 0% native DeFi yield — and moving to a public vault leaks your position forever (in a live BSC Mainnet snapshot of Venus `vBNB`, `66.67%` of redeemers reused their mint EOA while `5,329` Binance-Peg ZEC transfers moved publicly in 1.25h).

NoirYield bridges shielded ZEC liquidity into real **Venus Protocol `vBNB`** without linking your identity or balance:

- Variable-amount yield UTXO notes (`NoirYieldSpend`, 4,925 Circom constraints, in-browser BN254 Groth16 WASM): harvest only earned yield privately while an atomic change-note keeps principal compounding.
- ZK viewing-key tax disclosure (`NoirYieldAudit`, 978 constraints): prove deposit→harvest ownership on-chain without sharing `spendSecret`.
- Live **50 bps (0.50%)** permissionless relayer fee on `partialHarvest`, EIP-712 authorized atomic locks, epoch rotation at 4,096 leaves, and daily organic Venus accrual tracking (cron active on VPS).
- HackQuest census (23 Dec 2026): **324 total entries · 22 ZEC/NoirWallet entries · 0 Yield Vaults**.
- **93/93** automated tests (28 Solidity, 22 Circom, 12 zcash-core, 31 Web), Sourcify v2 **6/6 `exact_match`**, `pnpm verify:live` **33/33 PASS** on BSC Testnet Chain 97.
  Vault V3: `0x0699bFabDFdF6CAB53E621378dC41AC848D45256`
  Adapter: `0x4Da5e89Feb0466cE6A70b4bAB604704F7C286185`

Honest security disclosure: all 5 findings from red-team audit `BNB-2612-006` (1 HIGH, 3 MEDIUM M1/M2/M3, 1 LOW) are patched and tested in V3, plus a formal line-by-line circuit audit (`docs/CIRCUIT-AUDIT.md`, 22/22 adversarial Groth16 tests). `[PENDING: BNB-2612-011 blind re-audit verdict]`. `[OPTIONAL: live ZEC TX link]`. Testnet-only demo — single-contributor Phase-2 beacon pending mainnet MPC ceremony; do not use with real funds.

Live Studio & Proof Ledger: https://noiryield-bnb-jusst.vercel.app/proof
Open-source repo: https://github.com/jusst01/noiryield-bnb

#BNBChain #Zcash #NoirWallet #Privacy #ZeroKnowledge #HackQuest

---

## Option 2 — Short thread follow-up (optional)

- **Tweet 2 (Architecture & Hardening):** Under the hood: 2-key Zcash hierarchy (`viewingKey = Poseidon2(spendSecret, 7771337)`), Depth-12 Poseidon Merkle tree with automatic epoch rotation (`archivedRoots` remain valid forever + global nullifiers), explicit `protocolResidue` quarantine resetting `sharePriceRay` to `1.0x` on 100% exit, maker-scoped EIP-712 atomic locks, and zero spending secrets ever leaving browser RAM.
- **Tweet 3 (Zero-Key Verification):** Verify every claim yourself with zero private keys:
  - `pnpm verify:live` → **33/33 PASS** (live Venus rates, Sourcify 6/6 `exact_match`, 50 bps relayer fee TX, active organic yield note, `ecPairing` negative controls)
  - `pnpm measure:leakage -- --replay-from 140982169 --replay-to 140992168` → deterministic BSC Mainnet leakage snapshot (`66.67%` round-trips, `0.0191%` 90-day avg APY vs `0%` shielded ZEC)
  - Full map: `JUDGES.md` & `docs/CIRCUIT-AUDIT.md`.
