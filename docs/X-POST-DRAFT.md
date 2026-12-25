# NoirYield V3.1 — X (Twitter) Announcement Draft (GATED — DO NOT POST WITHOUT JALLU ACC)

> [!CAUTION]
> **GATED:** Do NOT post until (1) `BNB-2612-012` Astra re-audit returns clean `0 C/H/M`, (2) `feat/noiryield-v2` is merged/promoted to Vercel prod so `/proof` returns HTTP 200, and (3) Jallu gives explicit ACC.

---

## Option 1 — Single post (recommended for the HackQuest X link)

Introducing **NoirYield V3.1** for the @BNBCHAIN Privacy Hackathon (Shielded Labs × NoirWallet track).

Your ZEC stays private. Your yield is real.

Shielded ZEC earns 0% native DeFi yield — and moving to a public vault leaks your position forever (in a live BSC Mainnet snapshot of Venus `vBNB`, `66.67%` of redeemers reused their mint EOA while `5,329` Binance-Peg ZEC transfers moved publicly in 1.25h).

NoirYield bridges shielded ZEC liquidity into real **Venus Protocol `vBNB`** without linking your identity or balance:

- Issuance-bound yield UTXO notes (`NoirYieldSpend`, 5,664 Circom constraints, in-browser BN254 Groth16 WASM): harvest only earned yield privately while an atomic change-note keeps principal compounding.
- ZK viewing-key tax disclosure (`NoirYieldAudit`, 1,240 constraints): prove deposit→harvest ownership on-chain without sharing `spendSecret`.
- Live **50 bps (0.50%)** permissionless relayer fee on `partialHarvest`, EIP-712 v3.1 counterparty-pinned atomic locks with beneficiary native recovery, token-unit residue isolation, epoch rotation at 4,096 leaves, and opt-in proof-authorized dust burn.
- HackQuest census (23 Dec 2026): **324 total entries · 22 ZEC/NoirWallet entries · 0 Yield Vaults**.
- **101/101** automated tests (33 Solidity, 24 Circom, 13 zcash-core, 31 Web), Sourcify v2 **6/6 `exact_match`**, `pnpm verify:live` **33/33 PASS** on BSC Testnet Chain 97.
  Vault V3.1: `0x40418430C9da9A54d3a2a2c3b281D64b7C6D765a`
  Adapter V3.1: `0x223260690eDe78787C9C5bF6066cdE3A6e78c3Fb`

Honest security disclosure: both audit cycles (`BNB-2612-006` 1H/3M/1L + `BNB-2612-011` Astra 6.2 0C/2H/2M/1L) are patched and tested in V3.1, plus formal line-by-line circuit audit (`docs/CIRCUIT-AUDIT.md`, 24/24 adversarial Groth16 tests). `[PENDING: BNB-2612-012 blind re-audit verdict]`. Testnet-only demo — single-contributor Phase-2 beacon pending mainnet MPC ceremony; do not use with real funds.

Live Studio & Proof Ledger: https://noiryield-bnb-jusst.vercel.app/proof
Open-source repo: https://github.com/jusst01/noiryield-bnb

#BNBChain #Zcash #NoirWallet #Privacy #ZeroKnowledge #HackQuest

---

## Option 2 — Short thread follow-up (optional)

- **Tweet 2 (Architecture & Hardening):** Under the hood: unique monotonic `issuanceId` bound into BOTH leaf and nullifierHash, beneficiary EIP-712 escrow recovery if Venus halts minting, token-unit `quarantinedVTokens` isolation, Depth-12 Poseidon Merkle tree with epoch rotation, and zero spending secrets ever leaving browser RAM.
- **Tweet 3 (Zero-Key Verification):** Verify every claim yourself with zero private keys:
  - `pnpm verify:live` → **33/33 PASS** (live Venus rates, Sourcify 6/6 `exact_match`, 50 bps relayer fee TX, active organic yield note, `ecPairing` negative controls)
  - `pnpm measure:leakage -- --replay-from 140982169 --replay-to 140992168` → deterministic BSC Mainnet leakage snapshot (`66.67%` round-trips, `0.0191%` 90-day avg APY vs `0%` shielded ZEC)
  - Full map: `JUDGES.md` & `docs/CIRCUIT-AUDIT.md`.
