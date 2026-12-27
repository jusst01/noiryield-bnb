#!/usr/bin/env node
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_DEPLOYMENT_PATH = path.join(REPO_ROOT, 'packages', 'contracts', 'deployments', 'bscTestnet.json');
// Sourcify API v2 (API v1 /server/check-all-by-addresses shut down July 7, 2026)
const SOURCIFY_V2_CONTRACT_BASE = 'https://sourcify.dev/server/v2/contract';
const BN254_R =
  21888242871839275222246405745257275088548364400416034343698204186575808495617n;

// Resolve ethers from @noiryield/contracts workspace so zero root dependencies are required.
const requireFromContracts = createRequire(
  path.join(REPO_ROOT, 'packages', 'contracts', 'package.json'),
);
const { ethers } = requireFromContracts('ethers');

const CONTRACT_KEYS = [
  'PoseidonT3',
  'PoseidonT4',
  'NoirYieldSpendVerifier',
  'NoirYieldAuditVerifier',
  'VenusVBNBAdapter',
  'NoirYieldVault',
];

const VBNB_ABI = [
  'function supplyRatePerBlock() view returns (uint256)',
  'function exchangeRateStored() view returns (uint256)',
];

const ADAPTER_ABI = [
  'function vault() view returns (address)',
  'function vbnb() view returns (address)',
];

const SPEND_VERIFIER_ABI = [
  'function verifyProof(uint256[2] _pA, uint256[2][2] _pB, uint256[2] _pC, uint256[6] _pubSignals) view returns (bool)',
];

const AUDIT_VERIFIER_ABI = [
  'function verifyProof(uint256[2] _pA, uint256[2][2] _pB, uint256[2] _pC, uint256[5] _pubSignals) view returns (bool)',
];

const VAULT_ABI = [
  'function DOMAIN() view returns (uint256)',
  'function EIP712_DOMAIN_SEPARATOR() view returns (bytes32)',
  'function currentEpoch() view returns (uint32)',
  'function protocolResidue() view returns (uint256)',
  'function protocolResidueVTokens() view returns (uint256)',
  'function nextNoteNonce() view returns (uint256)',
  'function totalManagedAssets() view returns (uint256)',
  'function totalShares() view returns (uint256)',
  'function sharePriceRay() view returns (uint256)',
  'function getLastRoot() view returns (uint256)',
  'function nextLeafIndex() view returns (uint32)',
  'function nullifierSpent(uint256) view returns (bool)',
  'function leafExists(uint256) view returns (bool)',
  'function venusSupplyRatePerBlock() view returns (uint256)',
  'event PrivateYieldExit(uint256 indexed nullifierHash, address indexed recipient, uint256 withdrawnShares, uint256 assetsOut, uint256 relayerFee, uint256 newCommitment, uint32 changeLeafIndex, bool hasChangeNote, uint8 exitMode, bytes32 zecMemoHash, uint256 newRoot)',
  'function computeExtDataHash(tuple(address recipient, address relayer, uint256 relayerFeeBps, uint8 exitMode, bytes32 zecMemoHash) ext) pure returns (uint256)',
  'function privateWithdrawOrHarvest(uint256[2] a, uint256[2][2] b, uint256[2] c, uint256 root, uint256 nullifierHash, uint256 withdrawnShares, uint256 newCommitment, tuple(address recipient, address relayer, uint256 relayerFeeBps, uint8 exitMode, bytes32 zecMemoHash) ext)',
  'function verifyAuditDisclosure(uint256[2] a, uint256[2][2] b, uint256[2] c, uint256 viewingKey, uint256 depositLeaf, uint256 nullifierHash, uint256 shares) view returns (bool)',
  'error InvalidProof()',
  'error NullifierAlreadySpent()',
  'error UnknownMerkleRoot()',
  'error InvalidWithdrawnShares()',
  'error InvalidRecipient()',
  'error FeeTooHigh()',
  'error UnauthorizedRelayer()',
  'error InvalidExitMode()',
  'error InvalidZecMemoHash()',
  'error InvalidFieldElement()',
  'error LeafAlreadyExists()',
];

function parseArgs(argv) {
  let deploymentPath = DEFAULT_DEPLOYMENT_PATH;
  let rpcOverride = null;
  let skipSourcify = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--deployment') {
      const next = argv[i + 1];
      if (!next) throw new Error('--deployment requires a path');
      deploymentPath = path.resolve(process.cwd(), next);
      i += 1;
    } else if (arg.startsWith('--deployment=')) {
      deploymentPath = path.resolve(process.cwd(), arg.slice('--deployment='.length));
    } else if (arg === '--rpc') {
      const next = argv[i + 1];
      if (!next) throw new Error('--rpc requires a URL');
      rpcOverride = next;
      i += 1;
    } else if (arg.startsWith('--rpc=')) {
      rpcOverride = arg.slice('--rpc='.length);
    } else if (arg === '--skip-sourcify') {
      skipSourcify = true;
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        'Usage: node scripts/verify-live-bsc.mjs [--deployment <path>] [--rpc <url>] [--skip-sourcify]',
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { deploymentPath, rpcOverride, skipSourcify };
}

function mutateRecipientOneBit(address) {
  const flipped = BigInt(address) ^ 1n;
  const hex = flipped.toString(16).padStart(40, '0');
  return ethers.getAddress(`0x${hex}`);
}

function decodeCustomError(iface, err) {
  const candidates = [
    err?.data,
    err?.info?.error?.data,
    err?.error?.data,
    typeof err?.info?.error?.data === 'object' ? err.info.error.data.originalError?.data : null,
  ];
  for (const data of candidates) {
    if (typeof data === 'string' && data.startsWith('0x') && data.length >= 10) {
      try {
        const parsed = iface.parseError(data);
        if (parsed?.name) return parsed.name;
      } catch {
        // Keep checking other candidates
      }
    }
  }
  return null;
}

function printAuditTable(rows) {
  const colCheck = Math.max('Check'.length, ...rows.map((r) => r.check.length));
  const colStatus = 6;
  const colDetail = Math.max('Detail'.length, ...rows.map((r) => r.detail.length));

  const sep = `+-${'-'.repeat(colCheck)}-+-${'-'.repeat(colStatus)}-+-${'-'.repeat(colDetail)}-+`;
  console.log(sep);
  console.log(`| ${'Check'.padEnd(colCheck)} | ${'Status'.padEnd(colStatus)} | ${'Detail'.padEnd(colDetail)} |`);
  console.log(sep);
  for (const r of rows) {
    console.log(
      `| ${r.check.padEnd(colCheck)} | ${(r.ok ? 'PASS' : 'FAIL').padEnd(colStatus)} | ${r.detail.padEnd(colDetail)} |`,
    );
  }
  console.log(sep);
}

async function main() {
  const { deploymentPath, rpcOverride, skipSourcify } = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(deploymentPath)) {
    throw new Error(`Deployment file not found: ${deploymentPath}`);
  }

  const deployment = JSON.parse(fs.readFileSync(deploymentPath, 'utf8'));
  if (deployment.status !== 'deployed' || !deployment.contracts) {
    throw new Error(
      `Deployment file ${deploymentPath} has status="${deployment.status}". Deploy contracts before running live verification.`,
    );
  }

  const rpcUrl = rpcOverride || deployment.rpcUrl;
  if (!rpcUrl) {
    throw new Error('No RPC URL provided and deployment JSON has no rpcUrl.');
  }

  const expectedChainId = Number(deployment.chainId);
  const provider = new ethers.JsonRpcProvider(rpcUrl, expectedChainId);
  const rows = [];
  const record = (check, ok, detail) => rows.push({ check, ok: Boolean(ok), detail: String(detail) });

  try {
    const net = await provider.getNetwork();
    record(
      'RPC chainId',
      Number(net.chainId) === expectedChainId,
      `connected=${net.chainId} expected=${expectedChainId}`,
    );

    // 1. Contract bytecode checks for all 6 contracts
    const addresses = {};
    for (const key of CONTRACT_KEYS) {
      const addr = deployment.contracts[key]?.address;
      if (!addr || !ethers.isAddress(addr)) {
        record(`Bytecode: ${key}`, false, `missing/invalid address: ${addr}`);
        continue;
      }
      addresses[key] = addr;
      const code = await provider.getCode(addr);
      const byteLen = code && code !== '0x' ? (code.length - 2) / 2 : 0;
      record(`Bytecode: ${key}`, byteLen > 0, `${addr} (${byteLen} bytes)`);
    }

    // 2. Live Venus vBNB & NoirYieldVault state reads
    const venusVbnbAddr = deployment.venusVbnb;
    const vbnb = new ethers.Contract(venusVbnbAddr, VBNB_ABI, provider);
    const adapter = new ethers.Contract(addresses.VenusVBNBAdapter, ADAPTER_ABI, provider);
    const spendVerifier = new ethers.Contract(addresses.NoirYieldSpendVerifier, SPEND_VERIFIER_ABI, provider);
    const auditVerifier = new ethers.Contract(addresses.NoirYieldAuditVerifier, AUDIT_VERIFIER_ABI, provider);
    const vault = new ethers.Contract(addresses.NoirYieldVault, VAULT_ABI, provider);

    const [
      supplyRate,
      exchangeRate,
      adapterVault,
      adapterVbnb,
      domain,
      eip712Domain,
      currentEpoch,
      protocolResidue,
      protocolResidueVTokens,
      nextNoteNonce,
      totalManagedAssets,
      totalShares,
      sharePriceRay,
      lastRoot,
      nextLeafIndex,
    ] = await Promise.all([
      vbnb.supplyRatePerBlock(),
      vbnb.exchangeRateStored(),
      adapter.vault(),
      adapter.vbnb(),
      vault.DOMAIN(),
      vault.EIP712_DOMAIN_SEPARATOR(),
      vault.currentEpoch(),
      vault.protocolResidue(),
      vault.protocolResidueVTokens(),
      vault.nextNoteNonce(),
      vault.totalManagedAssets(),
      vault.totalShares(),
      vault.sharePriceRay(),
      vault.getLastRoot(),
      vault.nextLeafIndex(),
    ]);

    record(
      'Venus vBNB live rates',
      supplyRate > 0n && exchangeRate > 0n,
      `supplyRatePerBlock=${supplyRate} exchangeRateStored=${exchangeRate}`,
    );
    record(
      'Adapter binding',
      adapterVault.toLowerCase() === addresses.NoirYieldVault.toLowerCase() &&
        adapterVbnb.toLowerCase() === venusVbnbAddr.toLowerCase(),
      `vault=${adapterVault} vbnb=${adapterVbnb}`,
    );
    record(
      'Vault DOMAIN & state',
      domain.toString() === String(deployment.domain) &&
        totalManagedAssets > 0n &&
        totalShares > 0n &&
        BigInt(nextLeafIndex) >= 3n,
      `assets=${totalManagedAssets}wei shares=${totalShares} priceRay=${sharePriceRay} leaves=${nextLeafIndex} root=${lastRoot.toString().slice(0, 14)}...`,
    );
    record(
      'V3.1 Epoch, nonce & residue',
      Number(currentEpoch) >= 0 &&
        protocolResidue >= 0n &&
        protocolResidueVTokens >= 0n &&
        nextNoteNonce >= 3n &&
        eip712Domain !== ethers.ZeroHash,
      `epoch=${currentEpoch} noteNonce=${nextNoteNonce} qVTokens=${protocolResidueVTokens} residue=${protocolResidue}wei eip712=${String(eip712Domain).slice(0, 12)}...`,
    );

    // 3. Recorded demo TX receipts (status === 1)
    const demoTxs = deployment.demoTxs;
    if (!demoTxs) {
      record('Demo TX receipts', false, 'demoTxs missing in deployment JSON');
    } else {
      const txEntries = [
        ['deposit', demoTxs.deposit?.txHash],
        ['donateYield', demoTxs.donateYield?.txHash],
        ['partialHarvest', demoTxs.partialHarvest?.txHash],
        ['fullExit', demoTxs.fullExit?.txHash],
        ['atomicLockCreate', demoTxs.atomicLockCreate?.txHash],
        ['atomicLockSettle', demoTxs.atomicLockSettle?.txHash],
      ];
      for (const [label, txHash] of txEntries) {
        if (!txHash) {
          record(`TX: ${label}`, false, 'missing txHash');
          continue;
        }
        const receipt = await provider.getTransactionReceipt(txHash);
        const toMatches = Boolean(
          receipt?.to &&
            addresses.NoirYieldVault &&
            receipt.to.toLowerCase() === addresses.NoirYieldVault.toLowerCase(),
        );
        const hasLogs = Boolean(receipt && receipt.logs.length > 0);
        const ok = Boolean(receipt && receipt.status === 1 && toMatches && hasLogs);
        record(
          `TX: ${label}`,
          ok,
          receipt
            ? `status=${receipt.status} toVault=${toMatches} logs=${receipt.logs.length} block=${receipt.blockNumber} gas=${receipt.gasUsed} hash=${txHash.slice(0, 14)}...`
            : `receipt not found for ${txHash}`,
        );
      }
    }

    // 4. Live eth_call Negative Control #1: MEV recipient hijack + nullifier double-spend replay
    const spendFixture = deployment.spendProofFixture;
    if (!spendFixture) {
      record('NC1: Spend fixture present', false, 'spendProofFixture missing in deployment JSON');
    } else {
      // Defensive check: verify fixture never accidentally carries private secrets
      const fixtureStr = JSON.stringify(spendFixture);
      record(
        'Fixture hygiene (no secrets)',
        !fixtureStr.includes('spendSecret') && !fixtureStr.includes('noteSalt'),
        'spendProofFixture contains public data only',
      );

      const ext = {
        recipient: spendFixture.ext.recipient,
        relayer: spendFixture.ext.relayer,
        relayerFeeBps: BigInt(spendFixture.ext.relayerFeeBps),
        exitMode: Number(spendFixture.ext.exitMode),
        zecMemoHash: spendFixture.ext.zecMemoHash,
      };
      const a = [BigInt(spendFixture.a[0]), BigInt(spendFixture.a[1])];
      const b = [
        [BigInt(spendFixture.b[0][0]), BigInt(spendFixture.b[0][1])],
        [BigInt(spendFixture.b[1][0]), BigInt(spendFixture.b[1][1])],
      ];
      const c = [BigInt(spendFixture.c[0]), BigInt(spendFixture.c[1])];
      const root = BigInt(spendFixture.root);
      const nullifierHash = BigInt(spendFixture.nullifierHash);
      const withdrawnShares = BigInt(spendFixture.withdrawnShares);
      const newCommitment = BigInt(spendFixture.newCommitment);
      const fixtureExtHash = BigInt(spendFixture.extDataHash);
      const fixtureDomain = BigInt(spendFixture.domain);

      const onChainExtHash = await vault.computeExtDataHash(ext);
      const mutatedExt = { ...ext, recipient: mutateRecipientOneBit(ext.recipient) };
      const mutatedExtHash = await vault.computeExtDataHash(mutatedExt);

      // Baseline check: unmutated spendProofFixture MUST verify true against live DOMAIN so a zeroed/bogus fixture cannot falsely pass NC1a.
      const baselineValid = await spendVerifier.verifyProof(a, b, c, [
        root,
        nullifierHash,
        withdrawnShares,
        newCommitment,
        fixtureExtHash,
        domain,
      ]);
      record(
        'PC1: Spend proof baseline',
        fixtureDomain === domain && onChainExtHash === fixtureExtHash && baselineValid === true,
        `domainMatch=${fixtureDomain === domain} extHashMatch=${onChainExtHash === fixtureExtHash} verifyProof=${baselineValid}`,
      );

      // Direct Groth16 verifier call with mutated recipient extDataHash MUST return false
      const hijackValid = await spendVerifier.verifyProof(a, b, c, [
        root,
        nullifierHash,
        withdrawnShares,
        newCommitment,
        mutatedExtHash,
        domain,
      ]);
      record(
        'NC1a: MEV recipient hijack',
        baselineValid === true && mutatedExtHash !== fixtureExtHash && hijackValid === false,
        `mutated=${mutatedExt.recipient.slice(0, 10)}... verifyProof=${hijackValid}`,
      );

      // Vault replay call with spent nullifier MUST revert NullifierAlreadySpent
      let replayErrorName = null;
      try {
        await vault.privateWithdrawOrHarvest.staticCall(
          a,
          b,
          c,
          root,
          nullifierHash,
          withdrawnShares,
          newCommitment,
          ext,
        );
      } catch (err) {
        replayErrorName = decodeCustomError(vault.interface, err);
      }
      const isSpent = await vault.nullifierSpent(nullifierHash);
      record(
        'NC1b: Nullifier replay',
        isSpent === true && replayErrorName === 'NullifierAlreadySpent',
        `nullifierSpent=${isSpent} revert=${replayErrorName ?? 'none/unexpected'}`,
      );
    }

    // 5. Live eth_call Positive + Negative Control #2: NoirYieldAudit selective viewing-key proof
    const auditFixture = deployment.auditProofFixture;
    if (!auditFixture) {
      record('NC2: Audit fixture present', false, 'auditProofFixture missing in deployment JSON');
    } else {
      const auditStr = JSON.stringify(auditFixture);
      record(
        'Audit fixture hygiene',
        !auditStr.includes('spendSecret') && !auditStr.includes('noteSalt'),
        'auditProofFixture contains public data only',
      );

      const a = [BigInt(auditFixture.a[0]), BigInt(auditFixture.a[1])];
      const b = [
        [BigInt(auditFixture.b[0][0]), BigInt(auditFixture.b[0][1])],
        [BigInt(auditFixture.b[1][0]), BigInt(auditFixture.b[1][1])],
      ];
      const c = [BigInt(auditFixture.c[0]), BigInt(auditFixture.c[1])];
      const viewingKey = BigInt(auditFixture.viewingKey);
      const depositLeaf = BigInt(auditFixture.depositLeaf);
      const nullifierHash = BigInt(auditFixture.nullifierHash);
      const shares = BigInt(auditFixture.shares);
      const fixtureDomain = BigInt(auditFixture.domain);

      const ghostLeaf = (depositLeaf + 1n) % BN254_R;
      const [validDisclosure, ghostDisclosure, ghostVerifierResult, auditNullifierSpent] =
        await Promise.all([
          vault.verifyAuditDisclosure(a, b, c, viewingKey, depositLeaf, nullifierHash, shares),
          vault.verifyAuditDisclosure(a, b, c, viewingKey, ghostLeaf, nullifierHash, shares),
          auditVerifier.verifyProof(a, b, c, [viewingKey, ghostLeaf, nullifierHash, shares, fixtureDomain]),
          vault.nullifierSpent(nullifierHash),
        ]);

      record(
        'PC2: Audit disclosure (real)',
        validDisclosure === true && auditNullifierSpent === Boolean(auditFixture.expectedNullifierSpent),
        `verifyAuditDisclosure=${validDisclosure} nullifierSpent=${auditNullifierSpent}`,
      );
      record(
        'NC2: Audit forged ghost leaf',
        ghostDisclosure === false && ghostVerifierResult === false,
        `vault=${ghostDisclosure} rawVerifier=${ghostVerifierResult}`,
      );
    }

    // 5b. V3 Relayer fee (50 bps) on partialHarvest receipt
    try {
      const phTxHash = deployment.demoTxs?.partialHarvest?.txHash;
      const phReceipt = phTxHash ? await provider.getTransactionReceipt(phTxHash) : null;
      let matchedFee = null;
      let matchedOut = null;
      for (const log of phReceipt?.logs ?? []) {
        try {
          const parsed = vault.interface.parseLog(log);
          if (parsed && parsed.name === 'PrivateYieldExit') {
            matchedOut = BigInt(parsed.args.assetsOut);
            matchedFee = BigInt(parsed.args.relayerFee);
          }
        } catch {
          // ignore other logs
        }
      }
      const expectedFee = matchedOut !== null ? (matchedOut * 50n) / 10_000n : -1n;
      const fixtureBps = String(deployment.spendProofFixture?.ext?.relayerFeeBps ?? '');
      record(
        'V3 Relayer fee (50 bps)',
        matchedFee !== null && matchedFee > 0n && matchedFee === expectedFee && fixtureBps === '50',
        `fee=${matchedFee}wei expected=${expectedFee}wei assetsOut=${matchedOut}wei fixtureBps=${fixtureBps}`,
      );
    } catch (err) {
      record('V3 Relayer fee (50 bps)', false, err?.message || String(err));
    }

    // 5c. V3 Organic yield note active on-chain
    try {
      const orgPath = path.join(REPO_ROOT, 'evidence', 'venus-organic-accrual.json');
      if (!fs.existsSync(orgPath)) {
        record('V3 Organic note active', false, 'missing evidence/venus-organic-accrual.json');
      } else {
        const org = JSON.parse(fs.readFileSync(orgPath, 'utf8'));
        const leaf = BigInt(org.note.leaf);
        const nullifier = BigInt(org.note.nullifierHash);
        const [leafOk, spent] = await Promise.all([
          vault.leafExists(leaf),
          vault.nullifierSpent(nullifier),
        ]);
        const snapCount = Array.isArray(org.snapshots) ? org.snapshots.length : 0;
        const ok =
          String(org.vaultAddress).toLowerCase() === addresses.NoirYieldVault.toLowerCase() &&
          leafOk === true &&
          spent === false &&
          snapCount >= 1;
        record(
          'V3 Organic note active',
          ok,
          `leafExists=${leafOk} nullifierSpent=${spent} snapshots=${snapCount} leafIdx=${org.note.leafIndex}`,
        );
      }
    } catch (err) {
      record('V3 Organic note active', false, err?.message || String(err));
    }

    // 5d. V3 BSC Mainnet leakage study snapshot
    try {
      const leakPath = path.join(REPO_ROOT, 'evidence', 'bsc-mainnet-leakage.json');
      if (!fs.existsSync(leakPath)) {
        record('V3 Leakage evidence', false, 'missing evidence/bsc-mainnet-leakage.json');
      } else {
        const leak = JSON.parse(fs.readFileSync(leakPath, 'utf8'));
        const totalMints = Number(leak.cumulative?.totalVenusMints ?? leak.venusVbnb?.mintCount ?? 0);
        const totalRedeems = Number(leak.cumulative?.totalVenusRedeems ?? leak.venusVbnb?.redeemCount ?? 0);
        const totalZecTx = Number(leak.cumulative?.totalZecTransfers ?? leak.binancePegZec?.transferCount ?? 0);
        const windows = Number(leak.cumulative?.windowsScanned ?? 1);
        const ok =
          Number(leak.fromBlock) > 0 &&
          Number(leak.toBlock) > Number(leak.fromBlock) &&
          totalMints > 0 &&
          totalZecTx > 0;
        record(
          'V3 Leakage evidence',
          ok,
          `windows=${windows} blocks=${leak.fromBlock}..${leak.toBlock} totalMints=${totalMints} totalRedeems=${totalRedeems} totalZecTx=${totalZecTx}`,
        );
      }
    } catch (err) {
      record('V3 Leakage evidence', false, err?.message || String(err));
    }

    // 6. Sourcify API v2 exact-match check (only when not skipped and on Chain 97)
    if (skipSourcify || expectedChainId !== 97) {
      record(
        'Sourcify v2 exact-match',
        true,
        skipSourcify ? 'skipped (--skip-sourcify)' : `skipped (chainId=${expectedChainId} != 97)`,
      );
    } else {
      for (const key of CONTRACT_KEYS) {
        const addr = addresses[key];
        if (!addr) {
          record(`Sourcify: ${key}`, false, 'missing contract address');
          continue;
        }
        try {
          const url = `${SOURCIFY_V2_CONTRACT_BASE}/${expectedChainId}/${addr}`;
          const res = await fetch(url);
          if (!res.ok) {
            record(`Sourcify: ${key}`, false, `HTTP ${res.status} addr=${addr}`);
            continue;
          }
          const json = await res.json();
          const match = json?.match ?? 'unverified';
          record(
            `Sourcify: ${key}`,
            match === 'exact_match',
            `match=${match} runtime=${json?.runtimeMatch ?? 'n/a'} addr=${addr}`,
          );
        } catch (err) {
          record(`Sourcify: ${key}`, false, `fetch error: ${err?.message || String(err)}`);
        }
      }
    }

    console.log(`\n[verify-live-bsc] Deployment: ${deploymentPath}`);
    console.log(`[verify-live-bsc] RPC: ${rpcUrl}`);
    printAuditTable(rows);

    const failed = rows.filter((r) => !r.ok);
    if (failed.length > 0) {
      console.error(`\nLIVE CHECKS FAILED (${failed.length}/${rows.length} failed).`);
      process.exitCode = 1;
      return;
    }

    console.log(`\nALL LIVE CHECKS PASS (${rows.length}/${rows.length})`);
  } finally {
    provider.destroy();
  }
}

main().catch((err) => {
  console.error('[verify-live-bsc] ERROR:', err.message || err);
  process.exitCode = 1;
});
