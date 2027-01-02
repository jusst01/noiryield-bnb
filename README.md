# NoirYield — Shielded ZEC → Private BNB Chain Yield Vault (V4 Micro-Beta)

> **BNB Privacy Hackathon · Shielded Labs × NoirWallet Track (`Bringing ZEC to BNB Chain`)**  
> Turn idle shielded Zcash (`u1…`) into real BNB Chain DeFi yield across **4 live BSC Mainnet stablecoin vaults** (**Venus Core `vUSDC` / `vUSDT` + Venus Liquidity Hub `vhUSDC` / `vhUSDT` ERC-4626**, **`13/13` Sourcify v2 `exact_match`**) plus the zero-wallet Chain 97 **`vBNB`** 60s Judge Demo — powered by an **ownerless `CREATE2` Zero-EOA Private Yield Zap** (`NoirYieldZapFactory`), **dual in-browser BN254 Groth16 WASM circuits** (`NoirYieldSpend` UTXO partial yield harvest + `NoirYieldAudit` cryptographic viewing-key disclosure), **both official NoirWallet SDKs**, **live 1Click `ZEC ↔ USDC/USDT/BNB` quotes**, and **native Zcash `OP_SHA256` + `OP_CLTV` P2SH atomic locks**.

> **Demo video (1080p, V4 — live Mainnet/Sandbox/Audit/Security Lab, 0% stale claims):** [Watch / Download `noiryield-demo-1080p-v15.mp4` (GitHub Release `v4.0-demo`)](https://github.com/jusst01/noiryield-bnb/releases/download/v4.0-demo/noiryield-demo-1080p-v15.mp4)
>
> **30-second judge path (no wallet needed):** open [`/app?tab=attack`](https://noiryield-bnb-jusst.vercel.app/app?tab=attack) → run any Attack Lab refusal check (no wallet connection required) → follow the Proof Ledger link to [`/proof`](https://noiryield-bnb-jusst.vercel.app/proof) and check the **158/158** tests (`70` contracts · `24` circuits · `13` zcash-core · `51` web), **13/13 Chain 56 Mainnet Sourcify `exact_match` contracts**, **4/4 Mainnet fork proofs**, and the full live BSC Mainnet × Zcash Mainnet Zero-EOA E2E cycle (`0x91f479…` / `62863999…`).

---

## Why NoirYield?

Holding shielded ZEC today forces an all-or-nothing trade-off:
1. **0% Native DeFi Yield on Zcash:** Shielded ZEC sits idle unless unwrapped through a KYC exchange.
2. **Instant Doxxing on BNB Chain DeFi:** Even after routing shielded ZEC to BNB via 1Click or funding a NoirWallet EVM account, depositing into Venus or any BNB Chain money market from a public EOA permanently exposes your balance, deposit timing, compounding trajectory, and exit wallet on BscScan.
3. **Fixed-Denomination Mixers Cannot Accrue Dynamic Yield:** Classic fixed-amount pools (`0.002 BNB` in → `0.002 BNB` out) cannot handle continuously growing ERC-4626/Venus share prices, partial yield harvests, or tax/compliance selective disclosure.

### Why Not ZEC Collateral or ZEC LP on BSC?

Rather than forcing fragile ZEC-collateral lending or LP farming on BSC, we chose **Pooled Stablecoin Vaults (`USDC`/`USDT`)** for four concrete on-chain & cryptographic reasons:
1. **Thin BSC ZEC DEX Liquidity & IL:** Binance-Peg ZEC supply (~220k ZEC) and BSC DEX pools (~`$1.7M` Uniswap v3 vs `$40M+` NEAR Intents) suffer slippage and impermanent loss in AMM LPs.
2. **No Deep ZEC Lending Collateral Market on BSC:** Liquidators require deep DEX liquidity; Venus/Lista/Aave BSC do not offer deep ZEC collateral borrowing markets.
3. **Per-User LTV Breaks ZK Fungibility:** Debt/liquidation health factors make every position unique, destroying the pooled Merkle anonymity set and often creating negative carry (borrow APR > supply APR).
4. **Honest Exposure & Compliance:** We ship a **ZEC Exposure Guard** (`Zap 25% / 50% / 100%`) plus **return-to-ZEC exit** (`exitMode = 1` → fresh `u1…`), so users lock USD profits privately without losing their core shielded ZEC stack.

### True Zero-EOA Privacy Boundary (And What Remains Visible)

End-to-end V4 flow: **`NoirWallet (u1… Shielded) → 1Click → Ownerless CREATE2 Zap → Pooled Venus Vault → Gasless Relayer (50 bps) → 1Click → Fresh u1…`**
- **Entry:** 1Click sends `USDC`/`USDT` to a single-use `CREATE2` `NoirYieldDepositBox` pinned to `preCommitment` — **0 personal EOA, 0 idle EOA balance, 0 user BNB gas**.
- **Compounding:** Funds sit pooled inside `NoirYieldERC20Vault` → Venus Core (`vUSDC`/`vUSDT`) or Venus Liquidity Hub (`vhUSDC`/`vhUSDT`, read live via **`HubLens` `0xE5d8A002A794CcDba248ba774a359eF2B9E4Ba8B`** across Core, Flux, Spoke, FRV, and Centrifuge RWA).
- **Exit:** Permissionless `relayWithdraw` (50 bps gas reimbursement) submits the Groth16 proof directly to a 1Click return deposit address (`exitMode = 1`) → fresh `u1…`.
- **Three Honest Residual Heuristics (never overclaimed):**
  1. *Amount & timing correlation* on variable-amount vaults — mitigated by **Fixed Denomination Tickets** (`0.1 / 0.5 / 1.0 ZEC`), **partial harvest** (`change-note`), and waiting for pool anonymity growth.
  2. *1Click solver entry visibility* (knows transparent `t1…` deposit ↔ `CREATE2` box for that swap only; never sees originating `u1…` or later Groth16 exit).
  3. *Relayer & exit addresses* are public on BscScan, cryptographically unlinked from the deposit via Groth16 `nullifierHash`.

### Anti-AML-Freeze (`NoirYieldAuditVerifier`) & Donation-Attack Defense

- **ZK Proof of Clean Deposit (`NoirYieldAuditVerifier`):** Cross-chain bridge users can face automated AML/compliance holds (e.g. `aml.near-intents.org`). Our selective-disclosure circuit lets users prove clean deposit continuity to a compliance desk or tax auditor **without exposing `spendSecret`, balances, or other notes on BscScan**.
- **Donation-Attack Mitigation (March 2026 Venus `THE` Incident Lesson):** After the `$3.7M` exchange-rate manipulation (`3.81×`) donation attack on a thin Venus BSC market (`THE`, 15 Mar 2026), NoirYield restricts Mainnet vaults strictly to **deepest stablecoins (`USDT`/`USDC`)** and enforces **virtual share offsets + `quarantinedVTokens` residue isolation** inside `NoirYieldERC20Vault`, `VenusERC20Adapter`, and `ERC4626YieldAdapter`.

### Roadmap V2 (Beyond Hackathon)

- **Lista Lending `ERC4626YieldAdapter`:** Add curated Lista Lending vaults (no ZK circuit changes needed).
- **Delta-Matched Synthetic ZEC (`80% vhUSDT` + `20% 5× Long ZECUSDT` Perp on Aster):** Gated by an **Auto-Funding Guard** (enabled only when perp funding is neutral/negative so positive funding carry never drains yield).
- **ZEC-Denominated Covered Call Vaults:** Generate native ZEC-denominated yield via OTM call premia with zero borrow-liquidation risk.

### Addressable Market, Ecosystem Impact & Unit Economics

Live hourly read-only RPC accumulation on BSC Mainnet (`pnpm measure:leakage -- --accumulate`, `84` rolling windows / `840,000` blocks / `105.05h`) quantifies real demand and privacy exposure directly on-chain:
- **Measured ZEC Liquidity on BNB Chain:** **`357,386` Binance-Peg ZEC transfers** (**`41,176.39 ZEC`**) across **`9,542` unique public addresses**.
- **Measured Public Venus Exposure:** Hourly BSC Mainnet RPC accumulator (`evidence/bsc-mainnet-leakage.json`) tracks Binance-Peg ZEC transfers and Venus Core Pool round-trips — identifying **`5` overlapping BSC addresses (`1` verified EOA `0x897a…9765` + `4` smart-contract/aggregator addresses, incl. `0x4fe9…e003`)**.
- **Honest Sponsor-Ecosystem Comparison (`app.zknoir.com/lending`, NEAR/Rhea, 29–30 Dec 2026):** Native ZEC supplied sits at **`7.38K ZEC ($6.11M)`** earning **`<0.01%` APY** (`2.16%` utilization, `$0` daily rewards), while its **stablecoin** markets pay higher variable rates (**`USDC ~7.85%` / `USDT ~9.86%`** at `83%–85%` utilization, publicly linked to `lendingPubkey` on NEAR). NoirYield is **not** a ZEC-lending replacement or wrapper over NEAR — it runs **directly on BNB Chain** with private UTXO positions, ownerless **`CREATE2` auto-deposit** (`NoirYieldZapDeposit.sol`, 0 idle EOA, 0 user BNB gas), Groth16 partial harvest back to `u1…`, and viewing-key tax proofs.
- **Honest ZEC Price Risk:** While funds sit in BSC `USDC`/`USDT` vaults, principal is **USD-denominated** (not ZEC-denominated). Users choose NoirYield for **private USD profit-locking & yield**, not as a zero-risk ZEC-denominated savings account.
- **Three Target User Segments:** (1) **ZEC Profit-Lock & Private USD Yield** (`ZEC → CREATE2 Zap → Venus vUSDC 2.74% live / 3.73% 90d avg`, `vUSDT 2.54% live / 3.51% 90d avg` — **honest 1Click spread `~0.84%–1.2%` per leg**), (2) **ZEC BNB / LST Holders** (`NoirYieldVault` `vBNB` demo on Chain 97), and (3) **Tax-Compliant Traders & Treasuries** (Groth16 `NoirYieldAudit` viewing-key proofs + zero-secret CSV tax ledger).
- **Sustainable Business Model (V4 Roadmap — Distinct from Live V3.3 Relayer Fee):** Live V3.3 charges **`50 bps` on `ext.relayer`** (permissionless gas reimbursement, `0%` protocol treasury). V4 mainnet monetization uses: (1) official **NEAR Intents 1Click `appFees`** (wired via opt-in `ONECLICK_APP_FEE_RECIPIENT` + `ONECLICK_APP_FEE_BPS` env vars), (2) **yield-only performance fee** (e.g. `10%` of earned interest, `0%` on principal), and (3) B2B **`NoirYieldAudit`** compliance/tax reporting.
- **Three-Sided Sponsor Flywheel:** **Shielded Labs / Zcash** keeps capital ZEC-aligned (yield flows back to shielded `u1…` instead of permanent capital flight); **NoirWallet** gains daily shielded-yield utility beyond 0% cold storage; **BNB Chain / Venus** captures net-new privacy-preserving TVL.

### Competitive snapshot & security disclosure (26 Dec 2026)

- **HackQuest live census 23 Dec 2026:** 324 total hackathon entries · 22 ZEC/NoirWallet entries at that date. That census is now stale as a uniqueness claim: yield-adjacent entries since include **ZecPledge, ZecCollat, ZecFuel Vault, and ShadeZEC**, so we no longer claim “0 yield vaults.” NoirYield's differentiator is the specific combination: shielded ZEC → private Venus stablecoin/BNB yield with Groth16 partial harvest and viewing-key disclosure.
- **Security disclosure (honest status — NoirYield V4 Micro-Beta):** **`13/13` BSC Mainnet (Chain 56) contracts live & Sourcify v2 `exact_match`** across 4 stablecoin vaults (`vUSDC`, `vhUSDC`, `vUSDT`, `vhUSDT`) + shared `NoirYieldZapFactory` / verifiers. All V3.2 (`vBNB`), V3.3 (`NoirYieldERC20Vault` + `VenusERC20Adapter`), and V4 (`NoirYieldZapDeposit.sol` + `ERC4626YieldAdapter.sol`) contracts passed **Internal Security Review (`0 open Critical/High/Medium/Low findings`)**. Covered by **158/158 automated tests** (**70/70 Solidity**, **24/24 Circom**, **13/13 zcash-core**, **51/51 web**) and **6/6 Attack Lab refusal scenarios**. **Honest gap:** No independent third-party external audit yet, and Groth16 Phase-2 keys use a single-contributor beacon pending public MPC ceremony — keep pilot deposits small (`$5–$50`). See [`JUDGES.md`](./JUDGES.md).

**NoirYield closes that gap end-to-end:**
- **Sticky DeFi TVL for BNB Chain:** Pooled deposits enter **real Venus Protocol `vBNB`** (`0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c` on BSC Testnet Chain ID 97 — live positive APY) via `VenusVBNBAdapter` with ERC-4626 virtual-share accounting.
- **Variable-Amount Yield-Bearing UTXO Notes (`NoirYieldSpend.circom`, 5,664 constraints):** Users own private issuance-bound share notes inside a Depth-12 Poseidon Merkle tree (`4,096` leaves per epoch, auto-rotating epochs with archived roots, `256`-root ring history). Harvest **only the earned yield** privately while an atomic **change-note** keeps principal compounding in Venus — or exit 100% principal + yield to a fresh 0-history BSC address or bound 1Click ZEC exit quote.
- **True Cryptographic Viewing-Key Selective Disclosure (`NoirYieldAudit.circom`, 1,240 constraints):** Zcash-style 2-key hierarchy (`viewingKey = Poseidon2(spendSecret, 7771337)`) lets holders generate a client-side Groth16 proof proving deposit→harvest ownership and realized yield to a tax/compliance auditor (verified on-chain via `NoirYieldVault.verifyAuditDisclosure()` including `leafExists[depositLeaf]`) **without ever disclosing `spendSecret`**.
- **First Dual-SDK NoirWallet Multichain Showcase:** Integrates **both** `@rhea-finance/zcash-wallet-adapter@0.2.12` (`fundingSource: 'shielded'`, `signingMode: 'derived'`, `WalletConnectZcashWalletAdapter` for mobile Zodl/Zashi, plus clearly badged `SandboxZcashAdapter`) **and** `@noir-wallet/sdk@2.1.0` (`chains/evm` EIP-6963 for BSC 97/56 + `chains/zcash` `verifyMessageSignature`).

---

## Architecture

```mermaid
flowchart LR
    U["ZEC Holder<br/>NoirWallet (u1… Shielded)<br/>@rhea-finance/zcash-wallet-adapter"] -->|"1Click ZEC↔BNB Live Quote<br/>OR Zcash OP_SHA256 P2SH (t3/t2)<br/>fundingSource: 'shielded'"| B["BSC Entry Rail<br/>NoirWallet EVM (EIP-6963) /<br/>Atomic Lock (EVM 0x02 SHA-256)"]
    B -->|"preCommitment = Poseidon2(vk, salt)<br/>On-Chain leaf = Poseidon3(pre, shares, DOMAIN)"| V["NoirYieldVault.sol<br/>(BSC Testnet Chain ID 97)<br/>Depth-12 Poseidon Merkle Tree"]
    V <-->|"mint() / redeem() / redeemUnderlying()<br/>Dust-Safe ~2.2e26 vBNB Full-Drain"| VEN["Real Venus Protocol vBNB<br/>0x2E7222e5…92CDe62c<br/>Live On-Chain APY"]
    V -->|"NoirYieldSpend Groth16 (5,664 constraints)<br/>ecPairing (0x08) · 340,555 gas full exit"| E["Fresh 0-History BSC Wallet<br/>(or 1Click BNB→ZEC zecMemoHash)"]
    V -.->|"Atomic Change-Note (Partial Harvest)"| V
    U -.->|"NoirYieldAudit Groth16 (1,240 constraints)<br/>0 spendSecret disclosed"| A["Selective Viewing-Key<br/>Tax / Compliance Auditor"]
```

For full cryptographic invariants, circuit wire specifications, Venus `2.2e26` exchange-rate full-drain math, and security hardening details, see [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md).

---

## Measured Benchmarks & Verification Evidence

| Component | Metric / Proof | Status |
|---|---|---|
| **Live BSC Mainnet × Zcash Mainnet Zero-EOA E2E (`vhUSDC Hub`, 31 Dec 2026)** | Full 6-leg real-money cycle (**0 personal BSC wallet, 0 user BNB gas, 0 idle CREATE2 balance, 0 yield donation**): Orchard send [`93b131ab…`](https://blockchair.com/zcash/transaction/93b131ab2dcad8906a1ca7a7885506e882ec62154761ce82d709b03df748078b) (`0.00800801 ZEC`) → 1Click settle [`0x565e54bc…`](https://bscscan.com/tx/0x565e54bc9308c9a62cfbcbd22cf67a5ae200dd9c966285bd02caefb1e508f1e7) (`7.934415 USDC` → CREATE2 `0x892D…33e9`) → Keeper sweep [`0x8af4378e…`](https://bscscan.com/tx/0x8af4378e0804d339a1fc2815f13fd171030467e55b519830a2256f2102853929) (leaf `#0`, `0` idle) → organic Venus yield **`+0.00001980 USDC`** (~35 min) → Groth16 gasless exit [`0x91f479d4…`](https://bscscan.com/tx/0x91f479d4e06d3d61ea9453a1c572bd31b1eb7b014125f320d2ac8e386829e6d6) (`2,914 ms` prove, `50 bps`) → ZEC return [`62863999…`](https://blockchair.com/zcash/transaction/62863999e33d6c4156e1e36aade56e8c002608ff1e94f19814489c2eca988ed9) (`0.00727671 ZEC` / `$7.55`, `-12 bps`) | **VERIFIED ON-CHAIN** ([`evidence/mainnet-e2e-vhusdc-proof.json`](./evidence/mainnet-e2e-vhusdc-proof.json) · [`screenshots/mainnet-e2e/`](./screenshots/mainnet-e2e/)) |
| **Live Mainnet Fail-Safe Recovery (`vhUSDT` CREATE2 `refundExpired`)** | Expired ownerless CREATE2 box `0xF149…107A` (`deadline 2026-12-31T07:13:38Z`) recovered via permissionless `refundExpired()` [`0x747a5434…`](https://bscscan.com/tx/0x747a5434cb21234c3c26d963b26a12871cd07b6a363cbfbdf695ed17f0762fb2) (**`9.665218 USDT`**, `0 wei` stranded) — drove NoirWallet deterministic sign-in & 10s auto-sweep UX | **VERIFIED ON-CHAIN** (Block `#142,582,094`) |
| `@noiryield/zcash-core` | Strict ZIP-321/302 (512B pass / 513B reject, transparent-memo `TransparentMemoNotAllowedError`), Zcash P2SH `OP_SHA256`+`OP_CLTV` (`t3`/`t2`, CScriptNum 32-bit locktime), Noir SDK `verifyMessageSignature` + 1-byte tamper reject, V3.1 `issuanceId` helpers | **13/13 Vitest PASS** |
| `@noiryield/circuits` | `NoirYieldSpend(12)` (**5,664** `--O2` constraints), `NoirYieldAudit()` (**1,240** `--O2` constraints), PSE `ppot_0080_14.ptau` (`ZKey Ok!`), Circom `2.2.2`, formal audit [`docs/CIRCUIT-AUDIT.md`](./docs/CIRCUIT-AUDIT.md) | **24/24 Groth16 PASS** |
| `@noiryield/contracts` | `NoirYieldVault` V3.2 + `NoirYieldERC20Vault` V3.3 + **`NoirYieldZapDeposit.sol`** (**10/10**) + **`ERC4626YieldAdapter.sol`** (**6/6**), Internal Security Review **`0C/0H/0M/0L` open** | **70/70 Adversarial Hardhat PASS** |
| BSC Mainnet Fork (4 Markets) | `pnpm --filter @noiryield/contracts test:fork:zap` — live BSC Mainnet fork block `#142326910` against real Venus **`vUSDC`**, **`vUSDT`**, **`vhUSDC`** (ERC-4626), & **`vhUSDT`** (ERC-4626): `idleAfter=0`, Groth16 partial harvest + full exit (`remShares=0`) | **4/4 Real Pools VERIFIED** ([`evidence/mainnet-fork-zap-proof.json`](./evidence/mainnet-fork-zap-proof.json)) |
| `@noiryield/web` | Next.js 15 App Router + Zero-EOA `CREATE2` Zap + gasless `relayWithdraw` + live Venus `HubLens` + `PrivateYieldZapPlanner` + bidirectional `1Click` (`USDC/USDT ↔ ZEC`) + `/verify` Chain 56/97 + `/proof` + 6/6 Attack Lab | **51/51 Vitest PASS**, `next build` exit 0 |
| Live E2E Audit CLI | `pnpm verify:live` (0 keys) on locked V3.2 `vBNB` Chain 97 vault + live Chain 97 `dUSDC` TXs (`bscTestnetUsdc.json`) | **33/33 live checks PASS** |
| Live Mainnet Cross-Chain Proof (`ZEC → BSC USDC`) | NoirWallet Shield `2bdf76f2…` (`#3,726,777`, v6) → Shield Send `12870ca7…` (`#3,726,830`, v6, **0 transparent inputs**, `0.0038 ZEC`) → 1Click `t1ashYCD…` (`SUCCESS`, `1m 40s`, `-9 bps`) → BSC Mainnet `0x17d763ef…` (`#142,124,216`, **`3.103926 USDC`** → `0xac7e…f6cd`) | **VERIFIED ON-CHAIN** ([`evidence/mainnet-1click-proof.json`](./evidence/mainnet-1click-proof.json)) |
| BSC Mainnet Leakage Study | `pnpm measure:leakage -- --accumulate` — hourly rolling RPC accumulator (`evidence/bsc-mainnet-leakage.json`): DeFiLlama 90d avg (`vUSDC 3.73%`, `vUSDT 3.51%`, `slisBNB 0.72%`, `vBNB 0.0172%`) & live (`vUSDC 2.74%`, `vUSDT 2.54%`) | **VERIFIED** (`REPLAY_MATCH: true`) |

---

## Deployment Status — BSC Mainnet V4 Micro-Beta (13/13 Sourcify v2 `exact_match`)

All 4 stablecoin vaults share 5 core contracts (`PoseidonT3`, `PoseidonT4`, `NoirYieldSpendVerifier`, `NoirYieldAuditVerifier`, `NoirYieldZapFactory`) on **BSC Mainnet (Chain ID 56)**, verified `exact_match` (runtime + creation) on Sourcify v2:

| Group | Contract | Address (BscScan) | Block | Sourcify v2 |
|---|---|---|---:|---|
| Shared Core | `PoseidonT3` | [`0x6F5CF4EC8c4C898f1E65cbBDaD8d374B4B6E591C`](https://bscscan.com/address/0x6F5CF4EC8c4C898f1E65cbBDaD8d374B4B6E591C) | `142304625` | [`exact_match`](https://repo.sourcify.dev/56/0x6F5CF4EC8c4C898f1E65cbBDaD8d374B4B6E591C) |
| Shared Core | `PoseidonT4` | [`0x0B51c60F889DB7cbDa275ed6b330dc63949e615E`](https://bscscan.com/address/0x0B51c60F889DB7cbDa275ed6b330dc63949e615E) | `142304628` | [`exact_match`](https://repo.sourcify.dev/56/0x0B51c60F889DB7cbDa275ed6b330dc63949e615E) |
| Shared Core | `NoirYieldSpendVerifier` | [`0xec7dfB9432bE0cCE5Ed3B96E5D5a7F3a42b6D3e6`](https://bscscan.com/address/0xec7dfB9432bE0cCE5Ed3B96E5D5a7F3a42b6D3e6) | `142304631` | [`exact_match`](https://repo.sourcify.dev/56/0xec7dfB9432bE0cCE5Ed3B96E5D5a7F3a42b6D3e6) |
| Shared Core | `NoirYieldAuditVerifier` | [`0x49af56E098ACaD44371D25e1E577b66fD4F83939`](https://bscscan.com/address/0x49af56E098ACaD44371D25e1E577b66fD4F83939) | `142304635` | [`exact_match`](https://repo.sourcify.dev/56/0x49af56E098ACaD44371D25e1E577b66fD4F83939) |
| Shared Core | `NoirYieldZapFactory` | [`0x15c12FD07ea1C8FF1e98aA63D6eB2Bc465E90029`](https://bscscan.com/address/0x15c12FD07ea1C8FF1e98aA63D6eB2Bc465E90029) | `142304646` | [`exact_match`](https://repo.sourcify.dev/56/0x15c12FD07ea1C8FF1e98aA63D6eB2Bc465E90029) |
| Vault #1 (`vUSDC` Core) | `VenusERC20Adapter` | [`0x21572d7e8D0c649623269cC5f54822951945D33F`](https://bscscan.com/address/0x21572d7e8D0c649623269cC5f54822951945D33F) | `142304638` | [`exact_match`](https://repo.sourcify.dev/56/0x21572d7e8D0c649623269cC5f54822951945D33F) |
| Vault #1 (`vUSDC` Core) | `NoirYieldERC20Vault` | [`0xd33Ce5488A3dC906D165e9f0013165C75f1679d6`](https://bscscan.com/address/0xd33Ce5488A3dC906D165e9f0013165C75f1679d6) | `142304641` | [`exact_match`](https://repo.sourcify.dev/56/0xd33Ce5488A3dC906D165e9f0013165C75f1679d6) |
| Vault #2 (`vhUSDC` Hub) | `ERC4626YieldAdapter` | [`0x04E96e723E5AECB7AD030b95e4cd291Ef6ED57a0`](https://bscscan.com/address/0x04E96e723E5AECB7AD030b95e4cd291Ef6ED57a0) | `142306752` | [`exact_match`](https://repo.sourcify.dev/56/0x04E96e723E5AECB7AD030b95e4cd291Ef6ED57a0) |
| Vault #2 (`vhUSDC` Hub) | `NoirYieldERC20Vault` | [`0x7812180f8831f0b986Bb773198134DbA274dEc2e`](https://bscscan.com/address/0x7812180f8831f0b986Bb773198134DbA274dEc2e) | `142306755` | [`exact_match`](https://repo.sourcify.dev/56/0x7812180f8831f0b986Bb773198134DbA274dEc2e) |
| Vault #3 (`vUSDT` Core) | `VenusERC20Adapter` | [`0xcef417C65Ce77832327e2cAF1f466Fe67239454F`](https://bscscan.com/address/0xcef417C65Ce77832327e2cAF1f466Fe67239454F) | `142327164` | [`exact_match`](https://repo.sourcify.dev/56/0xcef417C65Ce77832327e2cAF1f466Fe67239454F) |
| Vault #3 (`vUSDT` Core) | `NoirYieldERC20Vault` | [`0x5508713a9b389fC2C83cf820351a6a506aaf26ED`](https://bscscan.com/address/0x5508713a9b389fC2C83cf820351a6a506aaf26ED) | `142327167` | [`exact_match`](https://repo.sourcify.dev/56/0x5508713a9b389fC2C83cf820351a6a506aaf26ED) |
| Vault #4 (`vhUSDT` Hub) | `ERC4626YieldAdapter` | [`0x49cb579260020488805DC3878cC6E7e91936FD2F`](https://bscscan.com/address/0x49cb579260020488805DC3878cC6E7e91936FD2F) | `142327173` | [`exact_match`](https://repo.sourcify.dev/56/0x49cb579260020488805DC3878cC6E7e91936FD2F) |
| Vault #4 (`vhUSDT` Hub) | `NoirYieldERC20Vault` | [`0x888BB8638c91D108C007A03fB3003aD1F2Da7370`](https://bscscan.com/address/0x888BB8638c91D108C007A03fB3003aD1F2Da7370) | `142327176` | [`exact_match`](https://repo.sourcify.dev/56/0x888BB8638c91D108C007A03fB3003aD1F2Da7370) |

Manifests: [`bscMainnetUsdc.json`](./packages/contracts/deployments/bscMainnetUsdc.json) · [`bscMainnetVhUsdc.json`](./packages/contracts/deployments/bscMainnetVhUsdc.json) · [`bscMainnetUsdt.json`](./packages/contracts/deployments/bscMainnetUsdt.json) · [`bscMainnetVhUsdt.json`](./packages/contracts/deployments/bscMainnetVhUsdt.json).

### BSC Testnet Sandboxes (Chain ID 97 — Zero-Wallet 60s Judge Demo)

- **Current Manifest:** [`packages/contracts/deployments/bscTestnet.json`](./packages/contracts/deployments/bscTestnet.json) (`chainId: 97`, live Venus `vBNB`: `0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c`, status: `deployed`). Contract addresses, Sourcify `exact_match` status and demo transaction hashes are recorded in the manifest; the NoirYieldVault address is listed below after each redeploy.
- **Active vBNB vault — `NoirYieldVault` (Chain 97, V3.2 FINAL — LOCKED, Internal Security Review `0 open findings`):** `0xe2b691930A35b048123Bd388e26ced1341738F8D` (Sourcify v2 **6/6 `exact_match`**, `pnpm verify:live` **33/33 PASS**). This is the vault with the live demo cycle on Chain 97.
- **VenusVBNBAdapter (Chain 97):** `0x7109863da48d0D92E36cCD650B73755553127C8A`
- **Stablecoin vault — `NoirYieldERC20Vault` (Chain 97, V3.3 BEP-20 `USDC`/`USDT` — [`bscTestnetUsdc.json`](./packages/contracts/deployments/bscTestnetUsdc.json)):** `0xd35A24824Be52DEd73e6dfa19D8Bfe22d06E1384` (Sourcify v2 **4/4 `exact_match`**; reuses locked `PoseidonT3/T4` & Groth16 verifiers). Honest status: this Chain 97 instance is **currently empty** and runs on a **demo BEP-20 token + mock Venus vToken** (Chain 97 Venus stablecoin markets pay 0); the real-Venus `vUSDC`/`vUSDT` verification is the BSC Mainnet fork proof at block `#141692353`, not live Chain 97 yield.
- **VenusERC20Adapter (Chain 97):** `0x2645079B0aBC14F9eBE39000d27F0355A246Dc4A` (paired with `NoirYieldERC20Vault` `0xd35A24824Be52DEd73e6dfa19D8Bfe22d06E1384` in `bscTestnetUsdc.json`)
- **Deploy, Verify Sourcify API v2 Exact-Match, Run Live Demo TXs & Audit (0 Mainnet Cost):**

```bash
export BSC_TESTNET_DEPLOYER_KEY="0x..." # Zero-value BSC Testnet burner (~0.05 free tBNB)
pnpm --filter @noiryield/contracts deploy:testnet
pnpm --filter @noiryield/contracts verify:sourcify
pnpm --filter @noiryield/contracts demo:testnet
pnpm verify:live
```

Once deployed, `packages/web` automatically activates live BSC Testnet vault calls, `/api/judge-relay` 1-click sponsorship, on-chain `verifyAuditDisclosure()`, and live Attack Lab `ecPairing (0x08)` negative controls.

---

## Quickstart & Independent Verification (Zero Keys Needed)

Requires Node.js `>= 22` and `pnpm >= 10`.

```bash
# 1. Install workspace dependencies
pnpm install

# 2. Build shared Zcash core package (runs automatically during @noiryield/web build on Vercel)
pnpm --filter @noiryield/zcash-core build

# 3. Run all 158 automated tests (contracts 70, circuits 24, zcash-core 13, web 51) & strict TypeScript checks across all 4 packages
pnpm test
pnpm typecheck

# 3b. Replay BSC Mainnet 4-market fork verification against real Venus vUSDC, vUSDT, vhUSDC & vhUSDT (zero keys)
pnpm --filter @noiryield/contracts test:fork:zap

# 4. Replay the BSC Mainnet leakage study snapshot (read-only, zero keys)
pnpm measure:leakage -- --replay-from 140982169 --replay-to 140992168

# 5. Verify Sourcify API v2 standard-JSON payload generation (6/6 contracts)
node packages/contracts/scripts/verify-sourcify.mjs --dry-run

# 6. Build and run the Next.js 15 Privacy DeFi Studio locally
pnpm --filter @noiryield/web build
pnpm --filter @noiryield/web start -p 3000
```

To independently audit a live BSC Testnet deployment with **zero private keys**:

```bash
pnpm verify:live
```

---

## Privacy & Trust-Boundary Disclosure

- **Private (Strictly Browser RAM / Zcash Shielded Pool — 0 Bytes Sent to Any Server):** `spendSecret`, `noteSalt`, Merkle paths (`pathElements`, `pathIndices`), Zcash Unified Address (`u1…`), new change-note secrets, and ephemeral demo recipient keys. `/api/judge-relay` recursively rejects any JSON payload containing secret field names (`HTTP 400 PrivateSecretForbidden`).
- **Public on BSC Testnet (Chain ID 97):** `preCommitment`, on-chain computed `leaf`, `stateRoot`, `nullifierHash`, `withdrawnShares`, `newCommitment`, `extDataHash`, relayer/recipient addresses, and pooled Venus `vBNB` TVL/APY.
- **Honest Cross-Chain Testnet/Mainnet Boundary:**
  - `NoirYieldVault` executes live on **BSC Testnet (Chain ID 97)** using real Venus Protocol `vBNB` (`0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c`) — zero mainnet funds are ever spent during demos.
  - 1Click quotes (`/api/oneclick/quote`) query live Mainnet `ZEC ↔ BNB / BSC USDC / BSC USDT` solver rates (`dry: true` by default). On `exitMode = 1`, the live 1Click ZEC exit quote is cryptographically bound via `zecMemoHash` inside Groth16 `extDataHash`, while BSC Testnet `tBNB` settles safely to a disposable 1-time address (never burning testnet `tBNB` to an unwatched Mainnet deposit address).
  - Real Venus `vBNB` accrues live block-by-block APY (5.28% when measured on 18 Dec 2026; the current live rate is shown in the studio and whitepaper header); the optional `donateYield()` step in the 60-second Judge Mode is transparently labeled as a real on-chain Venus yield epoch distribution so judges can observe unmistakable positive realized profit within 1 block.
  - Groth16 Phase 2 keys use Ethereum Foundation's PSE Perpetual Powers of Tau (`ppot_0080_14.ptau`, 80+ contributions) with a documented single-contributor Phase 2 beacon for hackathon reproducibility; production mainnet requires a multi-party Phase 2 ceremony.

### Anti-Correlation & Zero-EOA Privacy Controls
- **Ownerless `CREATE2` Deposit Contract (`NoirYieldDepositBox`) — LIVE (Chain 56):** Deterministic smart contract (0 private key, **not** an EOA wallet) computed from `(ZapFactory, Vault, preCommitment)`. `1Click` transfers USDC/USDT there → permissionless Keeper calls `sweepAndDeposit()`, sweeping 100% into the pooled Venus vault (`idle = 0`).
- **Fixed Denomination Tickets (`$8 Pilot`, `0.01 / 0.05 / 0.1 / 0.5 / 1.0 ZEC`) — LIVE:** Standardizes entry amounts in `/app?tab=vault` and `/app?tab=bridge` to mitigate exact-amount correlation heuristics.
- **Groth16 Partial Harvest (`change-note`) + `exitMode = 1` ZEC Return — LIVE:** Streams only accrued interest back to fresh shielded `u1…` via the permissionless relayer (`50 bps`) while principal stays hidden inside an opaque change-note commitment.
- **Split `CREATE2` Boxes & Staggered Delay — LIVE INTERACTIVE PLANNER (Per-Box Execution):** `/app?tab=bridge` (`PrivateYieldZapPlanner`) models splitting deposits across 2–5 staggered `CREATE2` deposit contracts; multi-box execution currently runs sequentially per `CREATE2` box (an automated batch scheduler is planned in V2).

---

## Roadmap V2 & Sustainable Business Model

### Roadmap (Unified V2 Architecture)
1. **Phase 1 — Live V4 Micro-Beta (Now):** 4 BSC Mainnet Venus Core/Hub stablecoin vaults (`vhUSDT`, `vUSDT`, `vhUSDC`, `vUSDC`, `13/13` Sourcify v2 `exact_match`), Zero-EOA `CREATE2` Zap, gasless `relayWithdraw` (`50 bps`), Groth16 spend + Anti-AML-Freeze `NoirYieldAuditVerifier`, `158/158` tests, plus Chain 97 `vBNB` 60s Judge Demo.
2. **Phase 2 — Unified V2 Upgrade (External Security Gate + ZEC-Exposed Yield):**
   - **Security Gate (Before Scaling TVL):** Independent third-party smart contract audit + public multi-party Groth16 MPC ceremony replacing the single-contributor Phase-2 beacon, with phased TVL caps.
   - **Delta-Matched Synthetic ZEC Vault (`80% vhUSDT` + `20% 5× Long ZECUSDT` perp on Aster DEX):** Retains ~1× ZEC price exposure inside deep BSC USDT liquidity, gated by an **Auto-Funding Guard** (`Net Carry = 0.8 × APY_vhUSDT − Funding Rate`; paused when funding is strongly positive, e.g. `+0.01%/8h ≈ 10.95% APR`). Interactive 30-day simulator live on `/#roadmap`.
   - **True ZEC-Native Covered Call Vault:** Sells out-of-the-money calls (e.g. `+30%` strike) earning real yield directly in ZEC — zero borrow liquidation risk, zero AMM Impermanent Loss.
   - **Modular `ERC4626YieldAdapter` Expansion:** Add Lista Lending curated vaults, Aave V3, and Pendle PT markets without modifying ZK circuits (`SpendVerifier` / `AuditVerifier`).
3. **Phase 3 — Institutional Adoption & Deeper Tree:** Scoped viewing-key compliance SDK for DAOs/treasuries, Merkle tree scaling beyond 4,096 notes/epoch, and self-sustaining yield-only fee routing.

### Sustainable Business Model (Funding Hosting, Keeper & RPC)
- **0% Deposit Fee:** Frictionless entry from shielded Zcash (`u1…`).
- **50 bps (`0.50%`) Permissionless Relayer Fee (Live on Harvest/Exit):** Reimburses BSC gas (`~$0.005/tx` at `0.05 gwei`), keeper server, RPC nodes, and web hosting.
- **V2 `5–10%` Yield-Only Performance Fee + Institutional Audit SDK:** Charged strictly on *earned interest* (never touches principal), plus optional B2B compliance/tax reporting for DAOs and treasuries.

### External Yield Protocol Risk & Security Awareness
- **March 2026 Venus `THE` Donation Attack (`$3.7M`, `3.81×` exchange-rate manipulation):** NoirYield restricts Mainnet vaults strictly to BSC's deepest stablecoin markets (`USDT`/`USDC` — never thin volatile pools) and hardens `NoirYieldERC20Vault` with virtual share offsets and `quarantinedVTokens`.
- **Venus Liquidity Hub (`vhUSDT`/`vhUSDC`) vs Core (`vUSDT`/`vUSDC`):** Hub vaults diversify across Core, Flux, Spoke, FRV, and RWA via ERC-4626 `convertToAssets()` — carrying broader multi-pool/proxy exposure than immutable Core pools (disclosed transparently in-app alongside live `HubLens` `0xE5d8…Ba8B` readings).

---

## License

[MIT](./LICENSE)
