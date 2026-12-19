# NoirYield — 2m45s HackQuest Pitch & Demo Video Storyboard

**Target Length:** 2:45 (1080p, 60fps screen capture + crisp voiceover)  
**Target Judges:** Shielded Labs, NoirWallet (Eureka Labs / Rhea), and BNB Chain  
**Judging Pillars Hit:** Functionality · ZEC Adoption · BNB Chain Value · User Experience · Adoption Potential

---

## Beat 1 — The Problem & Blue Ocean Hook (0:00 – 0:25)
- **Visual:** Open NoirYield landing header + **Privacy Boundary Telemetry Bar** showing live Venus `vBNB` APY (~5.28% on BSC Testnet Chain 97) alongside Browser RAM (`0 bytes secret sent`).
- **Voiceover:** *"Shielded ZEC gives you world-class privacy, but earns zero DeFi yield. Swapping ZEC into BNB Chain DeFi from a public wallet destroys that privacy the moment you deposit into Venus — and fixed-denomination mixers can't accrue dynamic yield. Meet **NoirYield**: the first Shielded ZEC to Private Venus Protocol Yield Vault on BNB Chain."*

## Beat 2 — Dual-SDK NoirWallet + Strict Zcash Rails (0:25 – 0:55)
- **Visual:** Switch to **Zcash Bridge & Script Desk** tab.
  1. Show live **1Click `ZEC ↔ BNB / USDC / USDT`** bidirectional quotes (`HTTP 201`).
  2. Show canonical **ZIP-321 QR + 512-byte UTF-8 ZIP-302 Memo meter** (`fundingSource: 'shielded'`).
  3. Click **Test Transparent-Memo Rejection Guard** → instant green verification proving transparent `t3` P2SH addresses refuse ZIP-302 memos per Zcash consensus!
  4. Show **Native Zcash `OP_SHA256` + `OP_CLTV` P2SH (`t3`/`t2`) RedeemScript** compiler + click **Run Atomic Lock Demo** (live EVM `0x02` SHA-256 settlement directly into Venus `vBNB`!).
- **Voiceover:** *"NoirYield integrates both official NoirWallet SDKs — `@rhea-finance/zcash-wallet-adapter` with `fundingSource: 'shielded'` and WalletConnect QR, plus `@noir-wallet/sdk` EVM EIP-6963 for BSC. Users can enter via live 1Click liquidity or zero-custody Zcash `OP_SHA256` P2SH atomic locks without ever placing a plaintext BSC address on Zcash."*

## Beat 3 — Live End-to-End Private Yield & Partial Harvest (0:55 – 1:45)
- **Visual:** Return to **Vault (Shield & Earn)** tab.
  1. Click **1-Click Judge Live BSC Testnet Flow** (or connected wallet):
     - **Step 1 (Deposit):** Generates `(spendSecret, noteSalt)` strictly in browser RAM → deposits `tBNB` into `NoirYieldVault` → real **Venus Protocol `vBNB`** mint on Chain 97!
     - **Step 2 (Yield Accrual):** Show live Venus `vBNB` APY + labeled on-chain `donateYield()` yield epoch raising `sharePriceRay()` transparently on BscScan.
     - **Step 3 (Private Partial Yield Harvest — THE KILLER FEATURE!):** Browser WASM proves **`NoirYieldSpend` (4,925 constraints, 96-bit share conservation)** → withdraws **only the earned yield** via privacy relayer while inserting an **atomic unlinkable `change-note`** into the Depth-12 Poseidon Merkle tree so principal keeps compounding in Venus!
     - **Step 4 (Full Private Exit):** Proves `change-note` exit (`340,567` gas!) to a brand-new 0-history BSC address (or `exitMode = 1` bound to a live 1Click `BNB → ZEC` quote via `zecMemoHash`).
  2. Click the BscScan TX link showing zero linkage between depositor and recipient!
- **Voiceover:** *"Unlike fixed-denomination pools, NoirYield uses variable-amount yield-bearing UTXO notes. In one in-browser Groth16 proof, you harvest only your Venus yield to a fresh wallet while an atomic change-note keeps your principal compounding privately."*

## Beat 4 — Cryptographic ZK Viewing-Key Tax/Audit Disclosure (1:45 – 2:15)
- **Visual:** Switch to **ZK Viewing-Key Audit** tab.
  1. Click **Generate `NoirYieldAudit` Groth16 Proof** (978 constraints, `<1s` in browser) → live on-chain `vault.verifyAuditDisclosure()` returns **`true`** (verifying `leafExists[depositLeaf]` + Groth16 math WITHOUT revealing `spendSecret`!).
  2. Click **Sign & Run 1-Byte Tamper Test** → `@noir-wallet/sdk` `verifyMessageSignature` passes on original receipt and immediately rejects 1-byte tampering.
  3. Show live **Zcash Mainnet TX + BSC Testnet TX** side-by-side verifier & JSON/Markdown export.
- **Voiceover:** *"Inspired by Zcash viewing keys, NoirYield includes a second Groth16 circuit: holders prove deposit-to-harvest yield history to a tax auditor on-chain without ever exposing their spending key."*

## Beat 5 — Live Adversarial Attack Lab & Closing (2:15 – 2:45)
- **Visual:** Switch to **ZK Security & Attack Lab** tab.
  1. Click **MEV 1-Bit Recipient Hijack** → live `ecPairing (0x08)` **BLOCKED**.
  2. Click **Double-Spend Nullifier Replay** → live `NullifierAlreadySpent()` **BLOCKED**.
  3. Click **Ghost-Leaf Audit Forgery** → live `verifyAuditDisclosure() == false` **BLOCKED**.
  4. Flash **Sourcify Exact-Match** badges + terminal `pnpm verify:live` (`ALL LIVE CHECKS PASS`, 68/68 tests green).
- **Voiceover:** *"68 automated tests, Sourcify exact-match verified contracts, real Venus `vBNB` composability, and zero-key judge verification. NoirYield brings sticky shielded ZEC liquidity to BNB Chain — try the live studio today."*
