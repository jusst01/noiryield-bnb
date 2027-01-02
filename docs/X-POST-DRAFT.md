# NoirYield V4 Micro-Beta — X (Twitter) Announcement Draft (GATED — DO NOT POST WITHOUT JALLU ACC)

> [!CAUTION]
> **GATED:** Do NOT post until final demo video check completes and Jallu gives explicit ACC.

---

Introducing **NoirYield V4** for the @BNBCHAIN Privacy Hackathon (Shielded Labs × NoirWallet track).

Your ZEC stays private. Your yield is real.

Shielded ZEC earns ~0% native DeFi yield (`app.zknoir.com/lending`: `7.38K ZEC / $6.11M` at `<0.01%` APY, `2.16%` util). NoirYield routes shielded ZEC directly into **4 live BSC Mainnet Venus stablecoin vaults** (`vUSDC` Core, `vhUSDC` Hub ERC-4626, `vUSDT` Core, `vhUSDT` Hub ERC-4626) through an **ownerless `CREATE2` auto-deposit box** — **zero personal EVM wallet, zero user BNB gas**.

- **13/13** BSC Mainnet (Chain 56) contracts Sourcify v2 `exact_match` + **6/6 + 4/4** Chain 97 sandboxes.
- **Full Live Mainnet × Zcash Mainnet Zero-EOA E2E (`vhUSDC Hub`, 31 Dec 2026):** Orchard send `93b131ab…` (`0` t-inputs) → 1Click `0x565e54bc…` → keeper sweep `0x8af4378e…` (`0` idle) → organic Venus yield (`+0.00001980 USDC`, `0` donation) → Groth16 gasless exit `0x91f479d4…` (`2,914 ms`, `50 bps`) → ZEC return `62863999…` (`0.00727671 ZEC`, `-12 bps`).
- **Live Fail-Safe Recovery:** expired `vhUSDT` CREATE2 box recovered 100% via permissionless `refundExpired()` (`0x747a5434…`, `9.665218 USDT`).
- **Dual in-browser BN254 Groth16 circuits:** `NoirYieldSpend` (5,664 constraints, partial harvest + change-note) & `NoirYieldAudit` (1,240 constraints, 1-click 0-balance viewing-key proof).
- **158/158** automated tests (`70/24/13/51`), **33/33** zero-key `verify:live`, **4/4** Mainnet fork proofs, **6/6** live Security Lab refusal checks.
- **Honest Micro-Beta note:** USD-denominated inside stablecoin vaults; single-contributor Phase-2 beacon pending MPC ceremony & external audit before lifting `$5–$50` pilot guidance.

30-second judge path (no wallet needed): https://noiryield-bnb-jusst.vercel.app/app?tab=attack → https://noiryield-bnb-jusst.vercel.app/proof
Demo video (1080p, V4): https://github.com/jusst01/noiryield-bnb/releases/download/v4.0-demo/noiryield-demo-1080p-v15.mp4
Visual guide & redacted proofs: https://noiryield-bnb-jusst.vercel.app/docs#user-guide
Open-source repo: https://github.com/jusst01/noiryield-bnb

#BNBChain #Zcash #NoirWallet #Privacy #ZeroKnowledge #HackQuest
