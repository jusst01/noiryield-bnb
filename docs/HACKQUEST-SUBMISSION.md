# NoirYield V4 Micro-Beta — HackQuest Submission Packet (GATED — DO NOT SUBMIT WITHOUT JALLU ACC)

> [!CAUTION]
> **GATED:** Ready-to-paste submission copy. Do **NOT** submit to HackQuest or post to X until the final demo video check completes and Jallu gives explicit ACC.

---

## 1. Form Fields (Copy-Paste Ready)

- **Project Name:** `NoirYield`
- **Tagline (1 sentence):** `Your ZEC stays private. Your yield is real.`
- **Track:** `Shielded Labs × NoirWallet` (*Bringing ZEC to BNB Chain*)
- **Live Demo URL:** `https://noiryield-bnb-jusst.vercel.app`
- **Interactive Studio (Earn / 60s Sandbox / Audit / 6/6 Security Lab):** `https://noiryield-bnb-jusst.vercel.app/app`
- **Proof Ledger URL:** `https://noiryield-bnb-jusst.vercel.app/proof`
- **Visual Flowcharts & Whitepaper URL:** `https://noiryield-bnb-jusst.vercel.app/docs#user-guide`
- **Independent Receipt Verifier:** `https://noiryield-bnb-jusst.vercel.app/verify`
- **GitHub Repo:** `https://github.com/jusst01/noiryield-bnb` (branch `main`)
- **Judge Claim Map:** `JUDGES.md`
- **Formal Circuit Audit:** `docs/CIRCUIT-AUDIT.md`
- **Demo Video (1080p, V4 — swap to `v23` once final check lands on `v4.0-demo`):** `https://github.com/jusst01/noiryield-bnb/releases/download/v4.0-demo/noiryield-demo-1080p-v15.mp4`
- **X Announcement Link:** `[SLOT: fill after Jallu posts docs/X-POST-DRAFT.md]`

---

## 2. Short Description (HackQuest Card)

**Turn idle shielded ZEC (`u1…`) into real BNB Chain Venus stablecoin yield — with zero personal EVM wallet and zero user BNB gas.**  
NoirYield V4 routes shielded ZEC through NEAR Intents 1Click into an ownerless **`CREATE2` auto-deposit box** (`NoirYieldZapFactory`) feeding **4 live BSC Mainnet Venus vaults** (**`vUSDC` Core, `vhUSDC` Hub ERC-4626, `vUSDT` Core, `vhUSDT` Hub ERC-4626** — **`13/13` Sourcify v2 `exact_match`**). In-browser BN254 Groth16 circuits enable **partial yield harvests back to ZEC** via a permissionless relayer (`50 bps`, change-note keeps principal compounding) and **zero-secret viewing-key compliance proofs** (`NoirYieldAudit`, 1-click demo with 0 balance). Verified end-to-end with **6 real BSC Mainnet × Zcash Mainnet Zero-EOA TXs** (`0x91f479…` / `62863999…`), a live fail-safe **`refundExpired()` recovery TX** (`0x747a54…`, `9.665218 USDT`), **158/158 automated tests** (`70/24/13/51`), **33/33 `verify:live` checks**, **4/4 Mainnet fork proofs**, and **6/6 live Security Lab refusal controls**.

*(Honest disclosure: while parked in USDC/USDT vaults, principal is USD-denominated — not ZEC-denominated. Phase-2 Groth16 keys use a single-contributor beacon pending public MPC ceremony, and an independent third-party external audit is planned before scaling TVL — keep pilot deposits small at `$5–$50`.)*

---

## 3. 5-Criteria Judging Alignment

1. **Functionality:** Live **`13/13` Chain 56 Mainnet Sourcify v2 `exact_match`** contracts, **158/158 automated tests** (`70` contracts · `24` circuits · `13` zcash-core · `51` web), **33/33** zero-key `verify:live` checks, **4/4** Mainnet fork proofs, **6-TX Live Mainnet Zero-EOA E2E** (`vhUSDC Hub`), plus live **`refundExpired()`** recovery (`vhUSDT`).
2. **ZEC Adoption:** Solves the `0%` idle shielded ZEC dilemma (`app.zknoir.com/lending`: `7.38K ZEC / $6.11M` at `<0.01%` APY, `2.16%` util, 29 Dec 2026) without forcing EOA doxxing; supports **NoirWallet** (primary, 1-click deterministic sign-in & note recovery), **Zashi / Mobile** (WalletConnect), and universal **ZIP-321 QR**.
3. **BNB Chain Value:** Channels idle Zcash capital straight into BNB Chain's deepest stablecoin money markets (**Venus Core `vUSDC`/`vUSDT`** and **Venus Liquidity Hub `vhUSDC`/`vhUSDT` ERC-4626**, read live via `HubLens`) rather than low-yield `vBNB` (`0.0172%` 90d avg).
4. **User Experience:** Zero personal EVM wallet, zero user BNB gas, slim sidebar `/app`, compact inline-expand vault cards, 1-click **0-balance Demo Audit Proof**, zero-wallet **60s Sandbox**, **10s auto-sweep polling**, redacted visual flowcharts (`/docs#user-guide`), and an honest **ZEC Exposure Guard**.
5. **Adoption Potential:** Built for long-term ZEC holders, privacy-preserving DAOs, and treasuries needing selective-disclosure tax/compliance proofs (`NoirYieldAudit`). Sustainable fee model: live `50 bps` permissionless relayer gas reimbursement (`0%` protocol treasury today), plus V4 roadmap for 1Click `appFees`, yield-only performance fees, and B2B audit exports.

**30-second judge path (no wallet needed):** open [`/app?tab=attack`](https://noiryield-bnb-jusst.vercel.app/app?tab=attack) → run all **6/6** live Security Lab refusal checks → [`/app?tab=audit`](https://noiryield-bnb-jusst.vercel.app/app?tab=audit) → click **Run 1-Click Demo Audit Proof** (0 balance needed) → [`/proof`](https://noiryield-bnb-jusst.vercel.app/proof).

---

## 4. Verified On-Chain Mainnet Evidence (Chain 56 + Zcash Mainnet, 31 Dec 2026)

| Leg | Detail | On-Chain Reference |
|---|---|---|
| **Leg 1 · Zcash Orchard Send** | `0.00800801 ZEC` (`$8.00`), `0` transparent inputs, `1` Orchard action | [`93b131ab…8078b`](https://blockchair.com/zcash/transaction/93b131ab2dcad8906a1ca7a7885506e882ec62154761ce82d709b03df748078b) |
| **Leg 2 · 1Click BSC Settlement** | `7.934415 USDC` → ownerless `CREATE2` box `0x892D…33e9` (0 user EOA) | [`0x565e54bc…f1e7`](https://bscscan.com/tx/0x565e54bc9308c9a62cfbcbd22cf67a5ae200dd9c966285bd02caefb1e508f1e7) |
| **Leg 3 · Keeper Auto-Sweep** | Block `#142,495,498`, `vhUSDC Hub` leaf `#0`, `0 wei` idle left | [`0x8af4378e…3929`](https://bscscan.com/tx/0x8af4378e0804d339a1fc2815f13fd171030467e55b519830a2256f2102853929) |
| **Leg 4 · Organic Venus Yield** | `+0.000019799476041245 USDC` accrued over ~35 min (`0` donation) | Verified delta on-chain (`7.934415 → 7.934435 USDC`) |
| **Leg 5 · Groth16 Gasless Exit** | Block `#142,499,938`, `2,914 ms` browser prove, `50 bps`, `exitMode = 1` | [`0x91f479d4…e6d6`](https://bscscan.com/tx/0x91f479d4e06d3d61ea9453a1c572bd31b1eb7b014125f320d2ac8e386829e6d6) |
| **Leg 6 · 1Click ZEC Return** | `SUCCESS`, **`0.00727671 ZEC` (`$7.55`, `-12 bps`)** returned (redacted `t1M2…Gp1cK`) | [`62863999…8ed9`](https://blockchair.com/zcash/transaction/62863999e33d6c4156e1e36aade56e8c002608ff1e94f19814489c2eca988ed9) |
| **Fail-Safe · `refundExpired()`** | Expired `vhUSDT` box `0xF149…107A` recovered **`9.665218 USDT`**, `0 wei` stuck | [`0x747a5434…2fb2`](https://bscscan.com/tx/0x747a5434cb21234c3c26d963b26a12871cd07b6a363cbfbdf695ed17f0762fb2) |

*(Chain 97 hosts two separate zero-wallet sandboxes: `NoirYieldVault` `vBNB` `0xe2b691930A35b048123Bd388e26ced1341738F8D` (`6/6 exact_match`) and `NoirYieldERC20Vault` `dUSDC` `0xd35A24824Be52DEd73e6dfa19D8Bfe22d06E1384` (`4/4 exact_match`, demo token + mock Venus).)*

---

## 5. Honest Security & Pre-Submission Gate Checklist

- **Internal Security Review:** `0` open findings across V3.2 (`vBNB`), V3.3 (`NoirYieldERC20Vault` + `VenusERC20Adapter`), and V4 (`NoirYieldZapDeposit.sol` + `ERC4626YieldAdapter.sol`), plus line-by-line circuit audit in `docs/CIRCUIT-AUDIT.md` (**24/24** adversarial tests).
- **Web 0-Byte Secret Boundary:** Verified live (`POST /api/zap/sweep` rejects `spendSecret` with `HTTP 400 ForbiddenSecretField`); deterministic NoirWallet note derivation stays strictly in browser RAM / `localStorage`.
- **Open Gates (disclosed honestly):** Single-contributor Phase-2 Groth16 beacon pending MPC ceremony; independent third-party external audit planned before lifting `$5–$50` Micro-Beta pilot guidance.
- [x] `13/13` Chain 56 Mainnet Sourcify v2 `exact_match` + `6/6 + 4/4` Chain 97
- [x] `158/158` automated tests (`70/24/13/51`) + `33/33` `verify:live` + `4/4` fork proofs
- [x] 6-TX Live Mainnet Zero-EOA E2E + live `refundExpired()` fail-safe recovery verified
- [x] Redacted screenshots & visual flowcharts live at `/docs#user-guide`
- [ ] Final demo video check (`v23` swap on `v4.0-demo` if approved)
- [ ] Explicit **Jallu ACC** before HackQuest submit & X post

## 6. Team

- [SLOT: Jallu to fill team list — names, roles, links]
