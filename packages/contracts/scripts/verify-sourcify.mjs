#!/usr/bin/env node
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONTRACTS_ROOT = path.resolve(__dirname, '..');
const ARTIFACTS_DIR = path.join(CONTRACTS_ROOT, 'artifacts');
const DEFAULT_DEPLOYMENT_PATH = path.join(CONTRACTS_ROOT, 'deployments', 'bscTestnet.json');

const SOURCIFY_VERIFY_URL = 'https://sourcify.dev/server/verify/solc-json';
const SOURCIFY_CHECK_URL = 'https://sourcify.dev/server/check-all-by-addresses';
const SOURCIFY_REPO_BASE = 'https://repo.sourcify.dev/contracts';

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

function loadBuildInfoForContract(sourceName, contractName, buildInfoCache) {
  const dbgPath = path.join(ARTIFACTS_DIR, sourceName, `${contractName}.dbg.json`);
  if (!fs.existsSync(dbgPath)) {
    throw new Error(`Missing Hardhat debug artifact for ${sourceName}:${contractName} at ${dbgPath}. Run compile first.`);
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
  if (!buildInfo.input || !buildInfo.input.sources) {
    throw new Error(`Invalid build-info ${buildInfoPath}: missing standard-json input.sources`);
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

function buildRepoUrl(chainId, address, status) {
  if (status === 'perfect') {
    return `${SOURCIFY_REPO_BASE}/full_match/${chainId}/${address}/`;
  }
  if (status === 'partial') {
    return `${SOURCIFY_REPO_BASE}/partial_match/${chainId}/${address}/`;
  }
  return null;
}

async function submitToSourcify(payload) {
  const response = await fetch(SOURCIFY_VERIFY_URL, {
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

  if (!response.ok) {
    throw new Error(`Sourcify HTTP ${response.status} for ${payload.contractName} (${payload.address}): ${text}`);
  }
  return json;
}

async function checkAllByAddresses(addresses, chainId) {
  const url = `${SOURCIFY_CHECK_URL}?addresses=${encodeURIComponent(addresses.join(','))}&chainIds=${encodeURIComponent(String(chainId))}`;
  const response = await fetch(url);
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Sourcify check-all HTTP ${response.status}: ${text}`);
  }
  return JSON.parse(text);
}

async function main() {
  const { dryRun, deploymentPath } = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(deploymentPath)) {
    throw new Error(`Deployment file not found: ${deploymentPath}`);
  }

  const deployment = readJson(deploymentPath);
  const chainId = Number(deployment.chainId);
  const hasDeployedContracts = deployment.status === 'deployed' && deployment.contracts !== null;

  if (!dryRun && !hasDeployedContracts) {
    throw new Error(
      `Deployment file ${deploymentPath} is not deployed (status=${deployment.status}). Deploy first or pass --dry-run.`,
    );
  }

  if (!dryRun && chainId !== 97) {
    throw new Error(
      `Sourcify verification targets BSC Testnet (chainId=97), got chainId=${chainId}. Use --dry-run for local payload checks.`,
    );
  }

  const buildInfoCache = new Map();
  const prepared = [];

  for (const spec of TARGET_CONTRACTS) {
    const deployedEntry = hasDeployedContracts ? deployment.contracts[spec.key] : null;
    if (hasDeployedContracts && !deployedEntry?.address) {
      throw new Error(`Missing deployed address for ${spec.key} in ${deploymentPath}`);
    }

    const address = deployedEntry?.address ?? spec.placeholderAddress;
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

    // Preserve exact unmodified standard-json-input from Hardhat build-info so CBOR metadata hash matches Sourcify full_match.
    const standardJsonInput = JSON.stringify(buildInfo.input);
    const payload = {
      address,
      chain: String(chainId),
      files: {
        'solc-input.json': standardJsonInput,
      },
      compilerVersion: buildInfo.solcLongVersion,
      contractName: spec.contractName,
    };

    prepared.push({
      spec,
      address,
      isPlaceholder: !hasDeployedContracts,
      buildInfoFile,
      solcVersion: buildInfo.solcVersion,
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
    console.log(`[sourcify] DRY-RUN for ${deploymentPath} (chainId=${chainId}, endpoint=${SOURCIFY_VERIFY_URL})`);
    if (!hasDeployedContracts) {
      console.log('[sourcify] Deployment status is pending_deploy; using placeholder addresses for payload verification.');
    }
    for (const item of prepared) {
      console.log(
        `  - ${item.spec.key.padEnd(24)} addr=${item.address}${item.isPlaceholder ? ' (placeholder)' : ''} ` +
          `solc=${item.solcLongVersion} buildInfo=${item.buildInfoFile} ` +
          `sources=${item.sourceCount} metadata=${item.hasMetadata} ` +
          `evm=${item.evmVersion} opt=${item.optimizer?.enabled}/${item.optimizer?.runs} ` +
          `payload=${(item.payloadBytes / 1024).toFixed(1)}KB`,
      );
    }
    console.log(`[sourcify] DRY-RUN PASS: ${prepared.length}/6 standard-json-input payloads constructed cleanly.`);
    return;
  }

  console.log(`[sourcify] Submitting ${prepared.length} contracts on chain ${chainId} to ${SOURCIFY_VERIFY_URL}...`);
  for (const item of prepared) {
    console.log(`[sourcify] Verifying ${item.spec.key} at ${item.address} (${item.solcLongVersion}, ${item.buildInfoFile})...`);
    const res = await submitToSourcify(item.payload);
    const resultStatus = res?.result?.[0]?.status ?? res?.status ?? 'submitted';
    console.log(`[sourcify]   -> ${item.spec.key}: ${resultStatus}`);
  }

  const addresses = prepared.map((item) => item.address);
  console.log('[sourcify] Querying check-all-by-addresses...');
  const checkResults = await checkAllByAddresses(addresses, chainId);

  const statusByAddress = new Map();
  for (const entry of checkResults) {
    const chainMatch = Array.isArray(entry.chainIds)
      ? entry.chainIds.find((c) => String(c.chainId) === String(chainId))
      : null;
    statusByAddress.set(entry.address.toLowerCase(), chainMatch?.status ?? 'false');
  }

  const sourcifyRecord = {};
  let nonExactCount = 0;
  const checkedAt = new Date().toISOString();

  for (const item of prepared) {
    const status = statusByAddress.get(item.address.toLowerCase()) ?? 'false';
    const repoUrl = buildRepoUrl(chainId, item.address, status);
    sourcifyRecord[item.spec.key] = {
      address: item.address,
      status,
      repoUrl,
      solcLongVersion: item.solcLongVersion,
      checkedAt,
    };
    console.log(`[sourcify]   ${item.spec.key.padEnd(24)} status=${status} url=${repoUrl ?? 'n/a'}`);
    if (status !== 'perfect') {
      nonExactCount += 1;
    }
  }

  deployment.sourcify = sourcifyRecord;
  writeJsonAtomic(deploymentPath, deployment);
  console.log(`[sourcify] Updated ${deploymentPath}`);

  if (nonExactCount > 0) {
    throw new Error(`${nonExactCount} contract(s) did not achieve Sourcify exact ("perfect") match.`);
  }
  console.log('[sourcify] ALL 6 CONTRACTS EXACT-MATCH ("perfect") ON SOURCIFY.');
}

main().catch((err) => {
  console.error('[sourcify] FAILED:', err.message || err);
  process.exitCode = 1;
});
