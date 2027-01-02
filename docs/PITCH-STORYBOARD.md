# NoirYield V4 Micro-Beta — 2m30s–2m45s Demo Video Storyboard

**Target Length:** 2:30–2:45 (1080p, 30fps live screen capture + clean voiceover)  
**Target Judges:** Shielded Labs, NoirWallet, and BNB Chain  
**Judging Pillars Hit:** Functionality · ZEC Adoption · BNB Chain Value · User Experience · Adoption Potential  
**Release Target:** `https://github.com/jusst01/noiryield-bnb/releases/tag/v4.0-demo`

---

## Beat 1 — Landing Page, Problem & Calculator (0:00 – 0:25)
- **Visual:** Open `/` showing Liquid Glass cards, emerald dot-grid background, *"Lock ZEC profits into private USD yield."*, interactive Yield & Fee Calculator (`vhUSDC`, `vhUSDT`, `vUSDC`, `vUSDT`, `BNB`), and **`158 / 158 PASS`** · **`13 / 13 Mainnet · Sourcify`**.
- **Key message:** Shielded ZEC sits at `<0.01%` APY while public DeFi wallets leak balances on BscScan. NoirYield routes shielded ZEC into Venus stablecoin yield with zero personal EVM wallet and zero user BNB gas.

## Beat 2 — `/app` Slim Sidebar & `Earn (Mainnet)` (0:25 – 0:55)
- **Visual:** Show slim left sidebar (`Earn (Mainnet)`, `60s Sandbox`, `Audit & TX Check`, `Security Lab`, `Advanced → Manual Bridge & HTLC`). Click **`vhUSDC Hub`** and **`vhUSDT Hub`** cards to demonstrate compact inline expand (`Market TVL`, `Vault TVL`, `Share Index`, `Leaves`, `Sourcify`), multi-ZEC wallet bar (`NoirWallet`, `Zashi / Mobile`, `ZIP-321 QR`), and Deposit / Withdraw tabs.

## Beat 3 — Proof Ledger (`/proof`) & Redacted Walkthrough (`/docs#user-guide`) (0:55 – 1:25)
- **Visual:**
  1. `/proof`: Pause cleanly on **13/13 Chain 56 Mainnet Sourcify `exact_match`**, the **6-TX Live Mainnet Zero-EOA E2E** (`93b131ab…` → `0x565e54bc…` → `0x8af4378e…` → `+0.00001980 USDC` → `0x91f479d4…` → `62863999…`), and the live fail-safe **`refundExpired()`** recovery (`0x747a5434…`, `9.665218 USDT`). Keep Chain 97 sandbox badges clearly distinct from Chain 56 Mainnet badges.
  2. `/docs#user-guide`: Show inline SVG flowcharts and all **4 redacted Mainnet proof screenshots (`01`–`04`)** with zero personal address leakage.

## Beat 4 — Zero-Wallet `60s Sandbox` (1:25 – 1:50)
- **Visual:** Switch to **`60s Sandbox`** (Chain 97 `vBNB`, `0xe2b6…8F8D`) and run the 1-click flow end-to-end: deposit → Venus accrual → partial harvest (`50 bps` relayer fee + change-note) → full private exit.

## Beat 5 — `Audit & TX Check` (1:50 – 2:10)
- **Visual:**
  1. Click **Run 1-Click Demo Audit Proof** (0 Mainnet balance needed) showing the split panel (*Disclosed to Auditor: 5 Public Signals* vs *Withheld Private Witness: REDACTED*).
  2. Switch to **Inspect Zcash & BSC TX** tab and click the live Chain 56 sample chips (`0x8af4…3929` and `0x91f4…e6d6`).

## Beat 6 — `Security Lab` (`6/6 BLOCKED`) & Honest Closing (2:10 – 2:40)
- **Visual:** Switch to **`Security Lab`** and click **`Run All 6 Negative Controls`**. All 6 cards finish cleanly as **`BLOCKED`** (MEV hijack, live spent-nullifier replay, ghost leaf, issuance isolation, self-signed atomic lock, escrow preimage theft) with no lower-third covering cards #4–#6.
- **Voiceover close:** *"158/158 automated tests, 33/33 live Chain 97 checks, 13/13 Chain 56 Sourcify exact-match, 6 real Mainnet zero-EOA transactions, and honest Micro-Beta boundaries. Try it at noiryield-bnb-jusst.vercel.app."*
