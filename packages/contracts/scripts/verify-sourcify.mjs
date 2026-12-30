#!/usr/bin/env node
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONTRACTS_ROOT = path.resolve(__dirname, '..');
const ARTIFACTS_DIR = path.join(CONTRACTS_ROOT, 'artifacts');
const DEFAULT_DEPLOYMENT_PATH = path.join(CONTRACTS_ROOT, 'deployments', 'bscTestnet.json');

// Sourcify API v2 (API v1 /server/verify/solc-json and /server/check-all-by-addresses shut down July 7, 2026)
const SOURCIFY_V2_VERIFY_BASE = 'https://sourcify.dev/server/v2/verify';
const SOURCIFY_V2_CONTRACT_BASE = 'https://sourcify.dev/server/v2/contract';
const SOURCIFY_REPO_BASE = 'https://repo.sourcify.dev';

const PLACEHOLDER_TX_HASH = '0x0000000000000000000000000000000000000000000000000000000000000000';
const POLL_INTERVAL_MS = 2000;
const MAX_POLL_ATTEMPTS = 45;

const TARGET_CONTRACTS = [
  {
    key: 'PoseidonT3',
    sourceName: 'poseidon-solidity/PoseidonT3.sol',
    contractName: 'PoseidonT3',
    placeholderAddress: '0x0000000000000000000000000000000000000001',
  },
  {
    key: 'PoseidonT4',
    sourceName: 'poseidon-solidity/PoseidonT4.sol',
    contractName: 'PoseidonT4',
    placeholderAddress: '0x0000000000000000000000000000000000000002',
  },
  {
    key: 'NoirYieldSpendVerifier',
    sourceName: 'contracts/verifiers/NoirYieldSpendVerifier.sol',
    contractName: 'NoirYieldSpendVerifier',
    placeholderAddress: '0x0000000000000000000000000000000000000003',
  },
  {
    key: 'NoirYieldAuditVerifier',
    sourceName: 'contracts/verifiers/NoirYieldAuditVerifier.sol',
    contractName: 'NoirYieldAuditVerifier',
    placeholderAddress: '0x0000000000000000000000000000000000000004',
  },
  {
    key: 'VenusVBNBAdapter',
    sourceName: 'contracts/adapters/VenusVBNBAdapter.sol',
    contractName: 'VenusVBNBAdapter',
    placeholderAddress: '0x0000000000000000000000000000000000000005',
  },
  {
    key: 'NoirYieldVault',
    sourceName: 'contracts/NoirYieldVault.sol',
    contractName: 'NoirYieldVault',
    placeholderAddress: '0x0000000000000000000000000000000000000006',
  },
];

function parseArgs(argv) {
  let dryRun = false;
  let deploymentPath = DEFAULT_DEPLOYMENT_PATH;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--deployment') {
      const next = argv[i + 1];
      if (!next) throw new Error('--deployment requires a file path');
      deploymentPath = path.resolve(process.cwd(), next);
      i += 1;
    } else if (arg.startsWith('--deployment=')) {
      deploymentPath = path.resolve(process.cwd(), arg.slice('--deployment='.length));
    } else if (arg === '--help' || arg === '-h') {
      console.log('Usage: node scripts/verify-sourcify.mjs [--deployment <path>] [--dry-run]');
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { dryRun, deploymentPath };
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function writeJsonAtomic(filePath, data) {
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loadBuildInfoForContract(sourceName, contractName, buildInfoCache) {
  const dbgPath = path.join(ARTIFACTS_DIR, sourceName, `${contractName}.dbg.json`);
  if (!fs.existsSync(dbgPath)) {
    throw new Error(
      `Missing Hardhat debug artifact for ${sourceName}:${contractName} at ${dbgPath}. Run compile first.`,
    );
  }

  const dbg = readJson(dbgPath);
  const buildInfoPath = path.resolve(path.dirname(dbgPath), dbg.buildInfo);
  if (!fs.existsSync(buildInfoPath)) {
    throw new Error(`Missing build-info referenced by ${dbgPath}: ${buildInfoPath}`);
  }

  if (!buildInfoCache.has(buildInfoPath)) {
    buildInfoCache.set(buildInfoPath, readJson(buildInfoPath));
  }
  const buildInfo = buildInfoCache.get(buildInfoPath);

  if (!buildInfo.solcVersion || !buildInfo.solcLongVersion) {
    throw new Error(`Invalid build-info ${buildInfoPath}: missing solcVersion/solcLongVersion`);
  }
  if (!buildInfo.input || typeof buildInfo.input !== 'object' || !buildInfo.input.sources) {
    throw new Error(`Invalid build-info ${buildInfoPath}: missing standard-json input object`);
  }
  const outputContract = buildInfo.output?.contracts?.[sourceName]?.[contractName];
  if (!outputContract) {
    throw new Error(`Contract ${sourceName}:${contractName} not found inside ${path.basename(buildInfoPath)}`);
  }

  return {
    buildInfoFile: path.basename(buildInfoPath),
    buildInfo,
    outputContract,
  };
}

function validateV2Payload(payload, label) {
  if (!payload.stdJsonInput || typeof payload.stdJsonInput !== 'object' || Array.isArray(payload.stdJsonInput)) {
    throw new Error(`Invalid v2 payload for ${label}: stdJsonInput must be a JSON object (not stringified).`);
  }
  if (typeof payload.compilerVersion !== 'string' || !payload.compilerVersion.startsWith('0.8.24')) {
    throw new Error(`Invalid v2 payload for ${label}: unexpected compilerVersion ${payload.compilerVersion}`);
  }
  if (typeof payload.contractIdentifier !== 'string' || !payload.contractIdentifier.includes(':')) {
    throw new Error(`Invalid v2 payload for ${label}: contractIdentifier must be "<source>:<name>"`);
  }
  if (
    typeof payload.creationTransactionHash !== 'string' ||
    !/^0x[0-9a-fA-F]{64}$/.test(payload.creationTransactionHash)
  ) {
    throw new Error(`Invalid v2 payload for ${label}: creationTransactionHash must be a 32-byte hex hash`);
  }
}

function buildRepoUrl(chainId, address, matchStatus) {
  if (matchStatus === 'exact_match' || matchStatus === 'match') {
    return `${SOURCIFY_REPO_BASE}/${chainId}/${address}`;
  }
  return null;
}

async function fetchContractV2(chainId, address) {
  const url = `${SOURCIFY_V2_CONTRACT_BASE}/${chainId}/${address}`;
  const response = await fetch(url);
  if (response.status === 404) {
    return { match: null, runtimeMatch: null, creationMatch: null, raw: null };
  }
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Sourcify v2 GET ${url} failed (HTTP ${response.status}): ${text}`);
  }
  const json = JSON.parse(text);
  return {
    match: json.match ?? null,
    runtimeMatch: json.runtimeMatch ?? null,
    creationMatch: json.creationMatch ?? null,
    verifiedAt: json.verifiedAt ?? null,
    raw: json,
  };
}

async function pollVerificationJobV2(verificationId, label) {
  const url = `${SOURCIFY_V2_VERIFY_BASE}/${encodeURIComponent(verificationId)}`;
  for (let attempt = 1; attempt <= MAX_POLL_ATTEMPTS; attempt += 1) {
    const response = await fetch(url);
    const text = await response.text();
    if (!response.ok) {
      throw new Error(`Sourcify v2 poll HTTP ${response.status} for ${label} (job=${verificationId}): ${text}`);
    }
    const job = JSON.parse(text);
    if (job.isJobCompleted) {
      if (job.error) {
        throw new Error(
          `Sourcify v2 job failed for ${label} (job=${verificationId}): ${JSON.stringify(job.error)}`,
        );
      }
      return job;
    }
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error(
    `Sourcify v2 verification job timed out after ${MAX_POLL_ATTEMPTS * (POLL_INTERVAL_MS / 1000)}s for ${label} (job=${verificationId})`,
  );
}

async function submitAndWaitV2(chainId, address, payload, label) {
  const url = `${SOURCIFY_V2_VERIFY_BASE}/${chainId}/${address}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const text = await response.text();
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text };
  }

  // Already verified (409 Conflict) — verify exact match via GET /server/v2/contract/{chainId}/{address}
  if (response.status === 409) {
    console.log(`[sourcify]   -> ${label}: HTTP 409 (already verified or pending), querying contract status...`);
    return { alreadyVerified: true, response: json };
  }

  if (response.status === 202 && json?.verificationId) {
    console.log(`[sourcify]   -> ${label}: queued verificationId=${json.verificationId}, polling...`);
    const job = await pollVerificationJobV2(json.verificationId, label);
    const match = job.contract?.match ?? 'completed';
    console.log(`[sourcify]   -> ${label}: job completed (match=${match})`);
    return { alreadyVerified: false, job };
  }

  if (!response.ok) {
    throw new Error(`Sourcify v2 POST HTTP ${response.status} for ${label} (${address}): ${text}`);
  }

  if (json?.verificationId) {
    console.log(`[sourcify]   -> ${label}: verificationId=${json.verificationId}, polling...`);
    const job = await pollVerificationJobV2(json.verificationId, label);
    const match = job.contract?.match ?? 'completed';
    console.log(`[sourcify]   -> ${label}: job completed (match=${match})`);
    return { alreadyVerified: false, job };
  }

  return { alreadyVerified: false, response: json };
}

async function main() {
  const { dryRun, deploymentPath } = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(deploymentPath)) {
    throw new Error(`Deployment file not found: ${deploymentPath}`);
  }

  const deployment = readJson(deploymentPath);
  const chainId = Number(deployment.chainId);
  const hasDeployedContracts =
    (deployment.status === 'deployed' || deployment.status === 'deployed-micro-beta') &&
    deployment.contracts !== null;

  if (!dryRun && !hasDeployedContracts) {
    throw new Error(
      `Deployment file ${deploymentPath} is not deployed (status=${deployment.status}). Deploy first or pass --dry-run.`,
    );
  }

  if (!dryRun && chainId !== 97 && chainId !== 56) {
    throw new Error(
      `Sourcify verification targets BSC Testnet (chainId=97) or BSC Mainnet (chainId=56), got chainId=${chainId}. Use --dry-run for local payload checks.`,
    );
  }

  const buildInfoCache = new Map();
  const prepared = [];

  const targets =
    hasDeployedContracts && !TARGET_CONTRACTS.every((s) => deployment.contracts[s.key])
      ? Object.entries(deployment.contracts).map(([key, entry]) => ({
          key,
          sourceName: entry.sourceName,
          contractName: entry.contractName,
          placeholderAddress: '0x0000000000000000000000000000000000000000',
        }))
      : TARGET_CONTRACTS;

  for (const spec of targets) {
    const deployedEntry = hasDeployedContracts ? deployment.contracts[spec.key] : null;
    if (hasDeployedContracts && !deployedEntry?.address) {
      throw new Error(`Missing deployed address for ${spec.key} in ${deploymentPath}`);
    }
    if (hasDeployedContracts && !deployedEntry?.deployTxHash) {
      throw new Error(`Missing deployTxHash for ${spec.key} in ${deploymentPath}`);
    }

    const address = deployedEntry?.address ?? spec.placeholderAddress;
    const creationTransactionHash = deployedEntry?.deployTxHash ?? PLACEHOLDER_TX_HASH;
    const { buildInfoFile, buildInfo, outputContract } = loadBuildInfoForContract(
      spec.sourceName,
      spec.contractName,
      buildInfoCache,
    );

    if (buildInfo.solcVersion !== '0.8.24') {
      throw new Error(
        `Unexpected solc version for ${spec.key}: expected 0.8.24, got ${buildInfo.solcVersion}`,
      );
    }

    // Sourcify API v2 expects stdJsonInput as a raw JSON object (unmodified so CBOR metadata hash matches).
    const payload = {
      stdJsonInput: buildInfo.input,
      compilerVersion: buildInfo.solcLongVersion,
      contractIdentifier: `${spec.sourceName}:${spec.contractName}`,
      creationTransactionHash,
    };
    validateV2Payload(payload, spec.key);

    prepared.push({
      spec,
      address,
      isPlaceholder: !hasDeployedContracts,
      buildInfoFile,
      solcLongVersion: buildInfo.solcLongVersion,
      sourceCount: Object.keys(buildInfo.input.sources).length,
      optimizer: buildInfo.input.settings?.optimizer,
      evmVersion: buildInfo.input.settings?.evmVersion,
      hasMetadata: Boolean(outputContract.metadata),
      payloadBytes: Buffer.byteLength(JSON.stringify(payload), 'utf8'),
      payload,
    });
  }

  if (dryRun) {
    console.log(
      `[sourcify] DRY-RUN (API v2) for ${deploymentPath} (chainId=${chainId}, endpoint=${SOURCIFY_V2_VERIFY_BASE}/{chainId}/{address})`,
    );
    if (!hasDeployedContracts) {
      console.log(
        '[sourcify] Deployment status is pending_deploy; using placeholder addresses & creationTransactionHash slots.',
      );
    }
    for (const item of prepared) {
      console.log(
        `  - ${item.spec.key.padEnd(24)} addr=${item.address}${item.isPlaceholder ? ' (placeholder)' : ''} ` +
          `id=${item.payload.contractIdentifier} solc=${item.solcLongVersion} ` +
          `stdJsonInput=object(${item.sourceCount} sources) txHash=${item.payload.creationTransactionHash.slice(0, 10)}... ` +
          `buildInfo=${item.buildInfoFile} metadata=${item.hasMetadata} ` +
          `evm=${item.evmVersion} opt=${item.optimizer?.enabled}/${item.optimizer?.runs} ` +
          `payload=${(item.payloadBytes / 1024).toFixed(1)}KB`,
      );
    }
    console.log(
      `[sourcify] DRY-RUN PASS: ${prepared.length}/${targets.length} Sourcify v2 payloads constructed & validated cleanly.`,
    );
    return;
  }

  console.log(
    `[sourcify] Submitting ${prepared.length} contracts on chain ${chainId} to Sourcify API v2 (${SOURCIFY_V2_VERIFY_BASE}/${chainId}/{address})...`,
  );
  for (const item of prepared) {
    console.log(
      `[sourcify] Verifying ${item.spec.key} at ${item.address} (${item.payload.contractIdentifier}, ${item.solcLongVersion})...`,
    );
    await submitAndWaitV2(chainId, item.address, item.payload, item.spec.key);
  }

  console.log('[sourcify] Confirming canonical match status via GET /server/v2/contract/{chainId}/{address}...');
  const sourcifyRecord = {};
  let nonExactCount = 0;
  const checkedAt = new Date().toISOString();

  for (const item of prepared) {
    const statusInfo = await fetchContractV2(chainId, item.address);
    const match = statusInfo.match ?? 'unverified';
    const repoUrl = buildRepoUrl(chainId, item.address, statusInfo.match);
    sourcifyRecord[item.spec.key] = {
      address: item.address,
      match,
      runtimeMatch: statusInfo.runtimeMatch,
      creationMatch: statusInfo.creationMatch,
      repoUrl,
      solcLongVersion: item.solcLongVersion,
      checkedAt,
    };
    console.log(
      `[sourcify]   ${item.spec.key.padEnd(24)} match=${match} runtime=${statusInfo.runtimeMatch ?? 'n/a'} url=${repoUrl ?? 'n/a'}`,
    );
    if (match !== 'exact_match') {
      nonExactCount += 1;
    }
  }

  deployment.sourcify = sourcifyRecord;
  writeJsonAtomic(deploymentPath, deployment);
  console.log(`[sourcify] Updated ${deploymentPath}`);

  if (nonExactCount > 0) {
    throw new Error(`${nonExactCount} contract(s) did not achieve Sourcify v2 "exact_match".`);
  }
  console.log(`[sourcify] ALL ${targets.length} CONTRACTS EXACT-MATCH ("exact_match") ON SOURCIFY V2.`);
}

main().catch((err) => {
  console.error('[sourcify] FAILED:', err.message || err);
  process.exitCode = 1;
});
