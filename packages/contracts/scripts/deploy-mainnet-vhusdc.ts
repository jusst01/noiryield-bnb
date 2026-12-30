import { ethers, network } from 'hardhat';
import fs from 'fs';
import path from 'path';

const BSC_MAINNET_CHAIN_ID = 56;
const BSC_MAINNET_USDC = '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d';
const VENUS_MAINNET_VHUSDC = '0x9D2D9592cF8DFbf59107fAab703d08494BE14617';
const BSC_MAINNET_EXPLORER = 'https://bscscan.com';
const MIN_DEPLOYER_BNB = ethers.parseEther('0.002');
const MIN_DEPOSIT_USDC = ethers.parseEther('1'); // 1 USDC (18 decimals on BSC)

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

  console.log('=== NoirYield V4 Dual-Vault #2: Venus Liquidity Hub vhUSDC (BSC Mainnet) ===');
  console.log(`Network:       ${network.name} (chainId=${chainId})`);
  console.log(`Asset:         BSC Mainnet USDC (${BSC_MAINNET_USDC}, 18 decimals)`);
  console.log(`Yield Vault:   Venus Liquidity Hub vhUSDC (${VENUS_MAINNET_VHUSDC}, ERC-4626)`);
  console.log(`MinDep:        ${ethers.formatEther(MIN_DEPOSIT_USDC)} USDC`);
  console.log('Reusing core:  PoseidonT3, PoseidonT4, SpendVerifier, AuditVerifier, NoirYieldZapFactory');
  console.log('Deploying:     ERC4626YieldAdapter, NoirYieldERC20Vault + adapter.setVault');

  if (!confirmed || chainId !== BSC_MAINNET_CHAIN_ID) {
    console.log('\nDRY-RUN ONLY (no transaction broadcast).');
    console.log('To execute live deployment after verifying fork test:');
    console.log('  CONFIRM_BSC_MAINNET_DEPLOY=YES_DEPLOY_CHAIN_56 BSC_MAINNET_DEPLOYER_KEY=<key> pnpm --filter @noiryield/contracts deploy:mainnet:vhusdc');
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

  const adapter = await deployAndWait(
    'ERC4626YieldAdapter',
    (await ethers.getContractFactory('ERC4626YieldAdapter')).deploy(BSC_MAINNET_USDC, VENUS_MAINNET_VHUSDC, txOpts()),
  );

  const vaultFactory = await ethers.getContractFactory('NoirYieldERC20Vault', {
    libraries: { PoseidonT3: poseidonT3, PoseidonT4: poseidonT4 },
  });
  const vault = await deployAndWait(
    'NoirYieldERC20Vault',
    vaultFactory.deploy(BSC_MAINNET_USDC, spendVerifier, auditVerifier, adapter.addr, MIN_DEPOSIT_USDC, txOpts()),
  );

  const setVaultTx = await adapter.contract.setVault(vault.addr, txOpts());
  const setVaultRec = await setVaultTx.wait(2);
  console.log(`  adapter.setVault(${vault.addr}) tx=${setVaultRec!.hash} (block ${setVaultRec!.blockNumber})`);

  const domain = (await vault.contract.DOMAIN()).toString();
  const finalBalance = await ethers.provider.getBalance(deployer.address);
  const spentWei = initialBalance - finalBalance;

  const manifest = {
    status: 'deployed-micro-beta',
    chainId: BSC_MAINNET_CHAIN_ID,
    network: 'bscMainnet',
    rpcUrl: 'https://bsc-dataseed.binance.org',
    explorerUrl: BSC_MAINNET_EXPLORER,
    deployedAt: new Date().toISOString(),
    deployBlock: adapter.blockNumber,
    gasPriceWei: gasPrice.toString(),
    deployer: deployer.address,
    asset: BSC_MAINNET_USDC,
    assetSymbol: 'USDC',
    assetDecimals: 18,
    yieldVault: VENUS_MAINNET_VHUSDC,
    yieldVaultSymbol: 'vhUSDC',
    yieldStrategy: 'Venus Liquidity Hub (ERC-4626 · Core + Flux + FRV + Spoke)',
    minDepositWei: MIN_DEPOSIT_USDC.toString(),
    warning:
      'Micro-beta pilot: Groth16 Phase-2 keys use a single-contributor beacon (pending MPC ceremony). Venus Liquidity Hub routes across multiple underlying markets (Core/Flux/FRV/Spoke) with ~$1.36M instant liquidity and per-tx withdrawal caps. Do not deposit large funds.',
    reusedFromCoreDeployment: {
      PoseidonT3: poseidonT3,
      PoseidonT4: poseidonT4,
      NoirYieldSpendVerifier: spendVerifier,
      NoirYieldAuditVerifier: auditVerifier,
      NoirYieldZapFactory: zapFactory,
    },
    setVaultTxHash: setVaultRec!.hash,
    domain,
    contracts: {
      ERC4626YieldAdapter: {
        address: adapter.addr,
        deployTxHash: adapter.txHash,
        deployBlock: adapter.blockNumber,
        constructorArgs: [BSC_MAINNET_USDC, VENUS_MAINNET_VHUSDC],
        sourceName: 'contracts/adapters/ERC4626YieldAdapter.sol',
        contractName: 'ERC4626YieldAdapter',
      },
      NoirYieldERC20Vault: {
        address: vault.addr,
        deployTxHash: vault.txHash,
        deployBlock: vault.blockNumber,
        constructorArgs: [BSC_MAINNET_USDC, spendVerifier, auditVerifier, adapter.addr, MIN_DEPOSIT_USDC.toString()],
        libraries: { PoseidonT3: poseidonT3, PoseidonT4: poseidonT4 },
        sourceName: 'contracts/NoirYieldERC20Vault.sol',
        contractName: 'NoirYieldERC20Vault',
      },
    },
  };

  const outFile = path.resolve(__dirname, '../deployments/bscMainnetVhUsdc.json');
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(`\nSAVED MANIFEST: ${outFile}`);
  console.log(`BNB spent:     ${ethers.formatEther(spentWei)} BNB`);
  console.log(`BNB remaining: ${ethers.formatEther(finalBalance)} BNB`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
