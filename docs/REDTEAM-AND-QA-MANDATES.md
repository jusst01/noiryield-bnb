# NoirYield — Ready-to-Dispatch External Audit Mandates (GATED — Awaiting Jallu ACC)

## 1. Hermes #1 (`.102`) — 1-Shot Adversarial Red-Team Security Audit (`gpt-6.2-astra` or `gpt-6.2-sol`)
- **Estimated Cost:** ~1–2 ByKitsune credits (1-shot read-only audit, strict 1-turn / 30-line output cap; **DO NOT dispatch until Jallu approves**).
- **Files in Scope (4 core cryptographic & DeFi files only):**
  1. `packages/circuits/circuits/NoirYieldSpend.circom`
  2. `packages/circuits/circuits/NoirYieldAudit.circom`
  3. `packages/contracts/contracts/NoirYieldVault.sol`
  4. `packages/contracts/contracts/adapters/VenusVBNBAdapter.sol`
- **Mandate Prompt:**
  > Perform a ruthless adversarial smart-contract & Circom ZK red-team audit of the 4 files in scope. Hunt ONLY for genuine exploits: under-constrained Circom signals, BN254 field wrap-around / soundness breaks, ERC-4626 share inflation, Venus `vBNB` `~2.2e26` exchange-rate rounding griefing, reentrancy, HTLC front-running / fund-freezing, or viewing-key secret leakage. Output max 25 lines: Severity (`CRITICAL`/`HIGH`/`MEDIUM`), `file:line`, concrete exploit vector, and minimal fix — or `0 CRITICAL / 0 HIGH` if clean.

## 2. Muse-2 (`0` ByKitsune Credits) — Blind HackQuest Rubric & Submission QA Audit
- **Cost:** `0` ByKitsune credits (runs on Muse-2 quota via `agent-blackboard/tasks/`).
- **Checklist:**
  1. Score **NoirYield** blindly (1–10 each) against all 5 official **Shielded Labs × NoirWallet** HackQuest criteria (`Functionality`, `ZEC adoption`, `BNB Chain value`, `User experience`, `Adoption potential`) compared directly against `ZeroLine v3.4` and `ZecCollat BNB`.
  2. Verify all 4 mandatory HackQuest deliverables (GitHub repo, live Vercel URL, X post, 2–3 min demo video) + Sourcify exact-match links + zero-key `pnpm verify:live` reproducibility.
  3. Flag any misleading testnet/mainnet claims, broken links, console errors, or missing README setup steps.
