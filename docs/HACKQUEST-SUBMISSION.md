# NoirYield V3 — HackQuest Submission Packet (GATED — DO NOT SUBMIT WITHOUT JALLU ACC)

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

Turn idle shielded ZEC into real BNB Chain DeFi yield (**Venus Protocol `vBNB`**) without exposing your identity or compounding balance. NoirYield V3 combines dual in-browser BN254 Groth16 circuits (`NoirYieldSpend` variable-amount partial harvest with atomic change-notes + `NoirYieldAudit` read-only viewing-key disclosure), both official NoirWallet SDKs, EIP-712 authorized `OP_SHA256` atomic locks, and a live 50 bps permissionless relayer — verified by **93/93 automated tests**, **Sourcify v2 6/6 `exact_match`**, and **33/33 zero-key live checks**.

---

## 3. Problem & Empirical BSC Mainnet Data

Shielded ZEC earns **0%** native DeFi yield, while supplying to public BNB Chain money markets permanently links your wallet, timing, balance, and exits on BscScan. In our reproducible read-only BSC Mainnet scan (`pnpm measure:leakage -- --replay-from 140982169 --replay-to 140992168`, 10,000 blocks / ~1.25h rolling public RPC window):

- **Venus `vBNB` (`0xA07c5b74C9B40447a954e1466938b865b6BBea36`):** `20 Mint / 3 Redeem` events — **`66.67%` (2/3)** same-address round-trips, **`50%` (2/4)** repeat minters, **100%** public EOA visibility.
- **Binance-Peg ZEC (`0x1ba42e5193dfa8b03d15dd1b86a3113bbbef8eeb`):** **`5,329` transfers** (`1,460.6115 ZEC`, `733` unique addresses) publicly observable in 1.25h (Venus overlap in this narrow window: `0`, reported honestly).
- **90-Day Yield Comparison (DeFiLlama):** Mainnet Venus `vBNB` 90-day avg **`0.0191%`** (`0.0067%–0.0391%`) vs **`0.0000%`** idle shielded ZEC (Chain 97 Testnet `vBNB`: `5.4231%`).
- **HackQuest Live Census (23 Dec 2026):** **324 total entries · 22 ZEC/NoirWallet entries · 0 Yield Vaults**.

---

## 4. Architecture & Key Differentiators

1. **Variable-Amount Yield UTXO Notes (`NoirYieldSpend.circom`, 4,925 constraints):** Depth-12 Poseidon Merkle tree with automatic epoch rotation after 4,096 leaves (`archivedRoots` remain permanently valid; `nullifierSpent` is global across epochs). Harvest only earned yield privately while an atomic change-note keeps principal compounding in Venus.
2. **Selective Viewing-Key Disclosure (`NoirYieldAudit.circom`, 978 constraints):** Zcash-style 2-key hierarchy (`viewingKey = Poseidon2(spendSecret, 7771337)`) lets holders prove deposit→harvest history on-chain via `verifyAuditDisclosure()` (enforcing `leafExists[depositLeaf]`) without revealing `spendSecret`.
3. **Dual Official NoirWallet SDKs + Strict Zcash Rails:** `@rhea-finance/zcash-wallet-adapter@0.2.12` (`fundingSource: 'shielded'`, ZIP-321/302 strict 512B memo guard) + `@noir-wallet/sdk@2.1.0` (EVM EIP-6963 & `verifyMessageSignature`) + live 1Click `ZEC ↔ BNB / USDC / USDT` quotes + maker-scoped EIP-712 `OP_SHA256` + `OP_CLTV` atomic locks.
4. **Sustainable Relayer Economics & Organic Accrual:** Live on-chain **50 bps (0.50%)** relayer fee verified in `partialHarvest`, plus an active `0.01 tBNB` deposit note tracked daily via VPS cron (`evidence/venus-organic-accrual.json`) for pure organic harvest (zero `donateYield()`) on Jan 12–13, 2027.

---

## 5. Live BSC Testnet (Chain 97) V3 Deployments & Proofs

| Contract / Action | Address / TX Hash | Verification |
|---|---|---|
| `NoirYieldVault` V3 | `0x0699bFabDFdF6CAB53E621378dC41AC848D45256` | Sourcify v2 `exact_match` (runtime+creation) |
| `VenusVBNBAdapter` | `0x4Da5e89Feb0466cE6A70b4bAB604704F7C286185` | Sourcify v2 `exact_match` (runtime+creation) |
| `NoirYieldSpendVerifier` | `0x3D595F305faf8085212924cf0a9278643EfaE8B9` | Sourcify v2 `exact_match` (runtime+creation) |
| `NoirYieldAuditVerifier` | `0x440df56e4B07e712969770016c76c97dd52DfD90` | Sourcify v2 `exact_match` (runtime+creation) |
| `PoseidonT3` / `PoseidonT4` | `0x69Ae1f9A893605Aa380de399E9056418d745CcCb` / `0xfC93DAde608B3308cE69712BF8024Cd691aEC162` | Sourcify v2 `exact_match` (runtime+creation) |
| `depositToPrivateYield` | `0xd7cc6546d65996eff3c9d2b1582832b2de5e902570e6e5ee2a90f8b01e9fc0b7` | `status=1`, `leafIndex=0` |
| `partialHarvest` (50 bps fee) | `0xd993df6299047fb9fa970e82e07415736cbcbee4a041f748e4706458a511bbc4` | `fee=1199989036496 wei` / `out=239997807299342 wei` |
| `fullExit` (change-note) | `0xbf7195f3395581727468cf7f0069312186fc9e2d9483b9069b1e577797fb25d3` | `status=1`, fresh 0-history wallet |
| EIP-712 `atomicLockCreate` → `settle` | `0xe2646d59a44fce1b0716b7a13276a9d35992e11d95ba04056a9b38fc224fee1` → `0x9981a7ec663f91902d827c80012cc50ca458b7b50d72bd53b6162ebb60516570` | `lockId=0`, `authorizedIntent=true` |
| Active Organic Yield Note (`0.01 tBNB`) | `0xa640c3f7079730b5466859c07474122d3192017958772ddeb2e5d4695352dde9` | `leafIndex=3`, daily cron active |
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
- **Red-Team Remediation (`BNB-2612-006`):** All 5 findings (1 HIGH decoupled HTLC escrow, M1 epoch rotation, M2 `protocolResidue` quarantine + `1.0x` re-bootstrap, M3 maker-scoped + EIP-712 authorized locks, LOW delta-value accounting + `minShares`) are patched and covered by **28/28** Hardhat adversarial tests.
- **Circuit Audit:** Line-by-line review in `docs/CIRCUIT-AUDIT.md` with **22/22** adversarial Groth16 tests.
- **Phase-2 Setup:** Uses PSE `ppot_0080_14.ptau` (80+ contributions) with a single-contributor Phase-2 beacon for reproducibility; production mainnet requires a multi-party Phase-2 MPC ceremony.
- **Blind Re-Audit Status:** `[PENDING: BNB-2612-011 Hermes #1 Astra verdict]`.

---

## 7. Pre-Submission Gate Checklist

- [ ] `BNB-2612-011` Astra blind audit landed with `0 CRITICAL / 0 HIGH / 0 MEDIUM` (or patches re-verified)
- [ ] Merge `feat/noiryield-v2` → `main` & verify `https://noiryield-bnb-jusst.vercel.app/proof` returns `HTTP 200`
- [ ] Optional: attach 1 live ZEC evidence TX (micro-mainnet 1Click `$5` with Jallu ACC and/or Zcash `TAZ` HTLC broadcast)
- [ ] Record final 1080p demo video (`docs/PITCH-STORYBOARD.md`)
- [ ] Explicit **Jallu ACC** before clicking Submit on HackQuest and before posting `docs/X-POST-DRAFT.md`
- [ ] Post-submit follow-up (Jan 12–13, 2027): harvest active `0.01 tBNB` organic note (zero `donateYield()`) and append TX link
