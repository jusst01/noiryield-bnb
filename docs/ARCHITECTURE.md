# NoirYield Technical & Cryptographic Architecture

## 1. Zcash-Style 2-Key Hierarchy (Spend vs. Viewing Authority)

Every shielded yield position is controlled by two random BN254 scalar secrets generated exclusively inside browser RAM (`< BN254_R`):

| Symbol | Formula | Visibility | Purpose |
|---|---|---|---|
| `spendSecret` | Random `∈ (0, BN254_R)` | **Private (RAM only)** | Required to compute `nullifierHash` and prove spends |
| `noteSalt` | Random `∈ (0, BN254_R)` | **Private (RAM only)** | Blinds commitment & prevents nullifier linkability |
| `viewingKey` | `Poseidon2(spendSecret, 7771337)` | **Selective Disclosure** | One-way read-only identity; cannot recover `spendSecret` |
| `preCommitment` | `Poseidon2(viewingKey, noteSalt)` | Public at deposit | Submitted to vault; never emitted on withdrawal |
| `DOMAIN` | `Poseidon2(chainId, vaultAddress)` | Public immutable | Cross-chain & cross-contract replay protection |
| `leaf` | `Poseidon3(preCommitment, shares, DOMAIN)` | Public on-chain | Computed **on-chain** from exact Venus ERC-4626 shares |
| `nullifierHash` | `Poseidon2(spendSecret, noteSalt)` | Public at spend | Prevents double-spend; cryptographically unlinkable from `leaf` |

Because `preCommitment` hashes `viewingKey` while `nullifierHash` hashes `spendSecret`, an observer watching BSC Testnet sees zero correlation between `PrivateYieldDeposit(leaf)` and `PrivateYieldExit(nullifierHash)`.

---

## 2. Dual BN254 Groth16 Circuits (`packages/circuits`)

Both circuits compile with Circom `2.2.2` (`--O2`) against Ethereum Foundation PSE Perpetual Powers of Tau (`ppot_0080_14.ptau`):

### 2.1 `NoirYieldSpend(12)` — 4,925 Constraints
- **Public Inputs (6):** `[stateRoot, nullifierHash, withdrawnShares, newCommitment, extDataHash, domain]`
- **Private Inputs:** `spendSecret`, `noteSalt`, `oldShares`, `pathElements[12]`, `pathIndices[12]`, `newSpendSecret`, `newNoteSalt`, `changeShares`
- **Enforced Invariants:**
  1. Recomputes `viewingKey`, `oldPre`, `oldLeaf` and proves Depth-12 Poseidon Merkle inclusion in `stateRoot` (with explicit boolean constraints `s * (1 - s) === 0` on all 12 `pathIndices`).
  2. Recomputes `nullifierHash === Poseidon2(spendSecret, noteSalt)`.
  3. **96-Bit Range Proofs (`Num2Bits(96)`):** Enforces `oldShares`, `withdrawnShares`, and `changeShares` all `< 2^96` (`≈ 7.9 × 10^28 wei << BN254_R ≈ 2^253`), mathematically eliminating BN254 modular wrap-around share inflation.
  4. **Conservation & Non-Zero Spend:** `oldShares === withdrawnShares + changeShares` and `IsZero(withdrawnShares) === 0`.
  5. **Atomic UTXO Change-Note:** Computes `isZeroChange = IsZero(changeShares)` and enforces `newCommitment === (1 - isZeroChange) * Poseidon3(newPre, changeShares, domain)`. Full exits (`changeShares == 0`) force `newCommitment == 0` so zero Merkle leaves are consumed.
  6. **Anti-MEV Binding:** `extDataHashSq <== extDataHash * extDataHash` pins `(recipient, relayer, relayerFeeBps, exitMode, zecMemoHash)` into the proof so any 1-bit mempool mutation fails `ecPairing (0x08)`.

### 2.2 `NoirYieldAudit()` — 978 Constraints
- **Public Inputs (5):** `[viewingKey, depositLeaf, nullifierHash, shares, domain]`
- **Private Inputs (2):** `[spendSecret, noteSalt]`
- **Enforced Invariants:** Proves simultaneously that `viewingKey === Poseidon2(spendSecret, 7771337)`, `depositLeaf === Poseidon3(Poseidon2(viewingKey, noteSalt), shares, domain)`, and `nullifierHash === Poseidon2(spendSecret, noteSalt)`.
- **On-Chain Check (`NoirYieldVault.verifyAuditDisclosure`):** Requires **both** `leafExists[depositLeaf] == true` (blocking fabricated non-deposited ghost leaves!) **and** `auditVerifier.verifyProof(...) == true`.

---

## 3. Real Venus Protocol `vBNB` Integration & Full-Drain Math (`packages/contracts`)

- **Live BSC Testnet Target:** `vBNB` at `0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c` (8-decimal vToken with `exchangeRateStored ≈ 2.2e26`, meaning `1` minimal vBNB unit `≈ 2.2e8 wei`).
- **Real ABI Handling:** `vBNB.mint()` is `payable` returning void (unlike ERC-20 vTokens), while `redeem`, `redeemUnderlying`, and `accrueInterest` return `uint256` (`0 == success`).
- **ERC-4626 Virtual Offset:** `VIRTUAL_SHARES = 1000`, `VIRTUAL_ASSETS = 1` defends against first-depositor inflation donation attacks.
- **2.2e26 Exchange-Rate Full-Drain Protection (`VenusVBNBAdapter.sol`):**
  - Before calling `redeemUnderlying(needed)`, the adapter checks `remainingUnderlying <= needed + dustMargin` (where `dustMargin = (exchangeRateStored / 1e18) + 10_000`).
  - On near-full vault drains, it calls `vBNB.redeem(vBal)` directly — burning 100% of `vBNB` so `1` minimal `vBNB` unit (`~2.2e8 wei`) is never stranded when `totalShares == 0` (preventing a `~220,000,000×` `sharePriceRay()` spike!).
  - Enforces a bounded shortfall guard (`if (actualOut == 0 || actualOut + dustMargin < assets) revert WithdrawFailed()`) so a short-delivering market can never silently burn a user's nullifier and shares.
  - Restricts `VenusVBNBAdapter.receive()` to `msg.sender == _vbnb` (`OnlyVBNB()`) and `NoirYieldVault.receive()` to `msg.sender == address(yieldAdapter)` (`OnlyAdapter()`).

---

## 4. Strict Zcash Protocol & Relayer Hardening

- **ZIP-321 / ZIP-302 Separation (`packages/zcash-core`):** Encrypted 512-byte UTF-8 memos are permitted **only** on shielded receivers (`u1…`/`utest1…`/`zs1…`). Passing any `memo` with a transparent address (`t1`/`t3`/`tm`/`t2`) throws `TransparentMemoNotAllowedError`.
- **Zcash P2SH `OP_SHA256` + `OP_CLTV` Compiler:** Uses consensus-correct minimal signed little-endian `CScriptNum` encoding (appending `0x00` for locktimes `>= 0x80000000`), strict 32-bit bounds `[500_000_000, 0xFFFFFFFF]`, asymmetric timelock `T_ZEC >= T_BNB + 1800s`, and Base58Check prefixes `0x1CBD` (`t3`) / `0x1CBA` (`t2`).
- **Maker-Blind Atomic Lock & Pull-Over-Push Refunds:** `createAtomicYieldLock` locks `hashlockUsed` and `preCommitmentUsed` upfront; `settleAtomicLockToYield` verifies `sha256(abi.encodePacked(preimage))` via EVM `0x02`, deposits directly into Venus `vBNB`, and inserts `leaf` on-chain without revealing the final withdrawal recipient to the Maker. Expired locks use pull-over-push (`claimableRefunds` + `claimRefund()`), immune to reverting Maker contracts.
- **Nonce-Safe `/api/judge-relay` (`packages/web`):** Strictly locked to Chain ID 97, recursively rejects private secret field names (`HTTP 400`), enforces trusted-proxy IP rate limiting (`x-vercel-forwarded-for` / rightmost `x-forwarded-for`), daily `0.05 tBNB` & per-TX `0.002 tBNB` caps, FIFO mutex serialization, narrow retry (`nonce too low` only — never double-sending `donateYield` on `already known`), and structured recovery metadata on partial `atomicLockDemo` failures.
