import rawBscMainnetUsdcDeployment from '../../../contracts/deployments/bscMainnetUsdc.json';
import rawBscMainnetVhUsdcDeployment from '../../../contracts/deployments/bscMainnetVhUsdc.json';
import rawBscMainnetUsdtDeployment from '../../../contracts/deployments/bscMainnetUsdt.json';
import rawBscMainnetVhUsdtDeployment from '../../../contracts/deployments/bscMainnetVhUsdt.json';
import leakageData from '../../../../evidence/bsc-mainnet-leakage.json';

const vUsdcBench = leakageData.yieldComparison.mainnetBenchmarks.find((b) => b.key === 'vUSDC');
const vUsdtBench = leakageData.yieldComparison.mainnetBenchmarks.find((b) => b.key === 'vUSDT');
const vBnbBench = leakageData.yieldComparison.mainnetBenchmarks.find((b) => b.key === 'vBNB');

/**
 * Single shared APY reference constants consumed by Landing, Studio,
 * Zap Planner, Vault Directory, and Proof Ledger so numbers stay synced.
 */
export const VAULT_APY_CONSTANTS = {
  vhUSDC: {
    basePct: 4.29,
    label: '~4.29%',
    sublabel: 'Pure base APY (no XVS/Prime required)',
    tvlLabel: '$4.89M',
    instantLiquidityLabel: '~$1.36M instant liq.',
  },
  vUSDC: {
    livePct: vUsdcBench?.latestApyPct ?? 2.74,
    avg90dPct: vUsdcBench?.avg90dApyPct ?? 3.73,
    breakevenDays50Bps: vUsdcBench?.breakevenDaysAt50Bps ?? 49,
    tvlLabel: '$28.35M',
  },
  vUSDT: {
    livePct: vUsdtBench?.latestApyPct ?? 2.54,
    avg90dPct: vUsdtBench?.avg90dApyPct ?? 3.51,
    breakevenDays50Bps: vUsdtBench?.breakevenDaysAt50Bps ?? 52,
    tvlLabel: '$139.6M',
  },
  vhUSDT: {
    basePct: 2.52,
    primeDisplayPct: 12.52,
    label: '~2.52%',
    sublabel: 'Pure base APY (12.52% badge needs Prime)',
    tvlLabel: '$16.47M',
    instantLiquidityLabel: '$15.44M liq. (94%)',
  },
  vBNB: {
    mainnetAvg90dPct: vBnbBench?.avg90dApyPct ?? 0.0172,
    testnetBreakevenDays50Bps: leakageData.yieldComparison.testnetVenusVbnb.breakevenDaysAt50Bps ?? 34,
  },
} as const;

export interface V4ContractRef {
  readonly address: `0x${string}`;
  readonly deployTxHash: string;
  readonly deployBlock: number;
  readonly bscscanUrl: string;
  readonly sourcifyUrl: string | null;
  readonly sourcifyMatch: string;
}

function makeRef(
  manifest: {
    explorerUrl?: string;
    contracts: Record<string, { address: string; deployTxHash: string; deployBlock: number }>;
    sourcify?: Record<string, { match?: string; repoUrl?: string | null }>;
  },
  key: string,
): V4ContractRef {
  const c = manifest.contracts[key]!;
  const s = manifest.sourcify?.[key];
  const explorer = manifest.explorerUrl || 'https://bscscan.com';
  return {
    address: c.address as `0x${string}`,
    deployTxHash: c.deployTxHash,
    deployBlock: c.deployBlock,
    bscscanUrl: `${explorer}/address/${c.address}`,
    sourcifyUrl: s?.repoUrl ?? null,
    sourcifyMatch: s?.match ?? 'unverified',
  };
}

/**
 * Typed registry of all 13 live BSC Mainnet (Chain 56) V4 Micro-Beta contracts,
 * sourced directly from deployment manifests (zero hardcoded truncated addresses).
 */
export const DEPLOYMENTS_V4 = {
  chainId: 56 as const,
  network: 'bscMainnet' as const,
  explorerUrl: rawBscMainnetUsdcDeployment.explorerUrl || 'https://bscscan.com',
  deployer: rawBscMainnetUsdcDeployment.deployer as `0x${string}`,
  sharedCore: {
    PoseidonT3: makeRef(rawBscMainnetUsdcDeployment, 'PoseidonT3'),
    PoseidonT4: makeRef(rawBscMainnetUsdcDeployment, 'PoseidonT4'),
    NoirYieldSpendVerifier: makeRef(rawBscMainnetUsdcDeployment, 'NoirYieldSpendVerifier'),
    NoirYieldAuditVerifier: makeRef(rawBscMainnetUsdcDeployment, 'NoirYieldAuditVerifier'),
    NoirYieldZapFactory: makeRef(rawBscMainnetUsdcDeployment, 'NoirYieldZapFactory'),
  },
  vaults: {
    'vhusdc-hub': {
      id: 'vhusdc-hub' as const,
      assetSymbol: 'USDC' as const,
      asset: rawBscMainnetVhUsdcDeployment.asset as `0x${string}`,
      yieldToken: rawBscMainnetVhUsdcDeployment.yieldVault as `0x${string}`,
      yieldTokenSymbol: 'vhUSDC' as const,
      domain: rawBscMainnetVhUsdcDeployment.domain,
      adapter: makeRef(rawBscMainnetVhUsdcDeployment, 'ERC4626YieldAdapter'),
      vault: makeRef(rawBscMainnetVhUsdcDeployment, 'NoirYieldERC20Vault'),
    },
    'vusdc-core': {
      id: 'vusdc-core' as const,
      assetSymbol: 'USDC' as const,
      asset: rawBscMainnetUsdcDeployment.asset as `0x${string}`,
      yieldToken: rawBscMainnetUsdcDeployment.venusVToken as `0x${string}`,
      yieldTokenSymbol: 'vUSDC' as const,
      domain: rawBscMainnetUsdcDeployment.domain,
      adapter: makeRef(rawBscMainnetUsdcDeployment, 'VenusERC20Adapter'),
      vault: makeRef(rawBscMainnetUsdcDeployment, 'NoirYieldERC20Vault'),
    },
    'vusdt-core': {
      id: 'vusdt-core' as const,
      assetSymbol: 'USDT' as const,
      asset: rawBscMainnetUsdtDeployment.asset as `0x${string}`,
      yieldToken: rawBscMainnetUsdtDeployment.venusVToken as `0x${string}`,
      yieldTokenSymbol: 'vUSDT' as const,
      domain: rawBscMainnetUsdtDeployment.domain,
      adapter: makeRef(rawBscMainnetUsdtDeployment, 'VenusERC20Adapter'),
      vault: makeRef(rawBscMainnetUsdtDeployment, 'NoirYieldERC20Vault'),
    },
    'vhusdt-hub': {
      id: 'vhusdt-hub' as const,
      assetSymbol: 'USDT' as const,
      asset: rawBscMainnetVhUsdtDeployment.asset as `0x${string}`,
      yieldToken: rawBscMainnetVhUsdtDeployment.yieldVault as `0x${string}`,
      yieldTokenSymbol: 'vhUSDT' as const,
      domain: rawBscMainnetVhUsdtDeployment.domain,
      adapter: makeRef(rawBscMainnetVhUsdtDeployment, 'ERC4626YieldAdapter'),
      vault: makeRef(rawBscMainnetVhUsdtDeployment, 'NoirYieldERC20Vault'),
    },
  },
} as const;
