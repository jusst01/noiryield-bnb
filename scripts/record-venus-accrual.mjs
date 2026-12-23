#!/usr/bin/env node
/**
 * Daily read-only tracker recording live Venus Protocol vBNB organic yield accrual
 * for NoirYield's active BSC Testnet note (target organic harvest: Jan 12-13, 2027).
 *
 * Zero private keys required. Reads evidence/venus-organic-accrual.json and appends
 * one deduplicated snapshot per UTC calendar day (use --force to refresh today's entry).
 */
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const EVIDENCE_PATH = path.join(REPO_ROOT, 'evidence', 'venus-organic-accrual.json');
const DEFAULT_RPC = 'https://bsc-testnet-rpc.publicnode.com';

const requireFromContracts = createRequire(
  path.join(REPO_ROOT, 'packages', 'contracts', 'package.json'),
);
const { ethers } = requireFromContracts('ethers');

const VBNB_ABI = [
  'function exchangeRateStored() view returns (uint256)',
  'function supplyRatePerBlock() view returns (uint256)',
];

const VAULT_ABI = [
  'function sharePriceRay() view returns (uint256)',
  'function totalManagedAssets() view returns (uint256)',
  'function totalShares() view returns (uint256)',
  'function previewRedeem(uint256 shares) view returns (uint256)',
  'function leafExists(uint256 leaf) view returns (bool)',
  'function nullifierSpent(uint256 nullifierHash) view returns (bool)',
];

function rateToApyPct(supplyRatePerBlock, secPerBlock = 3) {
  const blocksPerDay = 86400 / secPerBlock;
  const daily = (Number(supplyRatePerBlock) / 1e18) * blocksPerDay;
  if (!Number.isFinite(daily) || daily <= 0) return 0;
  return Number((((1 + daily) ** 365 - 1) * 100).toFixed(4));
}

async function main() {
  const force = process.argv.includes('--force');
  if (!fs.existsSync(EVIDENCE_PATH)) {
    throw new Error(`Missing ${EVIDENCE_PATH}. Run demo:testnet first to create the active organic note.`);
  }

  const data = JSON.parse(fs.readFileSync(EVIDENCE_PATH, 'utf8'));
  const rpcUrl = process.env.BSC_TESTNET_RPC_URL || DEFAULT_RPC;
  const provider = new ethers.JsonRpcProvider(rpcUrl, 97, { staticNetwork: true });

  try {
    const vbnb = new ethers.Contract(data.venusVbnb, VBNB_ABI, provider);
    const vault = new ethers.Contract(data.vaultAddress, VAULT_ABI, provider);
    const noteShares = BigInt(data.note.shares);
    const noteLeaf = BigInt(data.note.leaf);
    const noteNullifier = BigInt(data.note.nullifierHash);
    const depositAssets = BigInt(data.note.depositAssetsWei);

    const [
      block,
      exchangeRate,
      supplyRate,
      sharePriceRay,
      totalManagedAssets,
      totalShares,
      redeemableWei,
      leafOk,
      spent,
    ] = await Promise.all([
      provider.getBlock('latest'),
      vbnb.exchangeRateStored(),
      vbnb.supplyRatePerBlock(),
      vault.sharePriceRay(),
      vault.totalManagedAssets(),
      vault.totalShares(),
      vault.previewRedeem(noteShares),
      vault.leafExists(noteLeaf),
      vault.nullifierSpent(noteNullifier),
    ]);

    const nowIso = new Date().toISOString();
    const utcDay = nowIso.slice(0, 10);
    const baseline = data.snapshots?.[0];
    const baselineRate = baseline ? BigInt(baseline.exchangeRateStored) : exchangeRate;
    const accruedWei = redeemableWei > depositAssets ? redeemableWei - depositAssets : 0n;
    const exchangeRateDelta = exchangeRate > baselineRate ? exchangeRate - baselineRate : 0n;

    const entry = {
      dateUtc: utcDay,
      recordedAt: nowIso,
      blockNumber: Number(block.number),
      blockTimestamp: new Date(Number(block.timestamp) * 1000).toISOString(),
      exchangeRateStored: exchangeRate.toString(),
      exchangeRateDelta: exchangeRateDelta.toString(),
      supplyRatePerBlock: supplyRate.toString(),
      supplyApyPct: rateToApyPct(supplyRate, 3),
      sharePriceRay: sharePriceRay.toString(),
      totalManagedAssetsWei: totalManagedAssets.toString(),
      totalShares: totalShares.toString(),
      noteRedeemableWei: redeemableWei.toString(),
      accruedWei: accruedWei.toString(),
      leafExists: Boolean(leafOk),
      nullifierSpent: Boolean(spent),
    };

    if (!Array.isArray(data.snapshots)) data.snapshots = [];
    const existingIdx = data.snapshots.findIndex((s) => s.dateUtc === utcDay);
    if (existingIdx >= 0) {
      if (!force) {
        console.log(`[record:accrual] Snapshot for ${utcDay} already recorded (use --force to refresh).`);
        return;
      }
      data.snapshots[existingIdx] = entry;
    } else {
      data.snapshots.push(entry);
    }

    data.updatedAt = nowIso;
    data.active = Boolean(leafOk && !spent);

    const tmp = `${EVIDENCE_PATH}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, EVIDENCE_PATH);

    console.log(
      `[record:accrual] Saved ${utcDay} block=${entry.blockNumber} exRate=${entry.exchangeRateStored} apy=${entry.supplyApyPct}% accrued=${entry.accruedWei}wei active=${data.active}`,
    );
  } finally {
    provider.destroy();
  }
}

main().catch((err) => {
  console.error('[record:accrual] FAILED:', err);
  process.exitCode = 1;
});
