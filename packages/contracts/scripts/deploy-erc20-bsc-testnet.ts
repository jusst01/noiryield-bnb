import { ethers, network } from 'hardhat';
import fs from 'fs';
import path from 'path';

const PUBLIC_BSC_TESTNET_RPC = 'https://data-seed-prebsc-1-s1.bnbchain.org:8545';
const BSC_TESTNET_EXPLORER = 'https://testnet.bscscan.com';

async function main() {
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  if (chainId !== 97 && chainId !== 31337) {
    throw new Error(`Expected chainId 97 (bscTestnet) or 31337, got ${chainId}`);
  }

  const deploymentsDir = path.resolve(__dirname, '../deployments');
  const vbnbPath = path.join(deploymentsDir, 'bscTestnet.json');
  const vbnbManifest = JSON.parse(fs.readFileSync(vbnbPath, 'utf8'));

  const poseidonT3Addr: string = vbnbManifest.contracts.PoseidonT3.address;
  const poseidonT4Addr: string = vbnbManifest.contracts.PoseidonT4.address;
  const spendVerifierAddr: string = vbnbManifest.contracts.NoirYieldSpendVerifier.address;
  const auditVerifierAddr: string = vbnbManifest.contracts.NoirYieldAuditVerifier.address;

  const signers = await ethers.getSigners();
  const deployer = signers[0];
  if (!deployer) throw new Error('No deployer signer configured');
  console.log(`Deploying NoirYieldERC20Vault stack on ${network.name} (chainId=${chainId}) as ${deployer.address}`);
  console.log(`Reusing locked V3.2 verifiers & Poseidon libraries from bscTestnet.json:`);
  console.log(`  PoseidonT3=${poseidonT3Addr}`);
  console.log(`  PoseidonT4=${poseidonT4Addr}`);
  console.log(`  SpendVerifier=${spendVerifierAddr}`);
  console.log(`  AuditVerifier=${auditVerifierAddr}`);

  const bal = await ethers.provider.getBalance(deployer.address);
  console.log(`Deployer balance: ${ethers.formatEther(bal)} tBNB`);

  const DemoUSDCFactory = await ethers.getContractFactory('DemoBEP20USDC');
  const usdc = await DemoUSDCFactory.deploy();
  const usdcTx = usdc.deploymentTransaction()!;
  await usdc.waitForDeployment();
  const usdcRec = await usdcTx.wait();
  const usdcAddr = await usdc.getAddress();
  console.log(`  DemoBEP20USDC=${usdcAddr} (block ${usdcRec!.blockNumber})`);

  const MockVTokenFactory = await ethers.getContractFactory('MockVenusVTokenERC20');
  const vUsdc = await MockVTokenFactory.deploy(usdcAddr);
  const vUsdcTx = vUsdc.deploymentTransaction()!;
  await vUsdc.waitForDeployment();
  const vUsdcRec = await vUsdcTx.wait();
  const vUsdcAddr = await vUsdc.getAddress();
  console.log(`  MockVenusVTokenERC20=${vUsdcAddr} (block ${vUsdcRec!.blockNumber})`);

  const AdapterFactory = await ethers.getContractFactory('VenusERC20Adapter');
  const adapter = await AdapterFactory.deploy(usdcAddr, vUsdcAddr);
  const adapterTx = adapter.deploymentTransaction()!;
  await adapter.waitForDeployment();
  const adapterRec = await adapterTx.wait();
  const adapterAddr = await adapter.getAddress();
  console.log(`  VenusERC20Adapter=${adapterAddr} (block ${adapterRec!.blockNumber})`);

  const minDeposit = ethers.parseEther('0.01');
  const VaultFactory = await ethers.getContractFactory('NoirYieldERC20Vault', {
    libraries: {
      PoseidonT3: poseidonT3Addr,
      PoseidonT4: poseidonT4Addr,
    },
  });
  const vault = await VaultFactory.deploy(
    usdcAddr,
    spendVerifierAddr,
    auditVerifierAddr,
    adapterAddr,
    minDeposit,
  );
  const vaultTx = vault.deploymentTransaction()!;
  await vault.waitForDeployment();
  const vaultRec = await vaultTx.wait();
  const vaultAddr = await vault.getAddress();
  console.log(`  NoirYieldERC20Vault=${vaultAddr} (block ${vaultRec!.blockNumber})`);

  const setVaultTx = await adapter.setVault(vaultAddr);
  const setVaultRec = await setVaultTx.wait();
  console.log(`  adapter.setVault(${vaultAddr}) tx=${setVaultRec!.hash}`);

  const domain = (await vault.DOMAIN()).toString();
  const record = {
    status: 'deployed',
    chainId,
    network: chainId === 97 ? 'bscTestnet' : 'localhost',
    rpcUrl: PUBLIC_BSC_TESTNET_RPC,
    explorerUrl: chainId === 97 ? BSC_TESTNET_EXPLORER : null,
    deployedAt: new Date().toISOString(),
    deployBlock: usdcRec!.blockNumber,
    deployer: deployer.address,
    assetSymbol: 'dUSDC',
    assetDecimals: 18,
    minDepositWei: minDeposit.toString(),
    mainnetBenchmarkNote:
      'BSC Testnet Venus vUSDC/vUSDT supplyRatePerBlock == 0; DemoBEP20USDC + MockVenusVTokenERC20 replicate live BSC Mainnet Venus vUSDC (0xecA8...67C8, 3.77% APY). See evidence/mainnet-fork-vusdc-proof.json for real BSC Mainnet fork verification.',
    reusedFromVbnbDeployment: {
      PoseidonT3: poseidonT3Addr,
      PoseidonT4: poseidonT4Addr,
      NoirYieldSpendVerifier: spendVerifierAddr,
      NoirYieldAuditVerifier: auditVerifierAddr,
    },
    setVaultTxHash: setVaultRec!.hash,
    domain,
    contracts: {
      DemoBEP20USDC: {
        address: usdcAddr,
        deployTxHash: usdcTx.hash,
        deployBlock: usdcRec!.blockNumber,
        constructorArgs: [],
        sourceName: 'contracts/mocks/DemoBEP20USDC.sol',
        contractName: 'DemoBEP20USDC',
      },
      MockVenusVTokenERC20: {
        address: vUsdcAddr,
        deployTxHash: vUsdcTx.hash,
        deployBlock: vUsdcRec!.blockNumber,
        constructorArgs: [usdcAddr],
        sourceName: 'contracts/mocks/MockVenusVTokenERC20.sol',
        contractName: 'MockVenusVTokenERC20',
      },
      VenusERC20Adapter: {
        address: adapterAddr,
        deployTxHash: adapterTx.hash,
        deployBlock: adapterRec!.blockNumber,
        constructorArgs: [usdcAddr, vUsdcAddr],
        sourceName: 'contracts/adapters/VenusERC20Adapter.sol',
        contractName: 'VenusERC20Adapter',
      },
      NoirYieldERC20Vault: {
        address: vaultAddr,
        deployTxHash: vaultTx.hash,
        deployBlock: vaultRec!.blockNumber,
        constructorArgs: [usdcAddr, spendVerifierAddr, auditVerifierAddr, adapterAddr, minDeposit.toString()],
        libraries: {
          PoseidonT3: poseidonT3Addr,
          PoseidonT4: poseidonT4Addr,
        },
        sourceName: 'contracts/NoirYieldERC20Vault.sol',
        contractName: 'NoirYieldERC20Vault',
      },
    },
    sourcify: {},
    demoTxs: null,
  };

  const outFile = path.join(deploymentsDir, chainId === 97 ? 'bscTestnetUsdc.json' : 'localhostUsdc.json');
  fs.writeFileSync(outFile, `${JSON.stringify(record, null, 2)}\n`, 'utf8');
  console.log(`\nSAVED MANIFEST: ${outFile}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
