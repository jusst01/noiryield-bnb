import { ethers, network } from 'hardhat';
import fs from 'fs';
import path from 'path';

const BSC_MAINNET_CHAIN_ID = 56;
const BSC_MAINNET_USDC = '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d';
const VENUS_MAINNET_VUSDC = '0xecA88125a5ADbe82614ffC12D0DB554E2e2867C8';
const BSC_MAINNET_EXPLORER = 'https://bscscan.com';
const MIN_DEPLOYER_BNB = ethers.parseEther('0.005');
const MIN_DEPOSIT_USDC = ethers.parseEther('1'); // 1 USDC (18 decimals on BSC)

async function main() {
  const confirmed = process.env.CONFIRM_BSC_MAINNET_DEPLOY === 'YES_DEPLOY_CHAIN_56';
  const chainId = Number((await ethers.provider.getNetwork()).chainId);

  console.log('=== NoirYield V4 Micro-Beta BSC Mainnet Deployment Plan ===');
  console.log(`Network: ${network.name} (chainId=${chainId})`);
  console.log(`Asset:   BSC Mainnet USDC (${BSC_MAINNET_USDC}, 18 decimals)`);
  console.log(`Yield:   Venus Core Pool vUSDC (${VENUS_MAINNET_VUSDC})`);
  console.log(`MinDep:  ${ethers.formatEther(MIN_DEPOSIT_USDC)} USDC`);
  console.log('Stack:   PoseidonT3, PoseidonT4, SpendVerifier, AuditVerifier, VenusERC20Adapter, NoirYieldERC20Vault, NoirYieldZapFactory');

  if (!confirmed || chainId !== BSC_MAINNET_CHAIN_ID) {
    console.log('\nDRY-RUN ONLY (no transaction broadcast).');
    console.log('To execute live deployment after funding deployer wallet:');
    console.log('  CONFIRM_BSC_MAINNET_DEPLOY=YES_DEPLOY_CHAIN_56 BSC_MAINNET_DEPLOYER_KEY=<key> pnpm --filter @noiryield/contracts deploy:mainnet:microbeta');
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

  const deployAndWait = async (label: string, contractPromise: Promise<any>) => {
    const contract = await contractPromise;
    const tx = contract.deploymentTransaction()!;
    await contract.waitForDeployment();
    const rec = await tx.wait();
    const addr = await contract.getAddress();
    console.log(`  ${label}=${addr} (block ${rec!.blockNumber}, gas=${rec!.gasUsed.toString()})`);
    return { contract, addr, txHash: tx.hash, blockNumber: rec!.blockNumber, gasUsed: rec!.gasUsed.toString() };
  };

  const pT3 = await deployAndWait('PoseidonT3', (await ethers.getContractFactory('PoseidonT3')).deploy());
  const pT4 = await deployAndWait('PoseidonT4', (await ethers.getContractFactory('PoseidonT4')).deploy());
  const spendV = await deployAndWait(
    'NoirYieldSpendVerifier',
    (await ethers.getContractFactory('NoirYieldSpendVerifier')).deploy(),
  );
  const auditV = await deployAndWait(
    'NoirYieldAuditVerifier',
    (await ethers.getContractFactory('NoirYieldAuditVerifier')).deploy(),
  );
  const adapter = await deployAndWait(
    'VenusERC20Adapter',
    (await ethers.getContractFactory('VenusERC20Adapter')).deploy(BSC_MAINNET_USDC, VENUS_MAINNET_VUSDC),
  );
  const vaultFactory = await ethers.getContractFactory('NoirYieldERC20Vault', {
    libraries: { PoseidonT3: pT3.addr, PoseidonT4: pT4.addr },
  });
  const vault = await deployAndWait(
    'NoirYieldERC20Vault',
    vaultFactory.deploy(BSC_MAINNET_USDC, spendV.addr, auditV.addr, adapter.addr, MIN_DEPOSIT_USDC),
  );
  const setVaultTx = await adapter.contract.setVault(vault.addr);
  const setVaultRec = await setVaultTx.wait();
  console.log(`  adapter.setVault(${vault.addr}) tx=${setVaultRec!.hash}`);

  const zapFactory = await deployAndWait(
    'NoirYieldZapFactory',
    (await ethers.getContractFactory('NoirYieldZapFactory')).deploy(),
  );

  const domain = (await vault.contract.DOMAIN()).toString();
  const manifest = {
    status: 'deployed-micro-beta',
    chainId: BSC_MAINNET_CHAIN_ID,
    network: 'bscMainnet',
    explorerUrl: BSC_MAINNET_EXPLORER,
    deployedAt: new Date().toISOString(),
    deployer: deployer.address,
    asset: BSC_MAINNET_USDC,
    assetSymbol: 'USDC',
    assetDecimals: 18,
    venusVToken: VENUS_MAINNET_VUSDC,
    minDepositWei: MIN_DEPOSIT_USDC.toString(),
    warning:
      'Micro-beta pilot: Groth16 Phase-2 keys use a single-contributor beacon (pending MPC ceremony). Do not deposit large funds.',
    setVaultTxHash: setVaultRec!.hash,
    domain,
    contracts: {
      PoseidonT3: { address: pT3.addr, deployTxHash: pT3.txHash, deployBlock: pT3.blockNumber, constructorArgs: [] },
      PoseidonT4: { address: pT4.addr, deployTxHash: pT4.txHash, deployBlock: pT4.blockNumber, constructorArgs: [] },
      NoirYieldSpendVerifier: {
        address: spendV.addr,
        deployTxHash: spendV.txHash,
        deployBlock: spendV.blockNumber,
        constructorArgs: [],
      },
      NoirYieldAuditVerifier: {
        address: auditV.addr,
        deployTxHash: auditV.txHash,
        deployBlock: auditV.blockNumber,
        constructorArgs: [],
      },
      VenusERC20Adapter: {
        address: adapter.addr,
        deployTxHash: adapter.txHash,
        deployBlock: adapter.blockNumber,
        constructorArgs: [BSC_MAINNET_USDC, VENUS_MAINNET_VUSDC],
      },
      NoirYieldERC20Vault: {
        address: vault.addr,
        deployTxHash: vault.txHash,
        deployBlock: vault.blockNumber,
        constructorArgs: [BSC_MAINNET_USDC, spendV.addr, auditV.addr, adapter.addr, MIN_DEPOSIT_USDC.toString()],
        libraries: { PoseidonT3: pT3.addr, PoseidonT4: pT4.addr },
      },
      NoirYieldZapFactory: {
        address: zapFactory.addr,
        deployTxHash: zapFactory.txHash,
        deployBlock: zapFactory.blockNumber,
        constructorArgs: [],
      },
    },
  };

  const outFile = path.resolve(__dirname, '../deployments/bscMainnetUsdc.json');
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(`\nSAVED MANIFEST: ${outFile}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
