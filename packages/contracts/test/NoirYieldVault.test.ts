import { expect } from 'chai';
import { ethers } from 'hardhat';
import type { TransactionReceipt } from 'ethers';
import { time } from '@nomicfoundation/hardhat-network-helpers';
import path from 'path';
import { poseidon2, poseidon3 } from 'poseidon-lite';
import { BN254_R, DOMAIN_VK, deriveChangeIssuanceId, deriveDepositIssuanceId, deriveNoteKeys } from '@noiryield/zcash-core';
import type {
  MockVenusVBNB,
  NoirYieldAuditVerifier,
  NoirYieldSpendVerifier,
  NoirYieldVault,
  VenusVBNBAdapter,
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
const DEFAULT_TEST_RECOVERY_COMMITMENT = ethers.keccak256(
  ethers.AbiCoder.defaultAbiCoder().encode(['address'], ['0x000000000000000000000000000000000000c0de']),
);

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
    if (leafIndex < 0 || leafIndex >= this.leaves.length) {
      throw new Error(`leafIndex ${leafIndex} out of bounds (len=${this.leaves.length})`);
    }
    const pathElements: bigint[] = [];
    const pathIndices: number[] = [];
    let level = [...this.leaves];
    let idx = leafIndex;

    for (let d = 0; d < this.depth; d += 1) {
      const zero = this.zeros[d]!;
      const isRight = (idx & 1) === 1;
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

function formatGroth16Calldata(proof: Groth16Proof): {
  a: [bigint, bigint];
  b: [[bigint, bigint], [bigint, bigint]];
  c: [bigint, bigint];
} {
  return {
    a: [BigInt(proof.pi_a[0]), BigInt(proof.pi_a[1])],
    // Swap G2 Fp2 coordinates to match EVM ecPairing (0x08) convention
    b: [
      [BigInt(proof.pi_b[0][1]), BigInt(proof.pi_b[0][0])],
      [BigInt(proof.pi_b[1][1]), BigInt(proof.pi_b[1][0])],
    ],
    c: [BigInt(proof.pi_c[0]), BigInt(proof.pi_c[1])],
  };
}

function computeExtDataHashOffchain(ext: WithdrawExtData): bigint {
  const encoded = ethers.AbiCoder.defaultAbiCoder().encode(
    ['address', 'address', 'uint256', 'uint8', 'bytes32'],
    [ext.recipient, ext.relayer, ext.relayerFeeBps, ext.exitMode, ext.zecMemoHash],
  );
  return BigInt(ethers.keccak256(encoded)) % BN254_R;
}

async function proveSpend(params: {
  root: bigint;
  nullifierHash: bigint;
  withdrawnShares: bigint;
  newCommitment: bigint;
  extDataHash: bigint;
  domain: bigint;
  spendSecret: bigint;
  noteSalt: bigint;
  issuanceId: bigint;
  oldShares: bigint;
  pathElements: bigint[];
  pathIndices: number[];
  newSpendSecret: bigint;
  newNoteSalt: bigint;
  changeShares: bigint;
}) {
  const input = {
    stateRoot: params.root.toString(),
    nullifierHash: params.nullifierHash.toString(),
    withdrawnShares: params.withdrawnShares.toString(),
    newCommitment: params.newCommitment.toString(),
    extDataHash: params.extDataHash.toString(),
    domain: params.domain.toString(),
    spendSecret: params.spendSecret.toString(),
    noteSalt: params.noteSalt.toString(),
    issuanceId: params.issuanceId.toString(),
    oldShares: params.oldShares.toString(),
    pathElements: params.pathElements.map((x) => x.toString()),
    pathIndices: params.pathIndices.map((x) => x.toString()),
    newSpendSecret: params.newSpendSecret.toString(),
    newNoteSalt: params.newNoteSalt.toString(),
    changeShares: params.changeShares.toString(),
  };
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, SPEND_WASM, SPEND_ZKEY);
  return { ...formatGroth16Calldata(proof), publicSignals };
}

async function proveAudit(params: {
  viewingKey: bigint;
  depositLeaf: bigint;
  nullifierHash: bigint;
  shares: bigint;
  domain: bigint;
  spendSecret: bigint;
  noteSalt: bigint;
  issuanceId: bigint;
}) {
  const input = {
    viewingKey: params.viewingKey.toString(),
    depositLeaf: params.depositLeaf.toString(),
    nullifierHash: params.nullifierHash.toString(),
    shares: params.shares.toString(),
    domain: params.domain.toString(),
    spendSecret: params.spendSecret.toString(),
    noteSalt: params.noteSalt.toString(),
    issuanceId: params.issuanceId.toString(),
  };
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, AUDIT_WASM, AUDIT_ZKEY);
  return { ...formatGroth16Calldata(proof), publicSignals };
}

interface DeployedSystem {
  poseidonT3Address: string;
  poseidonT4Address: string;
  mockVBNB: MockVenusVBNB;
  adapter: VenusVBNBAdapter;
  spendVerifier: NoirYieldSpendVerifier;
  auditVerifier: NoirYieldAuditVerifier;
  vault: NoirYieldVault;
  domain: bigint;
  tree: PoseidonMerkleTree;
}

async function deploySystem(cachedLibs?: { t3: string; t4: string }): Promise<DeployedSystem> {
  let poseidonT3Address = cachedLibs?.t3;
  let poseidonT4Address = cachedLibs?.t4;

  if (!poseidonT3Address) {
    const PoseidonT3Factory = await ethers.getContractFactory('PoseidonT3');
    const t3 = await PoseidonT3Factory.deploy();
    await t3.waitForDeployment();
    poseidonT3Address = await t3.getAddress();
  }
  if (!poseidonT4Address) {
    const PoseidonT4Factory = await ethers.getContractFactory('PoseidonT4');
    const t4 = await PoseidonT4Factory.deploy();
    await t4.waitForDeployment();
    poseidonT4Address = await t4.getAddress();
  }

  const MockVenusVBNBFactory = await ethers.getContractFactory('MockVenusVBNB');
  const mockVBNB = (await MockVenusVBNBFactory.deploy()) as unknown as MockVenusVBNB;
  await mockVBNB.waitForDeployment();

  const AdapterFactory = await ethers.getContractFactory('VenusVBNBAdapter');
  const adapter = (await AdapterFactory.deploy(await mockVBNB.getAddress())) as unknown as VenusVBNBAdapter;
  await adapter.waitForDeployment();

  const SpendVerifierFactory = await ethers.getContractFactory('NoirYieldSpendVerifier');
  const spendVerifier = (await SpendVerifierFactory.deploy()) as unknown as NoirYieldSpendVerifier;
  await spendVerifier.waitForDeployment();

  const AuditVerifierFactory = await ethers.getContractFactory('NoirYieldAuditVerifier');
  const auditVerifier = (await AuditVerifierFactory.deploy()) as unknown as NoirYieldAuditVerifier;
  await auditVerifier.waitForDeployment();

  const VaultFactory = await ethers.getContractFactory('NoirYieldVault', {
    libraries: {
      PoseidonT3: poseidonT3Address,
      PoseidonT4: poseidonT4Address,
    },
  });
  const vault = (await VaultFactory.deploy(
    await spendVerifier.getAddress(),
    await auditVerifier.getAddress(),
    await adapter.getAddress(),
  )) as unknown as NoirYieldVault;
  await vault.waitForDeployment();

  await adapter.setVault(await vault.getAddress());

  const domain = await vault.DOMAIN();
  const tree = new PoseidonMerkleTree(TREE_DEPTH);

  return {
    poseidonT3Address,
    poseidonT4Address,
    mockVBNB,
    adapter,
    spendVerifier,
    auditVerifier,
    vault,
    domain,
    tree,
  };
}

function getDepositEventArgs(vault: NoirYieldVault, receipt: TransactionReceipt | null) {
  if (!receipt) throw new Error('Missing transaction receipt');
  for (const log of receipt.logs) {
    try {
      const parsed = vault.interface.parseLog(log);
      if (parsed && parsed.name === 'PrivateYieldDeposit') {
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
      // Ignore logs from other contracts
    }
  }
  throw new Error('PrivateYieldDeposit event not found');
}

function getExitEventArgs(vault: NoirYieldVault, receipt: TransactionReceipt | null) {
  if (!receipt) throw new Error('Missing transaction receipt');
  for (const log of receipt.logs) {
    try {
      const parsed = vault.interface.parseLog(log);
      if (parsed && parsed.name === 'PrivateYieldExit') {
        return {
          nullifierHash: BigInt(parsed.args.nullifierHash),
          recipient: String(parsed.args.recipient),
          withdrawnShares: BigInt(parsed.args.withdrawnShares),
          assetsOut: BigInt(parsed.args.assetsOut),
          relayerFee: BigInt(parsed.args.relayerFee),
          newCommitment: BigInt(parsed.args.newCommitment),
          changeLeafIndex: Number(parsed.args.changeLeafIndex),
          hasChangeNote: Boolean(parsed.args.hasChangeNote),
          exitMode: Number(parsed.args.exitMode),
          zecMemoHash: String(parsed.args.zecMemoHash),
          newRoot: BigInt(parsed.args.newRoot),
        };
      }
    } catch {
      // Ignore logs from other contracts
    }
  }
  throw new Error('PrivateYieldExit event not found');
}

describe('NoirYieldVault & VenusVBNBAdapter — Poseidon Parity + 14 Adversarial Groth16 E2E Tests', () => {
  let sharedT3Address: string;
  let sharedT4Address: string;
  const gasReport: Record<string, bigint> = {};

  before(async () => {
    const PoseidonT3Factory = await ethers.getContractFactory('PoseidonT3');
    const t3 = await PoseidonT3Factory.deploy();
    await t3.waitForDeployment();
    sharedT3Address = await t3.getAddress();

    const PoseidonT4Factory = await ethers.getContractFactory('PoseidonT4');
    const t4 = await PoseidonT4Factory.deploy();
    await t4.waitForDeployment();
    sharedT4Address = await t4.getAddress();
  });

  after(async () => {
    const g = globalThis as { curve_bn128?: { terminate(): Promise<void> } };
    if (g.curve_bn128) {
      await g.curve_bn128.terminate();
    }
    console.log('\n[gas-report]');
    for (const [label, gas] of Object.entries(gasReport)) {
      console.log(`  ${label}: ${gas.toString()} gas`);
    }
  });

  it('0. Poseidon Solidity parity: PoseidonT3/T4 match poseidon-lite bit-for-bit, plus DOMAIN and Merkle zeros', async () => {
    const t3 = await ethers.getContractAt('PoseidonT3', sharedT3Address);
    const t4 = await ethers.getContractAt('PoseidonT4', sharedT4Address);

    const pairs: [bigint, bigint][] = [
      [0n, 0n],
      [1n, 2n],
      [12345678901234567890n, DOMAIN_VK],
      [BN254_R - 1n, BN254_R - 2n],
      [97n, BigInt('0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c')],
    ];
    for (const [a, b] of pairs) {
      const onChain = await t3.hash([a, b]);
      const offChain = poseidon2([a, b]);
      expect(onChain).to.equal(offChain);
    }

    const triples: [bigint, bigint, bigint][] = [
      [0n, 0n, 0n],
      [1n, 2n, 3n],
      [poseidon2([999n, DOMAIN_VK]), 1_000_000_000_000_000_000n, 97001337n],
      [BN254_R - 1n, (1n << 96n) - 1n, BN254_R - 7n],
    ];
    for (const [a, b, c] of triples) {
      const onChain = await t4.hash([a, b, c]);
      const offChain = poseidon3([a, b, c]);
      expect(onChain).to.equal(offChain);
    }

    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const { chainId } = await ethers.provider.getNetwork();
    const expectedDomain = poseidon2([chainId, BigInt(await sys.vault.getAddress())]);
    expect(sys.domain).to.equal(expectedDomain);

    for (let i = 0; i < TREE_DEPTH; i += 1) {
      expect(await sys.vault.zeros(i)).to.equal(sys.tree.zeros[i]);
    }
    expect(await sys.vault.getLastRoot()).to.equal(sys.tree.getRoot());
    expect(await sys.vault.isKnownRoot(sys.tree.getRoot())).to.equal(true);
    expect(await sys.vault.venusSupplyRatePerBlock()).to.equal(5_024_257_989n);
    expect(await sys.vault.sharePriceRay()).to.equal(10n ** 27n);
  });

  it('1. Full lifecycle: deposit -> Venus yield accrual + donateYield -> Groth16 partial harvest (change-note) -> 2nd Groth16 full exit with profit', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [alice, donor, harvestRecipient, finalRecipient] = await ethers.getSigners();

    const depositAmount = ethers.parseEther('0.1');
    const spendSecret = 111222333444555666777888999n;
    const noteSalt = 999888777666555444333222111n;
    const preNote = deriveNoteKeys(spendSecret, noteSalt, 0n, sys.domain);

    const depTx = await sys.vault.connect(alice).depositToPrivateYield(preNote.preCommitment, { value: depositAmount });
    const depReceipt = await depTx.wait();
    gasReport['depositToPrivateYield'] = depReceipt!.gasUsed;

    const depEvent = getDepositEventArgs(sys.vault, depReceipt);
    const oldNote = deriveNoteKeys(spendSecret, noteSalt, depEvent.shares, sys.domain, depEvent.issuanceId);
    expect(depEvent.leaf).to.equal(oldNote.leaf);
    expect(depEvent.leafIndex).to.equal(0);

    sys.tree.insert(depEvent.leaf);
    expect(await sys.vault.getLastRoot()).to.equal(sys.tree.getRoot());
    expect(await sys.vault.totalManagedAssets()).to.equal(depositAmount);

    // Accrue yield via MockVenusVBNB (+10%) AND explicit donateYield() (+10%) -> +20% total yield
    const venusYield = ethers.parseEther('0.01');
    const donatedYield = ethers.parseEther('0.01');
    await sys.mockVBNB.connect(donor).simulateYield({ value: venusYield });
    await sys.vault.connect(donor).donateYield({ value: donatedYield });

    expect(await sys.vault.totalManagedAssets()).to.be.closeTo(
      depositAmount + venusYield + donatedYield,
      2n,
    );
    expect(await sys.vault.sharePriceRay()).to.be.gt(10n ** 27n);

    // Step 1: Partial yield harvest (withdraw 25% of shares, insert 75% change-note)
    const withdrawnShares1 = depEvent.shares / 4n;
    const changeShares1 = depEvent.shares - withdrawnShares1;
    const newSpendSecret = 777666555444333222111000999n;
    const newNoteSalt = 123123123456456456789789789n;
    const changeNote = deriveNoteKeys(newSpendSecret, newNoteSalt, changeShares1, sys.domain, deriveChangeIssuanceId(oldNote.nullifierHash));

    const ext1: WithdrawExtData = {
      recipient: harvestRecipient!.address,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const extHash1 = computeExtDataHashOffchain(ext1);
    expect(await sys.vault.computeExtDataHash(ext1)).to.equal(extHash1);

    const proof1Merkle = sys.tree.getProof(depEvent.leafIndex);
    const proof1 = await proveSpend({
      root: proof1Merkle.root,
      nullifierHash: oldNote.nullifierHash,
      withdrawnShares: withdrawnShares1,
      newCommitment: changeNote.leaf,
      extDataHash: extHash1,
      domain: sys.domain,
      spendSecret,
      noteSalt,
      issuanceId: oldNote.issuanceId,
      oldShares: depEvent.shares,
      pathElements: proof1Merkle.pathElements,
      pathIndices: proof1Merkle.pathIndices,
      newSpendSecret,
      newNoteSalt,
      changeShares: changeShares1,
    });

    const harvestBalBefore = await ethers.provider.getBalance(harvestRecipient!.address);
    const harvestTx = await sys.vault.privateWithdrawOrHarvest(
      proof1.a,
      proof1.b,
      proof1.c,
      proof1Merkle.root,
      oldNote.nullifierHash,
      withdrawnShares1,
      changeNote.leaf,
      ext1,
    );
    const harvestReceipt = await harvestTx.wait();
    gasReport['privateWithdrawOrHarvest (partial + change-note)'] = harvestReceipt!.gasUsed;

    const exit1 = getExitEventArgs(sys.vault, harvestReceipt);
    expect(exit1.hasChangeNote).to.equal(true);
    expect(exit1.newCommitment).to.equal(changeNote.leaf);
    expect(exit1.changeLeafIndex).to.equal(1);

    const harvestBalAfter = await ethers.provider.getBalance(harvestRecipient!.address);
    const harvestedWei = harvestBalAfter - harvestBalBefore;
    expect(harvestedWei).to.equal(exit1.assetsOut);
    expect(harvestedWei).to.be.closeTo(ethers.parseEther('0.03'), 10n); // 25% of 0.12 ETH = 0.03 ETH

    sys.tree.insert(changeNote.leaf);
    expect(await sys.vault.getLastRoot()).to.equal(sys.tree.getRoot());
    expect(await sys.vault.totalShares()).to.equal(changeShares1);

    // Accrue another small Venus yield boost on remaining change-note before full exit
    const extraYield = ethers.parseEther('0.005');
    await sys.mockVBNB.connect(donor).simulateYield({ value: extraYield });

    // Step 2: 2nd Groth16 full exit spending the inserted change-note (changeShares = 0, newCommitment = 0)
    const ext2: WithdrawExtData = {
      recipient: finalRecipient!.address,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const extHash2 = computeExtDataHashOffchain(ext2);
    const proof2Merkle = sys.tree.getProof(exit1.changeLeafIndex);
    const proof2 = await proveSpend({
      root: proof2Merkle.root,
      nullifierHash: changeNote.nullifierHash,
      withdrawnShares: changeShares1,
      newCommitment: 0n,
      extDataHash: extHash2,
      domain: sys.domain,
      spendSecret: newSpendSecret,
      noteSalt: newNoteSalt,
      issuanceId: changeNote.issuanceId,
      oldShares: changeShares1,
      pathElements: proof2Merkle.pathElements,
      pathIndices: proof2Merkle.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });

    const finalBalBefore = await ethers.provider.getBalance(finalRecipient!.address);
    const fullExitTx = await sys.vault.privateWithdrawOrHarvest(
      proof2.a,
      proof2.b,
      proof2.c,
      proof2Merkle.root,
      changeNote.nullifierHash,
      changeShares1,
      0n,
      ext2,
    );
    const fullExitReceipt = await fullExitTx.wait();
    gasReport['privateWithdrawOrHarvest (full exit)'] = fullExitReceipt!.gasUsed;

    const exit2 = getExitEventArgs(sys.vault, fullExitReceipt);
    expect(exit2.hasChangeNote).to.equal(false);
    expect(await sys.vault.totalShares()).to.equal(0n);

    const finalBalAfter = await ethers.provider.getBalance(finalRecipient!.address);
    const finalWei = finalBalAfter - finalBalBefore;
    expect(finalWei).to.equal(exit2.assetsOut);

    // Total realized payout strictly exceeds original principal (positive realized profit!)
    const totalReceived = harvestedWei + finalWei;
    const expectedTotal = depositAmount + venusYield + donatedYield + extraYield;
    expect(totalReceived).to.be.gt(depositAmount);
    expect(totalReceived).to.be.closeTo(expectedTotal, 100n);
  });

  it('2. Full vault redemption dust safety: final depositor redeems 100% of totalShares despite 5-wei vBNB truncation rounding', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [alice, recipient] = await ethers.getSigners();

    const depositAmount = ethers.parseEther('0.02');
    const spendSecret = 202020202020202020n;
    const noteSalt = 303030303030303030n;
    const preNote = deriveNoteKeys(spendSecret, noteSalt, 0n, sys.domain);

    const depReceipt = await (
      await sys.vault.connect(alice).depositToPrivateYield(preNote.preCommitment, { value: depositAmount })
    ).wait();
    const depEvent = getDepositEventArgs(sys.vault, depReceipt);
    const note = deriveNoteKeys(spendSecret, noteSalt, depEvent.shares, sys.domain, depEvent.issuanceId);
    sys.tree.insert(depEvent.leaf);

    // Enable BOTH simulated Venus full-drain redeemUnderlying rejection AND 5-wei truncation rounding
    await sys.mockVBNB.setRoundingDustWei(5n);
    await sys.mockVBNB.setFailRedeemUnderlyingNearFullDrain(true);

    const ext: WithdrawExtData = {
      recipient: recipient!.address,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const extHash = computeExtDataHashOffchain(ext);
    const merkle = sys.tree.getProof(0);
    const proof = await proveSpend({
      root: merkle.root,
      nullifierHash: note.nullifierHash,
      withdrawnShares: depEvent.shares,
      newCommitment: 0n,
      extDataHash: extHash,
      domain: sys.domain,
      spendSecret,
      noteSalt,
      issuanceId: note.issuanceId,
      oldShares: depEvent.shares,
      pathElements: merkle.pathElements,
      pathIndices: merkle.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });

    const balBefore = await ethers.provider.getBalance(recipient!.address);
    const tx = await sys.vault.privateWithdrawOrHarvest(
      proof.a,
      proof.b,
      proof.c,
      merkle.root,
      note.nullifierHash,
      depEvent.shares,
      0n,
      ext,
    );
    const receipt = await tx.wait();
    const exitEvent = getExitEventArgs(sys.vault, receipt);
    const balAfter = await ethers.provider.getBalance(recipient!.address);

    expect(exitEvent.assetsOut).to.be.gt(0n);
    expect(exitEvent.assetsOut).to.equal(depositAmount - 5n);
    expect(balAfter - balBefore).to.equal(depositAmount - 5n);
    expect(await sys.vault.totalShares()).to.equal(0n);
    expect(await sys.mockVBNB.balanceOf(await sys.adapter.getAddress())).to.equal(0n);

    // Also test short-delivery dust path where redeemUnderlying succeeds (errCode=0) but truncates 5 wei
    await sys.mockVBNB.setFailRedeemUnderlyingNearFullDrain(false);
    const preNote2 = deriveNoteKeys(spendSecret + 1n, noteSalt + 1n, 0n, sys.domain);
    const dep2Receipt = await (
      await sys.vault.connect(alice).depositToPrivateYield(preNote2.preCommitment, { value: depositAmount })
    ).wait();
    const dep2 = getDepositEventArgs(sys.vault, dep2Receipt);
    const note2 = deriveNoteKeys(spendSecret + 1n, noteSalt + 1n, dep2.shares, sys.domain, dep2.issuanceId);
    sys.tree.insert(dep2.leaf);

    const merkle2 = sys.tree.getProof(1);
    const proof2 = await proveSpend({
      root: merkle2.root,
      nullifierHash: note2.nullifierHash,
      withdrawnShares: dep2.shares,
      newCommitment: 0n,
      extDataHash: extHash,
      domain: sys.domain,
      spendSecret: spendSecret + 1n,
      noteSalt: noteSalt + 1n,
      issuanceId: note2.issuanceId,
      oldShares: dep2.shares,
      pathElements: merkle2.pathElements,
      pathIndices: merkle2.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });

    const tx2Receipt = await (
      await sys.vault.privateWithdrawOrHarvest(
        proof2.a,
        proof2.b,
        proof2.c,
        merkle2.root,
        note2.nullifierHash,
        dep2.shares,
        0n,
        ext,
      )
    ).wait();
    const exit2 = getExitEventArgs(sys.vault, tx2Receipt);
    expect(exit2.assetsOut).to.equal(depositAmount - 5n);
    expect(await sys.vault.totalShares()).to.equal(0n);
  });

  it('3. On-chain NoirYieldAuditVerifier.verifyProof passes for genuine viewing-key proof and returns false for forged depositLeaf or wrong nullifierHash', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [alice] = await ethers.getSigners();

    const spendSecret = 314159265358979323846n;
    const noteSalt = 271828182845904523536n;
    const preNote = deriveNoteKeys(spendSecret, noteSalt, 0n, sys.domain);

    const depReceipt = await (
      await sys.vault
        .connect(alice)
        .depositToPrivateYield(preNote.preCommitment, { value: ethers.parseEther('0.01') })
    ).wait();
    const dep = getDepositEventArgs(sys.vault, depReceipt);
    const note = deriveNoteKeys(spendSecret, noteSalt, dep.shares, sys.domain, dep.issuanceId);

    const auditProof = await proveAudit({
      viewingKey: note.viewingKey,
      depositLeaf: note.leaf,
      nullifierHash: note.nullifierHash,
      shares: dep.shares,
      domain: sys.domain,
      spendSecret,
      noteSalt,
      issuanceId: note.issuanceId,
    });

    // Direct NoirYieldAuditVerifier check -> true
    expect(
      await sys.auditVerifier.verifyProof(auditProof.a, auditProof.b, auditProof.c, [
        note.viewingKey,
        note.leaf,
        note.nullifierHash,
        dep.shares,
        sys.domain,
      ]),
    ).to.equal(true);

    // Vault convenience wrapper -> true
    expect(
      await sys.vault.verifyAuditDisclosure(
        auditProof.a,
        auditProof.b,
        auditProof.c,
        note.viewingKey,
        note.leaf,
        note.nullifierHash,
        dep.shares,
      ),
    ).to.equal(true);

    // Forged depositLeaf -> false
    expect(
      await sys.auditVerifier.verifyProof(auditProof.a, auditProof.b, auditProof.c, [
        note.viewingKey,
        (note.leaf + 1n) % BN254_R,
        note.nullifierHash,
        dep.shares,
        sys.domain,
      ]),
    ).to.equal(false);

    // Wrong nullifierHash -> false
    expect(
      await sys.auditVerifier.verifyProof(auditProof.a, auditProof.b, auditProof.c, [
        note.viewingKey,
        note.leaf,
        (note.nullifierHash + 1n) % BN254_R,
        dep.shares,
        sys.domain,
      ]),
    ).to.equal(false);

    // Wrong viewingKey -> false
    expect(
      await sys.auditVerifier.verifyProof(auditProof.a, auditProof.b, auditProof.c, [
        (note.viewingKey + 1n) % BN254_R,
        note.leaf,
        note.nullifierHash,
        dep.shares,
        sys.domain,
      ]),
    ).to.equal(false);

    // Valid Groth16 NoirYieldAudit proof for a NON-deposited (ghost) leaf:
    // raw verifier returns true, but vault.verifyAuditDisclosure MUST return false (leafExists check).
    const ghostSecret = 987654321987654321n;
    const ghostSalt = 123456789123456789n;
    const ghostShares = 5_000_000_000_000_000_000n;
    const ghostNote = deriveNoteKeys(ghostSecret, ghostSalt, ghostShares, sys.domain, deriveDepositIssuanceId(9999n));
    const ghostProof = await proveAudit({
      viewingKey: ghostNote.viewingKey,
      depositLeaf: ghostNote.leaf,
      nullifierHash: ghostNote.nullifierHash,
      shares: ghostShares,
      domain: sys.domain,
      spendSecret: ghostSecret,
      noteSalt: ghostSalt,
      issuanceId: ghostNote.issuanceId,
    });

    expect(
      await sys.auditVerifier.verifyProof(ghostProof.a, ghostProof.b, ghostProof.c, [
        ghostNote.viewingKey,
        ghostNote.leaf,
        ghostNote.nullifierHash,
        ghostShares,
        sys.domain,
      ]),
    ).to.equal(true);
    expect(await sys.vault.leafExists(ghostNote.leaf)).to.equal(false);
    expect(
      await sys.vault.verifyAuditDisclosure(
        ghostProof.a,
        ghostProof.b,
        ghostProof.c,
        ghostNote.viewingKey,
        ghostNote.leaf,
        ghostNote.nullifierHash,
        ghostShares,
      ),
    ).to.equal(false);
  });

  it('4. Rejects preCommitment == 0 and preCommitment >= BN254_R with InvalidFieldElement', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const value = ethers.parseEther('0.001');
    const latestTs = await time.latest();
    const futureTimelock = BigInt(latestTs + 3600);
    const hashlock = ethers.sha256(ethers.toUtf8Bytes('field-check-preimage'));

    await expect(sys.vault.depositToPrivateYield(0n, { value })).to.be.revertedWithCustomError(
      sys.vault,
      'InvalidFieldElement',
    );
    await expect(sys.vault.depositToPrivateYield(BN254_R, { value })).to.be.revertedWithCustomError(
      sys.vault,
      'InvalidFieldElement',
    );
    await expect(sys.vault.depositToPrivateYield(BN254_R + 42n, { value })).to.be.revertedWithCustomError(
      sys.vault,
      'InvalidFieldElement',
    );

    await expect(
      sys.vault.createAtomicYieldLock(hashlock, 0n, DEFAULT_TEST_RECOVERY_COMMITMENT, 1n, futureTimelock, { value }),
    ).to.be.revertedWithCustomError(sys.vault, 'InvalidFieldElement');
    await expect(
      sys.vault.createAtomicYieldLock(hashlock, BN254_R, DEFAULT_TEST_RECOVERY_COMMITMENT, 1n, futureTimelock, { value }),
    ).to.be.revertedWithCustomError(sys.vault, 'InvalidFieldElement');
  });

  it('5. MEV recipient hijack: mutating 1 bit of ext.recipient on a valid Groth16 proof reverts InvalidProof (ecPairing 0x08)', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [alice, legitRecipient] = await ethers.getSigners();

    const spendSecret = 50505050505050n;
    const noteSalt = 60606060606060n;
    const preNote = deriveNoteKeys(spendSecret, noteSalt, 0n, sys.domain);

    const depReceipt = await (
      await sys.vault
        .connect(alice)
        .depositToPrivateYield(preNote.preCommitment, { value: ethers.parseEther('0.01') })
    ).wait();
    const dep = getDepositEventArgs(sys.vault, depReceipt);
    const note = deriveNoteKeys(spendSecret, noteSalt, dep.shares, sys.domain, dep.issuanceId);
    sys.tree.insert(dep.leaf);

    const extLegit: WithdrawExtData = {
      recipient: legitRecipient!.address,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const merkle = sys.tree.getProof(0);
    const proof = await proveSpend({
      root: merkle.root,
      nullifierHash: note.nullifierHash,
      withdrawnShares: dep.shares,
      newCommitment: 0n,
      extDataHash: computeExtDataHashOffchain(extLegit),
      domain: sys.domain,
      spendSecret,
      noteSalt,
      issuanceId: note.issuanceId,
      oldShares: dep.shares,
      pathElements: merkle.pathElements,
      pathIndices: merkle.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });

    // Flip literally 1 least-significant bit of ext.recipient
    const flippedRecipient = ethers.getAddress(
      ethers.toBeHex(BigInt(legitRecipient!.address) ^ 1n, 20),
    );
    const extHijacked: WithdrawExtData = { ...extLegit, recipient: flippedRecipient };

    await expect(
      sys.vault.privateWithdrawOrHarvest(
        proof.a,
        proof.b,
        proof.c,
        merkle.root,
        note.nullifierHash,
        dep.shares,
        0n,
        extHijacked,
      ),
    ).to.be.revertedWithCustomError(sys.vault, 'InvalidProof');
  });

  it('6. Relayer fee theft: non-relayer reverts UnauthorizedRelayer; ext.relayer receives exact 0.5% fee and fresh recipient receives 99.5%', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [alice, relayer, thief, freshRecipient] = await ethers.getSigners();

    const depositAmount = ethers.parseEther('0.1');
    const spendSecret = 616161616161n;
    const noteSalt = 626262626262n;
    const preNote = deriveNoteKeys(spendSecret, noteSalt, 0n, sys.domain);

    const depReceipt = await (
      await sys.vault.connect(alice).depositToPrivateYield(preNote.preCommitment, { value: depositAmount })
    ).wait();
    const dep = getDepositEventArgs(sys.vault, depReceipt);
    const note = deriveNoteKeys(spendSecret, noteSalt, dep.shares, sys.domain, dep.issuanceId);
    sys.tree.insert(dep.leaf);

    const ext: WithdrawExtData = {
      recipient: freshRecipient!.address,
      relayer: relayer!.address,
      relayerFeeBps: 50n, // 0.50%
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const merkle = sys.tree.getProof(0);
    const proof = await proveSpend({
      root: merkle.root,
      nullifierHash: note.nullifierHash,
      withdrawnShares: dep.shares,
      newCommitment: 0n,
      extDataHash: computeExtDataHashOffchain(ext),
      domain: sys.domain,
      spendSecret,
      noteSalt,
      issuanceId: note.issuanceId,
      oldShares: dep.shares,
      pathElements: merkle.pathElements,
      pathIndices: merkle.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });

    // Excess fee bps (> 500) must revert FeeTooHigh
    await expect(
      sys.vault.connect(relayer).privateWithdrawOrHarvest(
        proof.a,
        proof.b,
        proof.c,
        merkle.root,
        note.nullifierHash,
        dep.shares,
        0n,
        { ...ext, relayerFeeBps: 501n },
      ),
    ).to.be.revertedWithCustomError(sys.vault, 'FeeTooHigh');

    // Mempool front-runner (non-relayer) attempting to steal relayer fee reverts UnauthorizedRelayer
    await expect(
      sys.vault.connect(thief).privateWithdrawOrHarvest(
        proof.a,
        proof.b,
        proof.c,
        merkle.root,
        note.nullifierHash,
        dep.shares,
        0n,
        ext,
      ),
    ).to.be.revertedWithCustomError(sys.vault, 'UnauthorizedRelayer');

    // Authorized relayer succeeds and splits exact 0.5% / 99.5%
    const relayerBalBefore = await ethers.provider.getBalance(relayer!.address);
    const recBalBefore = await ethers.provider.getBalance(freshRecipient!.address);

    const tx = await sys.vault.connect(relayer).privateWithdrawOrHarvest(
      proof.a,
      proof.b,
      proof.c,
      merkle.root,
      note.nullifierHash,
      dep.shares,
      0n,
      ext,
    );
    const receipt = await tx.wait();
    const gasCost = receipt!.gasUsed * receipt!.gasPrice;
    const exitEvent = getExitEventArgs(sys.vault, receipt);

    const expectedFee = (exitEvent.assetsOut * 50n) / 10_000n;
    const expectedRec = exitEvent.assetsOut - expectedFee;

    expect(exitEvent.relayerFee).to.equal(expectedFee);
    expect(expectedFee).to.equal(ethers.parseEther('0.0005')); // 0.5% of 0.1 ETH
    expect((await ethers.provider.getBalance(freshRecipient!.address)) - recBalBefore).to.equal(expectedRec);
    expect((await ethers.provider.getBalance(relayer!.address)) - relayerBalBefore + gasCost).to.equal(expectedFee);
  });

  it('7. Double-spend replay of spent nullifierHash reverts NullifierAlreadySpent', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [alice, recipient] = await ethers.getSigners();

    const spendSecret = 707070707070n;
    const noteSalt = 717171717171n;
    const preNote = deriveNoteKeys(spendSecret, noteSalt, 0n, sys.domain);

    const depReceipt = await (
      await sys.vault
        .connect(alice)
        .depositToPrivateYield(preNote.preCommitment, { value: ethers.parseEther('0.01') })
    ).wait();
    const dep = getDepositEventArgs(sys.vault, depReceipt);
    const note = deriveNoteKeys(spendSecret, noteSalt, dep.shares, sys.domain, dep.issuanceId);
    sys.tree.insert(dep.leaf);

    const ext: WithdrawExtData = {
      recipient: recipient!.address,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const merkle = sys.tree.getProof(0);
    const proof = await proveSpend({
      root: merkle.root,
      nullifierHash: note.nullifierHash,
      withdrawnShares: dep.shares,
      newCommitment: 0n,
      extDataHash: computeExtDataHashOffchain(ext),
      domain: sys.domain,
      spendSecret,
      noteSalt,
      issuanceId: note.issuanceId,
      oldShares: dep.shares,
      pathElements: merkle.pathElements,
      pathIndices: merkle.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });

    // First spend succeeds
    await sys.vault.privateWithdrawOrHarvest(
      proof.a,
      proof.b,
      proof.c,
      merkle.root,
      note.nullifierHash,
      dep.shares,
      0n,
      ext,
    );
    expect(await sys.vault.nullifierSpent(note.nullifierHash)).to.equal(true);

    // Second deposit so totalShares >= dep.shares, isolating NullifierAlreadySpent check
    const preNote2 = deriveNoteKeys(727272n, 737373n, 0n, sys.domain);
    await sys.vault
      .connect(alice)
      .depositToPrivateYield(preNote2.preCommitment, { value: ethers.parseEther('0.02') });

    // Replaying exact same valid proof must revert NullifierAlreadySpent
    await expect(
      sys.vault.privateWithdrawOrHarvest(
        proof.a,
        proof.b,
        proof.c,
        merkle.root,
        note.nullifierHash,
        dep.shares,
        0n,
        ext,
      ),
    ).to.be.revertedWithCustomError(sys.vault, 'NullifierAlreadySpent');
  });

  it('8. Cross-domain replay: valid Groth16 proof generated for wrong domain reverts InvalidProof', async () => {
    const sysA = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const sysB = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    expect(sysA.domain).to.not.equal(sysB.domain);

    const [alice, recipient] = await ethers.getSigners();
    const spendSecret = 808080808080n;
    const noteSalt = 818181818181n;
    const depositAmount = ethers.parseEther('0.01');

    // Deposit on Vault A
    const preNoteA = deriveNoteKeys(spendSecret, noteSalt, 0n, sysA.domain);
    const depAReceipt = await (
      await sysA.vault.connect(alice).depositToPrivateYield(preNoteA.preCommitment, { value: depositAmount })
    ).wait();
    const depA = getDepositEventArgs(sysA.vault, depAReceipt);
    const noteA = deriveNoteKeys(spendSecret, noteSalt, depA.shares, sysA.domain, depA.issuanceId);
    sysA.tree.insert(depA.leaf);

    // Deposit same preCommitment on Vault B (distinct domain -> distinct leaf & root)
    const depBReceipt = await (
      await sysB.vault.connect(alice).depositToPrivateYield(preNoteA.preCommitment, { value: depositAmount })
    ).wait();
    const depB = getDepositEventArgs(sysB.vault, depBReceipt);
    sysB.tree.insert(depB.leaf);
    expect(depA.leaf).to.not.equal(depB.leaf);

    // Generate valid proof bound to Vault A's domain, then also craft a proof using Vault B's root?
    // Even simpler: generate a valid Groth16 proof on Vault A (wrong domain for Vault B) OR prove with wrongDomain
    // against Vault B's known root? To isolate domain binding on Vault A directly:
    // Use Vault A's known root from a separate deposit, or test proving with wrongDomain against a tree built with wrongDomain
    // Wait: if we deposit into Vault A, its root encodes sysA.domain. If we pass sysA's proof to sysB, root doesn't match.
    // To specifically test domain rejection by the verifier (ecPairing) on a KNOWN root, we generate a valid proof for
    // (root = merkleA.root, domain = sysA.domain) and also generate a valid proof for Vault B's note using wrongDomain?
    // No — even better: prove the Vault A note validly (with sysA.domain), then call Vault B with a root that IS known on Vault B?
    // Wait: if we call Vault A with a valid proof whose public signal domain = wrongDomain (while stateRoot = merkleA.root?
    // Impossible in circuit unless leaf was hashed with wrongDomain!).
    // So: build a 2nd note where proof is valid for (root = merkleWrong.root, domain = sysB.domain) AND check
    // BOTH: (a) submitting Vault B's valid proof with Vault A's known root to Vault A reverts InvalidProof!
    const ext: WithdrawExtData = {
      recipient: recipient!.address,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const merkleB = sysB.tree.getProof(0);
    const noteB = deriveNoteKeys(spendSecret, noteSalt, depB.shares, sysB.domain, depB.issuanceId);
    const proofForVaultB = await proveSpend({
      root: merkleB.root,
      nullifierHash: noteB.nullifierHash,
      withdrawnShares: depB.shares,
      newCommitment: 0n,
      extDataHash: computeExtDataHashOffchain(ext),
      domain: sysB.domain,
      spendSecret,
      noteSalt,
      issuanceId: noteB.issuanceId,
      oldShares: depB.shares,
      pathElements: merkleB.pathElements,
      pathIndices: merkleB.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });

    // Submitting Vault B's valid Groth16 proof to Vault A (even supplying Vault A's valid known root) reverts InvalidProof!
    const merkleA = sysA.tree.getProof(0);
    await expect(
      sysA.vault.privateWithdrawOrHarvest(
        proofForVaultB.a,
        proofForVaultB.b,
        proofForVaultB.c,
        merkleA.root,
        noteB.nullifierHash,
        depB.shares,
        0n,
        ext,
      ),
    ).to.be.revertedWithCustomError(sysA.vault, 'InvalidProof');

    // Confirming the exact same proof IS valid on Vault B (its intended domain)
    await expect(
      sysB.vault.privateWithdrawOrHarvest(
        proofForVaultB.a,
        proofForVaultB.b,
        proofForVaultB.c,
        merkleB.root,
        noteB.nullifierHash,
        depB.shares,
        0n,
        ext,
      ),
    ).to.not.be.reverted;
  });

  it('9. Atomic Zcash OP_SHA256 lock lifecycle: createAtomicYieldLock -> settleAtomicLockToYield -> fresh recipient withdraws via Groth16 (maker-blind)', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [maker, settler, freshRecipient] = await ethers.getSigners();

    const lockAmount = ethers.parseEther('0.05');
    const preimage = ethers.keccak256(ethers.toUtf8Bytes('zcash-p2sh-op-sha256-secret-preimage'));
    const hashlock = ethers.sha256(preimage);
    const spendSecret = 909090909090n;
    const noteSalt = 919191919191n;
    const preNote = deriveNoteKeys(spendSecret, noteSalt, 0n, sys.domain);
    const timelock = BigInt((await time.latest()) + 3600);

    // 1. Maker creates atomic yield lock (maker ONLY sees hashlock + preCommitment, NEVER freshRecipient!)
    const lockTx = await sys.vault
      .connect(maker)
      .createAtomicYieldLock(hashlock, preNote.preCommitment, DEFAULT_TEST_RECOVERY_COMMITMENT, 1n, timelock, { value: lockAmount });
    const lockReceipt = await lockTx.wait();
    gasReport['createAtomicYieldLock'] = lockReceipt!.gasUsed;

    // Pending lock funds are held in vault escrow, NOT yet in Venus adapter
    expect(await sys.vault.totalManagedAssets()).to.equal(0n);

    // Wrong preimage must revert InvalidPreimage
    const wrongPreimage = ethers.keccak256(ethers.toUtf8Bytes('wrong-preimage'));
    await expect(sys.vault.connect(settler).settleAtomicLockToYield(0n, wrongPreimage)).to.be.revertedWithCustomError(
      sys.vault,
      'InvalidPreimage',
    );

    // 2. Settler reveals OP_SHA256 preimage -> inserts shielded yield leaf directly into Venus vBNB!
    const settleTx = await sys.vault.connect(settler).settleAtomicLockToYield(0n, preimage);
    const settleReceipt = await settleTx.wait();
    gasReport['settleAtomicLockToYield'] = settleReceipt!.gasUsed;

    const dep = getDepositEventArgs(sys.vault, settleReceipt);
    const note = deriveNoteKeys(spendSecret, noteSalt, dep.shares, sys.domain, dep.issuanceId);
    expect(dep.leaf).to.equal(note.leaf);
    expect(await sys.vault.totalManagedAssets()).to.equal(lockAmount);
    sys.tree.insert(dep.leaf);
    expect(await sys.vault.getLastRoot()).to.equal(sys.tree.getRoot());

    // Accrue yield on the settled atomic lock before withdrawal
    await sys.mockVBNB.simulateYield({ value: ethers.parseEther('0.005') });

    // 3. Fresh recipient (never seen by maker) withdraws principal + yield via Groth16
    const ext: WithdrawExtData = {
      recipient: freshRecipient!.address,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const merkle = sys.tree.getProof(dep.leafIndex);
    const proof = await proveSpend({
      root: merkle.root,
      nullifierHash: note.nullifierHash,
      withdrawnShares: dep.shares,
      newCommitment: 0n,
      extDataHash: computeExtDataHashOffchain(ext),
      domain: sys.domain,
      spendSecret,
      noteSalt,
      issuanceId: note.issuanceId,
      oldShares: dep.shares,
      pathElements: merkle.pathElements,
      pathIndices: merkle.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });

    const recBalBefore = await ethers.provider.getBalance(freshRecipient!.address);
    await sys.vault.privateWithdrawOrHarvest(
      proof.a,
      proof.b,
      proof.c,
      merkle.root,
      note.nullifierHash,
      dep.shares,
      0n,
      ext,
    );
    const recBalAfter = await ethers.provider.getBalance(freshRecipient!.address);
    expect(recBalAfter - recBalBefore).to.be.gt(lockAmount);
    expect(recBalAfter - recBalBefore).to.be.closeTo(ethers.parseEther('0.055'), 10n);
  });

  it('10. Maker-scoped reservations (M3): same maker duplicate reverts, unrelated callers/direct deposits unaffected pre-settlement, post-settlement globally closed', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [alice, bob] = await ethers.getSigners();
    const value = ethers.parseEther('0.001');
    const timelock = BigInt((await time.latest()) + 3600);

    const preimage1 = ethers.keccak256(ethers.toUtf8Bytes('dup-hashlock-1'));
    const hashlock1 = ethers.sha256(preimage1);
    const hashlock2 = ethers.sha256(ethers.toUtf8Bytes('dup-hashlock-2'));
    const pre1 = deriveNoteKeys(1001n, 2001n, 0n, sys.domain).preCommitment;
    const pre2 = deriveNoteKeys(1002n, 2002n, 0n, sys.domain).preCommitment;
    const pre3 = deriveNoteKeys(1003n, 2003n, 0n, sys.domain).preCommitment;

    // Create lock 0 with (hashlock1, pre1) as Alice
    await sys.vault.connect(alice).createAtomicYieldLock(hashlock1, pre1, DEFAULT_TEST_RECOVERY_COMMITMENT, 1n, timelock, { value });

    // Same maker (Alice) duplicate hashlock reverts HashlockAlreadyUsed
    await expect(
      sys.vault.connect(alice).createAtomicYieldLock(hashlock1, pre2, DEFAULT_TEST_RECOVERY_COMMITMENT, 1n, timelock, { value }),
    ).to.be.revertedWithCustomError(sys.vault, 'HashlockAlreadyUsed');

    // Same maker (Alice) duplicate preCommitment on another atomic lock reverts PreCommitmentAlreadyUsed
    await expect(
      sys.vault.connect(alice).createAtomicYieldLock(hashlock2, pre1, DEFAULT_TEST_RECOVERY_COMMITMENT, 1n, timelock, { value }),
    ).to.be.revertedWithCustomError(sys.vault, 'PreCommitmentAlreadyUsed');

    // Unrelated maker (Bob) is NOT blocked by Alice's pending lock (anti-squatting M3)
    await expect(
      sys.vault.connect(bob).createAtomicYieldLock(hashlock1, pre2, DEFAULT_TEST_RECOVERY_COMMITMENT, 1n, timelock, { value }),
    ).to.not.be.reverted;

    // Direct deposit using pre3: repeating pre3 from the SAME sender reverts PreCommitmentAlreadyUsed,
    // while an unrelated caller (Bob) is NOT blocked — unique issuanceId guarantees distinct leaf + nullifier (HIGH 1).
    await sys.vault.connect(alice).depositToPrivateYield(pre3, { value });
    await expect(sys.vault.connect(alice).depositToPrivateYield(pre3, { value })).to.be.revertedWithCustomError(
      sys.vault,
      'PreCommitmentAlreadyUsed',
    );
    await expect(
      sys.vault.connect(bob).createAtomicYieldLock(hashlock2, pre3, DEFAULT_TEST_RECOVERY_COMMITMENT, 1n, timelock, { value }),
    ).to.not.be.reverted;

    // Once Alice settles lock 0, hashlock1 is permanently closed globally, while pre1 stays
    // scoped per-maker because every funded note gets a unique issuanceId.
    await sys.vault.connect(bob).settleAtomicLockToYield(0n, preimage1);
    expect(await sys.vault.hashlockSettled(hashlock1)).to.equal(true);
    expect(await sys.vault.hashlockUsed(hashlock1)).to.equal(true);
    await expect(
      sys.vault.connect(bob).createAtomicYieldLock(hashlock1, pre2, DEFAULT_TEST_RECOVERY_COMMITMENT, 1n, timelock, { value }),
    ).to.be.revertedWithCustomError(sys.vault, 'HashlockAlreadyUsed');
  });

  it('11. RevertingMaker on expired lock: expireAtomicLock succeeds (credits claimableRefunds) and claimRefund recovers via pull pattern', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [, caller] = await ethers.getSigners();

    const RevertingMakerFactory = await ethers.getContractFactory('RevertingMaker');
    const revertingMaker = await RevertingMakerFactory.deploy();
    await revertingMaker.waitForDeployment();
    const makerAddr = await revertingMaker.getAddress();

    const lockAmount = ethers.parseEther('0.01');
    const hashlock = ethers.sha256(ethers.toUtf8Bytes('reverting-maker-lock'));
    const pre = deriveNoteKeys(1111n, 2222n, 0n, sys.domain).preCommitment;
    const timelock = BigInt((await time.latest()) + 600);

    // RevertingMaker starts with rejectEth == true
    expect(await revertingMaker.rejectEth()).to.equal(true);
    await revertingMaker.createLock(await sys.vault.getAddress(), hashlock, pre, DEFAULT_TEST_RECOVERY_COMMITMENT, 1n, timelock, {
      value: lockAmount,
    });

    // Cannot expire before timelock
    await expect(sys.vault.connect(caller).expireAtomicLock(0n)).to.be.revertedWithCustomError(
      sys.vault,
      'LockNotExpired',
    );

    // Advance time past timelock
    await time.increaseTo(timelock + 1n);

    // expireAtomicLock MUST succeed even though RevertingMaker rejects direct ETH pushes!
    await expect(sys.vault.connect(caller).expireAtomicLock(0n))
      .to.emit(sys.vault, 'AtomicYieldLockExpired')
      .withArgs(0n, makerAddr, lockAmount);
    expect(await sys.vault.claimableRefunds(makerAddr)).to.equal(lockAmount);

    // Attempting to claim while rejectEth == true reverts cleanly without losing claimableRefunds
    await expect(revertingMaker.claimFromVault(await sys.vault.getAddress())).to.be.revertedWithCustomError(
      sys.vault,
      'NativeTransferFailed',
    );
    expect(await sys.vault.claimableRefunds(makerAddr)).to.equal(lockAmount);

    // Once maker accepts ETH, pull-pattern claimRefund succeeds cleanly
    await revertingMaker.setRejectEth(false);
    const balBefore = await ethers.provider.getBalance(makerAddr);
    await expect(revertingMaker.claimFromVault(await sys.vault.getAddress()))
      .to.emit(sys.vault, 'RefundClaimed')
      .withArgs(makerAddr, lockAmount);

    expect(await sys.vault.claimableRefunds(makerAddr)).to.equal(0n);
    expect((await ethers.provider.getBalance(makerAddr)) - balBefore).to.equal(lockAmount);
  });

  it('12. ERC-4626 first-depositor inflation donation attack neutralized (1 ether donation before 0.001 ether victim deposit cannot steal shares)', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [attacker, victim, victimExitAddr] = await ethers.getSigners();

    // Attacker makes minimal first deposit (0.0005 ether)
    const attackerPre = deriveNoteKeys(1201n, 1202n, 0n, sys.domain).preCommitment;
    const attReceipt = await (
      await sys.vault
        .connect(attacker)
        .depositToPrivateYield(attackerPre, { value: ethers.parseEther('0.0005') })
    ).wait();
    const attDep = getDepositEventArgs(sys.vault, attReceipt);
    sys.tree.insert(attDep.leaf);

    // Attacker attempts inflation donation of 1 ether via donateYield() BEFORE victim deposits
    await sys.vault.connect(attacker).donateYield({ value: ethers.parseEther('1.0') });

    // Victim deposits 0.001 ether
    const victimAmount = ethers.parseEther('0.001');
    const victimSecret = 120312031203n;
    const victimSalt = 120412041204n;
    const victimPre = deriveNoteKeys(victimSecret, victimSalt, 0n, sys.domain).preCommitment;

    const vicReceipt = await (
      await sys.vault.connect(victim).depositToPrivateYield(victimPre, { value: victimAmount })
    ).wait();
    const vicDep = getDepositEventArgs(sys.vault, vicReceipt);
    const victimNote = deriveNoteKeys(victimSecret, victimSalt, vicDep.shares, sys.domain, vicDep.issuanceId);
    sys.tree.insert(vicDep.leaf);

    // Virtual offset + MIN_DEPOSIT ensure victim receives massive non-zero shares (~4.9975e14)
    expect(vicDep.shares).to.be.gt(400_000_000_000_000n);

    // Victim previews and executes real Groth16 withdrawal: retains >= 99.999999999% of deposit (<= 10 wei rounding)
    const previewOut = await sys.vault.previewRedeem(vicDep.shares);
    expect(previewOut).to.be.gte(victimAmount - 10n);

    const ext: WithdrawExtData = {
      recipient: victimExitAddr!.address,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const merkle = sys.tree.getProof(vicDep.leafIndex);
    const proof = await proveSpend({
      root: merkle.root,
      nullifierHash: victimNote.nullifierHash,
      withdrawnShares: vicDep.shares,
      newCommitment: 0n,
      extDataHash: computeExtDataHashOffchain(ext),
      domain: sys.domain,
      spendSecret: victimSecret,
      noteSalt: victimSalt,
      issuanceId: victimNote.issuanceId,
      oldShares: vicDep.shares,
      pathElements: merkle.pathElements,
      pathIndices: merkle.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });

    const balBefore = await ethers.provider.getBalance(victimExitAddr!.address);
    await sys.vault.privateWithdrawOrHarvest(
      proof.a,
      proof.b,
      proof.c,
      merkle.root,
      victimNote.nullifierHash,
      vicDep.shares,
      0n,
      ext,
    );
    const received = (await ethers.provider.getBalance(victimExitAddr!.address)) - balBefore;
    expect(received).to.be.gte(victimAmount - 10n);
  });

  it('13. Evicted Merkle root: advancing past 256 roots causes withdrawal against root #0 to revert UnknownMerkleRoot', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [alice, recipient] = await ethers.getSigners();

    const emptyRoot0 = await sys.vault.getLastRoot();
    const minDeposit = ethers.parseEther('0.0005');

    // Alice's deposit #0 (root stored at roots[1])
    const spendSecret = 130113011301n;
    const noteSalt = 130213021302n;
    const pre0 = deriveNoteKeys(spendSecret, noteSalt, 0n, sys.domain).preCommitment;
    const dep0Receipt = await (
      await sys.vault.connect(alice).depositToPrivateYield(pre0, { value: minDeposit })
    ).wait();
    const dep0 = getDepositEventArgs(sys.vault, dep0Receipt);
    const note0 = deriveNoteKeys(spendSecret, noteSalt, dep0.shares, sys.domain, dep0.issuanceId);
    sys.tree.insert(dep0.leaf);

    const rootAfterDeposit0 = await sys.vault.getLastRoot();
    const staleMerkle = sys.tree.getProof(0);
    expect(staleMerkle.root).to.equal(rootAfterDeposit0);

    // Generate valid Groth16 proof pinned to rootAfterDeposit0 BEFORE eviction
    const ext: WithdrawExtData = {
      recipient: recipient!.address,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const extHash = computeExtDataHashOffchain(ext);
    const staleProof = await proveSpend({
      root: staleMerkle.root,
      nullifierHash: note0.nullifierHash,
      withdrawnShares: dep0.shares,
      newCommitment: 0n,
      extDataHash: extHash,
      domain: sys.domain,
      spendSecret,
      noteSalt,
      issuanceId: note0.issuanceId,
      oldShares: dep0.shares,
      pathElements: staleMerkle.pathElements,
      pathIndices: staleMerkle.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });

    // Advance 255 deposits -> total 256 deposits: emptyRoot0 is evicted, rootAfterDeposit0 is still the oldest valid root
    for (let i = 1; i <= 255; i += 1) {
      const preI = poseidon2([13_000_000n + BigInt(i), DOMAIN_VK]);
      const rec = await (
        await sys.vault.connect(alice).depositToPrivateYield(preI, { value: minDeposit })
      ).wait();
      const ev = getDepositEventArgs(sys.vault, rec);
      sys.tree.insert(ev.leaf);
    }
    expect(await sys.vault.isKnownRoot(emptyRoot0)).to.equal(false);
    expect(await sys.vault.isKnownRoot(rootAfterDeposit0)).to.equal(true);

    // 1 more deposit (256th subsequent deposit, 257th total) evicts rootAfterDeposit0 from circular buffer!
    const pre256 = poseidon2([13_000_256n, DOMAIN_VK]);
    const rec256 = await (
      await sys.vault.connect(alice).depositToPrivateYield(pre256, { value: minDeposit })
    ).wait();
    sys.tree.insert(getDepositEventArgs(sys.vault, rec256).leaf);
    expect(await sys.vault.isKnownRoot(rootAfterDeposit0)).to.equal(false);

    // Withdrawing with evicted rootAfterDeposit0 reverts UnknownMerkleRoot
    await expect(
      sys.vault.privateWithdrawOrHarvest(
        staleProof.a,
        staleProof.b,
        staleProof.c,
        rootAfterDeposit0,
        note0.nullifierHash,
        dep0.shares,
        0n,
        ext,
      ),
    ).to.be.revertedWithCustomError(sys.vault, 'UnknownMerkleRoot');

    // Resyncing Merkle proof to latest root allows Alice to withdraw her exact same note cleanly
    const freshMerkle = sys.tree.getProof(0);
    expect(freshMerkle.root).to.equal(await sys.vault.getLastRoot());
    const freshProof = await proveSpend({
      root: freshMerkle.root,
      nullifierHash: note0.nullifierHash,
      withdrawnShares: dep0.shares,
      newCommitment: 0n,
      extDataHash: extHash,
      domain: sys.domain,
      spendSecret,
      noteSalt,
      issuanceId: note0.issuanceId,
      oldShares: dep0.shares,
      pathElements: freshMerkle.pathElements,
      pathIndices: freshMerkle.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });

    await expect(
      sys.vault.privateWithdrawOrHarvest(
        freshProof.a,
        freshProof.b,
        freshProof.c,
        freshMerkle.root,
        note0.nullifierHash,
        dep0.shares,
        0n,
        ext,
      ),
    ).to.not.be.reverted;
  });

  it('14. exitMode = 1 with zecMemoHash binds target shielded ZEC quote hash in extDataHash; 1-bit zecMemoHash mutation reverts InvalidProof', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [alice, exitReceiver] = await ethers.getSigners();

    const spendSecret = 140114011401n;
    const noteSalt = 140214021402n;
    const preNote = deriveNoteKeys(spendSecret, noteSalt, 0n, sys.domain);

    const depReceipt = await (
      await sys.vault
        .connect(alice)
        .depositToPrivateYield(preNote.preCommitment, { value: ethers.parseEther('0.02') })
    ).wait();
    const dep = getDepositEventArgs(sys.vault, depReceipt);
    const note = deriveNoteKeys(spendSecret, noteSalt, dep.shares, sys.domain, dep.issuanceId);
    sys.tree.insert(dep.leaf);

    // Compute exact zecMemoHash = keccak256(abi.encodePacked(targetShieldedZecAddress, quoteTimestamp, expectedZecOut))
    const targetShieldedZecAddress =
      'u1noiryieldshieldedexitdemo000000000000000000000000000000000000000000000000000000';
    const quoteTimestamp = 1797619200n;
    const expectedZecOut = 13177000n; // 0.13177 ZEC in zatoshis
    const zecMemoHash = ethers.solidityPackedKeccak256(
      ['string', 'uint64', 'uint256'],
      [targetShieldedZecAddress, quoteTimestamp, expectedZecOut],
    );

    const ext: WithdrawExtData = {
      recipient: exitReceiver!.address,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 1,
      zecMemoHash,
    };
    const extHash = computeExtDataHashOffchain(ext);
    expect(await sys.vault.computeExtDataHash(ext)).to.equal(extHash);

    const merkle = sys.tree.getProof(0);
    const proof = await proveSpend({
      root: merkle.root,
      nullifierHash: note.nullifierHash,
      withdrawnShares: dep.shares,
      newCommitment: 0n,
      extDataHash: extHash,
      domain: sys.domain,
      spendSecret,
      noteSalt,
      issuanceId: note.issuanceId,
      oldShares: dep.shares,
      pathElements: merkle.pathElements,
      pathIndices: merkle.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });

    // Zero zecMemoHash on exitMode = 1 reverts InvalidZecMemoHash
    await expect(
      sys.vault.privateWithdrawOrHarvest(
        proof.a,
        proof.b,
        proof.c,
        merkle.root,
        note.nullifierHash,
        dep.shares,
        0n,
        { ...ext, zecMemoHash: ethers.ZeroHash },
      ),
    ).to.be.revertedWithCustomError(sys.vault, 'InvalidZecMemoHash');

    // Mutate zecMemoHash by literally 1 bit -> reverts InvalidProof
    const mutatedMemoHash = ethers.toBeHex(BigInt(zecMemoHash) ^ 1n, 32);
    await expect(
      sys.vault.privateWithdrawOrHarvest(
        proof.a,
        proof.b,
        proof.c,
        merkle.root,
        note.nullifierHash,
        dep.shares,
        0n,
        { ...ext, zecMemoHash: mutatedMemoHash },
      ),
    ).to.be.revertedWithCustomError(sys.vault, 'InvalidProof');

    // Unmutated exitMode = 1 succeeds and emits exact exitMode + zecMemoHash
    const tx = await sys.vault.privateWithdrawOrHarvest(
      proof.a,
      proof.b,
      proof.c,
      merkle.root,
      note.nullifierHash,
      dep.shares,
      0n,
      ext,
    );
    const receipt = await tx.wait();
    const exitEvent = getExitEventArgs(sys.vault, receipt);
    expect(exitEvent.exitMode).to.equal(1);
    expect(exitEvent.zecMemoHash).to.equal(zecMemoHash);
    expect(exitEvent.assetsOut).to.equal(ethers.parseEther('0.02'));
  });

  it('15. Bounded shortfall guard: severely under-delivering vBNB reverts WithdrawFailed without burning shares or nullifier', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [alice, recipient] = await ethers.getSigners();

    const depositAmount = ethers.parseEther('0.02');
    const spendSecret = 150115011501n;
    const noteSalt = 150215021502n;
    const preNote = deriveNoteKeys(spendSecret, noteSalt, 0n, sys.domain);

    const depReceipt = await (
      await sys.vault.connect(alice).depositToPrivateYield(preNote.preCommitment, { value: depositAmount })
    ).wait();
    const dep = getDepositEventArgs(sys.vault, depReceipt);
    const note = deriveNoteKeys(spendSecret, noteSalt, dep.shares, sys.domain, dep.issuanceId);
    sys.tree.insert(dep.leaf);

    // Simulate severe 50% under-delivery (0.01 ETH shortfall >> dustMargin of 10,001 wei)
    await sys.mockVBNB.setRoundingDustWei(ethers.parseEther('0.01'));

    const ext: WithdrawExtData = {
      recipient: recipient!.address,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const merkle = sys.tree.getProof(0);
    const proof = await proveSpend({
      root: merkle.root,
      nullifierHash: note.nullifierHash,
      withdrawnShares: dep.shares,
      newCommitment: 0n,
      extDataHash: computeExtDataHashOffchain(ext),
      domain: sys.domain,
      spendSecret,
      noteSalt,
      issuanceId: note.issuanceId,
      oldShares: dep.shares,
      pathElements: merkle.pathElements,
      pathIndices: merkle.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });

    await expect(
      sys.vault.privateWithdrawOrHarvest(
        proof.a,
        proof.b,
        proof.c,
        merkle.root,
        note.nullifierHash,
        dep.shares,
        0n,
        ext,
      ),
    ).to.be.revertedWithCustomError(sys.adapter, 'WithdrawFailed');

    // Shares and nullifier remain completely intact after revert
    expect(await sys.vault.nullifierSpent(note.nullifierHash)).to.equal(false);
    expect(await sys.vault.totalShares()).to.equal(dep.shares);
  });

  it('16. Realistic BSC Testnet vBNB 2.2e26 exchange-rate scale: full exit strands 0 vBNB, prevents sharePriceRay spike, and allows fresh MIN_DEPOSIT', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [alice, bob, aliceExit] = await ethers.getSigners();

    // Realistic 8-decimal Venus vBNB exchangeRateStored (~2.2e26 => 1 minimal vBNB = 2.2e8 wei)
    const realisticRate = 220_000_000_000_000_000_000_000_000n;
    await sys.mockVBNB.setExchangeRate(realisticRate);

    const depositAmount = ethers.parseEther('0.01');
    const spendSecret = 160116011601n;
    const noteSalt = 160216021602n;
    const preNote = deriveNoteKeys(spendSecret, noteSalt, 0n, sys.domain);

    const depReceipt = await (
      await sys.vault.connect(alice).depositToPrivateYield(preNote.preCommitment, { value: depositAmount })
    ).wait();
    const dep = getDepositEventArgs(sys.vault, depReceipt);
    const note = deriveNoteKeys(spendSecret, noteSalt, dep.shares, sys.domain, dep.issuanceId);
    sys.tree.insert(dep.leaf);

    // Accrue +10% Venus yield at realistic 2.2e26 scale
    await sys.mockVBNB.simulateYield({ value: ethers.parseEther('0.001') });

    const ext: WithdrawExtData = {
      recipient: aliceExit!.address,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const merkle = sys.tree.getProof(0);
    const proof = await proveSpend({
      root: merkle.root,
      nullifierHash: note.nullifierHash,
      withdrawnShares: dep.shares,
      newCommitment: 0n,
      extDataHash: computeExtDataHashOffchain(ext),
      domain: sys.domain,
      spendSecret,
      noteSalt,
      issuanceId: note.issuanceId,
      oldShares: dep.shares,
      pathElements: merkle.pathElements,
      pathIndices: merkle.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });

    const exitBalBefore = await ethers.provider.getBalance(aliceExit!.address);
    await sys.vault.privateWithdrawOrHarvest(
      proof.a,
      proof.b,
      proof.c,
      merkle.root,
      note.nullifierHash,
      dep.shares,
      0n,
      ext,
    );
    const received = (await ethers.provider.getBalance(aliceExit!.address)) - exitBalBefore;

    // 100% of vBNB burned (0 stranded vTokens!) and positive profit realized
    expect(received).to.be.gt(depositAmount);
    expect(await sys.vault.totalShares()).to.equal(0n);
    expect(await sys.mockVBNB.balanceOf(await sys.adapter.getAddress())).to.equal(0n);

    // sharePriceRay() MUST NOT spike by ~220,000,000x (residual is at most ~1-2 wei)
    const priceAfterFullExit = await sys.vault.sharePriceRay();
    expect(priceAfterFullExit).to.be.lt(10n * 10n ** 27n);
    expect(await sys.vault.totalManagedAssets()).to.be.lte(10n);

    // Subsequent fresh MIN_DEPOSIT (0.0005 ether) succeeds cleanly with healthy shares
    const minDeposit = ethers.parseEther('0.0005');
    const bobPre = deriveNoteKeys(160316031603n, 160416041604n, 0n, sys.domain).preCommitment;
    const bobReceipt = await (
      await sys.vault.connect(bob).depositToPrivateYield(bobPre, { value: minDeposit })
    ).wait();
    const bobDep = getDepositEventArgs(sys.vault, bobReceipt);
    expect(bobDep.shares).to.be.gt(10n ** 17n);
    expect(await sys.vault.previewRedeem(bobDep.shares)).to.be.closeTo(minDeposit, 300_000_000n);
  });

  it('17. Adapter receive() rejects direct EOA ETH transfer (OnlyVBNB) and designated relayer is enforced even at 0 bps', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [alice, designatedRelayer, interloper, recipient] = await ethers.getSigners();

    // Direct EOA ETH transfer to VenusVBNBAdapter must revert OnlyVBNB (prevents bypassing donateYield guard)
    await expect(
      alice!.sendTransaction({
        to: await sys.adapter.getAddress(),
        value: ethers.parseEther('0.01'),
      }),
    ).to.be.revertedWithCustomError(sys.adapter, 'OnlyVBNB');

    // Direct EOA ETH transfer to NoirYieldVault must revert OnlyAdapter
    await expect(
      alice!.sendTransaction({
        to: await sys.vault.getAddress(),
        value: ethers.parseEther('0.01'),
      }),
    ).to.be.revertedWithCustomError(sys.vault, 'OnlyAdapter');

    // Designated relayer with relayerFeeBps = 0 still blocks non-relayer front-running
    const spendSecret = 170117011701n;
    const noteSalt = 170217021702n;
    const preNote = deriveNoteKeys(spendSecret, noteSalt, 0n, sys.domain);
    const depReceipt = await (
      await sys.vault
        .connect(alice)
        .depositToPrivateYield(preNote.preCommitment, { value: ethers.parseEther('0.01') })
    ).wait();
    const dep = getDepositEventArgs(sys.vault, depReceipt);
    const note = deriveNoteKeys(spendSecret, noteSalt, dep.shares, sys.domain, dep.issuanceId);
    sys.tree.insert(dep.leaf);

    const ext: WithdrawExtData = {
      recipient: recipient!.address,
      relayer: designatedRelayer!.address,
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const merkle = sys.tree.getProof(0);
    const proof = await proveSpend({
      root: merkle.root,
      nullifierHash: note.nullifierHash,
      withdrawnShares: dep.shares,
      newCommitment: 0n,
      extDataHash: computeExtDataHashOffchain(ext),
      domain: sys.domain,
      spendSecret,
      noteSalt,
      issuanceId: note.issuanceId,
      oldShares: dep.shares,
      pathElements: merkle.pathElements,
      pathIndices: merkle.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });

    await expect(
      sys.vault.connect(interloper).privateWithdrawOrHarvest(
        proof.a,
        proof.b,
        proof.c,
        merkle.root,
        note.nullifierHash,
        dep.shares,
        0n,
        ext,
      ),
    ).to.be.revertedWithCustomError(sys.vault, 'UnauthorizedRelayer');

    await expect(
      sys.vault.connect(designatedRelayer).privateWithdrawOrHarvest(
        proof.a,
        proof.b,
        proof.c,
        merkle.root,
        note.nullifierHash,
        dep.shares,
        0n,
        ext,
      ),
    ).to.not.be.reverted;
  });

  it('18. Decoupled HTLC immunity (BNB-2612-006 HIGH): Venus mint revert during settle does NOT revert, lock is irrevocably Settled into escrow, maker cannot refund, retryConvertSettledLock succeeds after Venus recovers', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [maker, settler] = await ethers.getSigners();

    const lockAmount = ethers.parseEther('0.05');
    const preimage = ethers.keccak256(ethers.toUtf8Bytes('decoupled-htlc-preimage'));
    const hashlock = ethers.sha256(preimage);
    const preNote = deriveNoteKeys(111222333n, 444555666n, 0n, sys.domain);
    const timelock = BigInt((await time.latest()) + 3600);

    await (
      await sys.vault.connect(maker).createAtomicYieldLock(hashlock, preNote.preCommitment, DEFAULT_TEST_RECOVERY_COMMITMENT, 1n, timelock, {
        value: lockAmount,
      })
    ).wait();

    // Venus mint() now reverts: the old code reverted settle AFTER the preimage hit calldata.
    await (await sys.mockVBNB.setFailMint(true)).wait();

    const settleTx = await sys.vault.connect(settler).settleAtomicLockToYield(0n, preimage);
    await expect(settleTx).to.emit(sys.vault, 'AtomicLockSettledToEscrow');
    const settleReceipt = await settleTx.wait();
    gasReport['settleAtomicLockToYieldEscrow'] = settleReceipt!.gasUsed;

    // Lock is irrevocably Settled (status 2) with an active escrow claim; no leaf yet.
    const lock = await sys.vault.atomicLocks(0n);
    expect(lock.status).to.equal(2n);
    const escrow = await sys.vault.settledEscrow(0n);
    expect(escrow.active).to.equal(true);
    expect(escrow.amount).to.equal(lockAmount);
    expect(escrow.preCommitment).to.equal(preNote.preCommitment);
    expect(await sys.vault.nextLeafIndex()).to.equal(0n);
    expect(await sys.vault.totalManagedAssets()).to.equal(0n);

    // Retry while Venus is still down reverts but leaves the escrow claim intact.
    await expect(sys.vault.connect(settler).retryConvertSettledLock(0n)).to.be.reverted;
    expect((await sys.vault.settledEscrow(0n)).active).to.equal(true);

    // Past the timelock the maker still CANNOT refund: preimage disclosure was final.
    await time.increaseTo(timelock + 1n);
    await expect(sys.vault.connect(maker).expireAtomicLock(0n)).to.be.revertedWithCustomError(
      sys.vault,
      'LockNotPending',
    );
    expect(await sys.vault.claimableRefunds(maker!.address)).to.equal(0n);

    // Venus recovers: anyone can finish the conversion into a shielded yield note.
    await (await sys.mockVBNB.setFailMint(false)).wait();
    const retryTx = await sys.vault.connect(settler).retryConvertSettledLock(0n);
    await expect(retryTx).to.emit(sys.vault, 'AtomicYieldLockSettled');
    const retryReceipt = await retryTx.wait();
    gasReport['retryConvertSettledLock'] = retryReceipt!.gasUsed;

    const dep = getDepositEventArgs(sys.vault, retryReceipt);
    expect(dep.preCommitment).to.equal(preNote.preCommitment);
    expect(dep.leafIndex).to.equal(0);
    expect(await sys.vault.totalManagedAssets()).to.equal(lockAmount);
    expect((await sys.vault.settledEscrow(0n)).active).to.equal(false);

    // Double conversion is impossible.
    await expect(sys.vault.connect(settler).retryConvertSettledLock(0n)).to.be.revertedWithCustomError(
      sys.vault,
      'NoSettledEscrow',
    );
  });

  it('19. Tree-full settle immunity (BNB-2612-006 HIGH): settle with a full Merkle tree escrows instead of reverting, maker cannot refund', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [maker, settler] = await ethers.getSigners();

    const lockAmount = ethers.parseEther('0.05');
    const preimage = ethers.keccak256(ethers.toUtf8Bytes('tree-full-htlc-preimage'));
    const hashlock = ethers.sha256(preimage);
    const preNote = deriveNoteKeys(777888999n, 101010101n, 0n, sys.domain);
    const timelock = BigInt((await time.latest()) + 3600);

    await (
      await sys.vault.connect(maker).createAtomicYieldLock(hashlock, preNote.preCommitment, DEFAULT_TEST_RECOVERY_COMMITMENT, 1n, timelock, {
        value: lockAmount,
      })
    ).wait();

    // Simulate max epoch + full Merkle tree (exhausted uint32 epoch counter):
    // slot 280 packs currentRootIndex (0..31) | nextLeafIndex (32..63) | currentEpoch (64..95).
    const vaultAddress = await sys.vault.getAddress();
    const packedSlot = 280n;
    const original = BigInt(await ethers.provider.getStorage(vaultAddress, packedSlot));
    const currentRootIndex = original & 0xffffffffn;
    await ethers.provider.send('hardhat_setStorageAt', [
      vaultAddress,
      ethers.toBeHex(packedSlot, 32),
      ethers.toBeHex((0xffffffffn << 64n) | (4096n << 32n) | currentRootIndex, 32),
    ]);
    expect(await sys.vault.nextLeafIndex()).to.equal(4096n);
    expect(await sys.vault.currentEpoch()).to.equal(0xffffffffn);

    const settleTx = await sys.vault.connect(settler).settleAtomicLockToYield(0n, preimage);
    await expect(settleTx).to.emit(sys.vault, 'AtomicLockSettledToEscrow');
    await settleTx.wait();

    expect((await sys.vault.atomicLocks(0n)).status).to.equal(2n);
    expect((await sys.vault.settledEscrow(0n)).active).to.equal(true);

    await time.increaseTo(timelock + 1n);
    await expect(sys.vault.connect(maker).expireAtomicLock(0n)).to.be.revertedWithCustomError(
      sys.vault,
      'LockNotPending',
    );

    // Restore capacity (tree rotation in production): conversion completes.
    await ethers.provider.send('hardhat_setStorageAt', [
      vaultAddress,
      ethers.toBeHex(packedSlot, 32),
      ethers.toBeHex(original, 32),
    ]);
    const retryReceipt = await (await sys.vault.connect(settler).retryConvertSettledLock(0n)).wait();
    const dep = getDepositEventArgs(sys.vault, retryReceipt);
    expect(dep.leafIndex).to.equal(0);
    expect(await sys.vault.totalManagedAssets()).to.equal(lockAmount);
  });

  it('20. Delta-value accounting + minShares guard (BNB-2612-006 LOW): shares minted from measured Venus delta, SlippageTooHigh reverts', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [alice] = await ethers.getSigners();

    // Exchange rate 3.0: minting 0.01 BNB yields floor(0.01/3) vBNB worth 0.01 BNB - 1 wei.
    await (await sys.mockVBNB.setExchangeRate(3n * 10n ** 18n)).wait();
    const assets = ethers.parseEther('0.01');
    const expectedDelta = assets - 1n;

    const preNote = deriveNoteKeys(121212121n, 343434343n, 0n, sys.domain);
    const previewNominal = await sys.vault.previewDeposit(assets);
    const previewDelta = await sys.vault.previewDeposit(expectedDelta);
    expect(previewDelta).to.be.lt(previewNominal);

    // Slippage guard: demanding nominal-priced shares reverts, preCommitment stays usable.
    await expect(
      sys.vault.connect(alice).depositToPrivateYieldWithMinShares(preNote.preCommitment, previewNominal, {
        value: assets,
      }),
    ).to.be.revertedWithCustomError(sys.vault, 'SlippageTooHigh');

    const receipt = await (
      await sys.vault.connect(alice).depositToPrivateYieldWithMinShares(preNote.preCommitment, previewDelta, {
        value: assets,
      })
    ).wait();
    const dep = getDepositEventArgs(sys.vault, receipt);
    expect(dep.shares).to.equal(previewDelta);
    expect(await sys.vault.totalManagedAssets()).to.equal(expectedDelta);
  });

  it('21. M1 epoch rotation at 4,096 leaves: old epoch final root stays valid past 256-root ring eviction, partial harvest inserts change-note into new epoch, nullifier stays global', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [alice, bob, recipient] = await ethers.getSigners();
    const vaultAddress = await sys.vault.getAddress();
    const packedSlot = 280n;
    const minDeposit = ethers.parseEther('0.0005');

    // Deposit Alice's note in Epoch 0 (leaf index 0)
    const spendSecret = 210121012101n;
    const noteSalt = 210221022102n;
    const preA = deriveNoteKeys(spendSecret, noteSalt, 0n, sys.domain).preCommitment;
    const depAReceipt = await (
      await sys.vault.connect(alice).depositToPrivateYield(preA, { value: ethers.parseEther('0.01') })
    ).wait();
    const depA = getDepositEventArgs(sys.vault, depAReceipt);
    const noteA = deriveNoteKeys(spendSecret, noteSalt, depA.shares, sys.domain, depA.issuanceId);
    sys.tree.insert(depA.leaf);

    const epoch0Root = await sys.vault.getLastRoot();
    const epoch0Merkle = sys.tree.getProof(0);
    expect(epoch0Merkle.root).to.equal(epoch0Root);

    // Fast-forward nextLeafIndex to 4096 while keeping currentRootIndex & epoch0Root untouched
    const original = BigInt(await ethers.provider.getStorage(vaultAddress, packedSlot));
    const currentRootIndex = original & 0xffffffffn;
    await ethers.provider.send('hardhat_setStorageAt', [
      vaultAddress,
      ethers.toBeHex(packedSlot, 32),
      ethers.toBeHex((4096n << 32n) | currentRootIndex, 32),
    ]);
    expect(await sys.vault.nextLeafIndex()).to.equal(4096n);
    expect(await sys.vault.currentEpoch()).to.equal(0n);

    // Next deposit triggers automatic epoch rotation (Epoch 0 -> Epoch 1)
    const preB = deriveNoteKeys(2103n, 2104n, 0n, sys.domain).preCommitment;
    const rotTx = await sys.vault.connect(bob).depositToPrivateYield(preB, { value: minDeposit });
    await expect(rotTx)
      .to.emit(sys.vault, 'MerkleTreeRotated')
      .withArgs(0n, 1n, epoch0Root);
    const rotReceipt = await rotTx.wait();
    const depB = getDepositEventArgs(sys.vault, rotReceipt);

    expect(depB.leafIndex).to.equal(0);
    expect(await sys.vault.currentEpoch()).to.equal(1n);
    expect(await sys.vault.nextLeafIndex()).to.equal(1n);
    expect(await sys.vault.archivedEpochFinalRoot(0n)).to.equal(epoch0Root);
    expect(await sys.vault.archivedRoots(epoch0Root)).to.equal(true);

    // Evict epoch0Root from the 256-slot circular ring buffer by making 260 more deposits in Epoch 1
    const epoch1Tree = new PoseidonMerkleTree(TREE_DEPTH);
    epoch1Tree.insert(depB.leaf);
    for (let i = 1; i <= 260; i += 1) {
      const preI = poseidon2([21_000_000n + BigInt(i), DOMAIN_VK]);
      const rec = await (
        await sys.vault.connect(bob).depositToPrivateYield(preI, { value: minDeposit })
      ).wait();
      epoch1Tree.insert(getDepositEventArgs(sys.vault, rec).leaf);
    }
    expect(await sys.vault.getLastRoot()).to.equal(epoch1Tree.getRoot());
    expect(await sys.vault.isKnownRoot(epoch0Root)).to.equal(true);

    // Partial harvest of Epoch 0 note using archived epoch0Root inserts change-note into Epoch 1
    const withdrawnShares = depA.shares / 2n;
    const changeShares = depA.shares - withdrawnShares;
    const changeSecret = 210521052105n;
    const changeSalt = 210621062106n;
    const changeNote = deriveNoteKeys(changeSecret, changeSalt, changeShares, sys.domain, deriveChangeIssuanceId(noteA.nullifierHash));

    const ext: WithdrawExtData = {
      recipient: recipient!.address,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const proof = await proveSpend({
      root: epoch0Root,
      nullifierHash: noteA.nullifierHash,
      withdrawnShares,
      newCommitment: changeNote.leaf,
      extDataHash: computeExtDataHashOffchain(ext),
      domain: sys.domain,
      spendSecret,
      noteSalt,
      issuanceId: noteA.issuanceId,
      oldShares: depA.shares,
      pathElements: epoch0Merkle.pathElements,
      pathIndices: epoch0Merkle.pathIndices,
      newSpendSecret: changeSecret,
      newNoteSalt: changeSalt,
      changeShares,
    });

    const harvestReceipt = await (
      await sys.vault.privateWithdrawOrHarvest(
        proof.a,
        proof.b,
        proof.c,
        epoch0Root,
        noteA.nullifierHash,
        withdrawnShares,
        changeNote.leaf,
        ext,
      )
    ).wait();
    const exitEv = getExitEventArgs(sys.vault, harvestReceipt);
    expect(exitEv.changeLeafIndex).to.equal(261);
    expect(await sys.vault.nullifierSpent(noteA.nullifierHash)).to.equal(true);

    // Global nullifier blocks replay across epochs
    await expect(
      sys.vault.privateWithdrawOrHarvest(
        proof.a,
        proof.b,
        proof.c,
        epoch0Root,
        noteA.nullifierHash,
        withdrawnShares,
        changeNote.leaf,
        ext,
      ),
    ).to.be.revertedWithCustomError(sys.vault, 'NullifierAlreadySpent');
  });

  it('22. M1 partial harvest change-note triggers auto-rotation when nextLeafIndex == 4096, and new change-note exits cleanly from Epoch 1', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [alice, recipient1, recipient2] = await ethers.getSigners();
    const vaultAddress = await sys.vault.getAddress();
    const packedSlot = 280n;

    const spendSecret = 220122012201n;
    const noteSalt = 220222022202n;
    const preA = deriveNoteKeys(spendSecret, noteSalt, 0n, sys.domain).preCommitment;
    const depAReceipt = await (
      await sys.vault.connect(alice).depositToPrivateYield(preA, { value: ethers.parseEther('0.01') })
    ).wait();
    const depA = getDepositEventArgs(sys.vault, depAReceipt);
    const noteA = deriveNoteKeys(spendSecret, noteSalt, depA.shares, sys.domain, depA.issuanceId);
    sys.tree.insert(depA.leaf);

    const epoch0Root = await sys.vault.getLastRoot();
    const epoch0Merkle = sys.tree.getProof(0);

    // Set nextLeafIndex = 4096 right before Alice's partial harvest
    const original = BigInt(await ethers.provider.getStorage(vaultAddress, packedSlot));
    const currentRootIndex = original & 0xffffffffn;
    await ethers.provider.send('hardhat_setStorageAt', [
      vaultAddress,
      ethers.toBeHex(packedSlot, 32),
      ethers.toBeHex((4096n << 32n) | currentRootIndex, 32),
    ]);

    const withdrawn1 = depA.shares / 4n;
    const changeShares = depA.shares - withdrawn1;
    const changeSecret = 220322032203n;
    const changeSalt = 220422042204n;
    const changeNote = deriveNoteKeys(changeSecret, changeSalt, changeShares, sys.domain, deriveChangeIssuanceId(noteA.nullifierHash));

    const ext1: WithdrawExtData = {
      recipient: recipient1!.address,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const proof1 = await proveSpend({
      root: epoch0Root,
      nullifierHash: noteA.nullifierHash,
      withdrawnShares: withdrawn1,
      newCommitment: changeNote.leaf,
      extDataHash: computeExtDataHashOffchain(ext1),
      domain: sys.domain,
      spendSecret,
      noteSalt,
      issuanceId: noteA.issuanceId,
      oldShares: depA.shares,
      pathElements: epoch0Merkle.pathElements,
      pathIndices: epoch0Merkle.pathIndices,
      newSpendSecret: changeSecret,
      newNoteSalt: changeSalt,
      changeShares,
    });

    const tx1 = await sys.vault.privateWithdrawOrHarvest(
      proof1.a,
      proof1.b,
      proof1.c,
      epoch0Root,
      noteA.nullifierHash,
      withdrawn1,
      changeNote.leaf,
      ext1,
    );
    await expect(tx1).to.emit(sys.vault, 'MerkleTreeRotated').withArgs(0n, 1n, epoch0Root);
    const receipt1 = await tx1.wait();
    const exit1 = getExitEventArgs(sys.vault, receipt1);

    expect(exit1.changeLeafIndex).to.equal(0);
    expect(await sys.vault.currentEpoch()).to.equal(1n);
    expect(await sys.vault.nextLeafIndex()).to.equal(1n);

    // Build fresh Epoch 1 Merkle tree with changeNote at leaf 0 and exit 100%
    const epoch1Tree = new PoseidonMerkleTree(TREE_DEPTH);
    epoch1Tree.insert(changeNote.leaf);
    const epoch1Merkle = epoch1Tree.getProof(0);
    expect(epoch1Merkle.root).to.equal(await sys.vault.getLastRoot());

    const ext2: WithdrawExtData = {
      recipient: recipient2!.address,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const proof2 = await proveSpend({
      root: epoch1Merkle.root,
      nullifierHash: changeNote.nullifierHash,
      withdrawnShares: changeShares,
      newCommitment: 0n,
      extDataHash: computeExtDataHashOffchain(ext2),
      domain: sys.domain,
      spendSecret: changeSecret,
      noteSalt: changeSalt,
      issuanceId: changeNote.issuanceId,
      oldShares: changeShares,
      pathElements: epoch1Merkle.pathElements,
      pathIndices: epoch1Merkle.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });

    await expect(
      sys.vault.privateWithdrawOrHarvest(
        proof2.a,
        proof2.b,
        proof2.c,
        epoch1Merkle.root,
        changeNote.nullifierHash,
        changeShares,
        0n,
        ext2,
      ),
    ).to.not.be.reverted;
    expect(await sys.vault.totalShares()).to.equal(0n);
  });

  it('23. M2 explicit residue quarantine on 100% exit: unowned virtual-share donation is quarantined, totalManagedAssets resets to 0 and sharePriceRay resets to 1e27', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [alice, donor, recipient] = await ethers.getSigners();

    const depositAmount = ethers.parseEther('0.001');
    const donation = ethers.parseEther('1.0');
    const spendSecret = 230123012301n;
    const noteSalt = 230223022302n;
    const pre = deriveNoteKeys(spendSecret, noteSalt, 0n, sys.domain).preCommitment;
    const depReceipt = await (
      await sys.vault.connect(alice).depositToPrivateYield(pre, { value: depositAmount })
    ).wait();
    const dep = getDepositEventArgs(sys.vault, depReceipt);
    const note = deriveNoteKeys(spendSecret, noteSalt, dep.shares, sys.domain, dep.issuanceId);
    sys.tree.insert(dep.leaf);

    await sys.vault.connect(donor).donateYield({ value: donation });

    const ext: WithdrawExtData = {
      recipient: recipient!.address,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const merkle = sys.tree.getProof(0);
    const proof = await proveSpend({
      root: merkle.root,
      nullifierHash: note.nullifierHash,
      withdrawnShares: dep.shares,
      newCommitment: 0n,
      extDataHash: computeExtDataHashOffchain(ext),
      domain: sys.domain,
      spendSecret,
      noteSalt,
      issuanceId: note.issuanceId,
      oldShares: dep.shares,
      pathElements: merkle.pathElements,
      pathIndices: merkle.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });

    const tx = await sys.vault.privateWithdrawOrHarvest(
      proof.a,
      proof.b,
      proof.c,
      merkle.root,
      note.nullifierHash,
      dep.shares,
      0n,
      ext,
    );
    await expect(tx).to.emit(sys.vault, 'UnownedResidueQuarantined');
    const receipt = await tx.wait();
    const exitEv = getExitEventArgs(sys.vault, receipt);

    expect(await sys.vault.totalShares()).to.equal(0n);
    const residue = await sys.vault.protocolResidue();
    const backing = await sys.vault.totalVaultBacking();
    expect(residue).to.be.gt(0n);
    expect(residue).to.equal(backing);
    expect(await sys.vault.totalManagedAssets()).to.equal(0n);
    expect(await sys.vault.sharePriceRay()).to.equal(10n ** 27n);
    expect(exitEv.assetsOut).to.equal(depositAmount + donation - residue);
  });

  it('24. M2 anti-inflation re-bootstrap after 100% exit with non-zero protocolResidue', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [alice, attacker, victim, recipient1, recipient2] = await ethers.getSigners();

    const s1 = 24012401n;
    const salt1 = 24022402n;
    const pre1 = deriveNoteKeys(s1, salt1, 0n, sys.domain).preCommitment;
    const dep1 = getDepositEventArgs(
      sys.vault,
      await (await sys.vault.connect(alice).depositToPrivateYield(pre1, { value: ethers.parseEther('0.001') })).wait(),
    );
    const note1 = deriveNoteKeys(s1, salt1, dep1.shares, sys.domain, dep1.issuanceId);
    sys.tree.insert(dep1.leaf);
    await sys.vault.connect(alice).donateYield({ value: ethers.parseEther('0.5') });

    const ext1: WithdrawExtData = {
      recipient: recipient1!.address,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const m1 = sys.tree.getProof(0);
    const p1 = await proveSpend({
      root: m1.root,
      nullifierHash: note1.nullifierHash,
      withdrawnShares: dep1.shares,
      newCommitment: 0n,
      extDataHash: computeExtDataHashOffchain(ext1),
      domain: sys.domain,
      spendSecret: s1,
      noteSalt: salt1,
      issuanceId: note1.issuanceId,
      oldShares: dep1.shares,
      pathElements: m1.pathElements,
      pathIndices: m1.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });
    await sys.vault.privateWithdrawOrHarvest(p1.a, p1.b, p1.c, m1.root, note1.nullifierHash, dep1.shares, 0n, ext1);
    expect(await sys.vault.totalShares()).to.equal(0n);
    expect(await sys.vault.protocolResidue()).to.be.gt(0n);
    expect(await sys.vault.totalManagedAssets()).to.equal(0n);

    const attPre = deriveNoteKeys(2403n, 2404n, 0n, sys.domain).preCommitment;
    const attDep = getDepositEventArgs(
      sys.vault,
      await (await sys.vault.connect(attacker).depositToPrivateYield(attPre, { value: ethers.parseEther('0.0005') })).wait(),
    );
    sys.tree.insert(attDep.leaf);
    await sys.vault.connect(attacker).donateYield({ value: ethers.parseEther('1.0') });

    const victimAmount = ethers.parseEther('0.001');
    const vs = 24052405n;
    const vsalt = 24062406n;
    const vPre = deriveNoteKeys(vs, vsalt, 0n, sys.domain).preCommitment;
    const vDep = getDepositEventArgs(
      sys.vault,
      await (await sys.vault.connect(victim).depositToPrivateYield(vPre, { value: victimAmount })).wait(),
    );
    const vNote = deriveNoteKeys(vs, vsalt, vDep.shares, sys.domain, vDep.issuanceId);
    sys.tree.insert(vDep.leaf);

    expect(vDep.shares).to.be.gt(400_000_000_000_000n);
    const ext2: WithdrawExtData = {
      recipient: recipient2!.address,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const m2 = sys.tree.getProof(vDep.leafIndex);
    const p2 = await proveSpend({
      root: m2.root,
      nullifierHash: vNote.nullifierHash,
      withdrawnShares: vDep.shares,
      newCommitment: 0n,
      extDataHash: computeExtDataHashOffchain(ext2),
      domain: sys.domain,
      spendSecret: vs,
      noteSalt: vsalt,
      issuanceId: vNote.issuanceId,
      oldShares: vDep.shares,
      pathElements: m2.pathElements,
      pathIndices: m2.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });
    const balBefore = await ethers.provider.getBalance(recipient2!.address);
    await sys.vault.privateWithdrawOrHarvest(p2.a, p2.b, p2.c, m2.root, vNote.nullifierHash, vDep.shares, 0n, ext2);
    expect((await ethers.provider.getBalance(recipient2!.address)) - balBefore).to.be.gte(victimAmount - 10n);
  });

  it('25. M2 direct vBNB transfer pre-bootstrap griefing defense: unowned vBNB is quarantined on first deposit and victim mints at clean 1.0x', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [attacker, victim, exitAddr] = await ethers.getSigners();
    const adapterAddr = await sys.adapter.getAddress();

    const griefAmount = ethers.parseEther('1.0');
    await sys.mockVBNB.connect(attacker).mint({ value: griefAmount });
    const attVBal = await sys.mockVBNB.balanceOf(attacker!.address);
    await sys.mockVBNB.connect(attacker).transfer(adapterAddr, attVBal);

    expect(await sys.vault.totalShares()).to.equal(0n);
    expect(await sys.vault.sharePriceRay()).to.equal(10n ** 27n);
    expect(await sys.vault.totalVaultBacking()).to.equal(griefAmount);

    const victimAmount = ethers.parseEther('0.0005');
    const vs = 25012501n;
    const vsalt = 25022502n;
    const vPre = deriveNoteKeys(vs, vsalt, 0n, sys.domain).preCommitment;
    const depTx = await sys.vault.connect(victim).depositToPrivateYield(vPre, { value: victimAmount });
    await expect(depTx)
      .to.emit(sys.vault, 'UnownedResidueQuarantined')
      .withArgs(0n, attVBal, 0n, attVBal, griefAmount);
    const vDep = getDepositEventArgs(sys.vault, await depTx.wait());
    const vNote = deriveNoteKeys(vs, vsalt, vDep.shares, sys.domain, vDep.issuanceId);
    sys.tree.insert(vDep.leaf);

    expect(vDep.shares).to.equal(victimAmount * 1000n);
    expect(await sys.vault.protocolResidue()).to.equal(griefAmount);
    expect(await sys.vault.totalManagedAssets()).to.equal(victimAmount);

    const ext: WithdrawExtData = {
      recipient: exitAddr!.address,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const m = sys.tree.getProof(0);
    const p = await proveSpend({
      root: m.root,
      nullifierHash: vNote.nullifierHash,
      withdrawnShares: vDep.shares,
      newCommitment: 0n,
      extDataHash: computeExtDataHashOffchain(ext),
      domain: sys.domain,
      spendSecret: vs,
      noteSalt: vsalt,
      issuanceId: vNote.issuanceId,
      oldShares: vDep.shares,
      pathElements: m.pathElements,
      pathIndices: m.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });
    const balBefore = await ethers.provider.getBalance(exitAddr!.address);
    await sys.vault.privateWithdrawOrHarvest(p.a, p.b, p.c, m.root, vNote.nullifierHash, vDep.shares, 0n, ext);
    expect((await ethers.provider.getBalance(exitAddr!.address)) - balBefore).to.be.gte(victimAmount - 10n);
  });

  it('26. M3 anti-squatting + anti-dummy-lock settlement front-run via maker-scoped reservations and EIP-712 authorized locks', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [squatter, maker, taker, exitAddr] = await ethers.getSigners();
    const { chainId } = await ethers.provider.getNetwork();
    const vaultAddr = await sys.vault.getAddress();

    const preimage = ethers.keccak256(ethers.toUtf8Bytes('m3-legit-atomic-preimage'));
    const hashlock = ethers.sha256(preimage);
    const spendSecret = 260126012601n;
    const noteSalt = 260226022602n;
    const pre1 = deriveNoteKeys(spendSecret, noteSalt, 0n, sys.domain).preCommitment;
    const pre2 = deriveNoteKeys(26032603n, 26042604n, 0n, sys.domain).preCommitment;
    const nowTs = await time.latest();
    const timelock = BigInt(nowTs + 3600);

    await sys.vault
      .connect(squatter)
      .createAtomicYieldLock(hashlock, pre1, DEFAULT_TEST_RECOVERY_COMMITMENT, 1n, timelock, { value: ethers.parseEther('0.0005') });
    await sys.vault
      .connect(squatter)
      .createAtomicYieldLock(ethers.sha256(ethers.toUtf8Bytes('dummy-2')), pre2, DEFAULT_TEST_RECOVERY_COMMITMENT, 1n, timelock, {
        value: ethers.parseEther('0.0005'),
      });

    // (a) Direct deposit with pre2 is NOT blocked by squatter's pending lock
    const directDep = getDepositEventArgs(
      sys.vault,
      await (await sys.vault.connect(taker).depositToPrivateYield(pre2, { value: ethers.parseEther('0.001') })).wait(),
    );
    sys.tree.insert(directDep.leaf);

    // (b) Legitimate Maker creates EIP-712 v3.1 authorized atomic lock (0.05 ether) signed by Taker
    const intent = {
      maker: maker!.address,
      counterparty: taker!.address,
      hashlock,
      preCommitment: pre1,
      recoveryCommitment: DEFAULT_TEST_RECOVERY_COMMITMENT,
      minAmount: ethers.parseEther('0.05'),
      minShares: 1n,
      minTimelock: timelock,
      deadline: BigInt(nowTs + 1800),
      nonce: 1n,
    };
    const eip712Domain = {
      name: 'NoirYieldVault',
      version: '3.2',
      chainId,
      verifyingContract: vaultAddr,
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
    const sig = await taker!.signTypedData(eip712Domain, types, intent);

    const authTx = await sys.vault
      .connect(maker)
      .createAuthorizedAtomicYieldLock(intent, timelock, taker!.address, sig, {
        value: ethers.parseEther('0.05'),
      });
    await expect(authTx).to.emit(sys.vault, 'AtomicYieldLockSignedBy');

    // (c) Squatter front-runs settlement on their dummy lock (lockId 0) FIRST
    const squatterSettle = getDepositEventArgs(
      sys.vault,
      await (await sys.vault.connect(squatter).settleAtomicLockToYield(0n, preimage)).wait(),
    );
    sys.tree.insert(squatterSettle.leaf);

    // Maker's legitimate lock (lockId 2, 0.05 ether) STILL settles into its own distinct leaf!
    const makerSettle = getDepositEventArgs(
      sys.vault,
      await (await sys.vault.connect(taker).settleAtomicLockToYield(2n, preimage)).wait(),
    );
    sys.tree.insert(makerSettle.leaf);
    expect(makerSettle.leaf).to.not.equal(squatterSettle.leaf);

    // Taker withdraws the 0.05 ether note via Groth16
    const takerNote = deriveNoteKeys(spendSecret, noteSalt, makerSettle.shares, sys.domain, makerSettle.issuanceId);
    const ext: WithdrawExtData = {
      recipient: exitAddr!.address,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const m = sys.tree.getProof(makerSettle.leafIndex);
    const p = await proveSpend({
      root: m.root,
      nullifierHash: takerNote.nullifierHash,
      withdrawnShares: makerSettle.shares,
      newCommitment: 0n,
      extDataHash: computeExtDataHashOffchain(ext),
      domain: sys.domain,
      spendSecret,
      noteSalt,
      issuanceId: takerNote.issuanceId,
      oldShares: makerSettle.shares,
      pathElements: m.pathElements,
      pathIndices: m.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });
    const balBefore = await ethers.provider.getBalance(exitAddr!.address);
    await sys.vault.privateWithdrawOrHarvest(p.a, p.b, p.c, m.root, takerNote.nullifierHash, makerSettle.shares, 0n, ext);
    expect((await ethers.provider.getBalance(exitAddr!.address)) - balBefore).to.be.closeTo(
      ethers.parseEther('0.05'),
      10n,
    );

    // (d) Post-settlement: hashlockSettled permanently prevents ANY maker from reopening hashlock
    expect(await sys.vault.hashlockSettled(hashlock)).to.equal(true);
    await expect(
      sys.vault.connect(exitAddr).createAtomicYieldLock(
        hashlock,
        deriveNoteKeys(99n, 100n, 0n, sys.domain).preCommitment,
        DEFAULT_TEST_RECOVERY_COMMITMENT,
        1n,
        timelock,
        { value: ethers.parseEther('0.001') },
      ),
    ).to.be.revertedWithCustomError(sys.vault, 'HashlockAlreadyUsed');
  });

  it('27. M3 EIP-712 intent negative controls: reverts on UnauthorizedMaker, InsufficientLockAmount, InvalidTimelock, IntentExpired, InvalidIntentSignature, IntentAlreadyUsed', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [maker, signer, wrongSigner, interloper] = await ethers.getSigners();
    const { chainId } = await ethers.provider.getNetwork();
    const vaultAddr = await sys.vault.getAddress();

    const nowTs = await time.latest();
    const timelock = BigInt(nowTs + 3600);
    const minAmount = ethers.parseEther('0.01');
    const hashlock = ethers.sha256(ethers.toUtf8Bytes('intent-neg-ctrl'));
    const pre = deriveNoteKeys(2701n, 2702n, 0n, sys.domain).preCommitment;

    const eip712Domain = {
      name: 'NoirYieldVault',
      version: '3.2',
      chainId,
      verifyingContract: vaultAddr,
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
      maker: maker!.address,
      counterparty: signer!.address,
      hashlock,
      preCommitment: pre,
      recoveryCommitment: DEFAULT_TEST_RECOVERY_COMMITMENT,
      minAmount,
      minShares: 1n,
      minTimelock: timelock,
      deadline: BigInt(nowTs + 600),
      nonce: 77n,
    };
    const validSig = await signer!.signTypedData(eip712Domain, types, intent);
    const wrongSig = await wrongSigner!.signTypedData(eip712Domain, types, intent);

    await expect(
      sys.vault
        .connect(interloper)
        .createAuthorizedAtomicYieldLock(intent, timelock, signer!.address, validSig, { value: minAmount }),
    ).to.be.revertedWithCustomError(sys.vault, 'UnauthorizedMaker');

    await expect(
      sys.vault
        .connect(maker)
        .createAuthorizedAtomicYieldLock(intent, timelock, signer!.address, validSig, {
          value: minAmount - 1n,
        }),
    ).to.be.revertedWithCustomError(sys.vault, 'InsufficientLockAmount');

    await expect(
      sys.vault
        .connect(maker)
        .createAuthorizedAtomicYieldLock(intent, timelock - 1n, signer!.address, validSig, { value: minAmount }),
    ).to.be.revertedWithCustomError(sys.vault, 'InvalidTimelock');

    await expect(
      sys.vault
        .connect(maker)
        .createAuthorizedAtomicYieldLock(intent, timelock, signer!.address, wrongSig, { value: minAmount }),
    ).to.be.revertedWithCustomError(sys.vault, 'InvalidIntentSignature');

    await expect(
      sys.vault
        .connect(maker)
        .createAuthorizedAtomicYieldLock(intent, timelock, signer!.address, validSig, { value: minAmount }),
    ).to.not.be.reverted;

    await expect(
      sys.vault
        .connect(maker)
        .createAuthorizedAtomicYieldLock(intent, timelock, signer!.address, validSig, { value: minAmount }),
    ).to.be.revertedWithCustomError(sys.vault, 'IntentAlreadyUsed');

    const expIntent = { ...intent, nonce: 78n, deadline: BigInt(nowTs + 10) };
    const expSig = await signer!.signTypedData(eip712Domain, types, expIntent);
    await time.increaseTo(BigInt(nowTs + 20));
    await expect(
      sys.vault
        .connect(maker)
        .createAuthorizedAtomicYieldLock(expIntent, timelock, signer!.address, expSig, { value: minAmount }),
    ).to.be.revertedWithCustomError(sys.vault, 'IntentExpired');
  });

  // ---------------------------------------------------------------------------
  // V3.1 Regression Suite — Closes ALL 5 BNB-2612-011 Astra 6.2 Findings
  // ---------------------------------------------------------------------------

  it('28. BNB-2612-011 HIGH 1: identical preCommitment across direct deposit + two makers atomic locks gets distinct issuanceIds, leaves, and nullifiers — ALL spend cleanly', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [alice, bob, carol, out1, out2, out3] = await ethers.getSigners();
    const amount = ethers.parseEther('0.002');
    const timelock = BigInt((await time.latest()) + 3600);

    const spendSecret = 280128012801n;
    const noteSalt = 280228022802n;
    const sharedPre = deriveNoteKeys(spendSecret, noteSalt, 0n, sys.domain).preCommitment;

    const preimageA = ethers.keccak256(ethers.toUtf8Bytes('high1-lock-a'));
    const preimageB = ethers.keccak256(ethers.toUtf8Bytes('high1-lock-b'));

    // Note 0: direct deposit by Alice
    const dep0 = getDepositEventArgs(
      sys.vault,
      await (await sys.vault.connect(alice).depositToPrivateYield(sharedPre, { value: amount })).wait(),
    );
    sys.tree.insert(dep0.leaf);

    // Note 1 & Note 2: two pending atomic locks by Bob and Carol with EXACT SAME preCommitment & amount
    await sys.vault.connect(bob).createAtomicYieldLock(ethers.sha256(preimageA), sharedPre, DEFAULT_TEST_RECOVERY_COMMITMENT, 1n, timelock, { value: amount });
    await sys.vault.connect(carol).createAtomicYieldLock(ethers.sha256(preimageB), sharedPre, DEFAULT_TEST_RECOVERY_COMMITMENT, 1n, timelock, { value: amount });

    const dep1 = getDepositEventArgs(sys.vault, await (await sys.vault.settleAtomicLockToYield(0n, preimageA)).wait());
    const dep2 = getDepositEventArgs(sys.vault, await (await sys.vault.settleAtomicLockToYield(1n, preimageB)).wait());
    sys.tree.insert(dep1.leaf);
    sys.tree.insert(dep2.leaf);

    // All three notes share the exact same preCommitment and shares, yet have distinct issuanceId, leaf, and nullifierHash!
    expect(dep0.preCommitment).to.equal(sharedPre);
    expect(dep1.preCommitment).to.equal(sharedPre);
    expect(dep2.preCommitment).to.equal(sharedPre);
    expect(dep0.shares).to.equal(dep1.shares);
    expect(dep1.shares).to.equal(dep2.shares);

    const n0 = deriveNoteKeys(spendSecret, noteSalt, dep0.shares, sys.domain, dep0.issuanceId);
    const n1 = deriveNoteKeys(spendSecret, noteSalt, dep1.shares, sys.domain, dep1.issuanceId);
    const n2 = deriveNoteKeys(spendSecret, noteSalt, dep2.shares, sys.domain, dep2.issuanceId);
    expect(new Set([n0.issuanceId, n1.issuanceId, n2.issuanceId]).size).to.equal(3);
    expect(new Set([n0.leaf, n1.leaf, n2.leaf]).size).to.equal(3);
    expect(new Set([n0.nullifierHash, n1.nullifierHash, n2.nullifierHash]).size).to.equal(3);

    // Spend ALL THREE sequentially; spending one must NOT kill the others!
    for (const [dep, note, recipient] of [
      [dep0, n0, out1!],
      [dep1, n1, out2!],
      [dep2, n2, out3!],
    ] as const) {
      const ext: WithdrawExtData = {
        recipient: recipient.address,
        relayer: ethers.ZeroAddress,
        relayerFeeBps: 0n,
        exitMode: 0,
        zecMemoHash: ethers.ZeroHash,
      };
      const m = sys.tree.getProof(dep.leafIndex);
      const p = await proveSpend({
        root: m.root,
        nullifierHash: note.nullifierHash,
        withdrawnShares: dep.shares,
        newCommitment: 0n,
        extDataHash: computeExtDataHashOffchain(ext),
        domain: sys.domain,
        spendSecret,
        noteSalt,
        issuanceId: note.issuanceId,
        oldShares: dep.shares,
        pathElements: m.pathElements,
        pathIndices: m.pathIndices,
        newSpendSecret: 0n,
        newNoteSalt: 0n,
        changeShares: 0n,
      });
      await expect(
        sys.vault.privateWithdrawOrHarvest(p.a, p.b, p.c, m.root, note.nullifierHash, dep.shares, 0n, ext),
      ).to.not.be.reverted;
    }
    expect(await sys.vault.totalShares()).to.equal(0n);
  });

  it('29. BNB-2612-011 HIGH 2: settled escrow beneficiary native recovery works when Venus permanently disables mint; public preimage cannot claim', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [maker, attacker, recoverySigner, freshRecipient] = await ethers.getSigners();
    const { chainId } = await ethers.provider.getNetwork();
    const vaultAddr = await sys.vault.getAddress();

    const lockAmount = ethers.parseEther('0.05');
    const preimage = ethers.keccak256(ethers.toUtf8Bytes('high2-escrow-recovery'));
    const hashlock = ethers.sha256(preimage);
    const pre = deriveNoteKeys(2901n, 2902n, 0n, sys.domain).preCommitment;
    const recoveryCommitment = ethers.keccak256(
      ethers.AbiCoder.defaultAbiCoder().encode(['address'], [recoverySigner!.address]),
    );
    const timelock = BigInt((await time.latest()) + 3600);

    await sys.vault
      .connect(maker)
      .createAtomicYieldLock(hashlock, pre, recoveryCommitment, 1n, timelock, { value: lockAmount });

    // Permanently disable Venus mint before settlement -> lock enters settledEscrow
    await sys.mockVBNB.setFailMint(true);
    await sys.vault.connect(attacker).settleAtomicLockToYield(0n, preimage);

    const escrow = await sys.vault.settledEscrow(0n);
    expect(escrow.active).to.equal(true);
    expect(escrow.recoveryCommitment).to.equal(recoveryCommitment);
    await expect(sys.vault.retryConvertSettledLock(0n)).to.be.reverted;

    // Sign EIP-712 EscrowRecovery with attacker (wrong credential) -> reverts InvalidRecoveryCredential
    const eip712Domain = { name: 'NoirYieldVault', version: '3.2', chainId, verifyingContract: vaultAddr };
    const recoveryTypes = {
      EscrowRecovery: [
        { name: 'lockId', type: 'uint256' },
        { name: 'recipient', type: 'address' },
        { name: 'amount', type: 'uint256' },
      ],
    };
    const msgVal = { lockId: 0n, recipient: freshRecipient!.address, amount: lockAmount };
    const attSig = await attacker!.signTypedData(eip712Domain, recoveryTypes, msgVal);
    await expect(
      sys.vault.connect(attacker).claimSettledEscrowNative(0n, attacker!.address, attacker!.address, attSig),
    ).to.be.revertedWithCustomError(sys.vault, 'InvalidRecoveryCredential');

    // Correct signer address but forged signature -> reverts InvalidRecoverySignature
    await expect(
      sys.vault.connect(attacker).claimSettledEscrowNative(0n, freshRecipient!.address, recoverySigner!.address, attSig),
    ).to.be.revertedWithCustomError(sys.vault, 'InvalidRecoverySignature');

    // Valid EIP-712 recovery signature pays exact native BNB directly to freshRecipient
    const validSig = await recoverySigner!.signTypedData(eip712Domain, recoveryTypes, msgVal);
    const balBefore = await ethers.provider.getBalance(freshRecipient!.address);
    const claimTx = await sys.vault
      .connect(attacker)
      .claimSettledEscrowNative(0n, freshRecipient!.address, recoverySigner!.address, validSig);
    await expect(claimTx)
      .to.emit(sys.vault, 'SettledEscrowClaimedNative')
      .withArgs(0n, freshRecipient!.address, recoverySigner!.address, lockAmount);
    expect((await ethers.provider.getBalance(freshRecipient!.address)) - balBefore).to.equal(lockAmount);

    // Escrow is consumed: neither second claim nor retryConvertSettledLock can succeed
    expect((await sys.vault.settledEscrow(0n)).active).to.equal(false);
    await expect(
      sys.vault.claimSettledEscrowNative(0n, freshRecipient!.address, recoverySigner!.address, validSig),
    ).to.be.revertedWithCustomError(sys.vault, 'NoSettledEscrow');
    await sys.mockVBNB.setFailMint(false);
    await expect(sys.vault.retryConvertSettledLock(0n)).to.be.revertedWithCustomError(sys.vault, 'NoSettledEscrow');
  });

  it('30. BNB-2612-011 MEDIUM 1: rejects self-authorized intents and counterparty mismatches; pins intentSigner on-chain', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [maker, counterparty, other] = await ethers.getSigners();
    const { chainId } = await ethers.provider.getNetwork();
    const vaultAddr = await sys.vault.getAddress();

    const nowTs = await time.latest();
    const timelock = BigInt(nowTs + 3600);
    const amount = ethers.parseEther('0.01');
    const hashlock = ethers.sha256(ethers.toUtf8Bytes('med1-counterparty-pin'));
    const pre = deriveNoteKeys(3001n, 3002n, 0n, sys.domain).preCommitment;

    const eip712Domain = { name: 'NoirYieldVault', version: '3.2', chainId, verifyingContract: vaultAddr };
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

    const selfIntent = {
      maker: maker!.address,
      counterparty: maker!.address,
      hashlock,
      preCommitment: pre,
      recoveryCommitment: DEFAULT_TEST_RECOVERY_COMMITMENT,
      minAmount: amount,
      minShares: 1n,
      minTimelock: timelock,
      deadline: BigInt(nowTs + 600),
      nonce: 1n,
    };
    const selfSig = await maker!.signTypedData(eip712Domain, types, selfIntent);
    await expect(
      sys.vault.connect(maker).createAuthorizedAtomicYieldLock(selfIntent, timelock, maker!.address, selfSig, { value: amount }),
    ).to.be.revertedWithCustomError(sys.vault, 'SelfAuthorizedIntent');

    const intent = { ...selfIntent, counterparty: counterparty!.address, nonce: 2n };
    const sig = await counterparty!.signTypedData(eip712Domain, types, intent);
    await expect(
      sys.vault.connect(maker).createAuthorizedAtomicYieldLock(intent, timelock, other!.address, sig, { value: amount }),
    ).to.be.revertedWithCustomError(sys.vault, 'CounterpartyMismatch');

    const tx = await sys.vault
      .connect(maker)
      .createAuthorizedAtomicYieldLock(intent, timelock, counterparty!.address, sig, { value: amount });
    await expect(tx).to.emit(sys.vault, 'AtomicYieldLockSignedBy');
    const lock = await sys.vault.atomicLocks(0n);
    expect(lock.intentSigner).to.equal(counterparty!.address);
  });

  it('31. BNB-2612-011 MEDIUM 2: quarantined vBNB is isolated in token units — future yield on quarantined balance never leaks into active shareholders', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [attacker, alice, exitAddr] = await ethers.getSigners();
    const adapterAddr = await sys.adapter.getAddress();

    // Direct vBNB transfer while totalShares == 0 (1.0 ETH equivalent)
    const griefAmount = ethers.parseEther('1.0');
    await sys.mockVBNB.connect(attacker).mint({ value: griefAmount });
    const griefVTokens = await sys.mockVBNB.balanceOf(attacker!.address);
    await sys.mockVBNB.connect(attacker).transfer(adapterAddr, griefVTokens);

    // Alice deposits 0.1 ETH -> quarantines griefVTokens in exact token units
    const aliceDeposit = ethers.parseEther('0.1');
    const s = 31013101n;
    const salt = 31023102n;
    const pre = deriveNoteKeys(s, salt, 0n, sys.domain).preCommitment;
    const dep = getDepositEventArgs(
      sys.vault,
      await (await sys.vault.connect(alice).depositToPrivateYield(pre, { value: aliceDeposit })).wait(),
    );
    const note = deriveNoteKeys(s, salt, dep.shares, sys.domain, dep.issuanceId);
    sys.tree.insert(dep.leaf);

    expect(await sys.vault.protocolResidueVTokens()).to.equal(griefVTokens);
    expect(await sys.vault.protocolResidue()).to.equal(griefAmount);
    expect(await sys.vault.totalManagedAssets()).to.equal(aliceDeposit);

    // Double exchangeRateStored by injecting 1.1 ETH yield backing (1.0 ETH goes to quarantined, 0.1 ETH goes to Alice!)
    const totalBeforeYield = griefAmount + aliceDeposit;
    await sys.mockVBNB.connect(attacker).simulateYield({ value: totalBeforeYield });

    // Quarantined residue MUST revalue to ~2.0 ETH; Alice's active managed assets MUST be ONLY ~0.2 ETH!
    expect(await sys.vault.protocolResidue()).to.be.closeTo(griefAmount * 2n, 10n);
    expect(await sys.vault.totalManagedAssets()).to.be.closeTo(aliceDeposit * 2n, 10n);

    // Alice withdraws 100%: receives ONLY ~0.2 ETH and leaves quarantined vBNB token balance untouched!
    const ext: WithdrawExtData = {
      recipient: exitAddr!.address,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const m = sys.tree.getProof(0);
    const p = await proveSpend({
      root: m.root,
      nullifierHash: note.nullifierHash,
      withdrawnShares: dep.shares,
      newCommitment: 0n,
      extDataHash: computeExtDataHashOffchain(ext),
      domain: sys.domain,
      spendSecret: s,
      noteSalt: salt,
      issuanceId: note.issuanceId,
      oldShares: dep.shares,
      pathElements: m.pathElements,
      pathIndices: m.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });
    const balBefore = await ethers.provider.getBalance(exitAddr!.address);
    await sys.vault.privateWithdrawOrHarvest(p.a, p.b, p.c, m.root, note.nullifierHash, dep.shares, 0n, ext);
    const received = (await ethers.provider.getBalance(exitAddr!.address)) - balBefore;
    expect(received).to.be.closeTo(aliceDeposit * 2n, 10n);
    expect(await sys.vault.totalShares()).to.equal(0n);
    expect(await sys.mockVBNB.balanceOf(adapterAddr)).to.equal(griefVTokens);
    expect(await sys.vault.protocolResidueVTokens()).to.equal(griefVTokens);
    expect(await sys.vault.totalManagedAssets()).to.equal(0n);
    expect(await sys.vault.sharePriceRay()).to.equal(10n ** 27n);
  });

  it('32. BNB-2612-011 LOW: proof-authorized opt-in EXIT_MODE_DUST_BURN (2) burns zero-payout dust shares, resets sharePriceRay to 1.0x, and consumes nullifier', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [alice, recipient] = await ethers.getSigners();

    const s = 32013201n;
    const salt = 32023202n;
    const pre = deriveNoteKeys(s, salt, 0n, sys.domain).preCommitment;
    const dep = getDepositEventArgs(
      sys.vault,
      await (await sys.vault.connect(alice).depositToPrivateYield(pre, { value: ethers.parseEther('0.001') })).wait(),
    );
    const note = deriveNoteKeys(s, salt, dep.shares, sys.domain, dep.issuanceId);
    sys.tree.insert(dep.leaf);

    // Split off 1 dust share (rounds to 0 assets) as change-note, withdrawing the rest
    const dustShares = 1n;
    const mainWithdraw = dep.shares - dustShares;
    const ds = 32033203n;
    const dsalt = 32043204n;
    const dustNote = deriveNoteKeys(ds, dsalt, dustShares, sys.domain, deriveChangeIssuanceId(note.nullifierHash));

    const ext1: WithdrawExtData = {
      recipient: recipient!.address,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const m1 = sys.tree.getProof(0);
    const p1 = await proveSpend({
      root: m1.root,
      nullifierHash: note.nullifierHash,
      withdrawnShares: mainWithdraw,
      newCommitment: dustNote.leaf,
      extDataHash: computeExtDataHashOffchain(ext1),
      domain: sys.domain,
      spendSecret: s,
      noteSalt: salt,
      issuanceId: note.issuanceId,
      oldShares: dep.shares,
      pathElements: m1.pathElements,
      pathIndices: m1.pathIndices,
      newSpendSecret: ds,
      newNoteSalt: dsalt,
      changeShares: dustShares,
    });
    await sys.vault.privateWithdrawOrHarvest(p1.a, p1.b, p1.c, m1.root, note.nullifierHash, mainWithdraw, dustNote.leaf, ext1);
    sys.tree.insert(dustNote.leaf);

    expect(await sys.vault.totalShares()).to.equal(dustShares);
    expect(await sys.vault.previewRedeem(dustShares)).to.equal(0n);

    // Normal exitMode=0 MUST revert ZeroAmount()
    const m2 = sys.tree.getProof(1);
    const pNormal = await proveSpend({
      root: m2.root,
      nullifierHash: dustNote.nullifierHash,
      withdrawnShares: dustShares,
      newCommitment: 0n,
      extDataHash: computeExtDataHashOffchain(ext1),
      domain: sys.domain,
      spendSecret: ds,
      noteSalt: dsalt,
      issuanceId: dustNote.issuanceId,
      oldShares: dustShares,
      pathElements: m2.pathElements,
      pathIndices: m2.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });
    await expect(
      sys.vault.privateWithdrawOrHarvest(pNormal.a, pNormal.b, pNormal.c, m2.root, dustNote.nullifierHash, dustShares, 0n, ext1),
    ).to.be.revertedWithCustomError(sys.vault, 'ZeroAmount');

    // Opt-in EXIT_MODE_DUST_BURN (2) succeeds with 0 payout, resets totalShares to 0 & sharePriceRay to 1e27, consumes nullifier
    const extBurn: WithdrawExtData = { ...ext1, exitMode: 2 };
    const pBurn = await proveSpend({
      root: m2.root,
      nullifierHash: dustNote.nullifierHash,
      withdrawnShares: dustShares,
      newCommitment: 0n,
      extDataHash: computeExtDataHashOffchain(extBurn),
      domain: sys.domain,
      spendSecret: ds,
      noteSalt: dsalt,
      issuanceId: dustNote.issuanceId,
      oldShares: dustShares,
      pathElements: m2.pathElements,
      pathIndices: m2.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });
    await sys.vault.privateWithdrawOrHarvest(pBurn.a, pBurn.b, pBurn.c, m2.root, dustNote.nullifierHash, dustShares, 0n, extBurn);
    expect(await sys.vault.totalShares()).to.equal(0n);
    expect(await sys.vault.sharePriceRay()).to.equal(10n ** 27n);
    expect(await sys.vault.nullifierSpent(dustNote.nullifierHash)).to.equal(true);
    await expect(
      sys.vault.privateWithdrawOrHarvest(pBurn.a, pBurn.b, pBurn.c, m2.root, dustNote.nullifierHash, dustShares, 0n, extBurn),
    ).to.be.revertedWithCustomError(sys.vault, 'NullifierAlreadySpent');
  });

  it('33. BNB-2612-012 M-01: atomic lock enforces beneficiary-authorized minShares on settle & retry; below-floor stays in escrow for native recovery', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const [alice, maker, counterparty, recoverySigner, freshRecipient] = await ethers.getSigners();
    const { chainId } = await ethers.provider.getNetwork();
    const vaultAddr = await sys.vault.getAddress();

    const nowTs = await time.latest();
    const timelock = BigInt(nowTs + 3600);
    const lockAmount = ethers.parseEther('0.01');
    const preimage = ethers.keccak256(ethers.toUtf8Bytes('m01-minshares-preimage'));
    const hashlock = ethers.sha256(preimage);
    const pre = deriveNoteKeys(3301n, 3302n, 0n, sys.domain).preCommitment;
    const recoveryCommitment = ethers.keccak256(
      ethers.AbiCoder.defaultAbiCoder().encode(['address'], [recoverySigner!.address]),
    );

    await expect(
      sys.vault.connect(maker).createAtomicYieldLock(hashlock, pre, recoveryCommitment, 0n, timelock, {
        value: lockAmount,
      }),
    ).to.be.revertedWithCustomError(sys.vault, 'InvalidMinShares');

    const minShares = lockAmount * 500n;
    const eip712Domain = { name: 'NoirYieldVault', version: '3.2', chainId, verifyingContract: vaultAddr };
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
      maker: maker!.address,
      counterparty: counterparty!.address,
      hashlock,
      preCommitment: pre,
      recoveryCommitment,
      minAmount: lockAmount,
      minShares,
      minTimelock: timelock,
      deadline: BigInt(nowTs + 600),
      nonce: 33n,
    };
    const intentSig = await counterparty!.signTypedData(eip712Domain, types, intent);
    await sys.vault
      .connect(maker)
      .createAuthorizedAtomicYieldLock(intent, timelock, counterparty!.address, intentSig, {
        value: lockAmount,
      });

    const alicePre = deriveNoteKeys(3303n, 3304n, 0n, sys.domain).preCommitment;
    await sys.vault.connect(alice).depositToPrivateYield(alicePre, { value: ethers.parseEther('0.001') });
    await sys.vault.connect(alice).donateYield({ value: ethers.parseEther('1.0') });

    const settleTx = await sys.vault.connect(counterparty).settleAtomicLockToYield(0n, preimage);
    await expect(settleTx).to.emit(sys.vault, 'AtomicLockSettledToEscrow');
    const escrow = await sys.vault.settledEscrow(0n);
    expect(escrow.active).to.equal(true);
    expect(escrow.minShares).to.equal(minShares);

    await expect(sys.vault.retryConvertSettledLock(0n)).to.be.revertedWithCustomError(
      sys.vault,
      'SlippageTooHigh',
    );

    const recoveryTypes = {
      EscrowRecovery: [
        { name: 'lockId', type: 'uint256' },
        { name: 'recipient', type: 'address' },
        { name: 'amount', type: 'uint256' },
      ],
    };
    const recSig = await recoverySigner!.signTypedData(eip712Domain, recoveryTypes, {
      lockId: 0n,
      recipient: freshRecipient!.address,
      amount: lockAmount,
    });
    const balBefore = await ethers.provider.getBalance(freshRecipient!.address);
    await sys.vault.claimSettledEscrowNative(0n, freshRecipient!.address, recoverySigner!.address, recSig);
    expect((await ethers.provider.getBalance(freshRecipient!.address)) - balBefore).to.equal(lockAmount);
    expect((await sys.vault.settledEscrow(0n)).active).to.equal(false);
  });

  it('34. BNB-2612-012 L-01: EIP712_DOMAIN_SEPARATOR() dynamically matches live chainId and v3.2 domain', async () => {
    const sys = await deploySystem({ t3: sharedT3Address, t4: sharedT4Address });
    const { chainId } = await ethers.provider.getNetwork();
    const vaultAddr = await sys.vault.getAddress();

    const expected = ethers.TypedDataEncoder.hashDomain({
      name: 'NoirYieldVault',
      version: '3.2',
      chainId,
      verifyingContract: vaultAddr,
    });
    expect(await sys.vault.EIP712_DOMAIN_SEPARATOR()).to.equal(expected);
  });

});
