# NoirYield — Shielded ZEC → Private BNB Chain Yield Vault

> **BNB Privacy Hackathon · Shielded Labs × NoirWallet Track (`Bringing ZEC to BNB Chain`)**  
> Turn idle shielded Zcash (`u1…`) into real BNB Chain DeFi yield (**Venus Protocol `vBNB`**) without linking your Zcash identity or exposing your compounding position — powered by **dual in-browser BN254 Groth16 WASM circuits** (`NoirYieldSpend` UTXO partial yield harvest + `NoirYieldAudit` cryptographic viewing-key disclosure), **both official NoirWallet SDKs**, **live 1Click ZEC↔BNB quotes**, and **native Zcash `OP_SHA256` + `OP_CLTV` P2SH atomic locks**.

---

## Why NoirYield?

Holding shielded ZEC today forces an all-or-nothing trade-off:
1. **0% Native DeFi Yield on Zcash:** Shielded ZEC sits idle unless unwrapped through a KYC exchange.
2. **Instant Doxxing on BNB Chain DeFi:** Even after routing shielded ZEC to BNB via 1Click or funding a NoirWallet EVM account, depositing into Venus or any BNB Chain money market from a public EOA permanently exposes your balance, deposit timing, compounding trajectory, and exit wallet on BscScan.
3. **Fixed-Denomination Mixers Cannot Accrue Dynamic Yield:** Classic fixed-amount pools (`0.002 BNB` in → `0.002 BNB` out) cannot handle continuously growing ERC-4626/Venus share prices, partial yield harvests, or tax/compliance selective disclosure.

### Competitive snapshot & security disclosure (23 Dec 2026)

- **HackQuest live census 23 Dec 2026:** 324 total hackathon entries · 22 ZEC/NoirWallet entries · **0 Yield Vaults**. Crowded slots are refuel/swap (9 projects), checkout (4 projects), and lending (4 projects); no other entry builds a shielded ZEC → private Venus yield vault.
- **Security disclosure (honest status — NoirYield V3):** Testnet-only demo — do not use with real funds. Independent red-team audit (`BNB-2612-006`) found 1 HIGH / 3 MEDIUM / 1 LOW. **All 5 findings are now patched in V3 (23 Dec 2026):** HIGH (decoupled irrevocable HTLC escrow + permissionless retry conversion), M1 (automatic Merkle epoch rotation after 4,096 leaves with archived final roots valid permanently & global nullifiers), M2 (explicit `protocolResidue` quarantine on 100% exit + clean `1.0x` re-bootstrap defending against direct `vBNB` transfer griefing), M3 (maker-scoped hashlock/preCommitment reservations + EIP-712 `AtomicYieldIntent` authorized locks), and LOW (delta-value share minting + `minShares` guard) — covered by **28/28 adversarial Hardhat tests**. Formal line-by-line ZK circuit audit is published in [`docs/CIRCUIT-AUDIT.md`](./docs/CIRCUIT-AUDIT.md) with **22/22 adversarial Groth16 tests**. Contracts were redeployed to BSC Testnet Chain 97 on 23 Dec 2026 (Sourcify v2 **6/6 `exact_match`**, `pnpm verify:live` **33/33 PASS**, 50 bps relayer fee verified on-chain, active organic yield note accruing daily). Final blind re-audit by Hermes #1 Astra (5-file Solidity + Circom scope) is queued prior to any mainnet micro-proof. Single-contributor Phase-2 beacon pending mainnet MPC ceremony. See [`JUDGES.md`](./JUDGES.md) for the complete claim-to-evidence map.

**NoirYield closes that gap end-to-end:**
- **Sticky DeFi TVL for BNB Chain:** Pooled deposits enter **real Venus Protocol `vBNB`** (`0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c` on BSC Testnet Chain ID 97 — live positive APY) via `VenusVBNBAdapter` with ERC-4626 virtual-share accounting.
- **Variable-Amount Yield-Bearing UTXO Notes (`NoirYieldSpend.circom`, 4,925 constraints):** Users own private share notes inside a Depth-12 Poseidon Merkle tree (`4,096` leaves, `256`-root history). Harvest **only the earned yield** privately while an atomic **change-note** keeps principal compounding in Venus — or exit 100% principal + yield to a fresh 0-history BSC address or bound 1Click ZEC exit quote.
- **True Cryptographic Viewing-Key Selective Disclosure (`NoirYieldAudit.circom`, 978 constraints):** Zcash-style 2-key hierarchy (`viewingKey = Poseidon2(spendSecret, 7771337)`) lets holders generate a client-side Groth16 proof proving deposit→harvest ownership and realized yield to a tax/compliance auditor (verified on-chain via `NoirYieldVault.verifyAuditDisclosure()` including `leafExists[depositLeaf]`) **without ever disclosing `spendSecret`**.
- **First Dual-SDK NoirWallet Multichain Showcase:** Integrates **both** `@rhea-finance/zcash-wallet-adapter@0.2.12` (`fundingSource: 'shielded'`, `signingMode: 'derived'`, `WalletConnectZcashWalletAdapter` for mobile Zodl/Zashi, plus clearly badged `SandboxZcashAdapter`) **and** `@noir-wallet/sdk@2.1.0` (`chains/evm` EIP-6963 for BSC 97/56 + `chains/zcash` `verifyMessageSignature`).

---

## Architecture

```mermaid
flowchart LR
    U["ZEC Holder<br/>NoirWallet (u1… Shielded)<br/>@rhea-finance/zcash-wallet-adapter"] -->|"1Click ZEC↔BNB Live Quote<br/>OR Zcash OP_SHA256 P2SH (t3/t2)<br/>fundingSource: 'shielded'"| B["BSC Entry Rail<br/>NoirWallet EVM (EIP-6963) /<br/>Atomic Lock (EVM 0x02 SHA-256)"]
    B -->|"preCommitment = Poseidon2(vk, salt)<br/>On-Chain leaf = Poseidon3(pre, shares, DOMAIN)"| V["NoirYieldVault.sol<br/>(BSC Testnet Chain ID 97)<br/>Depth-12 Poseidon Merkle Tree"]
    V <-->|"mint() / redeem() / redeemUnderlying()<br/>Dust-Safe ~2.2e26 vBNB Full-Drain"| VEN["Real Venus Protocol vBNB<br/>0x2E7222e5…92CDe62c<br/>Live On-Chain APY"]
    V -->|"NoirYieldSpend Groth16 (4,925 constraints)<br/>ecPairing (0x08) · 340,555 gas full exit"| E["Fresh 0-History BSC Wallet<br/>(or 1Click BNB→ZEC zecMemoHash)"]
    V -.->|"Atomic Change-Note (Partial Harvest)"| V
    U -.->|"NoirYieldAudit Groth16 (978 constraints)<br/>0 spendSecret disclosed"| A["Selective Viewing-Key<br/>Tax / Compliance Auditor"]
```

For full cryptographic invariants, circuit wire specifications, Venus `2.2e26` exchange-rate full-drain math, and security hardening details, see [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md).

---

## Measured Benchmarks & Verification Evidence

| Component | Metric / Proof | Status |
|---|---|---|
| `@noiryield/zcash-core` | Strict ZIP-321/302 (512B pass / 513B reject, transparent-memo `TransparentMemoNotAllowedError`), Zcash P2SH `OP_SHA256`+`OP_CLTV` (`t3`/`t2`, CScriptNum 32-bit locktime), Noir SDK `verifyMessageSignature` + 1-byte tamper reject | **12/12 Vitest PASS** |
| `@noiryield/circuits` | `NoirYieldSpend(12)` (**4,925** `--O2` constraints), `NoirYieldAudit()` (**978** `--O2` constraints), PSE `ppot_0080_14.ptau` (`ZKey Ok!`), Circom `2.2.2`, formal audit [`docs/CIRCUIT-AUDIT.md`](./docs/CIRCUIT-AUDIT.md) | **22/22 Groth16 PASS** |
| `@noiryield/contracts` | `NoirYieldVault` V3 + `VenusVBNBAdapter` + verifiers + `PoseidonT3/T4` (Solidity `0.8.24`, `paris`, `viaIR: false`): closes HIGH, M1, M2, M3, LOW; full exit **370,528 gas**, partial harvest + change-note **876,152 gas**, deposit **801,240 gas**, atomic lock settle **850,143 gas** | **28/28 Adversarial Hardhat PASS** |
| `@noiryield/web` | Next.js 15 App Router + `/proof` Proof Ledger + `/api/oneclick/*` + `/api/zcash/tx` + nonce-safe `/api/judge-relay` + browser WASM provers + Attack Lab | **31/31 Vitest PASS**, `next build` exit 0 |
| Live E2E Audit CLI | `deploy-bsc-testnet.ts` → `run-live-demo-txs.ts` → `scripts/verify-live-bsc.mjs` (0 keys; includes 50 bps relayer fee, M2 residue check, organic yield note, leakage snapshot) | **33/33 live checks PASS** (Chain 97, 23 Dec 2026) |
| BSC Mainnet Leakage Study | `pnpm measure:leakage` — read-only scan of Venus `vBNB` Mint/Redeem + Binance-Peg ZEC + 90-day DeFiLlama APY (`evidence/bsc-mainnet-leakage.json`, deterministic replay verified) | **VERIFIED** |

---

## Deployment Status & One-Command BSC Testnet Broadcast

- **Current Manifest:** [`packages/contracts/deployments/bscTestnet.json`](./packages/contracts/deployments/bscTestnet.json) (`chainId: 97`, live Venus `vBNB`: `0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c`, status: `deployed`). Contract addresses, Sourcify `exact_match` status and demo transaction hashes are recorded in the manifest; the NoirYieldVault address is listed below after each redeploy.
- **NoirYieldVault (Chain 97, V3 redeployed 23 Dec 2026):** `0x0699bFabDFdF6CAB53E621378dC41AC848D45256`
- **VenusVBNBAdapter (Chain 97):** `0x4Da5e89Feb0466cE6A70b4bAB604704F7C286185`
- **Sourcify v2:** 6/6 contracts `exact_match` (runtime + creation). **Live audit:** `pnpm verify:live` → ALL LIVE CHECKS PASS (33/33).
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

# 3. Run all 93 automated tests & strict TypeScript checks across all 4 packages
pnpm test
pnpm typecheck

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
  - 1Click quotes (`/api/oneclick/quote`) query live Mainnet `ZEC ↔ BNB / BSC USDC / BSC USDT` solver rates (`dry: true` by default). On `exitMode = 1`, the live 1Click ZEC exit quote is cryptographically bound via `zecMemoHash` inside Groth16 `extDataHash`, while BSC Testnet `tBNB` settles safely to the user's fresh 0-history BSC exit wallet (never burning testnet `tBNB` to an unwatched Mainnet deposit address).
  - Real Venus `vBNB` accrues live block-by-block APY (5.28% when measured on 18 Dec 2026; the current live rate is shown in the studio and whitepaper header); the optional `donateYield()` step in the 60-second Judge Mode is transparently labeled as a real on-chain Venus yield epoch distribution so judges can observe unmistakable positive realized profit within 1 block.
  - Groth16 Phase 2 keys use Ethereum Foundation's PSE Perpetual Powers of Tau (`ppot_0080_14.ptau`, 80+ contributions) with a documented single-contributor Phase 2 beacon for hackathon reproducibility; production mainnet requires a multi-party Phase 2 ceremony.

---

## License

[MIT](./LICENSE)
