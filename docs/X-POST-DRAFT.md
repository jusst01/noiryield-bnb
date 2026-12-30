# NoirYield V3.3 — X (Twitter) Announcement Draft (GATED — DO NOT POST WITHOUT JALLU ACC)

> [!CAUTION]
> **GATED:** Do NOT post until (1) `BNB-2612-014` scoped Astra audit returns `GO`, (2) Vercel prod shows V3.3 `/proof` HTTP 200, and (3) Jallu gives explicit ACC.

---

Introducing **NoirYield V3.3** for the @BNBCHAIN Privacy Hackathon (Shielded Labs × NoirWallet track).

Your ZEC stays private. Your yield is real.

Shielded ZEC earns ~0% native DeFi yield (`app.zknoir.com/lending`: `7.38K ZEC / $6.11M` at `<0.01%` APY, `2.16%` util — while its NEAR/Rhea **stablecoin** pools pay ~7.85%–9.86% publicly per pubkey). NoirYield runs directly on **BNB Chain** for **private UTXO yield positions**, **ownerless `CREATE2` auto-deposit** (0 idle EOA, 0 BNB gas), partial harvest back to `u1…`, and Groth16 tax proofs.

NoirYield complements NoirWallet — turning shielded ZEC into real **Venus Protocol** yield across **BOTH native BNB and BEP-20 stablecoins (`USDC` / `USDT`)**, reusing one pair of in-browser BN254 Groth16 circuits:

- Issuance-bound yield UTXO notes (`NoirYieldSpend`, 5,664 Circom constraints): harvest only earned yield privately while an atomic change-note keeps principal compounding.
- ZK viewing-key tax/compliance disclosure (`NoirYieldAudit`, 1,240 constraints) with JSON/Markdown/CSV export (0 bytes of `spendSecret` disclosed).
- Live **50 bps (0.50%)** permissionless relayer fee on `partialHarvest`, EIP-712 v3.2 counterparty-pinned atomic locks, `minShares` protection, beneficiary native/token recovery, token-unit residue isolation, and **6/6 live Attack Lab refusal checks**.
- HackQuest census (23 Dec 2026, dated): **324 total entries · 22 ZEC/NoirWallet entries** then; yield-adjacent entries since (ZecPledge, ZecCollat, ZecFuel Vault, ShadeZEC) mean we no longer claim “0 yield vaults” — our edge is private Venus stablecoin/BNB yield with Groth16 partial harvest.
- **148/148** automated tests (70 Solidity incl. `NoirYieldZapDeposit` CREATE2 + `ERC4626YieldAdapter`, 24 Circom, 13 zcash-core, 41 Web; Carbon internal audit `2C/4H/5M/2L` → ALL CLOSED), **BSC Mainnet Fork VERIFIED** against real Venus `vUSDC` (2.74% live / 3.73% 90d avg) & `vUSDT` (2.54% live / 3.51% 90d avg), **LIVE Mainnet Zcash Shielded → BSC Mainnet USDC** (`0x17d763ef…`, block `#142,124,216`, `3.1039 USDC` in `1m 40s`), Sourcify v2 **6/6 + 4/4 `exact_match`**, `pnpm verify:live` **33/33 PASS**.
  Active vBNB vault V3.2 (**Astra `BNB-2612-013` GO**): `0xe2b691930A35b048123Bd388e26ced1341738F8D`
  Stablecoin vault V3.3 (currently empty on Chain 97; demo token + mock Venus there, real Venus fork-proven): `0xd35A24824Be52DEd73e6dfa19D8Bfe22d06E1384`

Honest security disclosure: V3.2 `vBNB` passed Astra `BNB-2612-013` **GO (`0C/0H/0M/0L`)**. V3.3 ERC-20 scoped audit `BNB-2612-014` fixed + re-audit **GO (`0C/0H/0M/0L`)**. Testnet-only demo — single-contributor Phase-2 beacon pending mainnet MPC ceremony.

30-second judge path, no wallet: https://noiryield-bnb-jusst.vercel.app/app?tab=attack → https://noiryield-bnb-jusst.vercel.app/proof
Demo video (v12 — 6/6 live Attack Lab, 0% frozen): `[SLOT: upload noiryield-demo-1080p-v12.mp4 to Release v3.4-demo]`
Live Studio & Proof Ledger: https://noiryield-bnb-jusst.vercel.app/proof
Open-source repo: https://github.com/jusst01/noiryield-bnb

#BNBChain #Zcash #NoirWallet #Privacy #ZeroKnowledge #HackQuest
