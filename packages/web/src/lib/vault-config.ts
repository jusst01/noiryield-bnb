import { ONECLICK_ASSETS } from '@noiryield/zcash-core';
import rawBscTestnetDeployment from '../../../contracts/deployments/bscTestnet.json';
import rawBscTestnetUsdcDeployment from '../../../contracts/deployments/bscTestnetUsdc.json';

export const BSC_TESTNET_CHAIN_ID = 97;
export const BSC_TESTNET_VENUS_VBNB = '0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c' as const;
// data-seed-prebsc rejects eth_getLogs with -32005 "limit exceeded" even for
// 10-block ranges (verified live 2026-12-21); publicnode serves getLogs fine.
export const DEFAULT_BSC_TESTNET_RPC = 'https://bsc-testnet-rpc.publicnode.com';
// Only RPCs verified to support eth_getLogs with CORS=* (data-seed-prebsc-* return -32005 limit exceeded on eth_getLogs).
export const BSC_TESTNET_RPC_FALLBACKS = [
  'https://bsc-testnet-rpc.publicnode.com',
  'https://bsc-prebsc-dataseed.bnbchain.org',
] as const;
// Write / point-read RPCs (data-seed-prebsc-1-s1 is reliable for non-getLogs calls).
export const BSC_TESTNET_TX_RPC_FALLBACKS = [
  'https://bsc-testnet-rpc.publicnode.com',
  'https://bsc-prebsc-dataseed.bnbchain.org',
  'https://data-seed-prebsc-1-s1.bnbchain.org:8545',
] as const;
export const DEFAULT_BSC_TESTNET_EXPLORER = 'https://testnet.bscscan.com';
export const ONECLICK_API_BASE = 'https://1click.chaindefuser.com/v0';

/**
 * Verified live 1Click asset IDs from https://1click.chaindefuser.com/v0/tokens.
 */
export const ONECLICK_EXTENDED_ASSETS = {
  ZEC: ONECLICK_ASSETS.ZEC,
  BNB: ONECLICK_ASSETS.BNB,
  USDC: 'nep141:bnb-0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d.omdep.near',
  USDT: 'nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near',
} as const;

export const JUDGE_RELAY_LIMITS = {
  minDepositWei: 500_000_000_000_000n, // 0.0005 tBNB (NoirYieldVault.MIN_DEPOSIT)
  maxTxWei: 2_000_000_000_000_000n, // 0.002 tBNB
  dailyBudgetWei: 50_000_000_000_000_000n, // 0.05 tBNB
  depositWei: 1_000_000_000_000_000n, // 0.001 tBNB
  yieldEpochWei: 200_000_000_000_000n, // 0.0002 tBNB
  atomicLockWei: 500_000_000_000_000n, // 0.0005 tBNB
  maxRelayerFeeBps: 500, // 5.00%
  rateLimitMax: 20,
  rateLimitWindowMs: 10 * 60 * 1000, // 10 minutes
  atomicLockTtlSeconds: 3600,
} as const;

export const MIN_DEPOSIT_WEI = JUDGE_RELAY_LIMITS.minDepositWei;
export const MAX_RELAYER_FEE_BPS = JUDGE_RELAY_LIMITS.maxRelayerFeeBps;

export interface DeployedContractEntry {
  address?: `0x${string}` | string | null;
}

export interface SourcifyEntry {
  address?: string;
  match?: string | null;
  runtimeMatch?: string | null;
  creationMatch?: string | null;
  repoUrl?: string | null;
  solcLongVersion?: string;
  checkedAt?: string;
  status?: string;
  url?: string;
}

interface BscTestnetDeploymentFile {
  status: string;
  chainId: number;
  network: string;
  rpcUrl: string;
  explorerUrl: string;
  deployBlock?: number | null;
  venusVbnb: string;
  domain: string | null;
  contracts: Record<string, DeployedContractEntry> | null;
  sourcify?: Record<string, SourcifyEntry> | null;
  demoTxs: Record<string, unknown> | null;
  auditProofFixture: Record<string, unknown> | null;
  spendProofFixture: Record<string, unknown> | null;
}

export interface VaultConfig {
  chainId: number;
  network: string;
  status: string;
  rpcUrl: string;
  explorerUrl: string;
  deployBlock?: number | null;
  venusVbnb: `0x${string}`;
  vaultAddress: `0x${string}` | null;
  adapterAddress: `0x${string}` | null;
  spendVerifierAddress: `0x${string}` | null;
  auditVerifierAddress: `0x${string}` | null;
  contracts?: Record<string, { address: `0x${string}` }>;
  domain: string | null;
  sourcify?: Record<string, SourcifyEntry>;
  demoTxs: Record<string, unknown> | null;
  auditProofFixture: Record<string, unknown> | null;
  spendProofFixture: Record<string, unknown> | null;
}

const HEX_ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

function asAddress(value: string | null | undefined): `0x${string}` | null {
  if (!value) return null;
  const trimmed = value.trim();
  return HEX_ADDRESS_RE.test(trimmed) ? (trimmed as `0x${string}`) : null;
}

const deployment = rawBscTestnetDeployment as unknown as BscTestnetDeploymentFile;

export function getVaultConfig(): VaultConfig {
  const contracts = deployment.contracts ?? {};
  const normalizedContracts: Record<string, { address: `0x${string}` }> = {};
  for (const [key, entry] of Object.entries(contracts)) {
    const addr = asAddress(entry?.address);
    if (addr) {
      normalizedContracts[key] = { address: addr };
    }
  }
  const rpcOverride = process.env.NEXT_PUBLIC_BSC_TESTNET_RPC?.trim();

  const envDeployBlockRaw = process.env.NEXT_PUBLIC_DEPLOY_BLOCK?.trim();
  const envDeployBlock =
    envDeployBlockRaw && /^\d+$/.test(envDeployBlockRaw)
      ? Number.parseInt(envDeployBlockRaw, 10)
      : null;

  return {
    chainId: Number(deployment.chainId),
    network: deployment.network,
    status: deployment.status,
    // deployment.rpcUrl is the data-seed endpoint whose eth_getLogs is limit-blocked; prefer publicnode.
    rpcUrl: rpcOverride || DEFAULT_BSC_TESTNET_RPC,
    explorerUrl: deployment.explorerUrl || DEFAULT_BSC_TESTNET_EXPLORER,
    deployBlock:
      envDeployBlock ??
      (typeof deployment.deployBlock === 'number' ? deployment.deployBlock : null),
    venusVbnb: (asAddress(deployment.venusVbnb) ??
      BSC_TESTNET_VENUS_VBNB) as `0x${string}`,
    vaultAddress:
      asAddress(process.env.NEXT_PUBLIC_VAULT_ADDRESS) ??
      asAddress(contracts.NoirYieldVault?.address),
    adapterAddress:
      asAddress(process.env.NEXT_PUBLIC_ADAPTER_ADDRESS) ??
      asAddress(contracts.VenusVBNBAdapter?.address),
    spendVerifierAddress:
      asAddress(process.env.NEXT_PUBLIC_SPEND_VERIFIER_ADDRESS) ??
      asAddress(contracts.NoirYieldSpendVerifier?.address),
    auditVerifierAddress:
      asAddress(process.env.NEXT_PUBLIC_AUDIT_VERIFIER_ADDRESS) ??
      asAddress(contracts.NoirYieldAuditVerifier?.address),
    contracts: normalizedContracts,
    domain: deployment.domain ?? null,
    sourcify: deployment.sourcify ?? {},
    demoTxs: deployment.demoTxs ?? null,
    auditProofFixture: deployment.auditProofFixture ?? null,
    spendProofFixture: deployment.spendProofFixture ?? null,
  };
}

/**
 * Exact ABI matching packages/contracts/contracts/NoirYieldVault.sol.
 * Note: WithdrawExtData.relayerFeeBps is uint256 on-chain.
 */
export const NOIR_YIELD_VAULT_ABI = [
  {
    type: 'function',
    name: 'currentEpoch',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint32' }],
  },
  {
    type: 'function',
    name: 'protocolResidue',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'protocolResidueVTokens',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'totalVaultBacking',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'nextNoteNonce',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'EIP712_DOMAIN_SEPARATOR',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'bytes32' }],
  },
  {
    type: 'function',
    name: 'createAuthorizedAtomicYieldLock',
    stateMutability: 'payable',
    inputs: [
      {
        name: 'intent',
        type: 'tuple',
        components: [
          { name: 'maker', type: 'address' },
          { name: 'counterparty', type: 'address' },
          { name: 'hashlock', type: 'bytes32' },
          { name: 'preCommitment', type: 'uint256' },
          { name: 'recoveryCommitment', type: 'bytes32' },
          { name: 'minAmount', type: 'uint256' },
          { name: 'minShares', type: 'uint256' },
          { name: 'minTimelock', type: 'uint64' },
          { name: 'deadline', type: 'uint64' },
          { name: 'nonce', type: 'uint256' },
        ],
      },
      { name: 'timelock', type: 'uint64' },
      { name: 'expectedCounterparty', type: 'address' },
      { name: 'signature', type: 'bytes' },
    ],
    outputs: [{ name: 'lockId', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'claimSettledEscrowNative',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'lockId', type: 'uint256' },
      { name: 'recipient', type: 'address' },
      { name: 'recoverySigner', type: 'address' },
      { name: 'signature', type: 'bytes' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'depositToPrivateYield',
    stateMutability: 'payable',
    inputs: [{ name: 'preCommitment', type: 'uint256' }],
    outputs: [
      { name: 'leaf', type: 'uint256' },
      { name: 'leafIndex', type: 'uint32' },
      { name: 'shares', type: 'uint256' },
    ],
  },
  {
    type: 'function',
    name: 'createAtomicYieldLock',
    stateMutability: 'payable',
    inputs: [
      { name: 'hashlock', type: 'bytes32' },
      { name: 'preCommitment', type: 'uint256' },
      { name: 'recoveryCommitment', type: 'bytes32' },
      { name: 'minShares', type: 'uint256' },
      { name: 'timelock', type: 'uint64' },
    ],
    outputs: [{ name: 'lockId', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'settleAtomicLockToYield',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'lockId', type: 'uint256' },
      { name: 'preimage', type: 'bytes32' },
    ],
    outputs: [
      { name: 'leaf', type: 'uint256' },
      { name: 'leafIndex', type: 'uint32' },
      { name: 'shares', type: 'uint256' },
    ],
  },
  {
    type: 'function',
    name: 'privateWithdrawOrHarvest',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'a', type: 'uint256[2]' },
      { name: 'b', type: 'uint256[2][2]' },
      { name: 'c', type: 'uint256[2]' },
      { name: 'root', type: 'uint256' },
      { name: 'nullifierHash', type: 'uint256' },
      { name: 'withdrawnShares', type: 'uint256' },
      { name: 'newCommitment', type: 'uint256' },
      {
        name: 'ext',
        type: 'tuple',
        components: [
          { name: 'recipient', type: 'address' },
          { name: 'relayer', type: 'address' },
          { name: 'relayerFeeBps', type: 'uint256' },
          { name: 'exitMode', type: 'uint8' },
          { name: 'zecMemoHash', type: 'bytes32' },
        ],
      },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'donateYield',
    stateMutability: 'payable',
    inputs: [],
    outputs: [],
  },
  {
    type: 'function',
    name: 'verifyAuditDisclosure',
    stateMutability: 'view',
    inputs: [
      { name: 'a', type: 'uint256[2]' },
      { name: 'b', type: 'uint256[2][2]' },
      { name: 'c', type: 'uint256[2]' },
      { name: 'viewingKey', type: 'uint256' },
      { name: 'depositLeaf', type: 'uint256' },
      { name: 'nullifierHash', type: 'uint256' },
      { name: 'shares', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'DOMAIN',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'totalManagedAssets',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'sharePriceRay',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'venusSupplyRatePerBlock',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'getLastRoot',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'nextLeafIndex',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint32' }],
  },
  {
    type: 'function',
    name: 'isKnownRoot',
    stateMutability: 'view',
    inputs: [{ name: 'root', type: 'uint256' }],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'nullifierSpent',
    stateMutability: 'view',
    inputs: [{ name: 'nullifierHash', type: 'uint256' }],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'totalShares',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'leafExists',
    stateMutability: 'view',
    inputs: [{ name: 'leaf', type: 'uint256' }],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'previewDeposit',
    stateMutability: 'view',
    inputs: [{ name: 'assets', type: 'uint256' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'previewRedeem',
    stateMutability: 'view',
    inputs: [{ name: 'shares', type: 'uint256' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'computeExtDataHash',
    stateMutability: 'pure',
    inputs: [
      {
        name: 'ext',
        type: 'tuple',
        components: [
          { name: 'recipient', type: 'address' },
          { name: 'relayer', type: 'address' },
          { name: 'relayerFeeBps', type: 'uint256' },
          { name: 'exitMode', type: 'uint8' },
          { name: 'zecMemoHash', type: 'bytes32' },
        ],
      },
    ],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'event',
    name: 'MerkleTreeRotated',
    inputs: [
      { name: 'closedEpoch', type: 'uint32', indexed: true },
      { name: 'newEpoch', type: 'uint32', indexed: true },
      { name: 'archivedFinalRoot', type: 'uint256', indexed: false },
    ],
  },
  {
    type: 'event',
    name: 'UnownedResidueQuarantined',
    inputs: [
      { name: 'triggerNullifierHash', type: 'uint256', indexed: true },
      { name: 'addedVTokens', type: 'uint256', indexed: false },
      { name: 'addedNativeWei', type: 'uint256', indexed: false },
      { name: 'totalQuarantinedVTokens', type: 'uint256', indexed: false },
      { name: 'totalQuarantinedUnderlying', type: 'uint256', indexed: false },
    ],
  },
  {
    type: 'event',
    name: 'AtomicYieldLockSignedBy',
    inputs: [
      { name: 'lockId', type: 'uint256', indexed: true },
      { name: 'maker', type: 'address', indexed: true },
      { name: 'intentSigner', type: 'address', indexed: true },
      { name: 'intentDigest', type: 'bytes32', indexed: false },
    ],
  },
  {
    type: 'event',
    name: 'SettledEscrowClaimedNative',
    inputs: [
      { name: 'lockId', type: 'uint256', indexed: true },
      { name: 'recipient', type: 'address', indexed: true },
      { name: 'recoverySigner', type: 'address', indexed: true },
      { name: 'amount', type: 'uint256', indexed: false },
    ],
  },
  {
    type: 'event',
    name: 'PrivateYieldDeposit',
    inputs: [
      { name: 'leaf', type: 'uint256', indexed: true },
      { name: 'preCommitment', type: 'uint256', indexed: true },
      { name: 'leafIndex', type: 'uint32', indexed: true },
      { name: 'issuanceId', type: 'uint256', indexed: false },
      { name: 'assets', type: 'uint256', indexed: false },
      { name: 'shares', type: 'uint256', indexed: false },
      { name: 'newRoot', type: 'uint256', indexed: false },
    ],
  },
  {
    type: 'event',
    name: 'PrivateYieldExit',
    inputs: [
      { name: 'nullifierHash', type: 'uint256', indexed: true },
      { name: 'recipient', type: 'address', indexed: true },
      { name: 'withdrawnShares', type: 'uint256', indexed: false },
      { name: 'assetsOut', type: 'uint256', indexed: false },
      { name: 'relayerFee', type: 'uint256', indexed: false },
      { name: 'newCommitment', type: 'uint256', indexed: false },
      { name: 'changeLeafIndex', type: 'uint32', indexed: false },
      { name: 'hasChangeNote', type: 'bool', indexed: false },
      { name: 'exitMode', type: 'uint8', indexed: false },
      { name: 'zecMemoHash', type: 'bytes32', indexed: false },
      { name: 'newRoot', type: 'uint256', indexed: false },
    ],
  },
  {
    type: 'event',
    name: 'YieldDonated',
    inputs: [
      { name: 'donor', type: 'address', indexed: true },
      { name: 'assets', type: 'uint256', indexed: false },
      { name: 'totalAssets', type: 'uint256', indexed: false },
      { name: 'sharePriceRay', type: 'uint256', indexed: false },
    ],
  },
  {
    type: 'event',
    name: 'AtomicYieldLockCreated',
    inputs: [
      { name: 'lockId', type: 'uint256', indexed: true },
      { name: 'maker', type: 'address', indexed: true },
      { name: 'hashlock', type: 'bytes32', indexed: true },
      { name: 'preCommitment', type: 'uint256', indexed: false },
      { name: 'recoveryCommitment', type: 'bytes32', indexed: false },
      { name: 'amount', type: 'uint256', indexed: false },
      { name: 'minShares', type: 'uint256', indexed: false },
      { name: 'timelock', type: 'uint64', indexed: false },
    ],
  },
  {
    type: 'event',
    name: 'AtomicYieldLockSettled',
    inputs: [
      { name: 'lockId', type: 'uint256', indexed: true },
      { name: 'preimage', type: 'bytes32', indexed: false },
      { name: 'leaf', type: 'uint256', indexed: true },
      { name: 'leafIndex', type: 'uint32', indexed: true },
      { name: 'issuanceId', type: 'uint256', indexed: false },
      { name: 'assets', type: 'uint256', indexed: false },
      { name: 'shares', type: 'uint256', indexed: false },
    ],
  },
] as const;

export const VENUS_VBNB_ABI = [
  {
    type: 'function',
    name: 'supplyRatePerBlock',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'borrowRatePerBlock',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'exchangeRateStored',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'getCash',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'totalBorrows',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'totalSupply',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'symbol',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'string' }],
  },
] as const;

export const SPEND_VERIFIER_ABI = [
  {
    type: 'function',
    name: 'verifyProof',
    stateMutability: 'view',
    inputs: [
      { name: '_pA', type: 'uint256[2]' },
      { name: '_pB', type: 'uint256[2][2]' },
      { name: '_pC', type: 'uint256[2]' },
      { name: '_pubSignals', type: 'uint256[6]' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
] as const;

export const AUDIT_VERIFIER_ABI = [
  {
    type: 'function',
    name: 'verifyProof',
    stateMutability: 'view',
    inputs: [
      { name: '_pA', type: 'uint256[2]' },
      { name: '_pB', type: 'uint256[2][2]' },
      { name: '_pC', type: 'uint256[2]' },
      { name: '_pubSignals', type: 'uint256[5]' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
] as const;

export function getUsdcVaultConfig() {
  return rawBscTestnetUsdcDeployment;
}

export const DEMO_USDC_ABI = [
  {
    type: 'function',
    name: 'faucet',
    stateMutability: 'nonpayable',
    inputs: [],
    outputs: [],
  },
  {
    type: 'function',
    name: 'approve',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'spender', type: 'address' },
      { name: 'value', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'balanceOf',
    stateMutability: 'view',
    inputs: [{ name: 'account', type: 'address' }],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'allowance',
    stateMutability: 'view',
    inputs: [
      { name: 'owner', type: 'address' },
      { name: 'spender', type: 'address' },
    ],
    outputs: [{ name: '', type: 'uint256' }],
  },
] as const;

export const NOIR_YIELD_ERC20_VAULT_ABI = [
  {
    type: 'function',
    name: 'totalManagedAssets',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'totalShares',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'sharePriceRay',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'nextLeafIndex',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint32' }],
  },
  {
    type: 'function',
    name: 'protocolResidue',
    stateMutability: 'view',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
  },
  {
    type: 'function',
    name: 'depositToPrivateYield',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'assets', type: 'uint256' },
      { name: 'preCommitment', type: 'uint256' },
    ],
    outputs: [
      { name: 'leaf', type: 'uint256' },
      { name: 'leafIndex', type: 'uint32' },
      { name: 'shares', type: 'uint256' },
    ],
  },
] as const;
