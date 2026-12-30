import { ethers, network } from 'hardhat';
import fs from 'fs';
import path from 'path';

const BSC_MAINNET_CHAIN_ID = 56;
const BSC_MAINNET_USDT = '0x55d398326f99059fF775485246999027B3197955';
const VENUS_MAINNET_VUSDT = '0xfD5840Cd36d94D7229439859C0112a4185BC0255';
const VENUS_MAINNET_VHUSDT = '0x18AfDACF30F8671021dec4b78297E39d2FE87226';
const BSC_MAINNET_EXPLORER = 'https://bscscan.com';
const MIN_DEPLOYER_BNB = ethers.parseEther('0.002');
const MIN_DEPOSIT_USDT = ethers.parseEther('1'); // 1 USDT (18 decimals on BSC)

async function main() {
  const confirmed = process.env.CONFIRM_BSC_MAINNET_DEPLOY === 'YES_DEPLOY_CHAIN_56';
  const chainId = Number((await ethers.provider.getNetwork()).chainId);

  const coreManifestPath = path.resolve(__dirname, '../deployments/bscMainnetUsdc.json');
  if (!fs.existsSync(coreManifestPath)) {
    throw new Error(`Missing core manifest at ${coreManifestPath}. Deploy Vault #1 first.`);
  }
  const coreManifest = JSON.parse(fs.readFileSync(coreManifestPath, 'utf8'));

  const poseidonT3 = coreManifest.contracts.PoseidonT3.address as string;
  const poseidonT4 = coreManifest.contracts.PoseidonT4.address as string;
  const spendVerifier = coreManifest.contracts.NoirYieldSpendVerifier.address as string;
  const auditVerifier = coreManifest.contracts.NoirYieldAuditVerifier.address as string;
  const zapFactory = coreManifest.contracts.NoirYieldZapFactory.address as string;

  console.log('=== NoirYield V4 USDT Suite: Vault #3 (vUSDT Core) + Vault #4 (vhUSDT Hub) ===');
  console.log(`Network:       ${network.name} (chainId=${chainId})`);
  console.log(`Asset:         BSC Mainnet USDT (${BSC_MAINNET_USDT}, 18 decimals)`);
  console.log(`Vault #3:      Venus Core Pool vUSDT (${VENUS_MAINNET_VUSDT})`);
  console.log(`Vault #4:      Venus Liquidity Hub vhUSDT (${VENUS_MAINNET_VHUSDT}, ERC-4626)`);
  console.log(`MinDep:        ${ethers.formatEther(MIN_DEPOSIT_USDT)} USDT`);
  console.log('Reusing core:  PoseidonT3, PoseidonT4, SpendVerifier, AuditVerifier, NoirYieldZapFactory');

  if (!confirmed || chainId !== BSC_MAINNET_CHAIN_ID) {
    console.log('\nDRY-RUN ONLY (no transaction broadcast).');
    console.log('To execute live deployment after verifying fork test:');
    console.log('  CONFIRM_BSC_MAINNET_DEPLOY=YES_DEPLOY_CHAIN_56 BSC_MAINNET_DEPLOYER_KEY=<key> pnpm --filter @noiryield/contracts deploy:mainnet:usdt-suite');
    return;
  }

  const [deployer] = await ethers.getSigners();
  if (!deployer) {
    throw new Error('No deployer signer configured. Set BSC_MAINNET_DEPLOYER_KEY.');
  }
  const balance = await ethers.provider.getBalance(deployer.address);
  console.log(`\nDeployer: ${deployer.address}`);
  console.log(`Balance:  ${ethers.formatEther(balance)} BNB`);
  if (balance < MIN_DEPLOYER_BNB) {
    throw new Error(
      `Insufficient BNB (${ethers.formatEther(balance)} < ${ethers.formatEther(MIN_DEPLOYER_BNB)} BNB minimum).`,
    );
  }

  const feeData = await ethers.provider.getFeeData();
  const minGasPrice = 50_000_000n; // 0.05 gwei floor
  const maxGasPrice = ethers.parseUnits('3', 'gwei');
  const gasPrice = feeData.gasPrice && feeData.gasPrice > minGasPrice ? feeData.gasPrice : minGasPrice;
  if (gasPrice > maxGasPrice) {
    throw new Error(
      `Gas price too high (${ethers.formatUnits(gasPrice, 'gwei')} gwei > 3 gwei safety cap). Aborting before broadcast.`,
    );
  }
  const initialBalance = balance;
  let nextNonce = await ethers.provider.getTransactionCount(deployer.address, 'latest');
  console.log(`GasPrice: ${ethers.formatUnits(gasPrice, 'gwei')} gwei`);
  console.log(`Nonce:    ${nextNonce}`);

  const txOpts = () => ({ nonce: nextNonce++, gasPrice });

  const deployAndWait = async (label: string, contractPromise: Promise<any>) => {
    const contract = await contractPromise;
    const tx = contract.deploymentTransaction()!;
    await contract.waitForDeployment();
    const rec = await tx.wait(2);
    const addr = await contract.getAddress();
    console.log(`  ${label}=${addr} (block ${rec!.blockNumber}, gas=${rec!.gasUsed.toString()}, tx=${tx.hash})`);
    return { contract, addr, txHash: tx.hash, blockNumber: rec!.blockNumber, gasUsed: rec!.gasUsed.toString() };
  };

  const reused = {
    PoseidonT3: poseidonT3,
    PoseidonT4: poseidonT4,
    NoirYieldSpendVerifier: spendVerifier,
    NoirYieldAuditVerifier: auditVerifier,
    NoirYieldZapFactory: zapFactory,
  };

  const vaultFactory = await ethers.getContractFactory('NoirYieldERC20Vault', {
    libraries: { PoseidonT3: poseidonT3, PoseidonT4: poseidonT4 },
  });

  // Vault #3: Venus Core Pool vUSDT
  console.log('\n--- Deploying Vault #3: Venus Core Pool vUSDT ---');
  const vusdtAdapter = await deployAndWait(
    'VenusERC20Adapter (vUSDT)',
    (await ethers.getContractFactory('VenusERC20Adapter')).deploy(BSC_MAINNET_USDT, VENUS_MAINNET_VUSDT, txOpts()),
  );
  const vusdtVault = await deployAndWait(
    'NoirYieldERC20Vault (vUSDT)',
    vaultFactory.deploy(BSC_MAINNET_USDT, spendVerifier, auditVerifier, vusdtAdapter.addr, MIN_DEPOSIT_USDT, txOpts()),
  );
  const setVusdtVaultTx = await vusdtAdapter.contract.setVault(vusdtVault.addr, txOpts());
  const setVusdtVaultRec = await setVusdtVaultTx.wait(2);
  console.log(`  vusdtAdapter.setVault(${vusdtVault.addr}) tx=${setVusdtVaultRec!.hash} (block ${setVusdtVaultRec!.blockNumber})`);
  const vusdtDomain = (await vusdtVault.contract.DOMAIN()).toString();

  const usdtManifest = {
    status: 'deployed-micro-beta',
    chainId: BSC_MAINNET_CHAIN_ID,
    network: 'bscMainnet',
    rpcUrl: 'https://bsc-dataseed.binance.org',
    explorerUrl: BSC_MAINNET_EXPLORER,
    deployedAt: new Date().toISOString(),
    deployBlock: vusdtAdapter.blockNumber,
    gasPriceWei: gasPrice.toString(),
    deployer: deployer.address,
    asset: BSC_MAINNET_USDT,
    assetSymbol: 'USDT',
    assetDecimals: 18,
    venusVToken: VENUS_MAINNET_VUSDT,
    yieldVaultSymbol: 'vUSDT',
    yieldStrategy: 'Venus Core Pool vUSDT',
    minDepositWei: MIN_DEPOSIT_USDT.toString(),
    warning:
      'Micro-beta pilot: Groth16 Phase-2 keys use a single-contributor beacon (pending MPC ceremony). Do not deposit large funds.',
    reusedFromCoreDeployment: reused,
    setVaultTxHash: setVusdtVaultRec!.hash,
    domain: vusdtDomain,
    contracts: {
      VenusERC20Adapter: {
        address: vusdtAdapter.addr,
        deployTxHash: vusdtAdapter.txHash,
        deployBlock: vusdtAdapter.blockNumber,
        constructorArgs: [BSC_MAINNET_USDT, VENUS_MAINNET_VUSDT],
        sourceName: 'contracts/adapters/VenusERC20Adapter.sol',
        contractName: 'VenusERC20Adapter',
      },
      NoirYieldERC20Vault: {
        address: vusdtVault.addr,
        deployTxHash: vusdtVault.txHash,
        deployBlock: vusdtVault.blockNumber,
        constructorArgs: [BSC_MAINNET_USDT, spendVerifier, auditVerifier, vusdtAdapter.addr, MIN_DEPOSIT_USDT.toString()],
        libraries: { PoseidonT3: poseidonT3, PoseidonT4: poseidonT4 },
        sourceName: 'contracts/NoirYieldERC20Vault.sol',
        contractName: 'NoirYieldERC20Vault',
      },
    },
  };

  const usdtOut = path.resolve(__dirname, '../deployments/bscMainnetUsdt.json');
  fs.mkdirSync(path.dirname(usdtOut), { recursive: true });
  fs.writeFileSync(usdtOut, `${JSON.stringify(usdtManifest, null, 2)}\n`, 'utf8');
  console.log(`SAVED MANIFEST: ${usdtOut}`);

  // Vault #4: Venus Liquidity Hub vhUSDT (ERC-4626)
  console.log('\n--- Deploying Vault #4: Venus Liquidity Hub vhUSDT ---');
  const vhusdtAdapter = await deployAndWait(
    'ERC4626YieldAdapter (vhUSDT)',
    (await ethers.getContractFactory('ERC4626YieldAdapter')).deploy(BSC_MAINNET_USDT, VENUS_MAINNET_VHUSDT, txOpts()),
  );
  const vhusdtVault = await deployAndWait(
    'NoirYieldERC20Vault (vhUSDT)',
    vaultFactory.deploy(BSC_MAINNET_USDT, spendVerifier, auditVerifier, vhusdtAdapter.addr, MIN_DEPOSIT_USDT, txOpts()),
  );
  const setVhusdtVaultTx = await vhusdtAdapter.contract.setVault(vhusdtVault.addr, txOpts());
  const setVhusdtVaultRec = await setVhusdtVaultTx.wait(2);
  console.log(`  vhusdtAdapter.setVault(${vhusdtVault.addr}) tx=${setVhusdtVaultRec!.hash} (block ${setVhusdtVaultRec!.blockNumber})`);
  const vhusdtDomain = (await vhusdtVault.contract.DOMAIN()).toString();

  const vhusdtManifest = {
    status: 'deployed-micro-beta',
    chainId: BSC_MAINNET_CHAIN_ID,
    network: 'bscMainnet',
    rpcUrl: 'https://bsc-dataseed.binance.org',
    explorerUrl: BSC_MAINNET_EXPLORER,
    deployedAt: new Date().toISOString(),
    deployBlock: vhusdtAdapter.blockNumber,
    gasPriceWei: gasPrice.toString(),
    deployer: deployer.address,
    asset: BSC_MAINNET_USDT,
    assetSymbol: 'USDT',
    assetDecimals: 18,
    yieldVault: VENUS_MAINNET_VHUSDT,
    yieldVaultSymbol: 'vhUSDT',
    yieldStrategy: 'Venus Liquidity Hub (ERC-4626 · Core + Flux + FRV + Spoke)',
    minDepositWei: MIN_DEPOSIT_USDT.toString(),
    warning:
      'Micro-beta pilot: Groth16 Phase-2 keys use a single-contributor beacon (pending MPC ceremony). Venus Liquidity Hub routes across multiple underlying markets (Core/Flux/FRV/Spoke) with ~$15.44M instant liquidity and per-tx withdrawal caps. Venus Prime 12.52% badge requires XVS staking; non-Prime vaults earn pure base ~2.52%. Do not deposit large funds.',
    reusedFromCoreDeployment: reused,
    setVaultTxHash: setVhusdtVaultRec!.hash,
    domain: vhusdtDomain,
    contracts: {
      ERC4626YieldAdapter: {
        address: vhusdtAdapter.addr,
        deployTxHash: vhusdtAdapter.txHash,
        deployBlock: vhusdtAdapter.blockNumber,
        constructorArgs: [BSC_MAINNET_USDT, VENUS_MAINNET_VHUSDT],
        sourceName: 'contracts/adapters/ERC4626YieldAdapter.sol',
        contractName: 'ERC4626YieldAdapter',
      },
      NoirYieldERC20Vault: {
        address: vhusdtVault.addr,
        deployTxHash: vhusdtVault.txHash,
        deployBlock: vhusdtVault.blockNumber,
        constructorArgs: [BSC_MAINNET_USDT, spendVerifier, auditVerifier, vhusdtAdapter.addr, MIN_DEPOSIT_USDT.toString()],
        libraries: { PoseidonT3: poseidonT3, PoseidonT4: poseidonT4 },
        sourceName: 'contracts/NoirYieldERC20Vault.sol',
        contractName: 'NoirYieldERC20Vault',
      },
    },
  };

  const vhusdtOut = path.resolve(__dirname, '../deployments/bscMainnetVhUsdt.json');
  fs.writeFileSync(vhusdtOut, `${JSON.stringify(vhusdtManifest, null, 2)}\n`, 'utf8');
  console.log(`SAVED MANIFEST: ${vhusdtOut}`);

  const finalBalance = await ethers.provider.getBalance(deployer.address);
  const spentWei = initialBalance - finalBalance;
  console.log(`\nTotal BNB spent: ${ethers.formatEther(spentWei)} BNB`);
  console.log(`BNB remaining:   ${ethers.formatEther(finalBalance)} BNB`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
