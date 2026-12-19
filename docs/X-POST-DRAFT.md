# NoirYield — X (Twitter) Announcement Draft (GATED — DO NOT POST WITHOUT JALLU ACC)

## Option 1 — Single High-Impact Post (Recommended for HackQuest X Link)

Introducing **NoirYield** for the @BNBCHAIN Privacy Hackathon (@ShieldedLabs × @NoirWallet track) 🛡️⚡

Shielded ZEC earns 0% native DeFi yield — and moving to public EVM vaults destroys privacy.

**NoirYield** brings sticky shielded ZEC liquidity to BNB Chain DeFi (**real Venus Protocol `vBNB`**) without exposing your identity or position:

1/ **Variable-Amount Yield UTXO Notes** (`NoirYieldSpend`, 4,925 Circom constraints, in-browser BN254 Groth16 WASM): harvest ONLY your earned Venus yield privately while an atomic change-note keeps principal compounding (340k gas full exit on BSC Testnet `ecPairing 0x08`).
2/ **True ZK Viewing-Key Tax Disclosure** (`NoirYieldAudit`, 978 constraints): prove deposit→harvest yield history on-chain without ever sharing `spendSecret`.
3/ **Full Dual-SDK NoirWallet + Strict Zcash Rails**: `@rhea-finance/zcash-wallet-adapter` (`fundingSource: 'shielded'`, `signingMode: 'derived'`, WalletConnect QR) + `@noir-wallet/sdk` BSC EIP-6963 + live 1Click ZEC↔BNB quotes + native Zcash `OP_SHA256` P2SH atomic locks.
4/ **68/68 automated tests** + **Sourcify Exact-Match** + interactive **Live On-Chain Attack Lab** (MEV hijack, double-spend, ghost-leaf forgery).

Live Studio: `<VERCEL_URL_AFTER_ACC>`
Open-Source Repo: `<GITHUB_URL_AFTER_ACC>`
Demo Video: `<YOUTUBE_URL_AFTER_ACC>`

#BNBChain #Zcash #NoirWallet #Privacy #ZeroKnowledge #HackQuest

---

## Option 2 — Short 3-Tweet Thread Follow-Up (Optional)
- **Tweet 2:** Under the hood: 2-key Zcash hierarchy (`viewingKey = Poseidon2(spendSecret, 7771337)`), Depth-12 Poseidon Merkle tree on BSC Testnet, dust-safe `VenusVBNBAdapter` handling real `~2.2e26` `vBNB` exchange rates, and zero spending secrets ever leaving Chrome RAM.
- **Tweet 3:** Verify everything yourself with zero private keys: `pnpm verify:live` checks live Venus `vBNB` APY, contract bytecode, Sourcify v2 `exact_match`, demo TX receipts, and live `ecPairing` negative controls on BSC Testnet Chain 97.
