# NoirYield V3.1 — HackQuest Submission Packet (GATED — DO NOT SUBMIT WITHOUT JALLU ACC)

> [!CAUTION]
> **GATED:** Ready-to-paste submission copy. Do **NOT** submit to HackQuest, post to X, or execute any mainnet transaction until Jallu explicitly approves after the final checklist below is complete.

---

## 1. Form Fields (Copy-Paste Ready)

- **Project Name:** `NoirYield`
- **Tagline (1 sentence):** `Your ZEC stays private. Your yield is real.`
- **Track:** `Shielded Labs × NoirWallet` (*Bringing ZEC to BNB Chain*)
- **Live Demo URL:** `https://noiryield-bnb-jusst.vercel.app`
- **Proof Ledger URL:** `https://noiryield-bnb-jusst.vercel.app/proof`
- **Interactive Studio / Attack Lab URL:** `https://noiryield-bnb-jusst.vercel.app/app`
- **Whitepaper URL:** `https://noiryield-bnb-jusst.vercel.app/docs`
- **GitHub Repo:** `https://github.com/jusst01/noiryield-bnb` (branch `feat/noiryield-v2` → merge to `main` on final gate)
- **Judge Claim Map:** `JUDGES.md`
- **Formal Circuit Audit:** `docs/CIRCUIT-AUDIT.md`
- **Demo Video (1080p):** `[SLOT: upload final 2m45s recording following docs/PITCH-STORYBOARD.md]`
- **X Announcement Link:** `[SLOT: fill after Jallu posts docs/X-POST-DRAFT.md]`

---

## 2. Short Description (HackQuest Card)

Turn idle shielded ZEC into real BNB Chain DeFi yield (**Venus Protocol `vBNB`**) without exposing your identity or compounding balance. NoirYield V3.1 combines dual in-browser BN254 Groth16 circuits (`NoirYieldSpend` issuance-bound partial harvest with atomic change-notes + `NoirYieldAudit` read-only viewing-key disclosure), both official NoirWallet SDKs, EIP-712 v3.1 counterparty-pinned `OP_SHA256` atomic locks with beneficiary native recovery, token-unit residue isolation, and a live 50 bps permissionless relayer — verified by **101/101 automated tests**, **Sourcify v2 6/6 `exact_match`**, and **33/33 zero-key live checks**.

---

## 3. Problem & Empirical BSC Mainnet Data

Shielded ZEC earns **0%** native DeFi yield, while supplying to public BNB Chain money markets permanently links your wallet, timing, balance, and exits on BscScan. In our reproducible read-only BSC Mainnet scan (`pnpm measure:leakage -- --replay-from 140982169 --replay-to 140992168`, 10,000 blocks / ~1.25h rolling public RPC window):

- **Venus `vBNB` (`0xA07c5b74C9B40447a954e1466938b865b6BBea36`):** `20 Mint / 3 Redeem` events — **`66.67%` (2/3)** same-address round-trips, **`50%` (2/4)** repeat minters, **100%** public EOA visibility.
- **Binance-Peg ZEC (`0x1ba42e5193dfa8b03d15dd1b86a3113bbbef8eeb`):** **`5,329` transfers** (`1,460.6115 ZEC`, `733` unique addresses) publicly observable in 1.25h (Venus overlap in this narrow window: `0`, reported honestly).
- **90-Day Yield Comparison (DeFiLlama):** Mainnet Venus `vBNB` 90-day avg **`0.0191%`** (`0.0067%–0.0391%`) vs **`0.0000%`** idle shielded ZEC (Chain 97 Testnet `vBNB`: `5.4231%`).
- **HackQuest Live Census (23 Dec 2026):** **324 total entries · 22 ZEC/NoirWallet entries · 0 Yield Vaults**.

---

## 4. Architecture & Key Differentiators

1. **Issuance-Bound Yield UTXO Notes (`NoirYieldSpend.circom`, 5,664 constraints):** Depth-12 Poseidon Merkle tree with automatic epoch rotation after 4,096 leaves (`archivedRoots` remain permanently valid; `nullifierSpent` is global across epochs). Unique `issuanceId` bound into both leaf and nullifier prevents cross-note spend collisions even under identical `preCommitment`.
2. **Selective Viewing-Key Disclosure (`NoirYieldAudit.circom`, 1,240 constraints):** Zcash-style 2-key hierarchy (`viewingKey = Poseidon2(spendSecret, 7771337)`) lets holders prove deposit→harvest history on-chain via `verifyAuditDisclosure()` (enforcing `leafExists[depositLeaf]`) without revealing `spendSecret`.
3. **Dual Official NoirWallet SDKs + Strict Zcash Rails:** `@rhea-finance/zcash-wallet-adapter@0.2.12` (`fundingSource: 'shielded'`, ZIP-321/302 strict 512B memo guard) + `@noir-wallet/sdk@2.1.0` (EVM EIP-6963 & `verifyMessageSignature`) + live 1Click `ZEC ↔ BNB / USDC / USDT` quotes + EIP-712 v3.1 counterparty-pinned `OP_SHA256` atomic locks with beneficiary `claimSettledEscrowNative` recovery.
4. **Sustainable Relayer Economics, Residue Isolation & Organic Accrual:** Live on-chain **50 bps (0.50%)** relayer fee verified in `partialHarvest`, token-unit `quarantinedVTokens` / `quarantinedNativeWei` isolation preventing yield leakage on quarantined balances, opt-in proof-authorized `EXIT_MODE_DUST_BURN = 2`, and an active `0.01 tBNB` deposit note tracked daily via VPS cron (`evidence/venus-organic-accrual.json`).

---

## 5. Live BSC Testnet (Chain 97) V3.1 Deployments & Proofs

| Contract / Action | Address / TX Hash | Verification |
|---|---|---|
| `NoirYieldVault` V3.1 | `0x40418430C9da9A54d3a2a2c3b281D64b7C6D765a` | Sourcify v2 `exact_match` (runtime+creation) |
| `VenusVBNBAdapter` V3.1 | `0x223260690eDe78787C9C5bF6066cdE3A6e78c3Fb` | Sourcify v2 `exact_match` (runtime+creation) |
| `NoirYieldSpendVerifier` V3.1 | `0x239f09975485d0a69C7184A7DFc7656ab2Bf5E80` | Sourcify v2 `exact_match` (runtime+creation) |
| `NoirYieldAuditVerifier` V3.1 | `0x1E6E792fe5e192531F1112537C64F9b548e1B669` | Sourcify v2 `exact_match` (runtime+creation) |
| `PoseidonT3` / `PoseidonT4` | `0x961bfD97E7ac1c674eb03a1A25E3b52c4a16675f` / `0x77A2d495800eA5e9D592CA86F0Fe4b7C545B9861` | Sourcify v2 `exact_match` (runtime+creation) |
| `depositToPrivateYield` | `0x28e3dc94a5fda9650ac10457249fe9c2cc268443b44a56c9c355c5f47e899899` | `status=1`, `leafIndex=1` |
| `partialHarvest` (50 bps fee) | `0x7af1b253ef482a36476e0974641af0c5efcfac8251885246cef8d3974202497f` | `fee=1099990734194 wei` / `out=219998146838851 wei` |
| `fullExit` (change-note) | `0x76d5ed88ca2f3eec96509d824ac6e06ed15e996c45576652c5d1c2223a272b69` | `status=1`, fresh 0-history wallet |
| EIP-712 v3.1 `atomicLockCreate` → `settle` | `0xe946685aa945f52835078d0e1b7960897e7604cef173cbd06ef7689c92c3c589` → `0x816d4d311eaafd3003df883ce4760a0d080ff6e26810bf41a8a3c0440102c6cd` | `lockId=0`, `counterpartyPinned=true` |
| Active Organic Yield Note (`0.01 tBNB`) | `0x6be311bcdfd1c550047671ccad1aefe4501a8e9985f219cd1e6ff5f8867bb8c4` | `leafIndex=4`, daily cron active |
| Cross-chain ZEC Evidence | `[SLOT: optional live 1Click $5 mainnet TX or Zcash TAZ HTLC TXID]` | Offline ZIP-225/244 self-test PASS |

### One-Command Judge Verification (Zero Keys)

```bash
pnpm test && pnpm typecheck
pnpm verify:live
pnpm measure:leakage -- --replay-from 140982169 --replay-to 140992168
node scripts/zcash-testnet-htlc.mjs --self-test
```

---

## 6. Honest Security & Trust Boundary Disclosure

- **Testnet-Only Vault:** Deployed strictly on BSC Testnet (Chain 97). Do not deposit real user funds.
- **Audit Remediation (2 Cycles):** Both `BNB-2612-006` (1H/3M/1L) and `BNB-2612-011` Astra 6.2 direct (0C/2H/2M/1L) are fully patched in V3.1 and verified by **101/101** automated tests (`33` Solidity, `24` Circom, `13` zcash-core, `31` Web).
- **Phase-2 Setup:** Uses PSE `ppot_0080_14.ptau` (80+ contributions) with a single-contributor Phase-2 beacon for reproducibility; production mainnet requires a multi-party Phase-2 MPC ceremony.
- **Blind Re-Audit Status:** `[PENDING: BNB-2612-012 Hermes #1 Astra V3.1 re-audit verdict]`.

---

## 7. Pre-Submission Gate Checklist

- [ ] `BNB-2612-012` Astra blind re-audit landed in Blackboard with `0 CRITICAL / 0 HIGH / 0 MEDIUM`
- [ ] Merge `feat/noiryield-v2` → `main` & verify `https://noiryield-bnb-jusst.vercel.app/proof` returns `HTTP 200`
- [ ] Optional: attach 1 live ZEC evidence TX (micro-mainnet 1Click `$5` with Jallu ACC)
- [ ] Record final 1080p demo video (`docs/PITCH-STORYBOARD.md`)
- [ ] Explicit **Jallu ACC** before clicking Submit on HackQuest and before posting `docs/X-POST-DRAFT.md`
- [ ] Post-submit follow-up (Jan 12–13, 2027): harvest active `0.01 tBNB` organic note (zero `donateYield()`) and append TX link
