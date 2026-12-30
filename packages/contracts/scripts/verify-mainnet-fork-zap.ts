import { ethers, network } from 'hardhat';
import fs from 'fs';
import path from 'path';
import { poseidon2, poseidon3 } from 'poseidon-lite';
import { BN254_R, DOMAIN_VK, deriveChangeIssuanceId } from '@noiryield/zcash-core';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const snarkjs = require('snarkjs');

const BSC_MAINNET_USDC = '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d';
const BSC_MAINNET_USDT = '0x55d398326f99059fF775485246999027B3197955';
const VENUS_MAINNET_VUSDC = '0xecA88125a5ADbe82614ffC12D0DB554E2e2867C8';
const VENUS_MAINNET_VUSDT = '0xfD5840Cd36d94D7229439859C0112a4185BC0255';
const VENUS_MAINNET_VHUSDC = '0x9D2D9592cF8DFbf59107fAab703d08494BE14617';
const VENUS_MAINNET_VHUSDT = '0x18AfDACF30F8671021dec4b78297E39d2FE87226';

const USDC_WHALE = '0x8894E0a0c962CB723c1976a4421c95949bE2D4E3';
const USDT_WHALE = '0xF977814e90dA44bFA03b6295A0616a897441aceC';

const CIRCUITS_BUILD_DIR = path.resolve(__dirname, '../../circuits/build');
const SPEND_WASM = path.join(CIRCUITS_BUILD_DIR, 'NoirYieldSpend_js', 'NoirYieldSpend.wasm');
const SPEND_ZKEY = path.join(CIRCUITS_BUILD_DIR, 'NoirYieldSpend_final.zkey');
const TREE_DEPTH = 12;

function makePre(spendSecret: bigint, noteSalt: bigint) {
  const viewingKey = poseidon2([spendSecret, DOMAIN_VK]);
  const preCommitment = poseidon2([viewingKey, noteSalt]);
  return { spendSecret, noteSalt, viewingKey, preCommitment };
}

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
    params: [address, '0x56BC75E2D63100000'],
  });
  return ethers.getSigner(address);
}

async function runZapFork(params: {
  label: string;
  adapterKind: 'venus' | 'erc4626';
  tokenAddr: string;
  yieldTokenAddr: string;
  whaleAddr: string;
  depositAmount: bigint;
  poseidonT3Addr: string;
  poseidonT4Addr: string;
  spendVerifierAddr: string;
  auditVerifierAddr: string;
  factoryAddr: string;
  relayerAddr: string;
  refundAddr: string;
  freshExitAddr: string;
  seed: bigint;
}) {
  console.log(`\n=== CREATE2 ZAP FORK: ${params.label} (${params.yieldTokenAddr}) ===`);
  const relayerSigner = await ethers.getSigner(params.relayerAddr);
  const factory = await ethers.getContractAt('NoirYieldZapFactory', params.factoryAddr);

  let adapterAddr: string;
  if (params.adapterKind === 'venus') {
    const AdapterFactory = await ethers.getContractFactory('VenusERC20Adapter');
    const adapter = await AdapterFactory.deploy(params.tokenAddr, params.yieldTokenAddr);
    await adapter.waitForDeployment();
    adapterAddr = await adapter.getAddress();

    const VaultFactory = await ethers.getContractFactory('NoirYieldERC20Vault', {
      libraries: { PoseidonT3: params.poseidonT3Addr, PoseidonT4: params.poseidonT4Addr },
    });
    const vault = await VaultFactory.deploy(
      params.tokenAddr,
      params.spendVerifierAddr,
      params.auditVerifierAddr,
      adapterAddr,
      ethers.parseEther('1'),
    );
    await vault.waitForDeployment();
    await (await adapter.setVault(await vault.getAddress())).wait();

    return executeZapLifecycle({ ...params, adapterAddr, vault });
  } else {
    const AdapterFactory = await ethers.getContractFactory('ERC4626YieldAdapter');
    const adapter = await AdapterFactory.deploy(params.tokenAddr, params.yieldTokenAddr);
    await adapter.waitForDeployment();
    adapterAddr = await adapter.getAddress();

    const VaultFactory = await ethers.getContractFactory('NoirYieldERC20Vault', {
      libraries: { PoseidonT3: params.poseidonT3Addr, PoseidonT4: params.poseidonT4Addr },
    });
    const vault = await VaultFactory.deploy(
      params.tokenAddr,
      params.spendVerifierAddr,
      params.auditVerifierAddr,
      adapterAddr,
      ethers.parseEther('1'),
    );
    await vault.waitForDeployment();
    await (await adapter.setVault(await vault.getAddress())).wait();

    return executeZapLifecycle({ ...params, adapterAddr, vault });
  }

  async function executeZapLifecycle(ctx: typeof params & { adapterAddr: string; vault: any }) {
    const token = await ethers.getContractAt('IERC20', ctx.tokenAddr);
    const keys = makePre(ctx.seed, ctx.seed + 1n);
    const latestBlock = await ethers.provider.getBlock('latest');
    const deadline = BigInt((latestBlock?.timestamp ?? 1798600000) + 3600);

    const minAmount = (ctx.depositAmount * 99n) / 100n;
    const minShares = ((await ctx.vault.previewDeposit(minAmount)) * 9950n) / 10000n;
    const zapParams = {
      vault: await ctx.vault.getAddress(),
      asset: ctx.tokenAddr,
      preCommitment: keys.preCommitment,
      refundRecipient: ctx.refundAddr,
      minAmount,
      minShares,
      deadline,
    };

    // 1. Predict deterministic CREATE2 address BEFORE any deployment (0 gas)
    const predictedBox = await factory.predictDepositAddress(zapParams);
    const codeBefore = await ethers.provider.getCode(predictedBox);
    if (codeBefore !== '0x') throw new Error('Expected empty code at predicted address');

    // 2. Simulate NEAR Intents 1Click landing tokens straight on predictedBox
    const whale = await impersonateAndFund(ctx.whaleAddr);
    await (await token.connect(whale).transfer(predictedBox, ctx.depositAmount)).wait();
    await network.provider.request({ method: 'hardhat_stopImpersonatingAccount', params: [ctx.whaleAddr] });

    // 3. Permissionless relayer sweeps 100% into real earning vault shares (0 BNB gas for user)
    const sweepTx = await factory.connect(relayerSigner).sweepAndDeposit(zapParams);
    const sweepRec = await sweepTx.wait();
    const boxBalAfter = await token.balanceOf(predictedBox);
    if (boxBalAfter !== 0n) throw new Error(`Expected 0 idle tokens in box, got ${boxBalAfter}`);

    const depLog = sweepRec!.logs
      .map((l) => {
        try {
          return ctx.vault.interface.parseLog({ topics: [...l.topics], data: l.data });
        } catch {
          return null;
        }
      })
      .find((p: any) => p?.name === 'PrivateYieldDeposit')!;

    const tree = new PoseidonMerkleTree();
    const leaf = BigInt(depLog.args.leaf);
    const issuanceId = BigInt(depLog.args.issuanceId);
    const shares = BigInt(depLog.args.shares);
    tree.insert(leaf);

    console.log(
      `  CREATE2 box=${predictedBox} | swept=${ethers.formatEther(ctx.depositAmount)} | idleAfter=0 | gas=${sweepRec!.gasUsed.toString()}`,
    );

    // Mine 200 blocks & read active underlying value
    const adapterContract = await ethers.getContractAt('IVenusERC20YieldAdapter', ctx.adapterAddr);
    await network.provider.send('hardhat_mine', ['0xc8', '0x1']);
    await (await adapterContract.accrueInterest()).wait();
    const activeUnderlyingAfter = await adapterContract.totalUnderlying();

    // 4. Groth16 partial harvest (30%) bound to 1Click ZEC exit memo hash
    const domain = await ctx.vault.DOMAIN();
    const withdrawShares = (shares * 30n) / 100n;
    const changeShares = shares - withdrawShares;
    const parentNullifier = poseidon3([keys.spendSecret, keys.noteSalt, issuanceId]);
    const changeKeys = makePre(ctx.seed + 100n, ctx.seed + 101n);
    const changeIssuance = deriveChangeIssuanceId(parentNullifier);
    const changeLeaf = poseidon3([
      poseidon2([changeKeys.preCommitment, changeIssuance]),
      changeShares,
      domain,
    ]);

    const ext1 = {
      recipient: ctx.freshExitAddr,
      relayer: ctx.relayerAddr,
      relayerFeeBps: 0n,
      exitMode: 1,
      zecMemoHash: ethers.keccak256(ethers.toUtf8Bytes(`u1-zap-harvest-${ctx.label}`)),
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
    const freshBefore = await token.balanceOf(ctx.freshExitAddr);
    const hTx = await ctx.vault
      .connect(relayerSigner)
      .privateWithdrawOrHarvest(s1.a, s1.b, s1.c, tree.getRoot(), parentNullifier, withdrawShares, changeLeaf, ext1);
    const hRec = await hTx.wait();
    tree.insert(changeLeaf);

    // 5. Full exit of remaining 70%
    const changeNullifier = poseidon3([changeKeys.spendSecret, changeKeys.noteSalt, changeIssuance]);
    const ext2 = {
      recipient: ctx.freshExitAddr,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 1,
      zecMemoHash: ethers.keccak256(ethers.toUtf8Bytes(`u1-zap-exit-${ctx.label}`)),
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
    const eTx = await ctx.vault
      .connect(relayerSigner)
      .privateWithdrawOrHarvest(s2.a, s2.b, s2.c, tree.getRoot(), changeNullifier, changeShares, 0n, ext2);
    const eRec = await eTx.wait();
    const totalOut = (await token.balanceOf(ctx.freshExitAddr)) - freshBefore;
    const remShares = await ctx.vault.totalShares();
    if (remShares !== 0n) throw new Error(`${ctx.label}: expected 0 remaining shares, got ${remShares}`);

    console.log(
      `  after200Blocks=${ethers.formatEther(activeUnderlyingAfter)} | totalOut=${ethers.formatEther(totalOut)} | remShares=0 | harvestGas=${hRec!.gasUsed} | exitGas=${eRec!.gasUsed}`,
    );

    return {
      market: ctx.label,
      adapterKind: ctx.adapterKind,
      underlying: ctx.tokenAddr,
      yieldToken: ctx.yieldTokenAddr,
      predictedCreate2Box: predictedBox,
      depositAmountFormatted: ethers.formatEther(ctx.depositAmount),
      boxIdleBalanceAfterSweep: boxBalAfter.toString(),
      activeUnderlyingAfter200Blocks: ethers.formatEther(activeUnderlyingAfter),
      totalRecipientOutFormatted: ethers.formatEther(totalOut),
      remainingShares: remShares.toString(),
      sweepAndDepositGas: sweepRec!.gasUsed.toString(),
      partialHarvestGas: hRec!.gasUsed.toString(),
      fullExitGas: eRec!.gasUsed.toString(),
      status: 'PASS',
    };
  }
}

async function main() {
  const forkBlock = await ethers.provider.getBlockNumber();
  console.log(`BSC Mainnet CREATE2 Zap Fork active at block #${forkBlock}`);

  const [, relayer, refund, freshExit] = await ethers.getSigners();
  const PoseidonT3 = await (await ethers.getContractFactory('PoseidonT3')).deploy();
  const PoseidonT4 = await (await ethers.getContractFactory('PoseidonT4')).deploy();
  const SpendVerifier = await (await ethers.getContractFactory('NoirYieldSpendVerifier')).deploy();
  const AuditVerifier = await (await ethers.getContractFactory('NoirYieldAuditVerifier')).deploy();
  const Factory = await (await ethers.getContractFactory('NoirYieldZapFactory')).deploy();
  await Promise.all([
    PoseidonT3.waitForDeployment(),
    PoseidonT4.waitForDeployment(),
    SpendVerifier.waitForDeployment(),
    AuditVerifier.waitForDeployment(),
    Factory.waitForDeployment(),
  ]);

  const base = {
    poseidonT3Addr: await PoseidonT3.getAddress(),
    poseidonT4Addr: await PoseidonT4.getAddress(),
    spendVerifierAddr: await SpendVerifier.getAddress(),
    auditVerifierAddr: await AuditVerifier.getAddress(),
    factoryAddr: await Factory.getAddress(),
    relayerAddr: relayer!.address,
    refundAddr: refund!.address,
    freshExitAddr: freshExit!.address,
  };

  const venusRes = await runZapFork({
    ...base,
    label: 'CREATE2 Zap → Venus vUSDC (Mainnet Fork)',
    adapterKind: 'venus',
    tokenAddr: BSC_MAINNET_USDC,
    yieldTokenAddr: VENUS_MAINNET_VUSDC,
    whaleAddr: USDC_WHALE,
    depositAmount: ethers.parseEther('25'),
    seed: 930001n,
  });

  const vusdtRes = await runZapFork({
    ...base,
    label: 'CREATE2 Zap → Venus vUSDT (Mainnet Fork)',
    adapterKind: 'venus',
    tokenAddr: BSC_MAINNET_USDT,
    yieldTokenAddr: VENUS_MAINNET_VUSDT,
    whaleAddr: USDT_WHALE,
    depositAmount: ethers.parseEther('25'),
    seed: 940001n,
  });

  const vhusdcRes = await runZapFork({
    ...base,
    label: 'CREATE2 Zap → Venus Liquidity Hub vhUSDC (ERC-4626 Mainnet Fork)',
    adapterKind: 'erc4626',
    tokenAddr: BSC_MAINNET_USDC,
    yieldTokenAddr: VENUS_MAINNET_VHUSDC,
    whaleAddr: USDC_WHALE,
    depositAmount: ethers.parseEther('25'),
    seed: 950001n,
  });

  const vhusdtRes = await runZapFork({
    ...base,
    label: 'CREATE2 Zap → Venus Liquidity Hub vhUSDT (ERC-4626 Mainnet Fork)',
    adapterKind: 'erc4626',
    tokenAddr: BSC_MAINNET_USDT,
    yieldTokenAddr: VENUS_MAINNET_VHUSDT,
    whaleAddr: USDT_WHALE,
    depositAmount: ethers.parseEther('25'),
    seed: 960001n,
  });

  const out = {
    schemaVersion: 1,
    verifiedAt: new Date().toISOString(),
    chainId: 56,
    network: 'bsc-mainnet-hardhat-fork',
    forkBlockNumber: forkBlock,
    replayCommand: 'pnpm --filter @noiryield/contracts test:fork:zap',
    note: 'Tests ownerless CREATE2 auto-deposit Zap directly into live BSC Mainnet Venus vUSDC, Venus vUSDT, Venus Liquidity Hub vhUSDC (ERC-4626), and Venus Liquidity Hub vhUSDT (ERC-4626), followed by Groth16 partial harvest & full exit with zero idle balance.',
    markets: [venusRes, vusdtRes, vhusdcRes, vhusdtRes],
    status: 'VERIFIED',
  };

  const outPath = path.resolve(__dirname, '../../../evidence/mainnet-fork-zap-proof.json');
  fs.writeFileSync(outPath, `${JSON.stringify(out, null, 2)}\n`, 'utf8');
  console.log(`\nSAVED: ${outPath}`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
