# NoirYield — X (Twitter) Announcement Draft (GATED — DO NOT POST WITHOUT JALLU ACC)

## Option 1 — Single post (recommended for the HackQuest X link)

Introducing **NoirYield** for the @BNBCHAIN Privacy Hackathon (Shielded Labs × NoirWallet track)

Shielded ZEC earns 0% native DeFi yield — and moving to a public EVM vault destroys privacy.

NoirYield brings sticky shielded ZEC liquidity to BNB Chain DeFi (real Venus Protocol `vBNB`) without exposing your identity or position:

- Variable-amount yield UTXO notes (`NoirYieldSpend`, 4,925 Circom constraints, in-browser BN254 Groth16 WASM): harvest only your earned Venus yield privately while an atomic change-note keeps principal compounding.
- ZK viewing-key tax disclosure (`NoirYieldAudit`, 978 constraints): prove deposit→harvest yield history on-chain without ever sharing `spendSecret`.
- Both official NoirWallet SDKs + live 1Click ZEC↔BNB quotes + native Zcash `OP_SHA256` P2SH atomic locks.
- Snapshot 20 Dec 2026: 14 entries in Shielded Labs × NoirWallet (226 total) · 0 Yield Vaults. Checkout has 5 projects, refuel/swap 6 — nobody else builds the yield vault.
- 68/68 automated tests, Sourcify v2 6/6 `exact_match`, `pnpm verify:live` 29/29 PASS on BSC Testnet Chain 97. Vault: `0x62E08dE70C857E1A3033EF84fA91CFc2eb5E88ca`

Honest security disclosure: our red-team audit found 1 HIGH / 3 MEDIUM / 1 LOW. The HIGH (HTLC settlement could fail after the preimage is public) and LOW are now patched with adversarial tests; 3 MEDIUM remain open and the ZK circuits were not assessed by that audit. This is a testnet demo. Do not use it with real funds.

Live Studio: `<VERCEL_URL>`
Open-source repo: `<GITHUB_URL_PENDING_JUSTT01>`
Demo video: `<YOUTUBE_URL_AFTER_ACC>`

#BNBChain #Zcash #NoirWallet #Privacy #ZeroKnowledge #HackQuest

---

## Option 2 — Short thread follow-up (optional)
- Tweet 2: Under the hood: 2-key Zcash hierarchy (`viewingKey = Poseidon2(spendSecret, 7771337)`), Depth-12 Poseidon Merkle tree on BSC Testnet, dust-safe `VenusVBNBAdapter` handling real `~2.2e26` `vBNB` exchange rates, and zero spending secrets ever leaving browser RAM.
- Tweet 3: Verify everything yourself with zero private keys: `pnpm verify:live` checks live Venus `vBNB` rates, contract bytecode, Sourcify v2 `exact_match`, demo TX receipts, and live `ecPairing` negative controls on BSC Testnet Chain 97 (29/29 PASS, 21 Dec 2026).
