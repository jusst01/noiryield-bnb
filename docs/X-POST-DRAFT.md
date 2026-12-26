# NoirYield V3.3 — X (Twitter) Announcement Draft (GATED — DO NOT POST WITHOUT JALLU ACC)

> [!CAUTION]
> **GATED:** Do NOT post until (1) `BNB-2612-014` scoped Astra audit returns `GO`, (2) Vercel prod shows V3.3 `/proof` HTTP 200, and (3) Jallu gives explicit ACC.

---

Introducing **NoirYield V3.3** for the @BNBCHAIN Privacy Hackathon (Shielded Labs × NoirWallet track).

Your ZEC stays private. Your yield is real.

Shielded ZEC earns 0% DeFi yield. Our hourly BSC Mainnet scanner tracked **`64,390` Binance-Peg ZEC transfers (`~$9.5M/day` run-rate)** and **`46.67%` Venus same-address round-trips** (1 real overlap: `0x4fe9…e003`).

NoirYield turns shielded ZEC liquidity into real **Venus Protocol** yield across **BOTH native BNB and BEP-20 stablecoins (`USDC` / `USDT`)** — reusing one pair of in-browser BN254 Groth16 circuits:

- Issuance-bound yield UTXO notes (`NoirYieldSpend`, 5,664 Circom constraints): harvest only earned yield privately while an atomic change-note keeps principal compounding.
- ZK viewing-key tax/compliance disclosure (`NoirYieldAudit`, 1,240 constraints) with JSON/Markdown/CSV export (0 bytes of `spendSecret` disclosed).
- Live **50 bps (0.50%)** permissionless relayer fee on `partialHarvest`, EIP-712 v3.2 counterparty-pinned atomic locks, `minShares` protection, beneficiary native/token recovery, token-unit residue isolation, and **6/6 live Attack Lab refusal checks**.
- HackQuest census (23 Dec 2026): **324 total entries · 22 ZEC/NoirWallet entries · 0 Yield Vaults**.
- **118/118** automated tests (50 Solidity, 24 Circom, 13 zcash-core, 31 Web), **BSC Mainnet Fork VERIFIED** against real Venus `vUSDC` (3.77%) & `vUSDT` (3.54%) at block `#141552301`, Sourcify v2 **6/6 + 4/4 `exact_match`**, `pnpm verify:live` **33/33 PASS**.
  BNB Vault V3.2 (**Astra `BNB-2612-013` GO**): `0xe2b691930A35b048123Bd388e26ced1341738F8D`
  USDC/USDT Vault V3.3: `0x50A92668336041546Aff82F265c4d56d738Ed73F`

Honest security disclosure: V3.2 `vBNB` passed Astra `BNB-2612-013` **GO (`0C/0H/0M/0L`)**. `[PENDING: BNB-2612-014 scoped ERC-20 audit]`. Testnet-only demo — single-contributor Phase-2 beacon pending mainnet MPC ceremony.

Live Studio & Proof Ledger: https://noiryield-bnb-jusst.vercel.app/proof
Open-source repo: https://github.com/jusst01/noiryield-bnb

#BNBChain #Zcash #NoirWallet #Privacy #ZeroKnowledge #HackQuest
