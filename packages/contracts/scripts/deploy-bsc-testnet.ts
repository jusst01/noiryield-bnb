import { ethers, network } from 'hardhat';
import fs from 'fs';
import path from 'path';

const DEFAULT_VENUS_VBNB_TESTNET = '0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c';
// Always record the canonical public BSC Testnet RPC URL (never persist private env RPC URLs/API keys).
const PUBLIC_BSC_TESTNET_RPC = 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
const BSC_TESTNET_EXPLORER = 'https://testnet.bscscan.com';
const MOCK_REALISTIC_EXCHANGE_RATE = 220_000_000_000_000_000_000_000_000n; // 2.2e26
const MOCK_EXTRA_LIQUIDITY = ethers.parseEther('0.5');

interface ContractDeploymentEntry {
  address: string;
  deployTxHash: string | null;
  deployBlock?: number | null;
  constructorArgs: string[];
  libraries?: Record<string, string>;
  sourceName: string;
  contractName: string;
}

interface DeploymentRecord {
  status: 'pending_deploy' | 'deployed';
  chainId: number;
  network: string;
  rpcUrl: string;
  explorerUrl: string | null;
  deployedAt: string;
  deployBlock: number | null;
  deployer: string;
  venusVbnb: string;
  mockVenusVbnb?: string;
  setVaultTxHash: string | null;
  domain: string;
  contracts: {
    PoseidonT3: ContractDeploymentEntry;
    PoseidonT4: ContractDeploymentEntry;
    NoirYieldSpendVerifier: ContractDeploymentEntry;
    NoirYieldAuditVerifier: ContractDeploymentEntry;
    VenusVBNBAdapter: ContractDeploymentEntry;
    NoirYieldVault: ContractDeploymentEntry;
  };
  sourcify: Record<string, unknown>;
  demoTxs: null;
  auditProofFixture: null;
  spendProofFixture: null;
}

function getDeploymentFilePath(chainId: number): string {
  const deploymentsDir = path.resolve(__dirname, '../deployments');
  fs.mkdirSync(deploymentsDir, { recursive: true });
  if (chainId === 97) {
    return path.join(deploymentsDir, 'bscTestnet.json');
  }
  if (chainId === 31337) {
    return path.join(deploymentsDir, 'localhost.json');
  }
  throw new Error(`Unsupported chainId ${chainId}; expected 97 (bscTestnet) or 31337 (localhost).`);
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

async function main(): Promise<void> {
  const net = await ethers.provider.getNetwork();
  const chainId = Number(net.chainId);

  if (chainId !== 97 && chainId !== 31337) {
    throw new Error(
      `Unsupported chainId ${chainId} (network=${network.name}). Use --network bscTestnet (97) or --network localhost (31337).`,
    );
  }

  const [deployer] = await ethers.getSigners();
  if (!deployer) {
    throw new Error(
      'No deployer signer configured. Set BSC_TESTNET_DEPLOYER_KEY in packages/contracts/.env for Chain 97.',
    );
  }

  const deployerAddress = await deployer.getAddress();
  const balance = await ethers.provider.getBalance(deployerAddress);
  if (balance === 0n) {
    throw new Error(`Deployer ${deployerAddress} has 0 balance on chain ${chainId}.`);
  }

  console.log(`[deploy] Network: ${network.name} (chainId=${chainId})`);
  console.log(`[deploy] Deployer: ${deployerAddress} (balance=${ethers.formatEther(balance)} BNB)`);

  // 1. PoseidonT3
  const PoseidonT3Factory = await ethers.getContractFactory('PoseidonT3');
  const poseidonT3 = await PoseidonT3Factory.deploy();
  await poseidonT3.waitForDeployment();
  const poseidonT3Address = await poseidonT3.getAddress();
  const poseidonT3TxHash = poseidonT3.deploymentTransaction()?.hash ?? null;
  console.log(`[deploy] 1/6 PoseidonT3:             ${poseidonT3Address} (tx=${poseidonT3TxHash})`);

  // 2. PoseidonT4
  const PoseidonT4Factory = await ethers.getContractFactory('PoseidonT4');
  const poseidonT4 = await PoseidonT4Factory.deploy();
  await poseidonT4.waitForDeployment();
  const poseidonT4Address = await poseidonT4.getAddress();
  const poseidonT4TxHash = poseidonT4.deploymentTransaction()?.hash ?? null;
  console.log(`[deploy] 2/6 PoseidonT4:             ${poseidonT4Address} (tx=${poseidonT4TxHash})`);

  // 3. NoirYieldSpendVerifier
  const SpendVerifierFactory = await ethers.getContractFactory('NoirYieldSpendVerifier');
  const spendVerifier = await SpendVerifierFactory.deploy();
  await spendVerifier.waitForDeployment();
  const spendVerifierAddress = await spendVerifier.getAddress();
  const spendVerifierTxHash = spendVerifier.deploymentTransaction()?.hash ?? null;
  console.log(
    `[deploy] 3/6 NoirYieldSpendVerifier: ${spendVerifierAddress} (tx=${spendVerifierTxHash})`,
  );

  // 4. NoirYieldAuditVerifier
  const AuditVerifierFactory = await ethers.getContractFactory('NoirYieldAuditVerifier');
  const auditVerifier = await AuditVerifierFactory.deploy();
  await auditVerifier.waitForDeployment();
  const auditVerifierAddress = await auditVerifier.getAddress();
  const auditVerifierTxHash = auditVerifier.deploymentTransaction()?.hash ?? null;
  console.log(
    `[deploy] 4/6 NoirYieldAuditVerifier: ${auditVerifierAddress} (tx=${auditVerifierTxHash})`,
  );

  // 5. VenusVBNBAdapter (with MockVenusVBNB on localhost chainId 31337)
  let venusVbnbAddress: string;
  let mockVenusVbnbAddress: string | undefined;

  if (chainId === 31337) {
    const MockFactory = await ethers.getContractFactory('MockVenusVBNB');
    const mockVbnb = await MockFactory.deploy();
    await mockVbnb.waitForDeployment();
    mockVenusVbnbAddress = await mockVbnb.getAddress();

    const rateTx = await mockVbnb.setExchangeRate(MOCK_REALISTIC_EXCHANGE_RATE);
    await rateTx.wait();

    // Pre-fund mock liquidity reserve so yield redemptions stay fully solvent.
    const fundTx = await deployer.sendTransaction({
      to: mockVenusVbnbAddress,
      value: MOCK_EXTRA_LIQUIDITY,
    });
    await fundTx.wait();

    venusVbnbAddress = mockVenusVbnbAddress;
    console.log(
      `[deploy]     MockVenusVBNB:          ${mockVenusVbnbAddress} (exchangeRate=2.2e26, reserve=${ethers.formatEther(MOCK_EXTRA_LIQUIDITY)} BNB)`,
    );
  } else {
    venusVbnbAddress = process.env.VENUS_VBNB_ADDRESS || DEFAULT_VENUS_VBNB_TESTNET;
    const vbnbCode = await ethers.provider.getCode(venusVbnbAddress);
    if (vbnbCode === '0x') {
      throw new Error(`Venus vBNB address ${venusVbnbAddress} has no bytecode on chain ${chainId}.`);
    }
    console.log(`[deploy]     Live Venus vBNB:        ${venusVbnbAddress}`);
  }

  const AdapterFactory = await ethers.getContractFactory('VenusVBNBAdapter');
  const adapter = await AdapterFactory.deploy(venusVbnbAddress);
  await adapter.waitForDeployment();
  const adapterAddress = await adapter.getAddress();
  const adapterTxHash = adapter.deploymentTransaction()?.hash ?? null;
  console.log(`[deploy] 5/6 VenusVBNBAdapter:       ${adapterAddress} (tx=${adapterTxHash})`);

  // 6. NoirYieldVault linked with PoseidonT3 and PoseidonT4
  const VaultFactory = await ethers.getContractFactory('NoirYieldVault', {
    libraries: {
      PoseidonT3: poseidonT3Address,
      PoseidonT4: poseidonT4Address,
    },
  });
  const vault = await VaultFactory.deploy(spendVerifierAddress, auditVerifierAddress, adapterAddress);
  await vault.waitForDeployment();
  const vaultAddress = await vault.getAddress();
  const vaultDeployTx = vault.deploymentTransaction();
  const vaultDeployReceipt = vaultDeployTx ? await vaultDeployTx.wait() : null;
  const vaultTxHash = vaultDeployReceipt?.hash ?? vaultDeployTx?.hash ?? null;
  const vaultDeployBlock = vaultDeployReceipt?.blockNumber ?? null;
  console.log(
    `[deploy] 6/6 NoirYieldVault:         ${vaultAddress} (tx=${vaultTxHash}, block=${vaultDeployBlock})`,
  );

  // 7. Bind vault one-time on VenusVBNBAdapter
  const setVaultTx = await adapter.setVault(vaultAddress);
  const setVaultReceipt = await setVaultTx.wait();
  const setVaultTxHash = setVaultReceipt?.hash ?? setVaultTx.hash;
  console.log(`[deploy] 7/7 adapter.setVault() ->   ${vaultAddress} (tx=${setVaultTxHash})`);

  // Post-deploy sanity reads
  const boundVault = await adapter.vault();
  if (boundVault.toLowerCase() !== vaultAddress.toLowerCase()) {
    throw new Error(`Adapter vault binding mismatch: expected ${vaultAddress}, got ${boundVault}`);
  }
  const domain = (await vault.DOMAIN()).toString();
  const supplyRatePerBlock = (await vault.venusSupplyRatePerBlock()).toString();
  const sharePriceRay = (await vault.sharePriceRay()).toString();

  console.log(`[deploy] DOMAIN=${domain}`);
  console.log(`[deploy] venusSupplyRatePerBlock=${supplyRatePerBlock}, sharePriceRay=${sharePriceRay}`);

  const record: DeploymentRecord = {
    status: 'deployed',
    chainId,
    network: chainId === 97 ? 'bscTestnet' : 'localhost',
    rpcUrl: chainId === 97 ? PUBLIC_BSC_TESTNET_RPC : 'http://127.0.0.1:8545',
    explorerUrl: chainId === 97 ? BSC_TESTNET_EXPLORER : null,
    deployedAt: new Date().toISOString(),
    deployBlock: vaultDeployBlock,
    deployer: deployerAddress,
    venusVbnb: venusVbnbAddress,
    ...(mockVenusVbnbAddress ? { mockVenusVbnb: mockVenusVbnbAddress } : {}),
    setVaultTxHash,
    domain,
    contracts: {
      PoseidonT3: {
        address: poseidonT3Address,
        deployTxHash: poseidonT3TxHash,
        constructorArgs: [],
        sourceName: 'poseidon-solidity/PoseidonT3.sol',
        contractName: 'PoseidonT3',
      },
      PoseidonT4: {
        address: poseidonT4Address,
        deployTxHash: poseidonT4TxHash,
        constructorArgs: [],
        sourceName: 'poseidon-solidity/PoseidonT4.sol',
        contractName: 'PoseidonT4',
      },
      NoirYieldSpendVerifier: {
        address: spendVerifierAddress,
        deployTxHash: spendVerifierTxHash,
        constructorArgs: [],
        sourceName: 'contracts/verifiers/NoirYieldSpendVerifier.sol',
        contractName: 'NoirYieldSpendVerifier',
      },
      NoirYieldAuditVerifier: {
        address: auditVerifierAddress,
        deployTxHash: auditVerifierTxHash,
        constructorArgs: [],
        sourceName: 'contracts/verifiers/NoirYieldAuditVerifier.sol',
        contractName: 'NoirYieldAuditVerifier',
      },
      VenusVBNBAdapter: {
        address: adapterAddress,
        deployTxHash: adapterTxHash,
        constructorArgs: [venusVbnbAddress],
        sourceName: 'contracts/adapters/VenusVBNBAdapter.sol',
        contractName: 'VenusVBNBAdapter',
      },
      NoirYieldVault: {
        address: vaultAddress,
        deployTxHash: vaultTxHash,
        deployBlock: vaultDeployBlock,
        constructorArgs: [spendVerifierAddress, auditVerifierAddress, adapterAddress],
        libraries: {
          PoseidonT3: poseidonT3Address,
          PoseidonT4: poseidonT4Address,
        },
        sourceName: 'contracts/NoirYieldVault.sol',
        contractName: 'NoirYieldVault',
      },
    },
    sourcify: {},
    demoTxs: null,
    auditProofFixture: null,
    spendProofFixture: null,
  };

  const outPath = getDeploymentFilePath(chainId);
  writeJsonAtomic(outPath, record);
  console.log(`[deploy] Wrote deployment record to ${outPath}`);
}

main().catch((err) => {
  console.error('[deploy] FAILED:', err);
  process.exitCode = 1;
});
