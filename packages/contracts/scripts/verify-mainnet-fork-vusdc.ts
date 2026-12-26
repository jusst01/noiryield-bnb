import { ethers, network } from 'hardhat';
import fs from 'fs';
import path from 'path';
import { poseidon2, poseidon3 } from 'poseidon-lite';
import { BN254_R, DOMAIN_VK, deriveChangeIssuanceId } from '@noiryield/zcash-core';

function makePre(spendSecret: bigint, noteSalt: bigint) {
  const viewingKey = poseidon2([spendSecret, DOMAIN_VK]);
  const preCommitment = poseidon2([viewingKey, noteSalt]);
  return { spendSecret, noteSalt, viewingKey, preCommitment };
}

// eslint-disable-next-line @typescript-eslint/no-require-imports
const snarkjs = require('snarkjs');

const BSC_MAINNET_USDC = '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d';
const BSC_MAINNET_USDT = '0x55d398326f99059fF775485246999027B3197955';
const VENUS_MAINNET_VUSDC = '0xecA88125a5ADbe82614ffC12D0DB554E2e2867C8';
const VENUS_MAINNET_VUSDT = '0xfD5840Cd36d94D7229439859C0112a4185BC0255';

// Public Binance hot wallets verified holding >556 USDC and >200M USDT on BSC Mainnet (26 Dec 2026)
const USDC_WHALE = '0x8894E0a0c962CB723c1976a4421c95949bE2D4E3';
const USDT_WHALE = '0xF977814e90dA44bFA03b6295A0616a897441aceC';

const CIRCUITS_BUILD_DIR = path.resolve(__dirname, '../../circuits/build');
const SPEND_WASM = path.join(CIRCUITS_BUILD_DIR, 'NoirYieldSpend_js', 'NoirYieldSpend.wasm');
const SPEND_ZKEY = path.join(CIRCUITS_BUILD_DIR, 'NoirYieldSpend_final.zkey');
const TREE_DEPTH = 12;

class PoseidonMerkleTree {
  readonly zeros: bigint[] = [0n];
  readonly leaves: bigint[] = [];
  constructor() {
    for (let i = 1; i < TREE_DEPTH; i += 1) {
      const prev = this.zeros[i - 1]!;
      this.zeros.push(poseidon2([prev, prev]));
    }
  }
  insert(leaf: bigint): number {
    this.leaves.push(leaf);
    return this.leaves.length - 1;
  }
  getRoot(): bigint {
    let level = [...this.leaves];
    for (let d = 0; d < TREE_DEPTH; d += 1) {
      const next: bigint[] = [];
      const z = this.zeros[d]!;
      for (let i = 0; i < level.length; i += 2) {
        next.push(poseidon2([level[i]!, level[i + 1] ?? z]));
      }
      level = next;
    }
    return level[0]!;
  }
  getProof(leafIndex: number) {
    const pathElements: bigint[] = [];
    const pathIndices: number[] = [];
    let level = [...this.leaves];
    let idx = leafIndex;
    for (let d = 0; d < TREE_DEPTH; d += 1) {
      const z = this.zeros[d]!;
      const isRight = idx % 2 === 1;
      pathElements.push(level[isRight ? idx - 1 : idx + 1] ?? z);
      pathIndices.push(isRight ? 1 : 0);
      const next: bigint[] = [];
      for (let i = 0; i < level.length; i += 2) {
        next.push(poseidon2([level[i]!, level[i + 1] ?? z]));
      }
      level = next;
      idx >>= 1;
    }
    return { pathElements, pathIndices };
  }
}

function formatProofForSolidity(proof: {
  pi_a: [string, string, string];
  pi_b: [[string, string], [string, string], [string, string]];
  pi_c: [string, string, string];
}) {
  return {
    a: [BigInt(proof.pi_a[0]), BigInt(proof.pi_a[1])] as [bigint, bigint],
    b: [
      [BigInt(proof.pi_b[0][1]), BigInt(proof.pi_b[0][0])],
      [BigInt(proof.pi_b[1][1]), BigInt(proof.pi_b[1][0])],
    ] as [[bigint, bigint], [bigint, bigint]],
    c: [BigInt(proof.pi_c[0]), BigInt(proof.pi_c[1])] as [bigint, bigint],
  };
}

function computeExtDataHash(ext: {
  recipient: string;
  relayer: string;
  relayerFeeBps: bigint;
  exitMode: number;
  zecMemoHash: string;
}) {
  const encoded = ethers.AbiCoder.defaultAbiCoder().encode(
    ['address', 'address', 'uint256', 'uint8', 'bytes32'],
    [ext.recipient, ext.relayer, ext.relayerFeeBps, ext.exitMode, ext.zecMemoHash],
  );
  return BigInt(ethers.keccak256(encoded)) % BN254_R;
}

async function impersonateAndFund(address: string) {
  await network.provider.request({ method: 'hardhat_impersonateAccount', params: [address] });
  await network.provider.request({
    method: 'hardhat_setBalance',
    params: [address, '0x56BC75E2D63100000'], // 100 BNB on fork only
  });
  return ethers.getSigner(address);
}

async function runMarketFork(params: {
  label: string;
  tokenAddr: string;
  vTokenAddr: string;
  whaleAddr: string;
  depositAmount: bigint;
  poseidonT3Addr: string;
  poseidonT4Addr: string;
  spendVerifierAddr: string;
  auditVerifierAddr: string;
  relayerAddr: string;
  freshExitAddr: string;
  seed: bigint;
}) {
  console.log(`\n=== FORK TEST: ${params.label} (${params.vTokenAddr}) ===`);
  const signers = await ethers.getSigners();
  const deployer = signers[0];
  if (!deployer) throw new Error('No deployer signer available');
  const relayerSigner = await ethers.getSigner(params.relayerAddr);

  const AdapterFactory = await ethers.getContractFactory('VenusERC20Adapter');
  const adapter = await AdapterFactory.deploy(params.tokenAddr, params.vTokenAddr);
  await adapter.waitForDeployment();

  const VaultFactory = await ethers.getContractFactory('NoirYieldERC20Vault', {
    libraries: {
      PoseidonT3: params.poseidonT3Addr,
      PoseidonT4: params.poseidonT4Addr,
    },
  });
  const vault = await VaultFactory.deploy(
    params.tokenAddr,
    params.spendVerifierAddr,
    params.auditVerifierAddr,
    await adapter.getAddress(),
    ethers.parseEther('1'),
  );
  await vault.waitForDeployment();
  await (await adapter.setVault(await vault.getAddress())).wait();

  const token = await ethers.getContractAt('IERC20', params.tokenAddr);
  const vToken = await ethers.getContractAt('IVTokenERC20', params.vTokenAddr);

  // Pull 100 tokens from impersonated whale to deployer on local fork
  const whale = await impersonateAndFund(params.whaleAddr);
  await (await token.connect(whale).transfer(deployer.address, params.depositAmount)).wait();
  await network.provider.request({ method: 'hardhat_stopImpersonatingAccount', params: [params.whaleAddr] });

  await (await token.connect(deployer).approve(await vault.getAddress(), params.depositAmount)).wait();

  const rateBefore = await vToken.exchangeRateStored();
  const keys = makePre(params.seed, params.seed + 1n);
  const depTx = await vault.connect(deployer).depositToPrivateYield(params.depositAmount, keys.preCommitment);
  const depRec = await depTx.wait();

  const depLog = depRec!.logs
    .map((l) => {
      try {
        return vault.interface.parseLog({ topics: [...l.topics], data: l.data });
      } catch {
        return null;
      }
    })
    .find((p) => p?.name === 'PrivateYieldDeposit')!;

  const vBalAfterDeposit = await vToken.balanceOf(await adapter.getAddress());
  console.log(`  deposited ${ethers.formatEther(params.depositAmount)} -> vTokens=${vBalAfterDeposit.toString()}, gas=${depRec!.gasUsed.toString()}`);

  // Mine 200 blocks & accrue real organic Venus interest on BSC Mainnet fork
  await network.provider.send('hardhat_mine', ['0xc8', '0x1']); // 200 blocks, 1s step
  await (await adapter.accrueInterest()).wait();
  const rateAfter = await vToken.exchangeRateStored();
  console.log(`  exchangeRateStored: ${rateBefore.toString()} -> ${rateAfter.toString()} (delta=+${(rateAfter - rateBefore).toString()})`);

  const tree = new PoseidonMerkleTree();
  const leaf = BigInt(depLog.args.leaf);
  const issuanceId = BigInt(depLog.args.issuanceId);
  const shares = BigInt(depLog.args.shares);
  tree.insert(leaf);

  const domain = await vault.DOMAIN();
  const withdrawShares = (shares * 30n) / 100n;
  const changeShares = shares - withdrawShares;
  const parentNullifier = poseidon3([keys.spendSecret, keys.noteSalt, issuanceId]);
  const changeKeys = makePre(params.seed + 100n, params.seed + 101n);
  const changeIssuance = deriveChangeIssuanceId(parentNullifier);
  const changeLeaf = poseidon3([
    poseidon2([changeKeys.preCommitment, changeIssuance]),
    changeShares,
    domain,
  ]);

  const ext1 = {
    recipient: params.freshExitAddr,
    relayer: params.relayerAddr,
    relayerFeeBps: 50n,
    exitMode: 0,
    zecMemoHash: ethers.ZeroHash,
  };
  const p1Proof = tree.getProof(0);
  const p1 = await snarkjs.groth16.fullProve(
    {
      stateRoot: tree.getRoot().toString(),
      nullifierHash: parentNullifier.toString(),
      withdrawnShares: withdrawShares.toString(),
      newCommitment: changeLeaf.toString(),
      extDataHash: computeExtDataHash(ext1).toString(),
      domain: domain.toString(),
      spendSecret: keys.spendSecret.toString(),
      noteSalt: keys.noteSalt.toString(),
      issuanceId: issuanceId.toString(),
      oldShares: shares.toString(),
      pathElements: p1Proof.pathElements.map((x) => x.toString()),
      pathIndices: p1Proof.pathIndices.map((x) => x.toString()),
      newSpendSecret: changeKeys.spendSecret.toString(),
      newNoteSalt: changeKeys.noteSalt.toString(),
      changeShares: changeShares.toString(),
    },
    SPEND_WASM,
    SPEND_ZKEY,
  );
  const s1 = formatProofForSolidity(p1.proof);
  const relayerBefore = await token.balanceOf(params.relayerAddr);
  const freshBefore = await token.balanceOf(params.freshExitAddr);
  const harvestTx = await vault
    .connect(relayerSigner)
    .privateWithdrawOrHarvest(s1.a, s1.b, s1.c, tree.getRoot(), parentNullifier, withdrawShares, changeLeaf, ext1);
  const harvestRec = await harvestTx.wait();
  const relayerFeePaid = (await token.balanceOf(params.relayerAddr)) - relayerBefore;
  const freshOut1 = (await token.balanceOf(params.freshExitAddr)) - freshBefore;
  tree.insert(changeLeaf);
  console.log(`  30% partial harvest: out=${ethers.formatEther(freshOut1)}, relayerFee=${ethers.formatEther(relayerFeePaid)}, gas=${harvestRec!.gasUsed.toString()}`);

  // Full exit of remaining 70% change-note
  const changeNullifier = poseidon3([changeKeys.spendSecret, changeKeys.noteSalt, changeIssuance]);
  const ext2 = {
    recipient: params.freshExitAddr,
    relayer: ethers.ZeroAddress,
    relayerFeeBps: 0n,
    exitMode: 1,
    zecMemoHash: ethers.keccak256(ethers.toUtf8Bytes(`u1-fork-exit-${params.label}`)),
  };
  const p2Proof = tree.getProof(1);
  const p2 = await snarkjs.groth16.fullProve(
    {
      stateRoot: tree.getRoot().toString(),
      nullifierHash: changeNullifier.toString(),
      withdrawnShares: changeShares.toString(),
      newCommitment: '0',
      extDataHash: computeExtDataHash(ext2).toString(),
      domain: domain.toString(),
      spendSecret: changeKeys.spendSecret.toString(),
      noteSalt: changeKeys.noteSalt.toString(),
      issuanceId: changeIssuance.toString(),
      oldShares: changeShares.toString(),
      pathElements: p2Proof.pathElements.map((x) => x.toString()),
      pathIndices: p2Proof.pathIndices.map((x) => x.toString()),
      newSpendSecret: '0',
      newNoteSalt: '0',
      changeShares: '0',
    },
    SPEND_WASM,
    SPEND_ZKEY,
  );
  const s2 = formatProofForSolidity(p2.proof);
  const exitTx = await vault
    .connect(deployer)
    .privateWithdrawOrHarvest(s2.a, s2.b, s2.c, tree.getRoot(), changeNullifier, changeShares, 0n, ext2);
  const exitRec = await exitTx.wait();
  const totalOut = (await token.balanceOf(params.freshExitAddr)) - freshBefore;
  const remainingShares = await vault.totalShares();
  const quarantinedV = await adapter.quarantinedVTokens();
  const quarantinedU = await adapter.quarantinedUnderlying();
  console.log(`  full exit: totalOut=${ethers.formatEther(totalOut)}, shares=${remainingShares.toString()}, quarantinedV=${quarantinedV.toString()}, gas=${exitRec!.gasUsed.toString()}`);

  if (remainingShares !== 0n) throw new Error(`${params.label}: expected 0 remaining shares`);
  if (rateAfter <= rateBefore) throw new Error(`${params.label}: expected exchangeRateStored to increase`);

  return {
    market: params.label,
    underlying: params.tokenAddr,
    vToken: params.vTokenAddr,
    depositAmountFormatted: ethers.formatEther(params.depositAmount),
    vTokensMinted: vBalAfterDeposit.toString(),
    exchangeRateBefore: rateBefore.toString(),
    exchangeRateAfter: rateAfter.toString(),
    exchangeRateDelta: (rateAfter - rateBefore).toString(),
    blocksMined: 200,
    depositGas: depRec!.gasUsed.toString(),
    partialHarvestGas: harvestRec!.gasUsed.toString(),
    fullExitGas: exitRec!.gasUsed.toString(),
    relayerFeeBps: 50,
    relayerFeePaidFormatted: ethers.formatEther(relayerFeePaid),
    totalRecipientOutFormatted: ethers.formatEther(totalOut),
    remainingShares: remainingShares.toString(),
    quarantinedVTokens: quarantinedV.toString(),
    quarantinedUnderlyingWei: quarantinedU.toString(),
    status: 'PASS',
  };
}

async function main() {
  const forkBlock = await ethers.provider.getBlockNumber();
  console.log(`BSC Mainnet Fork active at block #${forkBlock}`);

  const allSigners = await ethers.getSigners();
  const relayer = allSigners[1];
  const freshExit = allSigners[2];
  if (!relayer || !freshExit) throw new Error('Need at least 3 fork signers');
  const PoseidonT3Factory = await ethers.getContractFactory('PoseidonT3');
  const poseidonT3 = await PoseidonT3Factory.deploy();
  await poseidonT3.waitForDeployment();
  const PoseidonT4Factory = await ethers.getContractFactory('PoseidonT4');
  const poseidonT4 = await PoseidonT4Factory.deploy();
  await poseidonT4.waitForDeployment();
  const SpendVerifierFactory = await ethers.getContractFactory('NoirYieldSpendVerifier');
  const spendVerifier = await SpendVerifierFactory.deploy();
  await spendVerifier.waitForDeployment();
  const AuditVerifierFactory = await ethers.getContractFactory('NoirYieldAuditVerifier');
  const auditVerifier = await AuditVerifierFactory.deploy();
  await auditVerifier.waitForDeployment();

  const baseParams = {
    poseidonT3Addr: await poseidonT3.getAddress(),
    poseidonT4Addr: await poseidonT4.getAddress(),
    spendVerifierAddr: await spendVerifier.getAddress(),
    auditVerifierAddr: await auditVerifier.getAddress(),
    relayerAddr: relayer.address,
    freshExitAddr: freshExit.address,
  };

  const usdcResult = await runMarketFork({
    ...baseParams,
    label: 'Venus vUSDC (BSC Mainnet Fork)',
    tokenAddr: BSC_MAINNET_USDC,
    vTokenAddr: VENUS_MAINNET_VUSDC,
    whaleAddr: USDC_WHALE,
    depositAmount: ethers.parseEther('100'),
    seed: 910001n,
  });

  const usdtResult = await runMarketFork({
    ...baseParams,
    label: 'Venus vUSDT (BSC Mainnet Fork)',
    tokenAddr: BSC_MAINNET_USDT,
    vTokenAddr: VENUS_MAINNET_VUSDT,
    whaleAddr: USDT_WHALE,
    depositAmount: ethers.parseEther('100'),
    seed: 920001n,
  });

  const out = {
    schemaVersion: 1,
    verifiedAt: new Date().toISOString(),
    chainId: 56,
    network: 'bsc-mainnet-hardhat-fork',
    rpcSource: 'https://bsc-rpc.publicnode.com',
    forkBlockNumber: forkBlock,
    replayCommand: 'pnpm --filter @noiryield/contracts test:fork:vusdc',
    note: 'Executed on a local Hardhat fork of live BSC Mainnet Venus Core Pool contracts with zero private keys and zero real funds spent.',
    markets: [usdcResult, usdtResult],
    status: 'VERIFIED',
  };

  const evidenceDir = path.resolve(__dirname, '../../../evidence');
  fs.mkdirSync(evidenceDir, { recursive: true });
  const outPath = path.join(evidenceDir, 'mainnet-fork-vusdc-proof.json');
  fs.writeFileSync(outPath, `${JSON.stringify(out, null, 2)}\n`, 'utf8');
  console.log(`\nSAVED: ${outPath}`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
