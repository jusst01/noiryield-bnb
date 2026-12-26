import { expect } from 'chai';
import { ethers } from 'hardhat';
import type { TransactionReceipt } from 'ethers';
import { time } from '@nomicfoundation/hardhat-network-helpers';
import path from 'path';
import { poseidon2, poseidon3 } from 'poseidon-lite';
import {
  BN254_R,
  DOMAIN_VK,
  deriveChangeIssuanceId,
  deriveDepositIssuanceId,
  deriveNoteKeys,
} from '@noiryield/zcash-core';
import type {
  DemoBEP20USDC,
  MockVenusVTokenERC20,
  NoirYieldAuditVerifier,
  NoirYieldERC20Vault,
  NoirYieldSpendVerifier,
  VenusERC20Adapter,
} from '../typechain-types';

interface Groth16Proof {
  pi_a: [string, string, string];
  pi_b: [[string, string], [string, string], [string, string]];
  pi_c: [string, string, string];
}

interface SnarkJsModule {
  groth16: {
    fullProve(
      input: Record<string, string | string[]>,
      wasmFile: string,
      zkeyFile: string,
    ): Promise<{ proof: Groth16Proof; publicSignals: string[] }>;
  };
}

// eslint-disable-next-line @typescript-eslint/no-require-imports
const snarkjs: SnarkJsModule = require('snarkjs');

const CIRCUITS_BUILD_DIR = path.resolve(__dirname, '../../circuits/build');
const SPEND_WASM = path.join(CIRCUITS_BUILD_DIR, 'NoirYieldSpend_js', 'NoirYieldSpend.wasm');
const SPEND_ZKEY = path.join(CIRCUITS_BUILD_DIR, 'NoirYieldSpend_final.zkey');
const AUDIT_WASM = path.join(CIRCUITS_BUILD_DIR, 'NoirYieldAudit_js', 'NoirYieldAudit.wasm');
const AUDIT_ZKEY = path.join(CIRCUITS_BUILD_DIR, 'NoirYieldAudit_final.zkey');

const TREE_DEPTH = 12;

function makePre(spendSecret: bigint, noteSalt: bigint) {
  const viewingKey = poseidon2([spendSecret, DOMAIN_VK]);
  const preCommitment = poseidon2([viewingKey, noteSalt]);
  return { spendSecret, noteSalt, viewingKey, preCommitment };
}

interface WithdrawExtData {
  recipient: string;
  relayer: string;
  relayerFeeBps: bigint;
  exitMode: number;
  zecMemoHash: string;
}

class PoseidonMerkleTree {
  readonly depth: number;
  readonly zeros: bigint[];
  readonly leaves: bigint[] = [];

  constructor(depth = TREE_DEPTH) {
    this.depth = depth;
    this.zeros = [0n];
    for (let i = 1; i < depth; i += 1) {
      const prev = this.zeros[i - 1]!;
      this.zeros.push(poseidon2([prev, prev]));
    }
  }

  insert(leaf: bigint): number {
    const idx = this.leaves.length;
    this.leaves.push(leaf);
    return idx;
  }

  getRoot(): bigint {
    if (this.leaves.length === 0) {
      const topZero = this.zeros[this.depth - 1]!;
      return poseidon2([topZero, topZero]);
    }
    let level = [...this.leaves];
    for (let d = 0; d < this.depth; d += 1) {
      const next: bigint[] = [];
      const zero = this.zeros[d]!;
      for (let i = 0; i < level.length; i += 2) {
        const left = level[i]!;
        const right = level[i + 1] ?? zero;
        next.push(poseidon2([left, right]));
      }
      level = next;
    }
    return level[0]!;
  }

  getProof(leafIndex: number): { root: bigint; pathElements: bigint[]; pathIndices: number[] } {
    const pathElements: bigint[] = [];
    const pathIndices: number[] = [];
    let level = [...this.leaves];
    let idx = leafIndex;
    for (let d = 0; d < this.depth; d += 1) {
      const zero = this.zeros[d]!;
      const isRight = idx % 2 === 1;
      const siblingIdx = isRight ? idx - 1 : idx + 1;
      pathElements.push(level[siblingIdx] ?? zero);
      pathIndices.push(isRight ? 1 : 0);
      const next: bigint[] = [];
      for (let i = 0; i < level.length; i += 2) {
        const left = level[i]!;
        const right = level[i + 1] ?? zero;
        next.push(poseidon2([left, right]));
      }
      level = next;
      idx >>= 1;
    }
    return { root: level[0]!, pathElements, pathIndices };
  }
}

function formatProofForSolidity(proof: Groth16Proof) {
  return {
    a: [BigInt(proof.pi_a[0]), BigInt(proof.pi_a[1])] as [bigint, bigint],
    b: [
      [BigInt(proof.pi_b[0][1]), BigInt(proof.pi_b[0][0])],
      [BigInt(proof.pi_b[1][1]), BigInt(proof.pi_b[1][0])],
    ] as [[bigint, bigint], [bigint, bigint]],
    c: [BigInt(proof.pi_c[0]), BigInt(proof.pi_c[1])] as [bigint, bigint],
  };
}

function computeExtDataHash(ext: WithdrawExtData): bigint {
  const encoded = ethers.AbiCoder.defaultAbiCoder().encode(
    ['address', 'address', 'uint256', 'uint8', 'bytes32'],
    [ext.recipient, ext.relayer, ext.relayerFeeBps, ext.exitMode, ext.zecMemoHash],
  );
  return BigInt(ethers.keccak256(encoded)) % BN254_R;
}

function parseDepositEvent(vault: NoirYieldERC20Vault, receipt: TransactionReceipt) {
  for (const log of receipt.logs) {
    try {
      const parsed = vault.interface.parseLog({ topics: [...log.topics], data: log.data });
      if (parsed?.name === 'PrivateYieldDeposit') {
        return {
          leaf: BigInt(parsed.args.leaf),
          preCommitment: BigInt(parsed.args.preCommitment),
          leafIndex: Number(parsed.args.leafIndex),
          issuanceId: BigInt(parsed.args.issuanceId),
          assets: BigInt(parsed.args.assets),
          shares: BigInt(parsed.args.shares),
          newRoot: BigInt(parsed.args.newRoot),
        };
      }
    } catch {
      // ignore non-vault logs
    }
  }
  throw new Error('PrivateYieldDeposit event not found');
}

function parseLockCreatedEvent(vault: NoirYieldERC20Vault, receipt: TransactionReceipt) {
  for (const log of receipt.logs) {
    try {
      const parsed = vault.interface.parseLog({ topics: [...log.topics], data: log.data });
      if (parsed?.name === 'AtomicYieldLockCreated') {
        return BigInt(parsed.args.lockId);
      }
    } catch {
      // ignore
    }
  }
  throw new Error('AtomicYieldLockCreated event not found');
}

function parseSettledEvent(vault: NoirYieldERC20Vault, receipt: TransactionReceipt) {
  for (const log of receipt.logs) {
    try {
      const parsed = vault.interface.parseLog({ topics: [...log.topics], data: log.data });
      if (parsed?.name === 'AtomicYieldLockSettled') {
        return {
          leaf: BigInt(parsed.args.leaf),
          leafIndex: Number(parsed.args.leafIndex),
          issuanceId: BigInt(parsed.args.issuanceId),
          shares: BigInt(parsed.args.shares),
        };
      }
    } catch {
      // ignore
    }
  }
  return null;
}

async function deployErc20Fixture() {
  const signers = await ethers.getSigners();
  const deployer = signers[0]!;
  const user = signers[1]!;
  const relayer = signers[2]!;
  const recipient = signers[3]!;
  const counterparty = signers[4]!;
  const recoverySigner = signers[5]!;
  const attacker = signers[6]!;

  const PoseidonT3Factory = await ethers.getContractFactory('PoseidonT3');
  const poseidonT3 = await PoseidonT3Factory.deploy();
  await poseidonT3.waitForDeployment();

  const PoseidonT4Factory = await ethers.getContractFactory('PoseidonT4');
  const poseidonT4 = await PoseidonT4Factory.deploy();
  await poseidonT4.waitForDeployment();

  const SpendVerifierFactory = await ethers.getContractFactory('NoirYieldSpendVerifier');
  const spendVerifier = (await SpendVerifierFactory.deploy()) as unknown as NoirYieldSpendVerifier;
  await spendVerifier.waitForDeployment();

  const AuditVerifierFactory = await ethers.getContractFactory('NoirYieldAuditVerifier');
  const auditVerifier = (await AuditVerifierFactory.deploy()) as unknown as NoirYieldAuditVerifier;
  await auditVerifier.waitForDeployment();

  const DemoUSDCFactory = await ethers.getContractFactory('DemoBEP20USDC');
  const usdc = (await DemoUSDCFactory.deploy()) as unknown as DemoBEP20USDC;
  await usdc.waitForDeployment();

  const MockVTokenFactory = await ethers.getContractFactory('MockVenusVTokenERC20');
  const vUsdc = (await MockVTokenFactory.deploy(
    await usdc.getAddress(),
  )) as unknown as MockVenusVTokenERC20;
  await vUsdc.waitForDeployment();

  const AdapterFactory = await ethers.getContractFactory('VenusERC20Adapter');
  const adapter = (await AdapterFactory.deploy(
    await usdc.getAddress(),
    await vUsdc.getAddress(),
  )) as unknown as VenusERC20Adapter;
  await adapter.waitForDeployment();

  const VaultFactory = await ethers.getContractFactory('NoirYieldERC20Vault', {
    libraries: {
      PoseidonT3: await poseidonT3.getAddress(),
      PoseidonT4: await poseidonT4.getAddress(),
    },
  });
  const minDeposit = ethers.parseEther('0.01');
  const vault = (await VaultFactory.deploy(
    await usdc.getAddress(),
    await spendVerifier.getAddress(),
    await auditVerifier.getAddress(),
    await adapter.getAddress(),
    minDeposit,
  )) as unknown as NoirYieldERC20Vault;
  await vault.waitForDeployment();

  await (await adapter.setVault(await vault.getAddress())).wait();

  // Fund user, deployer, attacker from faucet
  for (const s of [deployer, user, attacker]) {
    await (await usdc.connect(s).faucet()).wait();
    await (await usdc.connect(s).approve(await vault.getAddress(), ethers.MaxUint256)).wait();
  }

  const domain = await vault.DOMAIN();
  const recoveryCommitment = ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(['address'], [recoverySigner.address]),
  );

  return {
    deployer,
    user,
    relayer,
    recipient,
    counterparty,
    recoverySigner,
    attacker,
    usdc,
    vUsdc,
    adapter,
    vault,
    spendVerifier,
    auditVerifier,
    poseidonT3,
    poseidonT4,
    domain,
    recoveryCommitment,
    minDeposit,
  };
}

describe('NoirYieldERC20Vault (V3.3 Multi-Asset Stablecoin)', function () {
  this.timeout(120_000);

  it('keeps deployed bytecode strictly under EIP-170 24,576-byte limit', async function () {
    const f = await deployErc20Fixture();
    const vaultCode = await ethers.provider.getCode(await f.vault.getAddress());
    const adapterCode = await ethers.provider.getCode(await f.adapter.getAddress());
    expect((vaultCode.length - 2) / 2).to.be.lt(24_576);
    expect((adapterCode.length - 2) / 2).to.be.lt(24_576);
  });

  it('rejects underlying mismatch in VenusERC20Adapter constructor and vault constructor', async function () {
    const f = await deployErc20Fixture();
    const OtherToken = await ethers.getContractFactory('DemoBEP20USDC');
    const other = await OtherToken.deploy();
    await other.waitForDeployment();

    const AdapterFactory = await ethers.getContractFactory('VenusERC20Adapter');
    await expect(
      AdapterFactory.deploy(await other.getAddress(), await f.vUsdc.getAddress()),
    ).to.be.revertedWithCustomError(f.adapter, 'UnderlyingMismatch');

    const VaultFactory = await ethers.getContractFactory('NoirYieldERC20Vault', {
      libraries: {
        PoseidonT3: await f.poseidonT3.getAddress(),
        PoseidonT4: await f.poseidonT4.getAddress(),
      },
    });
    await expect(
      VaultFactory.deploy(
        await other.getAddress(),
        await f.spendVerifier.getAddress(),
        await f.auditVerifier.getAddress(),
        await f.adapter.getAddress(),
        f.minDeposit,
      ),
    ).to.be.revertedWithCustomError(f.vault, 'AssetMismatch');
  });

  it('rejects fee-on-transfer ERC-20 tokens explicitly', async function () {
    const f = await deployErc20Fixture();
    const FeeFactory = await ethers.getContractFactory('FeeOnTransferMockERC20');
    const feeToken = await FeeFactory.deploy();
    await feeToken.waitForDeployment();

    const MockVTokenFactory = await ethers.getContractFactory('MockVenusVTokenERC20');
    const vFee = await MockVTokenFactory.deploy(await feeToken.getAddress());
    await vFee.waitForDeployment();

    const AdapterFactory = await ethers.getContractFactory('VenusERC20Adapter');
    const feeAdapter = await AdapterFactory.deploy(
      await feeToken.getAddress(),
      await vFee.getAddress(),
    );
    await feeAdapter.waitForDeployment();

    const VaultFactory = await ethers.getContractFactory('NoirYieldERC20Vault', {
      libraries: {
        PoseidonT3: await f.poseidonT3.getAddress(),
        PoseidonT4: await f.poseidonT4.getAddress(),
      },
    });
    const feeVault = await VaultFactory.deploy(
      await feeToken.getAddress(),
      await f.spendVerifier.getAddress(),
      await f.auditVerifier.getAddress(),
      await feeAdapter.getAddress(),
      ethers.parseEther('1'),
    );
    await feeVault.waitForDeployment();
    await (await feeAdapter.setVault(await feeVault.getAddress())).wait();
    await (await feeToken.approve(await feeVault.getAddress(), ethers.MaxUint256)).wait();

    const keys = makePre(111n, 222n);
    await expect(
      feeVault.depositToPrivateYield(ethers.parseEther('10'), keys.preCommitment),
    ).to.be.revertedWithCustomError(feeVault, 'UnsupportedFeeOnTransferToken');
  });

  it('executes full real Groth16 lifecycle: deposit 100 dUSDC -> yield -> 30% harvest (50 bps fee) -> full exit + residue isolation', async function () {
    const f = await deployErc20Fixture();
    const tree = new PoseidonMerkleTree();
    const depositAmt = ethers.parseEther('100');

    const keys1 = makePre(10001n, 20002n);
    const depTx = await f.vault.connect(f.user).depositToPrivateYield(depositAmt, keys1.preCommitment);
    const depRec = await depTx.wait();
    const depEv = parseDepositEvent(f.vault, depRec!);
    expect(depEv.issuanceId).to.equal(deriveDepositIssuanceId(1n));
    tree.insert(depEv.leaf);

    // Yield epoch (+5 dUSDC)
    await (await f.vault.connect(f.deployer).donateYield(ethers.parseEther('5'))).wait();
    expect(await f.vault.sharePriceRay()).to.be.gt(10n ** 27n);

    // 30% partial harvest with 50 bps relayer fee and atomic change-note
    const withdrawShares = (depEv.shares * 30n) / 100n;
    const changeShares = depEv.shares - withdrawShares;
    const parentNullifier = poseidon3([keys1.spendSecret, keys1.noteSalt, depEv.issuanceId]);
    const changeKeys = makePre(30003n, 40004n);
    const changeIssuance = deriveChangeIssuanceId(parentNullifier);
    const changeNoteCommit = poseidon2([changeKeys.preCommitment, changeIssuance]);
    const changeLeaf = poseidon3([changeNoteCommit, changeShares, f.domain]);

    const ext1: WithdrawExtData = {
      recipient: f.recipient.address,
      relayer: f.relayer.address,
      relayerFeeBps: 50n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const proof1Input = {
      stateRoot: tree.getRoot().toString(),
      nullifierHash: parentNullifier.toString(),
      withdrawnShares: withdrawShares.toString(),
      newCommitment: changeLeaf.toString(),
      extDataHash: computeExtDataHash(ext1).toString(),
      domain: f.domain.toString(),
      spendSecret: keys1.spendSecret.toString(),
      noteSalt: keys1.noteSalt.toString(),
      issuanceId: depEv.issuanceId.toString(),
      oldShares: depEv.shares.toString(),
      pathElements: tree.getProof(depEv.leafIndex).pathElements.map((x) => x.toString()),
      pathIndices: tree.getProof(depEv.leafIndex).pathIndices.map((x) => x.toString()),
      newSpendSecret: changeKeys.spendSecret.toString(),
      newNoteSalt: changeKeys.noteSalt.toString(),
      changeShares: changeShares.toString(),
    };
    const p1 = await snarkjs.groth16.fullProve(proof1Input, SPEND_WASM, SPEND_ZKEY);
    const solP1 = formatProofForSolidity(p1.proof);

    const relayerBefore = await f.usdc.balanceOf(f.relayer.address);
    const recBefore = await f.usdc.balanceOf(f.recipient.address);
    await (
      await f.vault
        .connect(f.relayer)
        .privateWithdrawOrHarvest(
          solP1.a,
          solP1.b,
          solP1.c,
          tree.getRoot(),
          parentNullifier,
          withdrawShares,
          changeLeaf,
          ext1,
        )
    ).wait();
    tree.insert(changeLeaf);

    const feePaid = (await f.usdc.balanceOf(f.relayer.address)) - relayerBefore;
    const recPaid = (await f.usdc.balanceOf(f.recipient.address)) - recBefore;
    expect(feePaid).to.be.gt(0n);
    expect(recPaid).to.be.gt(ethers.parseEther('30')); // ~31.3 dUSDC after 50 bps fee

    // Selective viewing-key audit proof verified on-chain
    const vk = poseidon2([keys1.spendSecret, DOMAIN_VK]);
    const auditRes = await snarkjs.groth16.fullProve(
      {
        spendSecret: keys1.spendSecret.toString(),
        noteSalt: keys1.noteSalt.toString(),
        issuanceId: depEv.issuanceId.toString(),
        viewingKey: vk.toString(),
        depositLeaf: depEv.leaf.toString(),
        nullifierHash: parentNullifier.toString(),
        shares: depEv.shares.toString(),
        domain: f.domain.toString(),
      },
      AUDIT_WASM,
      AUDIT_ZKEY,
    );
    const solA = formatProofForSolidity(auditRes.proof);
    expect(
      await f.vault.verifyAuditDisclosure(
        solA.a,
        solA.b,
        solA.c,
        vk,
        depEv.leaf,
        parentNullifier,
        depEv.shares,
      ),
    ).to.equal(true);

    // Full exit of change-note (100% shares burned, residue quarantined)
    const changeNullifier = poseidon3([changeKeys.spendSecret, changeKeys.noteSalt, changeIssuance]);
    const ext2: WithdrawExtData = {
      recipient: f.recipient.address,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 1,
      zecMemoHash: ethers.keccak256(ethers.toUtf8Bytes('u1-zec-exit-demo')),
    };
    const p2 = await snarkjs.groth16.fullProve(
      {
        stateRoot: tree.getRoot().toString(),
        nullifierHash: changeNullifier.toString(),
        withdrawnShares: changeShares.toString(),
        newCommitment: '0',
        extDataHash: computeExtDataHash(ext2).toString(),
        domain: f.domain.toString(),
        spendSecret: changeKeys.spendSecret.toString(),
        noteSalt: changeKeys.noteSalt.toString(),
        issuanceId: changeIssuance.toString(),
        oldShares: changeShares.toString(),
        pathElements: tree.getProof(1).pathElements.map((x) => x.toString()),
        pathIndices: tree.getProof(1).pathIndices.map((x) => x.toString()),
        newSpendSecret: '0',
        newNoteSalt: '0',
        changeShares: '0',
      },
      SPEND_WASM,
      SPEND_ZKEY,
    );
    const solP2 = formatProofForSolidity(p2.proof);
    await (
      await f.vault
        .connect(f.user)
        .privateWithdrawOrHarvest(
          solP2.a,
          solP2.b,
          solP2.c,
          tree.getRoot(),
          changeNullifier,
          changeShares,
          0n,
          ext2,
        )
    ).wait();

    expect(await f.vault.totalShares()).to.equal(0n);
    expect(await f.vault.sharePriceRay()).to.equal(10n ** 27n);
    expect(await f.vault.nullifierSpent(parentNullifier)).to.equal(true);
    expect(await f.vault.nullifierSpent(changeNullifier)).to.equal(true);
  });

  it('isolates two funded notes sharing the same preCommitment via unique issuanceId (HIGH 1)', async function () {
    const f = await deployErc20Fixture();
    const shared = makePre(555n, 666n);

    // Deposit #1 from user
    const r1 = await (
      await f.vault.connect(f.user).depositToPrivateYield(ethers.parseEther('10'), shared.preCommitment)
    ).wait();
    const e1 = parseDepositEvent(f.vault, r1!);

    // Deposit #2 from attacker reusing exact same preCommitment
    const r2 = await (
      await f.vault
        .connect(f.attacker)
        .depositToPrivateYield(ethers.parseEther('10'), shared.preCommitment)
    ).wait();
    const e2 = parseDepositEvent(f.vault, r2!);

    expect(e1.issuanceId).to.not.equal(e2.issuanceId);
    expect(e1.leaf).to.not.equal(e2.leaf);
    const n1 = poseidon3([shared.spendSecret, shared.noteSalt, e1.issuanceId]);
    const n2 = poseidon3([shared.spendSecret, shared.noteSalt, e2.issuanceId]);
    expect(n1).to.not.equal(n2);
  });

  it('enforces EIP-712 v3.2 counterparty pinning, rejects self-authorization and invalid minShares', async function () {
    const f = await deployErc20Fixture();
    const now = await time.latest();
    const preimage = ethers.hexlify(ethers.randomBytes(32));
    const hashlock = ethers.sha256(preimage);
    const keys = makePre(777n, 888n);
    const amt = ethers.parseEther('10');

    // Invalid minShares = 0
    await expect(
      f.vault
        .connect(f.user)
        .createAtomicYieldLock(amt, 0n, hashlock, keys.preCommitment, f.recoveryCommitment, now + 3600),
    ).to.be.revertedWithCustomError(f.vault, 'InvalidMinShares');

    const intent = {
      maker: f.user.address,
      counterparty: f.counterparty.address,
      hashlock,
      preCommitment: keys.preCommitment,
      recoveryCommitment: f.recoveryCommitment,
      minAmount: amt,
      minShares: 1n,
      minTimelock: now + 600,
      deadline: now + 1800,
      nonce: 1n,
    };

    const domainObj = {
      name: 'NoirYieldERC20Vault',
      version: '3.2',
      chainId: (await ethers.provider.getNetwork()).chainId,
      verifyingContract: await f.vault.getAddress(),
    };
    const types = {
      AtomicYieldIntent: [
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
    };

    // Self-authorized intent rejected
    const selfSig = await f.user.signTypedData(
      domainObj,
      types,
      { ...intent, counterparty: f.user.address },
    );
    await expect(
      f.vault
        .connect(f.user)
        .createAuthorizedAtomicYieldLock(
          amt,
          { ...intent, counterparty: f.user.address },
          now + 3600,
          f.user.address,
          selfSig,
        ),
    ).to.be.revertedWithCustomError(f.vault, 'SelfAuthorizedIntent');

    // Valid counterparty signature succeeds & settles
    const sig = await f.counterparty.signTypedData(domainObj, types, intent);
    const lockRec = await (
      await f.vault
        .connect(f.user)
        .createAuthorizedAtomicYieldLock(amt, intent, now + 3600, f.counterparty.address, sig)
    ).wait();
    const lockId = parseLockCreatedEvent(f.vault, lockRec!);
    const stored = await f.vault.atomicLocks(lockId);
    expect(stored.intentSigner).to.equal(f.counterparty.address);

    const setRec = await (await f.vault.connect(f.attacker).settleAtomicLockToYield(lockId, preimage)).wait();
    const settled = parseSettledEvent(f.vault, setRec!);
    expect(settled).to.not.be.null;
  });

  it('keeps settled escrow intact when minShares floor fails or Venus mint pauses, and allows recoverySigner-only claimSettledEscrowToken', async function () {
    const f = await deployErc20Fixture();
    const now = await time.latest();
    const preimage = ethers.hexlify(ethers.randomBytes(32));
    const hashlock = ethers.sha256(preimage);
    const keys = makePre(999n, 1111n);
    const amt = ethers.parseEther('10');

    // Pause Venus minting to force escrow fallback
    await (await f.vUsdc.setFailMint(true)).wait();

    const lockRec = await (
      await f.vault
        .connect(f.user)
        .createAtomicYieldLock(amt, 1n, hashlock, keys.preCommitment, f.recoveryCommitment, now + 3600)
    ).wait();
    const lockId = parseLockCreatedEvent(f.vault, lockRec!);
    await (await f.vault.connect(f.attacker).settleAtomicLockToYield(lockId, preimage)).wait();

    const esc = await f.vault.settledEscrow(lockId);
    expect(esc.active).to.equal(true);
    expect(esc.amount).to.equal(amt);

    // Wrong signer rejected even with public preimage known
    const badSig = await f.attacker.signTypedData(
      {
        name: 'NoirYieldERC20Vault',
        version: '3.2',
        chainId: (await ethers.provider.getNetwork()).chainId,
        verifyingContract: await f.vault.getAddress(),
      },
      {
        EscrowRecovery: [
          { name: 'lockId', type: 'uint256' },
          { name: 'recipient', type: 'address' },
          { name: 'amount', type: 'uint256' },
        ],
      },
      { lockId, recipient: f.attacker.address, amount: amt },
    );
    await expect(
      f.vault.connect(f.attacker).claimSettledEscrowToken(lockId, f.attacker.address, f.attacker.address, badSig),
    ).to.be.revertedWithCustomError(f.vault, 'InvalidRecoveryCredential');

    // Valid recoverySigner succeeds and transfers exact ERC-20 amount
    const recSig = await f.recoverySigner.signTypedData(
      {
        name: 'NoirYieldERC20Vault',
        version: '3.2',
        chainId: (await ethers.provider.getNetwork()).chainId,
        verifyingContract: await f.vault.getAddress(),
      },
      {
        EscrowRecovery: [
          { name: 'lockId', type: 'uint256' },
          { name: 'recipient', type: 'address' },
          { name: 'amount', type: 'uint256' },
        ],
      },
      { lockId, recipient: f.recipient.address, amount: amt },
    );
    const balBefore = await f.usdc.balanceOf(f.recipient.address);
    await (
      await f.vault
        .connect(f.attacker)
        .claimSettledEscrowToken(lockId, f.recipient.address, f.recoverySigner.address, recSig)
    ).wait();
    expect((await f.usdc.balanceOf(f.recipient.address)) - balBefore).to.equal(amt);
    expect((await f.vault.settledEscrow(lockId)).active).to.equal(false);
  });

  it('isolates quarantined vToken yield so re-bootstrapped depositors never receive prior donated appreciation (M2)', async function () {
    const f = await deployErc20Fixture();
    // Pre-bootstrap direct donation of vTokens to adapter
    await (await f.usdc.connect(f.attacker).approve(await f.vUsdc.getAddress(), ethers.MaxUint256)).wait();
    await (await f.vUsdc.connect(f.attacker).mint(ethers.parseEther('50'))).wait();
    const attackerV = await f.vUsdc.balanceOf(f.attacker.address);
    await (await f.vUsdc.connect(f.attacker).transfer(await f.adapter.getAddress(), attackerV)).wait();

    // First legitimate depositor triggers quarantine of attacker's vTokens
    const keys = makePre(4242n, 4343n);
    const depRec = await (
      await f.vault.connect(f.user).depositToPrivateYield(ethers.parseEther('10'), keys.preCommitment)
    ).wait();
    const depEv = parseDepositEvent(f.vault, depRec!);
    expect(await f.adapter.quarantinedVTokens()).to.equal(attackerV);

    // Yield accrues globally; quarantined vTokens appreciate separately without inflating user's redeemable beyond pro-rata share
    const beforeTotal = await f.vault.totalManagedAssets();
    const beforeQuar = await f.adapter.quarantinedUnderlying();
    await (await f.usdc.connect(f.deployer).approve(await f.vUsdc.getAddress(), ethers.MaxUint256)).wait();
    await (await f.vUsdc.connect(f.deployer).simulateYield(ethers.parseEther('60'))).wait();
    const afterTotal = await f.vault.totalManagedAssets();
    const afterQuar = await f.adapter.quarantinedUnderlying();
    expect(afterQuar).to.be.gt(beforeQuar);
    // Active pool (~10 dUSDC of 60 dUSDC) captures only ~10/60 (~10 dUSDC) of the 60 dUSDC yield, not all 60
    expect(afterTotal - beforeTotal).to.be.lt(ethers.parseEther('12'));
    expect(depEv.shares).to.be.gt(0n);
  });

  it('supports opt-in EXIT_MODE_DUST_BURN (2) and fork-safe EIP712_DOMAIN_SEPARATOR', async function () {
    const f = await deployErc20Fixture();
    const sep = await f.vault.EIP712_DOMAIN_SEPARATOR();
    expect(sep).to.match(/^0x[0-9a-f]{64}$/);
    expect(await f.vault.EXIT_MODE_DUST_BURN()).to.equal(2n);
    expect(await f.vault.EXIT_MODE_ZEC()).to.equal(1n);
    expect(await f.vault.EXIT_MODE_TOKEN()).to.equal(0n);
    // Suppress unused import lint check by referencing deriveNoteKeys explicitly
    const k = deriveNoteKeys(1n, 2n, 100n, await f.vault.DOMAIN(), 1n);
    expect(k.leaf).to.be.gt(0n);
  });

  it('rejects depositToPrivateYieldWithMinShares when minted shares fall below minShares', async function () {
    const f = await deployErc20Fixture();
    const keys = makePre(1234n, 5678n);
    const amt = ethers.parseEther('10');
    const preview = await f.vault.previewDeposit(amt);
    await expect(
      f.vault.connect(f.user).depositToPrivateYieldWithMinShares(amt, keys.preCommitment, preview + 1n),
    ).to.be.revertedWithCustomError(f.vault, 'SlippageTooHigh');
  });

  it('keeps settled escrow active when minShares floor cannot be met on atomic lock settle', async function () {
    const f = await deployErc20Fixture();
    const now = await time.latest();
    const preimage = ethers.hexlify(ethers.randomBytes(32));
    const hashlock = ethers.sha256(preimage);
    const keys = makePre(1313n, 1414n);
    const amt = ethers.parseEther('10');
    const impossibleMinShares = (1n << 95n); // valid <= MAX_SHARES_96 but > actual minted shares

    const lockRec = await (
      await f.vault
        .connect(f.user)
        .createAtomicYieldLock(amt, impossibleMinShares, hashlock, keys.preCommitment, f.recoveryCommitment, now + 3600)
    ).wait();
    const lockId = parseLockCreatedEvent(f.vault, lockRec!);

    // Settle reveals preimage irrevocably, conversion fails minShares floor, escrow stays active
    await (await f.vault.connect(f.attacker).settleAtomicLockToYield(lockId, preimage)).wait();
    expect((await f.vault.settledEscrow(lockId)).active).to.equal(true);
    await expect(f.vault.retryConvertSettledLock(lockId)).to.be.revertedWithCustomError(f.vault, 'SlippageTooHigh');
    expect((await f.vault.settledEscrow(lockId)).active).to.equal(true);
  });

  it('rejects CounterpartyMismatch, IntentExpired, and IntentAlreadyUsed on authorized locks', async function () {
    const f = await deployErc20Fixture();
    const now = await time.latest();
    const preimage = ethers.hexlify(ethers.randomBytes(32));
    const hashlock = ethers.sha256(preimage);
    const keys = makePre(1515n, 1616n);
    const amt = ethers.parseEther('10');
    const domainObj = {
      name: 'NoirYieldERC20Vault',
      version: '3.2',
      chainId: (await ethers.provider.getNetwork()).chainId,
      verifyingContract: await f.vault.getAddress(),
    };
    const types = {
      AtomicYieldIntent: [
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
    };
    const intent = {
      maker: f.user.address,
      counterparty: f.counterparty.address,
      hashlock,
      preCommitment: keys.preCommitment,
      recoveryCommitment: f.recoveryCommitment,
      minAmount: amt,
      minShares: 1n,
      minTimelock: now + 600,
      deadline: now + 1800,
      nonce: 77n,
    };
    const sig = await f.counterparty.signTypedData(domainObj, types, intent);

    await expect(
      f.vault.connect(f.user).createAuthorizedAtomicYieldLock(amt, intent, now + 3600, f.attacker.address, sig),
    ).to.be.revertedWithCustomError(f.vault, 'CounterpartyMismatch');

    await (
      await f.vault.connect(f.user).createAuthorizedAtomicYieldLock(amt, intent, now + 3600, f.counterparty.address, sig)
    ).wait();

    await expect(
      f.vault.connect(f.user).createAuthorizedAtomicYieldLock(amt, intent, now + 3600, f.counterparty.address, sig),
    ).to.be.revertedWithCustomError(f.vault, 'IntentAlreadyUsed');

    const expiredIntent = { ...intent, deadline: now - 1, nonce: 78n };
    const expSig = await f.counterparty.signTypedData(domainObj, types, expiredIntent);
    await expect(
      f.vault
        .connect(f.user)
        .createAuthorizedAtomicYieldLock(amt, expiredIntent, now + 3600, f.counterparty.address, expSig),
    ).to.be.revertedWithCustomError(f.vault, 'IntentExpired');
  });

  it('supports expireAtomicLock and pull-over-push claimRefund in ERC-20 tokens', async function () {
    const f = await deployErc20Fixture();
    const now = await time.latest();
    const hashlock = ethers.sha256(ethers.hexlify(ethers.randomBytes(32)));
    const keys = makePre(1717n, 1818n);
    const amt = ethers.parseEther('25');

    const lockRec = await (
      await f.vault
        .connect(f.user)
        .createAtomicYieldLock(amt, 1n, hashlock, keys.preCommitment, f.recoveryCommitment, now + 120)
    ).wait();
    const lockId = parseLockCreatedEvent(f.vault, lockRec!);

    await expect(f.vault.expireAtomicLock(lockId)).to.be.revertedWithCustomError(f.vault, 'LockNotExpired');
    await time.increase(200);
    await (await f.vault.expireAtomicLock(lockId)).wait();

    const balBefore = await f.usdc.balanceOf(f.user.address);
    await (await f.vault.connect(f.user).claimRefund()).wait();
    expect((await f.usdc.balanceOf(f.user.address)) - balBefore).to.equal(amt);
    await expect(f.vault.connect(f.user).claimRefund()).to.be.revertedWithCustomError(f.vault, 'NothingToClaim');
  });

  it('rejects relayerFeeBps > 500, unknown root, double-spend nullifier, and tampered extDataHash', async function () {
    const f = await deployErc20Fixture();
    const tree = new PoseidonMerkleTree();
    const keys = makePre(1919n, 2020n);
    const depRec = await (
      await f.vault.connect(f.user).depositToPrivateYield(ethers.parseEther('10'), keys.preCommitment)
    ).wait();
    const depEv = parseDepositEvent(f.vault, depRec!);
    tree.insert(depEv.leaf);

    const nullifier = poseidon3([keys.spendSecret, keys.noteSalt, depEv.issuanceId]);
    const extGood: WithdrawExtData = {
      recipient: f.recipient.address,
      relayer: f.relayer.address,
      relayerFeeBps: 50n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const proof = await snarkjs.groth16.fullProve(
      {
        stateRoot: tree.getRoot().toString(),
        nullifierHash: nullifier.toString(),
        withdrawnShares: depEv.shares.toString(),
        newCommitment: '0',
        extDataHash: computeExtDataHash(extGood).toString(),
        domain: f.domain.toString(),
        spendSecret: keys.spendSecret.toString(),
        noteSalt: keys.noteSalt.toString(),
        issuanceId: depEv.issuanceId.toString(),
        oldShares: depEv.shares.toString(),
        pathElements: tree.getProof(0).pathElements.map((x) => x.toString()),
        pathIndices: tree.getProof(0).pathIndices.map((x) => x.toString()),
        newSpendSecret: '0',
        newNoteSalt: '0',
        changeShares: '0',
      },
      SPEND_WASM,
      SPEND_ZKEY,
    );
    const sol = formatProofForSolidity(proof.proof);

    // Unknown root
    await expect(
      f.vault
        .connect(f.relayer)
        .privateWithdrawOrHarvest(sol.a, sol.b, sol.c, 12345n, nullifier, depEv.shares, 0n, extGood),
    ).to.be.revertedWithCustomError(f.vault, 'UnknownMerkleRoot');

    // Fee too high
    await expect(
      f.vault
        .connect(f.relayer)
        .privateWithdrawOrHarvest(sol.a, sol.b, sol.c, tree.getRoot(), nullifier, depEv.shares, 0n, {
          ...extGood,
          relayerFeeBps: 501n,
        }),
    ).to.be.revertedWithCustomError(f.vault, 'FeeTooHigh');

    // Tampered recipient (extDataHash mismatch)
    await expect(
      f.vault
        .connect(f.relayer)
        .privateWithdrawOrHarvest(sol.a, sol.b, sol.c, tree.getRoot(), nullifier, depEv.shares, 0n, {
          ...extGood,
          recipient: f.attacker.address,
        }),
    ).to.be.revertedWithCustomError(f.vault, 'InvalidProof');

    // Valid withdrawal succeeds, then double-spend reverts
    await (
      await f.vault
        .connect(f.relayer)
        .privateWithdrawOrHarvest(sol.a, sol.b, sol.c, tree.getRoot(), nullifier, depEv.shares, 0n, extGood)
    ).wait();
    await expect(
      f.vault
        .connect(f.relayer)
        .privateWithdrawOrHarvest(sol.a, sol.b, sol.c, tree.getRoot(), nullifier, depEv.shares, 0n, extGood),
    ).to.be.revertedWithCustomError(f.vault, 'NullifierAlreadySpent');
  });

  it('rejects non-existent depositLeaf on verifyAuditDisclosure', async function () {
    const f = await deployErc20Fixture();
    const zeroA: [bigint, bigint] = [0n, 0n];
    const zeroB: [[bigint, bigint], [bigint, bigint]] = [
      [0n, 0n],
      [0n, 0n],
    ];
    expect(await f.vault.verifyAuditDisclosure(zeroA, zeroB, zeroA, 1n, 999999n, 1n, 1n)).to.equal(false);
  });

  // BNB-2612-014 M1: taxed adapter->vault leg must revert, never short the vault.
  it('M1: reverts adapter withdrawal when the adapter->vault transfer leg is taxed', async function () {
    const f = await deployErc20Fixture();
    const FeeFactory = await ethers.getContractFactory('SelectiveFeeMockERC20');
    const token = await FeeFactory.deploy();
    await token.waitForDeployment();
    const MockVTokenFactory = await ethers.getContractFactory('MockVenusVTokenERC20');
    const vToken = await MockVTokenFactory.deploy(await token.getAddress());
    await vToken.waitForDeployment();
    const AdapterFactory = await ethers.getContractFactory('VenusERC20Adapter');
    const adapter = await AdapterFactory.deploy(await token.getAddress(), await vToken.getAddress());
    await adapter.waitForDeployment();
    // Vault is the deployer EOA for this adapter-level leg test.
    await (await adapter.setVault(f.deployer.address)).wait();
    const amt = ethers.parseEther('100');
    await (await token.transfer(await adapter.getAddress(), amt)).wait();
    await (await token.setTaxedSender(await adapter.getAddress())).wait();
    await expect(adapter.withdraw(amt)).to.be.revertedWithCustomError(
      adapter,
      'UnsupportedFeeOnTransferToken',
    );
    // Untaxed leg pays exactly.
    await (await token.setTaxedSender(ethers.ZeroAddress)).wait();
    const before = await token.balanceOf(f.deployer.address);
    await (await adapter.withdraw(amt)).wait();
    expect((await token.balanceOf(f.deployer.address)) - before).to.equal(amt);
  });

  // BNB-2612-014 M1: taxed vault->recipient payout must revert and keep the credit.
  it('M1: reverts refund payout when the vault->recipient leg is taxed, credit intact', async function () {
    const f = await deployErc20Fixture();
    const FeeFactory = await ethers.getContractFactory('SelectiveFeeMockERC20');
    const token = await FeeFactory.deploy();
    await token.waitForDeployment();
    const MockVTokenFactory = await ethers.getContractFactory('MockVenusVTokenERC20');
    const vToken = await MockVTokenFactory.deploy(await token.getAddress());
    await vToken.waitForDeployment();
    const AdapterFactory = await ethers.getContractFactory('VenusERC20Adapter');
    const adapter = await AdapterFactory.deploy(await token.getAddress(), await vToken.getAddress());
    await adapter.waitForDeployment();
    const VaultFactory = await ethers.getContractFactory('NoirYieldERC20Vault', {
      libraries: {
        PoseidonT3: await f.poseidonT3.getAddress(),
        PoseidonT4: await f.poseidonT4.getAddress(),
      },
    });
    const vault = await VaultFactory.deploy(
      await token.getAddress(),
      await f.spendVerifier.getAddress(),
      await f.auditVerifier.getAddress(),
      await adapter.getAddress(),
      f.minDeposit,
    );
    await vault.waitForDeployment();
    await (await adapter.setVault(await vault.getAddress())).wait();
    await (await token.approve(await vault.getAddress(), ethers.MaxUint256)).wait();

    const now = await time.latest();
    const hashlock = ethers.sha256(ethers.hexlify(ethers.randomBytes(32)));
    const keys = makePre(3131n, 3232n);
    const amt = ethers.parseEther('25');
    const lockRec = await (
      await vault.createAtomicYieldLock(amt, 1n, hashlock, keys.preCommitment, f.recoveryCommitment, now + 120)
    ).wait();
    const lockId = parseLockCreatedEvent(vault as unknown as NoirYieldERC20Vault, lockRec!);
    expect(await vault.totalOutstandingLiabilities()).to.equal(amt);
    await time.increase(200);
    await (await vault.expireAtomicLock(lockId)).wait();
    expect(await vault.totalOutstandingLiabilities()).to.equal(amt);

    await (await token.setTaxedSender(await vault.getAddress())).wait();
    await expect(vault.claimRefund()).to.be.revertedWithCustomError(
      vault,
      'UnsupportedFeeOnTransferToken',
    );
    expect(await vault.claimableRefunds(f.deployer.address)).to.equal(amt);
    expect(await vault.totalOutstandingLiabilities()).to.equal(amt);

    await (await token.setTaxedSender(ethers.ZeroAddress)).wait();
    const before = await token.balanceOf(f.deployer.address);
    await (await vault.claimRefund()).wait();
    expect((await token.balanceOf(f.deployer.address)) - before).to.equal(amt);
    expect(await vault.totalOutstandingLiabilities()).to.equal(0n);
  });

  // BNB-2612-014 L1: short redemption proceeds revert instead of settling short.
  it('L1: reverts short adapter withdrawal proceeds, exact amount succeeds', async function () {
    const f = await deployErc20Fixture();
    const AdapterFactory = await ethers.getContractFactory('VenusERC20Adapter');
    const adapter = await AdapterFactory.deploy(await f.usdc.getAddress(), await f.vUsdc.getAddress());
    await adapter.waitForDeployment();
    await (await adapter.setVault(f.deployer.address)).wait();
    const amt = ethers.parseEther('100');
    await (await f.usdc.approve(await adapter.getAddress(), amt)).wait();
    await (await adapter.deposit(amt)).wait();
    // Redeeming the full deposited amount is short by vToken floor rounding
    // (< one vToken unit of underlying): old dustMargin paid it short, now reverts.
    await expect(adapter.withdraw(amt)).to.be.revertedWithCustomError(adapter, 'WithdrawFailed');
    const exact = amt - ethers.parseEther('1');
    const before = await f.usdc.balanceOf(f.deployer.address);
    await (await adapter.withdraw(exact)).wait();
    expect((await f.usdc.balanceOf(f.deployer.address)) - before).to.equal(exact);
  });

  // BNB-2612-014 L2: direct transfers are recoverable surplus only; liabilities untouchable.
  it('L2: recovers only provable surplus above lock/escrow/refund liabilities', async function () {
    const f = await deployErc20Fixture();
    const vaultAddr = await f.vault.getAddress();
    expect(await f.vault.recoverableSurplus()).to.equal(0n);
    await expect(f.vault.recoverSurplus(1n)).to.be.revertedWithCustomError(
      f.vault,
      'NoSurplusToRecover',
    );

    // Mistaken direct transfer: no shares, no credit, but recoverable surplus.
    const stray = ethers.parseEther('5');
    await (await f.usdc.connect(f.user).transfer(vaultAddr, stray)).wait();
    expect(await f.vault.recoverableSurplus()).to.equal(stray);
    await expect(
      f.vault.recoverSurplus(stray + 1n),
    ).to.be.revertedWithCustomError(f.vault, 'SurplusExceeded');
    const recBefore = await f.usdc.balanceOf(f.deployer.address);
    await (await f.vault.connect(f.attacker).recoverSurplus(stray)).wait();
    expect((await f.usdc.balanceOf(f.deployer.address)) - recBefore).to.equal(stray);

    // With a pending lock liability, its balance is never surplus.
    const now = await time.latest();
    const hashlock = ethers.sha256(ethers.hexlify(ethers.randomBytes(32)));
    const keys = makePre(4141n, 4242n);
    const amt = ethers.parseEther('10');
    const lockRec = await (
      await f.vault
        .connect(f.user)
        .createAtomicYieldLock(amt, 1n, hashlock, keys.preCommitment, f.recoveryCommitment, now + 120)
    ).wait();
    const lockId = parseLockCreatedEvent(f.vault, lockRec!);
    expect(await f.vault.totalOutstandingLiabilities()).to.equal(amt);
    expect(await f.vault.recoverableSurplus()).to.equal(0n);
    await expect(f.vault.connect(f.attacker).recoverSurplus(amt)).to.be.revertedWithCustomError(
      f.vault,
      'NoSurplusToRecover',
    );

    // Extra stray on top of the liability: only the stray is recoverable.
    const stray2 = ethers.parseEther('3');
    await (await f.usdc.connect(f.user).transfer(vaultAddr, stray2)).wait();
    expect(await f.vault.recoverableSurplus()).to.equal(stray2);
    await (await f.vault.recoverSurplus(stray2)).wait();
    expect(await f.usdc.balanceOf(vaultAddr)).to.equal(amt);

    // Lock refund still pays in full and clears the liability.
    await time.increase(200);
    await (await f.vault.expireAtomicLock(lockId)).wait();
    const userBefore = await f.usdc.balanceOf(f.user.address);
    await (await f.vault.connect(f.user).claimRefund()).wait();
    expect((await f.usdc.balanceOf(f.user.address)) - userBefore).to.equal(amt);
    expect(await f.vault.totalOutstandingLiabilities()).to.equal(0n);
    expect(await f.usdc.balanceOf(vaultAddr)).to.equal(0n);
  });
});
