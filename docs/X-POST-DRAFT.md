# NoirYield V3.2 — X (Twitter) Announcement Draft (GATED — DO NOT POST WITHOUT JALLU ACC)

> [!CAUTION]
> **GATED:** Do NOT post until (1) `BNB-2612-013` Astra re-audit returns clean `0 C/H/M/L (GO)`, (2) Vercel prod shows V3.2 FINAL `/proof` HTTP 200, and (3) Jallu gives explicit ACC.

---

Introducing **NoirYield V3.2** for the @BNBCHAIN Privacy Hackathon (Shielded Labs × NoirWallet track).

Your ZEC stays private. Your yield is real.

Shielded ZEC earns 0% native DeFi yield — and moving to a public vault exposes your wallet forever. Our hourly BSC Mainnet scanner sees thousands of public Binance-Peg ZEC transfers every hour (`6,758` transfers / `818.99 ZEC` in 1.25h) while Venus stablecoin markets earn `3.54%–3.78%` APY (90d DeFiLlama avg).

NoirYield turns shielded ZEC liquidity into real **Venus Protocol** yield without linking your identity or balance:

- Issuance-bound yield UTXO notes (`NoirYieldSpend`, 5,664 Circom constraints, in-browser BN254 Groth16 WASM): harvest only earned yield privately while an atomic change-note keeps principal compounding.
- ZK viewing-key tax/compliance disclosure (`NoirYieldAudit`, 1,240 constraints) with 1-click JSON/Markdown/CSV export (0 bytes of `spendSecret` disclosed).
- Live **50 bps (0.50%)** permissionless relayer fee on `partialHarvest`, EIP-712 v3.2 counterparty-pinned atomic locks with `minShares` protection & beneficiary native recovery, token-unit residue isolation, fork-safe domain separator, and **6/6 live Attack Lab refusal checks**.
- HackQuest census (23 Dec 2026): **324 total entries · 22 ZEC/NoirWallet entries · 0 Yield Vaults**.
- **103/103** automated tests (35 Solidity, 24 Circom, 13 zcash-core, 31 Web), Sourcify v2 **6/6 `exact_match`**, `pnpm verify:live` **33/33 PASS** on BSC Testnet Chain 97.
  Vault V3.2: `0xe2b691930A35b048123Bd388e26ced1341738F8D`
  Adapter: `0x7109863da48d0D92E36cCD650B73755553127C8A`

Honest security disclosure: 3 sequential red-team/Astra audit cycles (`BNB-2612-006`, `011`, `012`) are all patched and tested in V3.2 FINAL. `[PENDING: BNB-2612-013 GO verdict]`. Testnet-only demo — single-contributor Phase-2 beacon pending mainnet MPC ceremony.

Live Studio & Proof Ledger: https://noiryield-bnb-jusst.vercel.app/proof
Open-source repo: https://github.com/jusst01/noiryield-bnb

#BNBChain #Zcash #NoirWallet #Privacy #ZeroKnowledge #HackQuest
