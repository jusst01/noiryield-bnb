#!/usr/bin/env node
/**
 * Reproducible BSC Mainnet privacy-leakage & multi-pool yield benchmark for NoirYield.
 *
 * Scans public BSC Mainnet logs for:
 *   1. Venus Protocol vBNB  (0xA07c5b74C9B40447a954e1466938b865b6BBea36): Mint & Redeem
 *   2. Venus Protocol vUSDT (0xfD5840Cd36d94D7229439859C0112a4185BC0255): Mint & Redeem
 *   3. Venus Protocol vUSDC (0xecA88125a5ADbe82614ffC12D0DB554E2e2867C8): Mint & Redeem
 *   4. Binance-Peg ZEC      (0x1ba42e5193dfa8b03d15dd1b86a3113bbbef8eeb): ERC-20 Transfer
 *
 * Compares 90-day historical APYs across 4 BSC Mainnet pools (DeFiLlama):
 *   Venus vBNB, Lista slisBNB, Venus vUSDT, Venus vUSDC vs 0% idle shielded ZEC,
 *   including exact relayer-fee breakeven days at 50 bps (0.50%).
 *
 * Zero private keys required. Read-only public RPC + public APIs.
 *
 * Usage:
 *   pnpm measure:leakage
 *   pnpm measure:leakage -- --accumulate
 *   pnpm measure:leakage -- --blocks 10000
 *   pnpm measure:leakage -- --replay-from 140982169 --replay-to 140992168 --out /tmp/replay.json
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const DEFAULT_OUT = path.join(REPO_ROOT, 'evidence', 'bsc-mainnet-leakage.json');
const DEFAULT_STATE = path.join(os.homedir(), '.noiryield-leakage-state.json');
const DEFAULT_RPC = 'https://bsc-rpc.publicnode.com';
const BSC_TESTNET_RPC = 'https://bsc-testnet-rpc.publicnode.com';

const VENUS_VBNB_MAINNET = '0xA07c5b74C9B40447a954e1466938b865b6BBea36';
const VENUS_VUSDT_MAINNET = '0xfD5840Cd36d94D7229439859C0112a4185BC0255';
const VENUS_VUSDC_MAINNET = '0xecA88125a5ADbe82614ffC12D0DB554E2e2867C8';
const VENUS_VBNB_TESTNET = '0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c';
const BINANCE_PEG_ZEC_MAINNET = '0x1ba42e5193dfa8b03d15dd1b86a3113bbbef8eeb';
const VENUS_CORE_POOL_API = 'https://api.venus.io/markets/core-pool?chainId=56&limit=60';

const DEFILLAMA_BENCHMARKS = [
  {
    key: 'vBNB',
    label: 'Venus vBNB',
    protocol: 'venus-core-pool',
    symbol: 'WBNB',
    poolId: '747b58ab-aefd-42e1-a312-01ad5a0ab7f5',
    adapterStatus: 'Live on Chain 97 (V3.2)',
  },
  {
    key: 'slisBNB',
    label: 'Lista slisBNB',
    protocol: 'lista-liquid-staking',
    symbol: 'SLISBNB',
    poolId: '50bb5f69-85ea-4f70-81da-3661a1633fc4',
    adapterStatus: 'Mainnet benchmark (LST)',
  },
  {
    key: 'vUSDT',
    label: 'Venus vUSDT',
    protocol: 'venus-core-pool',
    symbol: 'USDT',
    poolId: '9f3a6015-5045-4471-ba65-ad3dc7c38269',
    adapterStatus: '1Click ZEC→USDT ready',
  },
  {
    key: 'vUSDC',
    label: 'Venus vUSDC',
    protocol: 'venus-core-pool',
    symbol: 'USDC',
    poolId: '89eba1e5-1b1b-47b6-958b-38138a04c244',
    adapterStatus: '1Click ZEC→USDC ready',
  },
];

const VENUS_MARKETS = [
  { key: 'vBNB', address: VENUS_VBNB_MAINNET, decimals: 18, unit: 'BNB' },
  { key: 'vUSDT', address: VENUS_VUSDT_MAINNET, decimals: 18, unit: 'USDT' },
  { key: 'vUSDC', address: VENUS_VUSDC_MAINNET, decimals: 18, unit: 'USDC' },
];

const CHUNK_SIZE = 5000;
const CONCURRENCY = 4;
const ZERO_ADDR = '0x0000000000000000000000000000000000000000';
const MAX_STATE_ADDRS = 50_000;

const requireFromContracts = createRequire(
  path.join(REPO_ROOT, 'packages', 'contracts', 'package.json'),
);
const { ethers } = requireFromContracts('ethers');

const VTOKEN_IFACE = new ethers.Interface([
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
  let statePath = DEFAULT_STATE;
  let accumulate = false;

  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--') continue;
    if (a === '--accumulate') {
      accumulate = true;
    } else if (a === '--blocks') {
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
    } else if (a === '--state') {
      statePath = path.resolve(process.cwd(), argv[++i] ?? DEFAULT_STATE);
    } else if (a === '--help' || a === '-h') {
      console.log(
        'Usage: node scripts/measure-bsc-leakage.mjs [--accumulate] [--blocks N] [--replay-from B --replay-to B] [--rpc URL] [--out PATH]',
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  return { blocks, replayFrom, replayTo, rpcUrl, outPath, statePath, accumulate };
}

function truncAddr(addr) {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function pct(num, den) {
  if (den <= 0) return 0;
  return Number(((num / den) * 100).toFixed(2));
}

function breakevenDays(apyPct, feeBps = 50) {
  if (!Number.isFinite(apyPct) || apyPct <= 0) return null;
  const feePct = feeBps / 100;
  return Math.ceil((feePct / apyPct) * 365);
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

function loadState(statePath) {
  if (!fs.existsSync(statePath)) {
    return {
      schemaVersion: 1,
      windows: [], // [{fromBlock, toBlock, hours, zecTransfers, zecVol, venusMints, venusRedeems, usdtMinted, usdcMinted, bnbMinted}]
      venusMinters: [],
      venusRedeemers: [],
      zecAddrs: [],
    };
  }
  try {
    return JSON.parse(fs.readFileSync(statePath, 'utf8'));
  } catch {
    return { schemaVersion: 1, windows: [], venusMinters: [], venusRedeemers: [], zecAddrs: [] };
  }
}

function mergeCumulative(state, windowEntry, venusMinterSet, venusRedeemerSet, zecAddrSet) {
  const duplicate = state.windows.some(
    (w) => w.fromBlock === windowEntry.fromBlock && w.toBlock === windowEntry.toBlock,
  );
  if (!duplicate) {
    state.windows.push(windowEntry);
  }
  const minterSet = new Set(state.venusMinters);
  const redeemerSet = new Set(state.venusRedeemers);
  const zecSet = new Set(state.zecAddrs);
  for (const a of venusMinterSet) if (minterSet.size < MAX_STATE_ADDRS) minterSet.add(a);
  for (const a of venusRedeemerSet) if (redeemerSet.size < MAX_STATE_ADDRS) redeemerSet.add(a);
  for (const a of zecAddrSet) if (zecSet.size < MAX_STATE_ADDRS) zecSet.add(a);

  state.venusMinters = [...minterSet];
  state.venusRedeemers = [...redeemerSet];
  state.zecAddrs = [...zecSet];

  const allVenus = new Set([...minterSet, ...redeemerSet]);
  const roundTrips = [...redeemerSet].filter((a) => minterSet.has(a));
  const overlap = [...zecSet].filter((a) => allVenus.has(a));

  const totalBlocks = state.windows.reduce((s, w) => s + (w.toBlock - w.fromBlock + 1), 0);
  const totalHours = Number(state.windows.reduce((s, w) => s + w.hours, 0).toFixed(2));
  const totalZecTransfers = state.windows.reduce((s, w) => s + w.zecTransfers, 0);
  const totalZecVolume = Number(state.windows.reduce((s, w) => s + w.zecVol, 0).toFixed(4));
  const totalVenusMints = state.windows.reduce((s, w) => s + w.venusMints, 0);
  const totalVenusRedeems = state.windows.reduce((s, w) => s + w.venusRedeems, 0);

  return {
    windowsScanned: state.windows.length,
    firstBlock: Math.min(...state.windows.map((w) => w.fromBlock)),
    lastBlock: Math.max(...state.windows.map((w) => w.toBlock)),
    totalBlocksScanned: totalBlocks,
    totalHoursCovered: totalHours,
    totalVenusMints,
    totalVenusRedeems,
    uniqueVenusMinters: minterSet.size,
    uniqueVenusRedeemers: redeemerSet.size,
    uniqueVenusParticipants: allVenus.size,
    sameAddressRoundTripCount: roundTrips.length,
    sameAddressRoundTripPct: pct(roundTrips.length, redeemerSet.size),
    totalZecTransfers,
    totalZecVolume,
    uniqueZecAddresses: zecSet.size,
    overlapWithZecAddressCount: overlap.length,
    overlapWithZecAddressesTruncated: overlap.slice(0, 10).map(truncAddr),
    updatedAt: new Date().toISOString(),
  };
}

async function main() {
  const { blocks, replayFrom, replayTo, rpcUrl, outPath, statePath, accumulate } = parseArgs(
    process.argv.slice(2),
  );
  const isReplay = Number.isInteger(replayFrom) && Number.isInteger(replayTo);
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

    const vbnb = new ethers.Contract(VENUS_VBNB_MAINNET, VTOKEN_IFACE, provider);
    const zec = new ethers.Contract(BINANCE_PEG_ZEC_MAINNET, ERC20_IFACE, provider);
    const vbnbTestnet = new ethers.Contract(VENUS_VBNB_TESTNET, VTOKEN_IFACE, testnetProvider);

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
    const mintTopic = VTOKEN_IFACE.getEvent('Mint').topicHash;
    const redeemTopic = VTOKEN_IFACE.getEvent('Redeem').topicHash;
    const transferTopic = ERC20_IFACE.getEvent('Transfer').topicHash;

    console.log(
      `[measure:leakage] Fetching ${ranges.length} chunks across vBNB+vUSDT+vUSDC+ZEC (concurrency=${CONCURRENCY})...`,
    );

    const chunkResults = await mapWithConcurrency(ranges, CONCURRENCY, async (r, idx) => {
      const marketLogs = await Promise.all(
        VENUS_MARKETS.map(async (m) => {
          const [mLogs, rLogs] = await Promise.all([
            fetchLogsAdaptive(provider, { address: m.address, topics: [mintTopic], ...r }),
            fetchLogsAdaptive(provider, { address: m.address, topics: [redeemTopic], ...r }),
          ]);
          return { key: m.key, mLogs, rLogs };
        }),
      );
      const zLogs = await fetchLogsAdaptive(provider, {
        address: BINANCE_PEG_ZEC_MAINNET,
        topics: [transferTopic],
        ...r,
      });
      if ((idx + 1) % 10 === 0 || idx === ranges.length - 1) {
        console.log(`[measure:leakage]   chunk ${idx + 1}/${ranges.length} complete`);
      }
      return { marketLogs, zLogs };
    });

    // Per-market & combined Venus aggregation
    const perMarket = {};
    for (const m of VENUS_MARKETS) {
      perMarket[m.key] = {
        contract: m.address,
        unit: m.unit,
        decimals: m.decimals,
        mintCount: 0,
        redeemCount: 0,
        totalMintedWei: 0n,
        totalRedeemedWei: 0n,
        minterCounts: new Map(),
        redeemerCounts: new Map(),
        addrs: new Set(),
        sampleMintTxs: [],
        sampleRedeemTxs: [],
      };
    }

    const combinedMinterCounts = new Map();
    const combinedRedeemerCounts = new Map();
    const combinedVenusAddrs = new Set();

    for (const chunk of chunkResults) {
      for (const ml of chunk.marketLogs) {
        const st = perMarket[ml.key];
        for (const log of ml.mLogs) {
          const parsed = VTOKEN_IFACE.parseLog(log);
          const minter = String(parsed.args.minter).toLowerCase();
          const amt = BigInt(parsed.args.mintAmount);
          st.mintCount += 1;
          st.totalMintedWei += amt;
          st.minterCounts.set(minter, (st.minterCounts.get(minter) ?? 0) + 1);
          st.addrs.add(minter);
          combinedMinterCounts.set(minter, (combinedMinterCounts.get(minter) ?? 0) + 1);
          combinedVenusAddrs.add(minter);
          if (st.sampleMintTxs.length < 3 && !st.sampleMintTxs.some((x) => x.txHash === log.transactionHash)) {
            st.sampleMintTxs.push({
              txHash: log.transactionHash,
              blockNumber: log.blockNumber,
              minter: truncAddr(parsed.args.minter),
              amount: Number(ethers.formatUnits(amt, st.decimals)).toFixed(st.unit === 'BNB' ? 6 : 2),
              unit: st.unit,
              explorerUrl: `https://bscscan.com/tx/${log.transactionHash}`,
            });
          }
        }
        for (const log of ml.rLogs) {
          const parsed = VTOKEN_IFACE.parseLog(log);
          const redeemer = String(parsed.args.redeemer).toLowerCase();
          const amt = BigInt(parsed.args.redeemAmount);
          st.redeemCount += 1;
          st.totalRedeemedWei += amt;
          st.redeemerCounts.set(redeemer, (st.redeemerCounts.get(redeemer) ?? 0) + 1);
          st.addrs.add(redeemer);
          combinedRedeemerCounts.set(redeemer, (combinedRedeemerCounts.get(redeemer) ?? 0) + 1);
          combinedVenusAddrs.add(redeemer);
          if (st.sampleRedeemTxs.length < 3 && !st.sampleRedeemTxs.some((x) => x.txHash === log.transactionHash)) {
            st.sampleRedeemTxs.push({
              txHash: log.transactionHash,
              blockNumber: log.blockNumber,
              redeemer: truncAddr(parsed.args.redeemer),
              amount: Number(ethers.formatUnits(amt, st.decimals)).toFixed(st.unit === 'BNB' ? 6 : 2),
              unit: st.unit,
              explorerUrl: `https://bscscan.com/tx/${log.transactionHash}`,
            });
          }
        }
      }
    }

    const vb = perMarket.vBNB;
    const vbRoundTrips = [...vb.redeemerCounts.keys()].filter((a) => vb.minterCounts.has(a));
    const vbRepeatMinters = [...vb.minterCounts.values()].filter((c) => c >= 2).length;

    const multiRoundTrips = [...combinedRedeemerCounts.keys()].filter((a) => combinedMinterCounts.has(a));
    const multiRepeatMinters = [...combinedMinterCounts.values()].filter((c) => c >= 2).length;
    const multiMintCount = VENUS_MARKETS.reduce((s, m) => s + perMarket[m.key].mintCount, 0);
    const multiRedeemCount = VENUS_MARKETS.reduce((s, m) => s + perMarket[m.key].redeemCount, 0);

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

    const vbnbOverlapAddrs = [...zecAddrs].filter((a) => vb.addrs.has(a));
    const multiOverlapAddrs = [...zecAddrs].filter((a) => combinedVenusAddrs.has(a));

    // Fetch 4 DeFiLlama 90-day APY benchmarks in parallel
    const avg = (arr) => (arr.length ? Number((arr.reduce((s, x) => s + x, 0) / arr.length).toFixed(4)) : 0);
    const benchmarks = [];
    let apy90d = null;

    await Promise.all(
      DEFILLAMA_BENCHMARKS.map(async (bm) => {
        try {
          const llama = await fetchJsonSafe(`https://yields.llama.fi/chart/${bm.poolId}`);
          const pts = (llama.data || []).slice(-90);
          const apys = pts.map((d) => Number(d.apy ?? 0));
          const apyBases = pts.map((d) => Number(d.apyBase ?? 0));
          const avg90 = avg(apys);
          const latest = apys.length ? Number(apys[apys.length - 1].toFixed(4)) : 0;
          const entry = {
            key: bm.key,
            label: bm.label,
            protocol: bm.protocol,
            symbol: bm.symbol,
            poolId: bm.poolId,
            adapterStatus: bm.adapterStatus,
            points: pts.length,
            avg90dApyPct: avg90,
            min90dApyPct: apys.length ? Number(Math.min(...apys).toFixed(4)) : 0,
            max90dApyPct: apys.length ? Number(Math.max(...apys).toFixed(4)) : 0,
            latestApyPct: latest,
            breakevenDaysAt50Bps: breakevenDays(avg90, 50),
          };
          benchmarks.push(entry);
          if (bm.key === 'vBNB') {
            apy90d = {
              source: 'DeFiLlama yields.llama.fi (venus-core-pool WBNB/vBNB)',
              poolId: bm.poolId,
              points: pts.length,
              fromDate: pts[0]?.timestamp?.slice(0, 10) ?? null,
              toDate: pts[pts.length - 1]?.timestamp?.slice(0, 10) ?? null,
              avgApyPct: avg90,
              avgBaseApyPct: avg(apyBases),
              minApyPct: entry.min90dApyPct,
              maxApyPct: entry.max90dApyPct,
              latestApyPct: latest,
              dailySeries: pts.map((d) => ({
                date: String(d.timestamp).slice(0, 10),
                apyPct: Number(Number(d.apy ?? 0).toFixed(4)),
              })),
            };
          }
        } catch (err) {
          console.warn(`[measure:leakage] DeFiLlama ${bm.key} fetch failed:`, err.message);
        }
      }),
    );

    const orderMap = Object.fromEntries(DEFILLAMA_BENCHMARKS.map((b, i) => [b.key, i]));
    benchmarks.sort((a, b) => (orderMap[a.key] ?? 99) - (orderMap[b.key] ?? 99));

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
    const totalBnbMintedStr = Number(ethers.formatEther(vb.totalMintedWei)).toFixed(4);
    const totalUsdtMintedStr = Number(ethers.formatUnits(perMarket.vUSDT.totalMintedWei, 18)).toFixed(2);
    const totalUsdcMintedStr = Number(ethers.formatUnits(perMarket.vUSDC.totalMintedWei, 18)).toFixed(2);
    const testnetApyPct = testnetSr !== null ? ratePerBlockToApyPct(testnetSr, 3) : null;

    let cumulative = null;
    if (accumulate && !isReplay) {
      const state = loadState(statePath);
      cumulative = mergeCumulative(
        state,
        {
          fromBlock,
          toBlock,
          hours: windowHours,
          zecTransfers: transferCount,
          zecVol: Number(totalZecFloat.toFixed(4)),
          venusMints: multiMintCount,
          venusRedeems: multiRedeemCount,
          bnbMinted: Number(totalBnbMintedStr),
          usdtMinted: Number(totalUsdtMintedStr),
          usdcMinted: Number(totalUsdcMintedStr),
        },
        combinedMinterCounts.keys(),
        combinedRedeemerCounts.keys(),
        zecAddrs,
      );
      fs.writeFileSync(`${statePath}.tmp`, `${JSON.stringify(state)}\n`, 'utf8');
      fs.renameSync(`${statePath}.tmp`, statePath);
    }

    const marketSummary = {};
    for (const m of VENUS_MARKETS) {
      const st = perMarket[m.key];
      const rt = [...st.redeemerCounts.keys()].filter((a) => st.minterCounts.has(a));
      marketSummary[m.key] = {
        contract: st.contract,
        unit: st.unit,
        mintCount: st.mintCount,
        redeemCount: st.redeemCount,
        totalMinted: Number(ethers.formatUnits(st.totalMintedWei, st.decimals)).toFixed(st.unit === 'BNB' ? 4 : 2),
        totalRedeemed: Number(ethers.formatUnits(st.totalRedeemedWei, st.decimals)).toFixed(st.unit === 'BNB' ? 4 : 2),
        uniqueMinters: st.minterCounts.size,
        uniqueRedeemers: st.redeemerCounts.size,
        sameAddressRoundTripCount: rt.length,
        sameAddressRoundTripPct: pct(rt.length, st.redeemerCounts.size),
      };
    }

    const snapshot = {
      schemaVersion: 2,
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
        mintCount: vb.mintCount,
        redeemCount: vb.redeemCount,
        totalMintedBnb: totalBnbMintedStr,
        totalRedeemedBnb: Number(ethers.formatEther(vb.totalRedeemedWei)).toFixed(4),
        uniqueMinters: vb.minterCounts.size,
        uniqueRedeemers: vb.redeemerCounts.size,
        uniqueParticipants: vb.addrs.size,
        sameAddressRoundTripCount: vbRoundTrips.length,
        sameAddressRoundTripPct: pct(vbRoundTrips.length, vb.redeemerCounts.size),
        repeatMinterCount: vbRepeatMinters,
        repeatMinterPct: pct(vbRepeatMinters, vb.minterCounts.size),
        publicEoaVisibilityPct: 100,
        liveSupplyRatePerBlock: mainnetSr.toString(),
        liveExchangeRateStored: mainnetEr.toString(),
        liveSupplyApyPct: ratePerBlockToApyPct(mainnetSr, secondsPerBlock),
        sampleMintTxs: vb.sampleMintTxs.map((t) => ({
          txHash: t.txHash,
          blockNumber: t.blockNumber,
          minter: t.minter,
          amountBnb: t.amount,
          explorerUrl: t.explorerUrl,
        })),
        sampleRedeemTxs: vb.sampleRedeemTxs.map((t) => ({
          txHash: t.txHash,
          blockNumber: t.blockNumber,
          redeemer: t.redeemer,
          amountBnb: t.amount,
          explorerUrl: t.explorerUrl,
        })),
      },
      venusMultiMarket: {
        markets: marketSummary,
        mintCount: multiMintCount,
        redeemCount: multiRedeemCount,
        uniqueMinters: combinedMinterCounts.size,
        uniqueRedeemers: combinedRedeemerCounts.size,
        uniqueParticipants: combinedVenusAddrs.size,
        sameAddressRoundTripCount: multiRoundTrips.length,
        sameAddressRoundTripPct: pct(multiRoundTrips.length, combinedRedeemerCounts.size),
        repeatMinterCount: multiRepeatMinters,
        repeatMinterPct: pct(multiRepeatMinters, combinedMinterCounts.size),
        totalUsdtMinted: totalUsdtMintedStr,
        totalUsdcMinted: totalUsdcMintedStr,
        overlapWithZecAddressCount: multiOverlapAddrs.length,
        overlapWithZecAddressesTruncated: multiOverlapAddrs.slice(0, 10).map(truncAddr),
      },
      binancePegZec: {
        contract: BINANCE_PEG_ZEC_MAINNET,
        symbol: zecSymbol,
        decimals: zecDec,
        transferCount,
        totalVolumeZec: Number(totalZecFloat.toFixed(4)),
        uniqueAddresses: zecAddrs.size,
        overlapWithVenusAddressCount: vbnbOverlapAddrs.length,
        overlapWithVenusAddressesTruncated: vbnbOverlapAddrs.slice(0, 10).map(truncAddr),
        sampleTransferTxs,
      },
      yieldComparison: {
        idleShieldedZecApyPct: 0,
        mainnetVenus90d: apy90d,
        mainnetBenchmarks: benchmarks,
        mainnetVenusApi: venusApiSnapshot,
        testnetVenusVbnb: {
          contract: VENUS_VBNB_TESTNET,
          supplyRatePerBlock: testnetSr !== null ? testnetSr.toString() : null,
          supplyApyPct: testnetApyPct,
          breakevenDaysAt50Bps: breakevenDays(testnetApyPct, 50),
          note: 'BSC Testnet (~3s block time) vs BSC Mainnet (~0.45s block time after Lorentz/Maxwell upgrades).',
        },
      },
      ...(cumulative ? { cumulative } : {}),
    };

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const tmp = `${outPath}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
    fs.renameSync(tmp, outPath);

    console.log(`[measure:leakage] Saved snapshot to ${outPath}`);
    console.log(
      `[measure:leakage] Venus multi-market (vBNB+vUSDT+vUSDC): ${multiMintCount} Mint / ${multiRedeemCount} Redeem | ${multiRoundTrips.length}/${combinedRedeemerCounts.size} (${snapshot.venusMultiMarket.sameAddressRoundTripPct}%) same-address round-trips | ZEC overlap=${multiOverlapAddrs.length}`,
    );
    console.log(
      `[measure:leakage] Binance-Peg ZEC: ${transferCount} Transfers (${snapshot.binancePegZec.totalVolumeZec} ZEC, ${zecAddrs.size} addrs)`,
    );
    console.log(
      `[measure:leakage] Benchmarks: ${benchmarks.map((b) => `${b.key}=${b.avg90dApyPct}% (${b.breakevenDaysAt50Bps ?? '—'}d@50bps)`).join(', ')}`,
    );
    if (cumulative) {
      console.log(
        `[measure:leakage] Cumulative: ${cumulative.windowsScanned} window(s), ${cumulative.totalBlocksScanned} blocks (${cumulative.totalHoursCovered}h), ${cumulative.totalZecTransfers} ZEC tx, ${cumulative.totalVenusMints} Venus mints`,
      );
    }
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
