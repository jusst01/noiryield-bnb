#!/usr/bin/env node
/**
 * Reproducible BSC Mainnet privacy-leakage study for NoirYield.
 *
 * Scans public BSC Mainnet logs for:
 *   1. Venus Protocol vBNB (0xA07c5b74C9B40447a954e1466938b865b6BBea36): Mint & Redeem
 *   2. Binance-Peg ZEC     (0x1ba42e5193dfa8b03d15dd1b86a3113bbbef8eeb): ERC-20 Transfer
 * And compares 90-day historical Venus vBNB APY (DeFiLlama) + live Venus rates vs 0% shielded ZEC.
 *
 * Zero private keys required. Read-only public RPC + public APIs.
 *
 * Usage:
 *   pnpm measure:leakage
 *   pnpm measure:leakage -- --blocks 10000
 *   pnpm measure:leakage -- --replay-from 140982000 --replay-to 140992000 --out /tmp/replay.json
 */
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_OUT = path.join(REPO_ROOT, 'evidence', 'bsc-mainnet-leakage.json');
const DEFAULT_RPC = 'https://bsc-rpc.publicnode.com';
const BSC_TESTNET_RPC = 'https://bsc-testnet-rpc.publicnode.com';

const VENUS_VBNB_MAINNET = '0xA07c5b74C9B40447a954e1466938b865b6BBea36';
const VENUS_VBNB_TESTNET = '0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c';
const BINANCE_PEG_ZEC_MAINNET = '0x1ba42e5193dfa8b03d15dd1b86a3113bbbef8eeb';
const DEFILLAMA_VBNB_CHART = 'https://yields.llama.fi/chart/747b58ab-aefd-42e1-a312-01ad5a0ab7f5';
const VENUS_CORE_POOL_API = 'https://api.venus.io/markets/core-pool?chainId=56&limit=60';

const CHUNK_SIZE = 5000;
const CONCURRENCY = 4;
const ZERO_ADDR = '0x0000000000000000000000000000000000000000';

const requireFromContracts = createRequire(
  path.join(REPO_ROOT, 'packages', 'contracts', 'package.json'),
);
const { ethers } = requireFromContracts('ethers');

const VBNB_IFACE = new ethers.Interface([
  'event Mint(address minter, uint256 mintAmount, uint256 mintTokens)',
  'event Redeem(address redeemer, uint256 redeemAmount, uint256 redeemTokens)',
  'function supplyRatePerBlock() view returns (uint256)',
  'function exchangeRateStored() view returns (uint256)',
]);
const ERC20_IFACE = new ethers.Interface([
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'function decimals() view returns (uint8)',
  'function symbol() view returns (string)',
]);

function parseArgs(argv) {
  let blocks = 10_000;
  let replayFrom = null;
  let replayTo = null;
  let rpcUrl = DEFAULT_RPC;
  let outPath = DEFAULT_OUT;

  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--') continue;
    if (a === '--blocks') {
      blocks = Number.parseInt(argv[++i] ?? '', 10);
    } else if (a.startsWith('--blocks=')) {
      blocks = Number.parseInt(a.slice('--blocks='.length), 10);
    } else if (a === '--replay-from') {
      replayFrom = Number.parseInt(argv[++i] ?? '', 10);
    } else if (a.startsWith('--replay-from=')) {
      replayFrom = Number.parseInt(a.slice('--replay-from='.length), 10);
    } else if (a === '--replay-to') {
      replayTo = Number.parseInt(argv[++i] ?? '', 10);
    } else if (a.startsWith('--replay-to=')) {
      replayTo = Number.parseInt(a.slice('--replay-to='.length), 10);
    } else if (a === '--rpc') {
      rpcUrl = argv[++i] ?? DEFAULT_RPC;
    } else if (a.startsWith('--rpc=')) {
      rpcUrl = a.slice('--rpc='.length);
    } else if (a === '--out') {
      outPath = path.resolve(process.cwd(), argv[++i] ?? DEFAULT_OUT);
    } else if (a.startsWith('--out=')) {
      outPath = path.resolve(process.cwd(), a.slice('--out='.length));
    } else if (a === '--help' || a === '-h') {
      console.log(
        'Usage: node scripts/measure-bsc-leakage.mjs [--blocks N] [--replay-from B --replay-to B] [--rpc URL] [--out PATH]',
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  return { blocks, replayFrom, replayTo, rpcUrl, outPath };
}

function truncAddr(addr) {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function pct(num, den) {
  if (den <= 0) return 0;
  return Number(((num / den) * 100).toFixed(2));
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchLogsAdaptive(provider, filter, attempt = 0) {
  try {
    return await provider.getLogs(filter);
  } catch (err) {
    if (filter.fromBlock < filter.toBlock && filter.toBlock - filter.fromBlock > 250) {
      const mid = Math.floor((filter.fromBlock + filter.toBlock) / 2);
      const [left, right] = await Promise.all([
        fetchLogsAdaptive(provider, { ...filter, toBlock: mid }, attempt),
        fetchLogsAdaptive(provider, { ...filter, fromBlock: mid + 1 }, attempt),
      ]);
      return [...left, ...right];
    }
    if (attempt < 4) {
      await sleep(500 * 2 ** attempt);
      return fetchLogsAdaptive(provider, filter, attempt + 1);
    }
    throw new Error(`getLogs failed (${filter.fromBlock}-${filter.toBlock}): ${err?.shortMessage || err?.message}`);
  }
}

async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const i = cursor;
      cursor += 1;
      results[i] = await fn(items[i], i);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

function ratePerBlockToApyPct(ratePerBlock, secondsPerBlock) {
  const blocksPerDay = 86400 / secondsPerBlock;
  const dailyRate = (Number(ratePerBlock) / 1e18) * blocksPerDay;
  if (!Number.isFinite(dailyRate) || dailyRate <= 0) return 0;
  return Number((((1 + dailyRate) ** 365 - 1) * 100).toFixed(4));
}

async function fetchJsonSafe(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(12_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return res.json();
}

async function main() {
  const { blocks, replayFrom, replayTo, rpcUrl, outPath } = parseArgs(process.argv.slice(2));
  const provider = new ethers.JsonRpcProvider(rpcUrl, 56, { staticNetwork: true });
  const testnetProvider = new ethers.JsonRpcProvider(BSC_TESTNET_RPC, 97, { staticNetwork: true });

  try {
    const latestBlock = await provider.getBlockNumber();
    const toBlock = Number.isInteger(replayTo) && replayTo > 0 ? replayTo : latestBlock;
    const fromBlock =
      Number.isInteger(replayFrom) && replayFrom >= 0
        ? replayFrom
        : Math.max(0, toBlock - blocks + 1);
    if (fromBlock > toBlock) {
      throw new Error(`Invalid block range: fromBlock=${fromBlock} > toBlock=${toBlock}`);
    }

    const [bFrom, bTo] = await Promise.all([
      provider.getBlock(fromBlock),
      provider.getBlock(toBlock),
    ]);
    const windowSeconds = Math.max(1, Number(bTo.timestamp - bFrom.timestamp));
    const windowHours = Number((windowSeconds / 3600).toFixed(2));
    const secondsPerBlock = windowSeconds / Math.max(1, toBlock - fromBlock);

    console.log(
      `[measure:leakage] Scanning BSC Mainnet blocks ${fromBlock}..${toBlock} (${(toBlock - fromBlock + 1).toLocaleString('en-US')} blocks, ~${windowHours}h, ${secondsPerBlock.toFixed(4)}s/block)`,
    );

    const vbnb = new ethers.Contract(VENUS_VBNB_MAINNET, VBNB_IFACE, provider);
    const zec = new ethers.Contract(BINANCE_PEG_ZEC_MAINNET, ERC20_IFACE, provider);
    const vbnbTestnet = new ethers.Contract(VENUS_VBNB_TESTNET, VBNB_IFACE, testnetProvider);

    const [mainnetSr, mainnetEr, zecDecimals, zecSymbol, testnetSr] = await Promise.all([
      vbnb.supplyRatePerBlock(),
      vbnb.exchangeRateStored(),
      zec.decimals(),
      zec.symbol(),
      vbnbTestnet.supplyRatePerBlock().catch(() => null),
    ]);

    const ranges = [];
    for (let start = fromBlock; start <= toBlock; start += CHUNK_SIZE) {
      ranges.push({ fromBlock: start, toBlock: Math.min(start + CHUNK_SIZE - 1, toBlock) });
    }
    const mintTopic = VBNB_IFACE.getEvent('Mint').topicHash;
    const redeemTopic = VBNB_IFACE.getEvent('Redeem').topicHash;
    const transferTopic = ERC20_IFACE.getEvent('Transfer').topicHash;

    console.log(`[measure:leakage] Fetching ${ranges.length} chunks (concurrency=${CONCURRENCY})...`);

    const chunkResults = await mapWithConcurrency(ranges, CONCURRENCY, async (r, idx) => {
      const [mLogs, rLogs, zLogs] = await Promise.all([
        fetchLogsAdaptive(provider, { address: VENUS_VBNB_MAINNET, topics: [mintTopic], ...r }),
        fetchLogsAdaptive(provider, { address: VENUS_VBNB_MAINNET, topics: [redeemTopic], ...r }),
        fetchLogsAdaptive(provider, { address: BINANCE_PEG_ZEC_MAINNET, topics: [transferTopic], ...r }),
      ]);
      if ((idx + 1) % 10 === 0 || idx === ranges.length - 1) {
        console.log(`[measure:leakage]   chunk ${idx + 1}/${ranges.length} complete`);
      }
      return { mLogs, rLogs, zLogs };
    });

    // Aggregate Venus vBNB Mint/Redeem
    const minterCounts = new Map();
    const redeemerCounts = new Map();
    const venusAddrs = new Set();
    let mintCount = 0;
    let redeemCount = 0;
    let totalMintedWei = 0n;
    let totalRedeemedWei = 0n;
    const sampleMintTxs = [];
    const sampleRedeemTxs = [];

    for (const chunk of chunkResults) {
      for (const log of chunk.mLogs) {
        const parsed = VBNB_IFACE.parseLog(log);
        const minter = String(parsed.args.minter).toLowerCase();
        const amt = BigInt(parsed.args.mintAmount);
        mintCount += 1;
        totalMintedWei += amt;
        minterCounts.set(minter, (minterCounts.get(minter) ?? 0) + 1);
        venusAddrs.add(minter);
        if (sampleMintTxs.length < 3 && !sampleMintTxs.some((x) => x.txHash === log.transactionHash)) {
          sampleMintTxs.push({
            txHash: log.transactionHash,
            blockNumber: log.blockNumber,
            minter: truncAddr(parsed.args.minter),
            amountBnb: Number(ethers.formatEther(amt)).toFixed(6),
            explorerUrl: `https://bscscan.com/tx/${log.transactionHash}`,
          });
        }
      }
      for (const log of chunk.rLogs) {
        const parsed = VBNB_IFACE.parseLog(log);
        const redeemer = String(parsed.args.redeemer).toLowerCase();
        const amt = BigInt(parsed.args.redeemAmount);
        redeemCount += 1;
        totalRedeemedWei += amt;
        redeemerCounts.set(redeemer, (redeemerCounts.get(redeemer) ?? 0) + 1);
        venusAddrs.add(redeemer);
        if (sampleRedeemTxs.length < 3 && !sampleRedeemTxs.some((x) => x.txHash === log.transactionHash)) {
          sampleRedeemTxs.push({
            txHash: log.transactionHash,
            blockNumber: log.blockNumber,
            redeemer: truncAddr(parsed.args.redeemer),
            amountBnb: Number(ethers.formatEther(amt)).toFixed(6),
            explorerUrl: `https://bscscan.com/tx/${log.transactionHash}`,
          });
        }
      }
    }

    const sameAddressRoundTrips = [...redeemerCounts.keys()].filter((a) => minterCounts.has(a));
    const repeatMinters = [...minterCounts.values()].filter((c) => c >= 2).length;

    // Aggregate Binance-Peg ZEC Transfers
    const zecDec = Number(zecDecimals);
    const zecUnit = 10n ** BigInt(zecDec);
    const zecAddrs = new Set();
    let transferCount = 0;
    let totalZecRaw = 0n;
    const sampleTransferTxs = [];

    for (const chunk of chunkResults) {
      for (const log of chunk.zLogs) {
        const parsed = ERC20_IFACE.parseLog(log);
        const from = String(parsed.args.from).toLowerCase();
        const to = String(parsed.args.to).toLowerCase();
        const val = BigInt(parsed.args.value);
        transferCount += 1;
        totalZecRaw += val;
        if (from !== ZERO_ADDR) zecAddrs.add(from);
        if (to !== ZERO_ADDR) zecAddrs.add(to);
        if (
          sampleTransferTxs.length < 3 &&
          val > 0n &&
          !sampleTransferTxs.some((x) => x.txHash === log.transactionHash)
        ) {
          sampleTransferTxs.push({
            txHash: log.transactionHash,
            blockNumber: log.blockNumber,
            from: truncAddr(parsed.args.from),
            to: truncAddr(parsed.args.to),
            amountZec: Number(ethers.formatUnits(val, zecDec)).toFixed(4),
            explorerUrl: `https://bscscan.com/tx/${log.transactionHash}`,
          });
        }
      }
    }

    const overlapAddrs = [...zecAddrs].filter((a) => venusAddrs.has(a));

    // 90-day APY comparison (DeFiLlama historical + live Venus API + Testnet)
    let apy90d = null;
    try {
      const llama = await fetchJsonSafe(DEFILLAMA_VBNB_CHART);
      const pts = (llama.data || []).slice(-90);
      const apys = pts.map((d) => Number(d.apy ?? 0));
      const apyBases = pts.map((d) => Number(d.apyBase ?? 0));
      const avg = (arr) => (arr.length ? Number((arr.reduce((s, x) => s + x, 0) / arr.length).toFixed(4)) : 0);
      apy90d = {
        source: 'DeFiLlama yields.llama.fi (venus-core-pool WBNB/vBNB)',
        poolId: '747b58ab-aefd-42e1-a312-01ad5a0ab7f5',
        points: pts.length,
        fromDate: pts[0]?.timestamp?.slice(0, 10) ?? null,
        toDate: pts[pts.length - 1]?.timestamp?.slice(0, 10) ?? null,
        avgApyPct: avg(apys),
        avgBaseApyPct: avg(apyBases),
        minApyPct: apys.length ? Number(Math.min(...apys).toFixed(4)) : 0,
        maxApyPct: apys.length ? Number(Math.max(...apys).toFixed(4)) : 0,
        latestApyPct: apys.length ? Number(apys[apys.length - 1].toFixed(4)) : 0,
        dailySeries: pts.map((d) => ({
          date: String(d.timestamp).slice(0, 10),
          apyPct: Number(Number(d.apy ?? 0).toFixed(4)),
        })),
      };
    } catch (err) {
      console.warn('[measure:leakage] DeFiLlama fetch failed:', err.message);
    }

    let venusApiSnapshot = null;
    try {
      const vjson = await fetchJsonSafe(VENUS_CORE_POOL_API);
      const hit = (vjson.result || []).find(
        (m) => m.symbol === 'vBNB' || String(m.address || '').toLowerCase() === VENUS_VBNB_MAINNET.toLowerCase(),
      );
      if (hit) {
        venusApiSnapshot = {
          supplyApyPct: Number(Number(hit.supplyApy ?? 0).toFixed(4)),
          liquidityUsd: hit.liquidityCents ? Math.round(Number(hit.liquidityCents) / 100) : null,
          exchangeRateMantissa: hit.exchangeRateMantissa ?? null,
        };
      }
    } catch (err) {
      console.warn('[measure:leakage] Venus API fetch failed:', err.message);
    }

    const totalZecFloat = Number(totalZecRaw / zecUnit) + Number(totalZecRaw % zecUnit) / Number(zecUnit);
    const snapshot = {
      schemaVersion: 1,
      measuredAt: new Date().toISOString(),
      chainId: 56,
      rpcUrl,
      fromBlock,
      toBlock,
      blockCount: toBlock - fromBlock + 1,
      fromTimestamp: new Date(Number(bFrom.timestamp) * 1000).toISOString(),
      toTimestamp: new Date(Number(bTo.timestamp) * 1000).toISOString(),
      windowHours,
      secondsPerBlock: Number(secondsPerBlock.toFixed(4)),
      replayCommand: `pnpm measure:leakage -- --replay-from ${fromBlock} --replay-to ${toBlock}`,
      venusVbnb: {
        contract: VENUS_VBNB_MAINNET,
        mintCount,
        redeemCount,
        totalMintedBnb: Number(ethers.formatEther(totalMintedWei)).toFixed(4),
        totalRedeemedBnb: Number(ethers.formatEther(totalRedeemedWei)).toFixed(4),
        uniqueMinters: minterCounts.size,
        uniqueRedeemers: redeemerCounts.size,
        uniqueParticipants: venusAddrs.size,
        sameAddressRoundTripCount: sameAddressRoundTrips.length,
        sameAddressRoundTripPct: pct(sameAddressRoundTrips.length, redeemerCounts.size),
        repeatMinterCount: repeatMinters,
        repeatMinterPct: pct(repeatMinters, minterCounts.size),
        publicEoaVisibilityPct: 100,
        liveSupplyRatePerBlock: mainnetSr.toString(),
        liveExchangeRateStored: mainnetEr.toString(),
        liveSupplyApyPct: ratePerBlockToApyPct(mainnetSr, secondsPerBlock),
        sampleMintTxs,
        sampleRedeemTxs,
      },
      binancePegZec: {
        contract: BINANCE_PEG_ZEC_MAINNET,
        symbol: zecSymbol,
        decimals: zecDec,
        transferCount,
        totalVolumeZec: Number(totalZecFloat.toFixed(4)),
        uniqueAddresses: zecAddrs.size,
        overlapWithVenusAddressCount: overlapAddrs.length,
        overlapWithVenusAddressesTruncated: overlapAddrs.slice(0, 10).map(truncAddr),
        sampleTransferTxs,
      },
      yieldComparison: {
        idleShieldedZecApyPct: 0,
        mainnetVenus90d: apy90d,
        mainnetVenusApi: venusApiSnapshot,
        testnetVenusVbnb: {
          contract: VENUS_VBNB_TESTNET,
          supplyRatePerBlock: testnetSr !== null ? testnetSr.toString() : null,
          supplyApyPct: testnetSr !== null ? ratePerBlockToApyPct(testnetSr, 3) : null,
          note: 'BSC Testnet (~3s block time) vs BSC Mainnet (~0.45s block time after Lorentz/Maxwell upgrades).',
        },
      },
    };

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const tmp = `${outPath}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, outPath);

    console.log(`[measure:leakage] Saved snapshot to ${outPath}`);
    console.log(
      `[measure:leakage] Venus vBNB: ${mintCount} Mint / ${redeemCount} Redeem | ${sameAddressRoundTrips.length}/${redeemerCounts.size} (${snapshot.venusVbnb.sameAddressRoundTripPct}%) same-address round-trips | ${repeatMinters}/${minterCounts.size} (${snapshot.venusVbnb.repeatMinterPct}%) repeat minters`,
    );
    console.log(
      `[measure:leakage] Binance-Peg ZEC: ${transferCount} Transfers (${snapshot.binancePegZec.totalVolumeZec} ZEC, ${zecAddrs.size} addrs) | Venus overlap: ${overlapAddrs.length}`,
    );
    console.log(`[measure:leakage] Replay: ${snapshot.replayCommand}`);
  } finally {
    provider.destroy();
    testnetProvider.destroy();
  }
}

main().catch((err) => {
  console.error('[measure:leakage] FAILED:', err);
  process.exitCode = 1;
});
