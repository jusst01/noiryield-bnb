import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { ethers } from 'hardhat';
import type { TransactionReceipt } from 'ethers';
import { poseidon2 } from 'poseidon-lite';
import { BN254_R, deriveNoteKeys } from '@noiryield/zcash-core';
import type { NoirYieldVault } from '../typechain-types';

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
const LOG_SCAN_CHUNK_SIZE = 5000;
const DEPOSIT_AMOUNT = ethers.parseEther('0.001');
const DONATE_YIELD_AMOUNT = ethers.parseEther('0.0002');
const ATOMIC_LOCK_AMOUNT = ethers.parseEther('0.0005');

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

function randomFieldSecret(): bigint {
  // 31 random bytes (248 bits) is strictly < BN254_R (~254 bits) and retry guarantees non-zero.
  for (;;) {
    const hex = crypto.randomBytes(31).toString('hex');
    const val = BigInt(`0x${hex}`);
    if (val > 0n && val < BN254_R) {
      return val;
    }
  }
}

function formatGroth16Calldata(proof: Groth16Proof): {
  a: [bigint, bigint];
  b: [[bigint, bigint], [bigint, bigint]];
  c: [bigint, bigint];
} {
  return {
    a: [BigInt(proof.pi_a[0]), BigInt(proof.pi_a[1])],
    // Swap G2 Fp2 coordinates to match EVM ecPairing (0x08) convention.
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
}) {
  const input = {
    viewingKey: params.viewingKey.toString(),
    depositLeaf: params.depositLeaf.toString(),
    nullifierHash: params.nullifierHash.toString(),
    shares: params.shares.toString(),
    domain: params.domain.toString(),
    spendSecret: params.spendSecret.toString(),
    noteSalt: params.noteSalt.toString(),
  };
  const { proof, publicSignals } = await snarkjs.groth16.fullProve(input, AUDIT_WASM, AUDIT_ZKEY);
  return { ...formatGroth16Calldata(proof), publicSignals };
}

function parseEventArgs(vault: NoirYieldVault, receipt: TransactionReceipt | null, eventName: string) {
  if (!receipt) throw new Error(`Missing receipt while parsing ${eventName}`);
  for (const log of receipt.logs) {
    try {
      const parsed = vault.interface.parseLog(log);
      if (parsed && parsed.name === eventName) {
        return parsed.args;
      }
    } catch {
      // Ignore logs from other contracts
    }
  }
  throw new Error(`${eventName} event not found in tx ${receipt.hash}`);
}

async function syncTreeFromChain(
  vault: NoirYieldVault,
  deployBlock: number | null | undefined,
): Promise<PoseidonMerkleTree> {
  const tree = new PoseidonMerkleTree(TREE_DEPTH);
  const expectedLen = Number(await vault.nextLeafIndex());
  if (expectedLen === 0) {
    return tree;
  }

  const leavesByIndex = new Map<number, bigint>();
  const startBlock = Math.max(0, Number(deployBlock ?? 0));
  const latestBlock = await ethers.provider.getBlockNumber();

  for (let fromBlock = startBlock; fromBlock <= latestBlock; fromBlock += LOG_SCAN_CHUNK_SIZE) {
    const toBlock = Math.min(fromBlock + LOG_SCAN_CHUNK_SIZE - 1, latestBlock);
    const [depositLogs, exitLogs] = await Promise.all([
      vault.queryFilter(vault.filters.PrivateYieldDeposit(), fromBlock, toBlock),
      vault.queryFilter(vault.filters.PrivateYieldExit(), fromBlock, toBlock),
    ]);
    for (const log of depositLogs) {
      leavesByIndex.set(Number(log.args.leafIndex), BigInt(log.args.leaf));
    }
    for (const log of exitLogs) {
      if (log.args.hasChangeNote) {
        leavesByIndex.set(Number(log.args.changeLeafIndex), BigInt(log.args.newCommitment));
      }
    }
  }

  for (let i = 0; i < expectedLen; i += 1) {
    const leaf = leavesByIndex.get(i);
    if (leaf === undefined) {
      throw new Error(`Missing leaf at index ${i} while syncing Merkle tree from chain events`);
    }
    tree.insert(leaf);
  }
  return tree;
}

function getDeploymentFilePath(chainId: number): string {
  const deploymentsDir = path.resolve(__dirname, '../deployments');
  if (chainId === 97) return path.join(deploymentsDir, 'bscTestnet.json');
  if (chainId === 31337) return path.join(deploymentsDir, 'localhost.json');
  throw new Error(`Unsupported chainId ${chainId}; expected 97 or 31337.`);
}

function writeJsonAtomic(filePath: string, data: unknown): void {
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

async function main(): Promise<void> {
  const net = await ethers.provider.getNetwork();
  const chainId = Number(net.chainId);
  const deploymentPath = getDeploymentFilePath(chainId);

  if (!fs.existsSync(deploymentPath)) {
    throw new Error(`Deployment file not found: ${deploymentPath}. Run deploy-bsc-testnet.ts first.`);
  }

  const deployment = JSON.parse(fs.readFileSync(deploymentPath, 'utf8'));
  if (deployment.status !== 'deployed' || !deployment.contracts?.NoirYieldVault?.address) {
    throw new Error(`Deployment ${deploymentPath} is not in deployed state.`);
  }

  const vaultAddress: string = deployment.contracts.NoirYieldVault.address;
  const vault = (await ethers.getContractAt('NoirYieldVault', vaultAddress)) as unknown as NoirYieldVault;
  const domain = await vault.DOMAIN();
  const [signer] = await ethers.getSigners();
  if (!signer) {
    throw new Error('No signer configured for demo transaction runner.');
  }

  const deployBlock: number | null =
    typeof deployment.deployBlock === 'number'
      ? deployment.deployBlock
      : typeof deployment.contracts?.NoirYieldVault?.deployBlock === 'number'
        ? deployment.contracts.NoirYieldVault.deployBlock
        : null;

  console.log(`[demo] Network chainId=${chainId}, Vault=${vaultAddress}, DOMAIN=${domain}`);
  const tree = await syncTreeFromChain(vault, deployBlock);
  console.log(`[demo] Synced Merkle tree (${tree.leaves.length} existing leaves).`);

  // Keep all private secrets strictly in memory; never persist or log them.
  const spendSecret1 = randomFieldSecret();
  const noteSalt1 = randomFieldSecret();
  const changeSpendSecret = randomFieldSecret();
  const changeNoteSalt = randomFieldSecret();
  const atomicSpendSecret = randomFieldSecret();
  const atomicNoteSalt = randomFieldSecret();
  const secretGuardValues = [
    spendSecret1,
    noteSalt1,
    changeSpendSecret,
    changeNoteSalt,
    atomicSpendSecret,
    atomicNoteSalt,
  ].map((s) => s.toString());

  try {
    // 1. depositToPrivateYield (0.001 tBNB)
    const preNote1 = deriveNoteKeys(spendSecret1, noteSalt1, 0n, domain);
    const depTx = await vault.depositToPrivateYield(preNote1.preCommitment, { value: DEPOSIT_AMOUNT });
    const depReceipt = await depTx.wait();
    const depArgs = parseEventArgs(vault, depReceipt, 'PrivateYieldDeposit');
    const leaf1 = BigInt(depArgs.leaf);
    const leafIndex1 = Number(depArgs.leafIndex);
    const shares1 = BigInt(depArgs.shares);
    const note1 = deriveNoteKeys(spendSecret1, noteSalt1, shares1, domain);
    if (leaf1 !== note1.leaf) {
      throw new Error('On-chain deposit leaf mismatch vs off-chain Poseidon derivation');
    }
    tree.insert(leaf1);
    console.log(
      `[demo] 1/5 depositToPrivateYield: tx=${depReceipt!.hash} leafIndex=${leafIndex1} shares=${shares1} gas=${depReceipt!.gasUsed}`,
    );

    // 2. donateYield (0.0002 tBNB demo epoch boost)
    const donateTx = await vault.donateYield({ value: DONATE_YIELD_AMOUNT });
    const donateReceipt = await donateTx.wait();
    const donateArgs = parseEventArgs(vault, donateReceipt, 'YieldDonated');
    console.log(
      `[demo] 2/5 donateYield:           tx=${donateReceipt!.hash} assets=${DONATE_YIELD_AMOUNT} sharePriceRay=${donateArgs.sharePriceRay} gas=${donateReceipt!.gasUsed}`,
    );

    // 3. Partial Yield Harvest (~20% shares with atomic change-note inserted)
    const withdrawnShares1 = shares1 / 5n;
    if (withdrawnShares1 === 0n) {
      throw new Error('Partial harvest share amount rounded to 0');
    }
    const changeShares1 = shares1 - withdrawnShares1;
    const changeNote = deriveNoteKeys(changeSpendSecret, changeNoteSalt, changeShares1, domain);

    const harvestRecipient = ethers.Wallet.createRandom().address;
    const ext1: WithdrawExtData = {
      recipient: harvestRecipient,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const extDataHash1 = computeExtDataHashOffchain(ext1);
    const onChainExtHash1 = await vault.computeExtDataHash(ext1);
    if (extDataHash1 !== onChainExtHash1) {
      throw new Error('extDataHash mismatch for partial harvest');
    }

    const merkle1 = tree.getProof(leafIndex1);
    const spendProof1 = await proveSpend({
      root: merkle1.root,
      nullifierHash: note1.nullifierHash,
      withdrawnShares: withdrawnShares1,
      newCommitment: changeNote.leaf,
      extDataHash: extDataHash1,
      domain,
      spendSecret: spendSecret1,
      noteSalt: noteSalt1,
      oldShares: shares1,
      pathElements: merkle1.pathElements,
      pathIndices: merkle1.pathIndices,
      newSpendSecret: changeSpendSecret,
      newNoteSalt: changeNoteSalt,
      changeShares: changeShares1,
    });

    const harvestTx = await vault.privateWithdrawOrHarvest(
      spendProof1.a,
      spendProof1.b,
      spendProof1.c,
      merkle1.root,
      note1.nullifierHash,
      withdrawnShares1,
      changeNote.leaf,
      ext1,
    );
    const harvestReceipt = await harvestTx.wait();
    const exit1Args = parseEventArgs(vault, harvestReceipt, 'PrivateYieldExit');
    const changeLeafIndex = Number(exit1Args.changeLeafIndex);
    if (!exit1Args.hasChangeNote || BigInt(exit1Args.newCommitment) !== changeNote.leaf) {
      throw new Error('Change-note output missing or mismatched after partial harvest');
    }
    tree.insert(changeNote.leaf);
    console.log(
      `[demo] 3/5 partialHarvest (~20%): tx=${harvestReceipt!.hash} recipient=${harvestRecipient} assetsOut=${exit1Args.assetsOut} changeLeafIndex=${changeLeafIndex} gas=${harvestReceipt!.gasUsed}`,
    );

    // 4. Full exit of change-note to brand-new random 0-history recipient address
    const fullExitRecipient = ethers.Wallet.createRandom().address;
    const ext2: WithdrawExtData = {
      recipient: fullExitRecipient,
      relayer: ethers.ZeroAddress,
      relayerFeeBps: 0n,
      exitMode: 0,
      zecMemoHash: ethers.ZeroHash,
    };
    const extDataHash2 = computeExtDataHashOffchain(ext2);
    const merkle2 = tree.getProof(changeLeafIndex);
    const spendProof2 = await proveSpend({
      root: merkle2.root,
      nullifierHash: changeNote.nullifierHash,
      withdrawnShares: changeShares1,
      newCommitment: 0n,
      extDataHash: extDataHash2,
      domain,
      spendSecret: changeSpendSecret,
      noteSalt: changeNoteSalt,
      oldShares: changeShares1,
      pathElements: merkle2.pathElements,
      pathIndices: merkle2.pathIndices,
      newSpendSecret: 0n,
      newNoteSalt: 0n,
      changeShares: 0n,
    });

    const fullExitTx = await vault.privateWithdrawOrHarvest(
      spendProof2.a,
      spendProof2.b,
      spendProof2.c,
      merkle2.root,
      changeNote.nullifierHash,
      changeShares1,
      0n,
      ext2,
    );
    const fullExitReceipt = await fullExitTx.wait();
    const exit2Args = parseEventArgs(vault, fullExitReceipt, 'PrivateYieldExit');
    console.log(
      `[demo] 4/5 fullExit (changeNote): tx=${fullExitReceipt!.hash} recipient=${fullExitRecipient} assetsOut=${exit2Args.assetsOut} gas=${fullExitReceipt!.gasUsed}`,
    );

    // 5. createAtomicYieldLock (0.0005 tBNB, real sha256(preimage)) + settleAtomicLockToYield
    const preimage = ethers.hexlify(crypto.randomBytes(32));
    const hashlock = ethers.sha256(preimage);
    const latestBlock = await ethers.provider.getBlock('latest');
    if (!latestBlock) throw new Error('Could not read latest block');
    const timelock = BigInt(latestBlock.timestamp + 3600);
    const atomicPreNote = deriveNoteKeys(atomicSpendSecret, atomicNoteSalt, 0n, domain);

    const lockCreateTx = await vault.createAtomicYieldLock(
      hashlock,
      atomicPreNote.preCommitment,
      timelock,
      { value: ATOMIC_LOCK_AMOUNT },
    );
    const lockCreateReceipt = await lockCreateTx.wait();
    const lockCreatedArgs = parseEventArgs(vault, lockCreateReceipt, 'AtomicYieldLockCreated');
    const lockId = BigInt(lockCreatedArgs.lockId);

    const lockSettleTx = await vault.settleAtomicLockToYield(lockId, preimage);
    let lockSettleReceipt = await lockSettleTx.wait();
    let lockSettledArgs;
    try {
      lockSettledArgs = parseEventArgs(vault, lockSettleReceipt, 'AtomicYieldLockSettled');
    } catch {
      // Patched vault (BNB-2612-009): conversion may defer to settledEscrow
      // (e.g. subcall gas), claim stays irrevocable; finish permissionlessly.
      parseEventArgs(vault, lockSettleReceipt, 'AtomicLockSettledToEscrow');
      const retryTx = await vault.retryConvertSettledLock(lockId);
      lockSettleReceipt = await retryTx.wait();
      lockSettledArgs = parseEventArgs(vault, lockSettleReceipt, 'AtomicYieldLockSettled');
    }
    console.log(
      `[demo] 5/5 atomicLock (0x02):     createTx=${lockCreateReceipt!.hash} settleTx=${lockSettleReceipt!.hash} lockId=${lockId} leafIndex=${lockSettledArgs.leafIndex} gas=${lockCreateReceipt!.gasUsed + lockSettleReceipt!.gasUsed}`,
    );

    // 6. Real NoirYieldAudit Groth16 proof fixture for Step 1 deposit + Step 3 spent nullifier (PUBLIC ONLY)
    const auditProof = await proveAudit({
      viewingKey: note1.viewingKey,
      depositLeaf: note1.leaf,
      nullifierHash: note1.nullifierHash,
      shares: shares1,
      domain,
      spendSecret: spendSecret1,
      noteSalt: noteSalt1,
    });

    const auditVerified = await vault.verifyAuditDisclosure(
      auditProof.a,
      auditProof.b,
      auditProof.c,
      note1.viewingKey,
      note1.leaf,
      note1.nullifierHash,
      shares1,
    );
    if (!auditVerified) {
      throw new Error('Generated NoirYieldAudit proof failed on-chain verifyAuditDisclosure check');
    }
    const nullifierIsSpent = await vault.nullifierSpent(note1.nullifierHash);
    if (!nullifierIsSpent) {
      throw new Error('Step 1 nullifier is unexpectedly unspent after partial harvest');
    }

    const demoTxs = {
      executedAt: new Date().toISOString(),
      deposit: {
        txHash: depReceipt!.hash,
        blockNumber: depReceipt!.blockNumber,
        gasUsed: depReceipt!.gasUsed.toString(),
        assets: DEPOSIT_AMOUNT.toString(),
        shares: shares1.toString(),
        leaf: leaf1.toString(),
        leafIndex: leafIndex1,
        newRoot: BigInt(depArgs.newRoot).toString(),
      },
      donateYield: {
        txHash: donateReceipt!.hash,
        blockNumber: donateReceipt!.blockNumber,
        gasUsed: donateReceipt!.gasUsed.toString(),
        assets: DONATE_YIELD_AMOUNT.toString(),
        totalManagedAssets: BigInt(donateArgs.totalAssets).toString(),
        sharePriceRay: BigInt(donateArgs.sharePriceRay).toString(),
      },
      partialHarvest: {
        txHash: harvestReceipt!.hash,
        blockNumber: harvestReceipt!.blockNumber,
        gasUsed: harvestReceipt!.gasUsed.toString(),
        recipient: harvestRecipient,
        nullifierHash: note1.nullifierHash.toString(),
        withdrawnShares: withdrawnShares1.toString(),
        assetsOut: BigInt(exit1Args.assetsOut).toString(),
        newCommitment: changeNote.leaf.toString(),
        changeLeafIndex,
        newRoot: BigInt(exit1Args.newRoot).toString(),
      },
      fullExit: {
        txHash: fullExitReceipt!.hash,
        blockNumber: fullExitReceipt!.blockNumber,
        gasUsed: fullExitReceipt!.gasUsed.toString(),
        recipient: fullExitRecipient,
        nullifierHash: changeNote.nullifierHash.toString(),
        withdrawnShares: changeShares1.toString(),
        assetsOut: BigInt(exit2Args.assetsOut).toString(),
        newRoot: BigInt(exit2Args.newRoot).toString(),
      },
      atomicLockCreate: {
        txHash: lockCreateReceipt!.hash,
        blockNumber: lockCreateReceipt!.blockNumber,
        gasUsed: lockCreateReceipt!.gasUsed.toString(),
        lockId: lockId.toString(),
        hashlock,
        amount: ATOMIC_LOCK_AMOUNT.toString(),
        timelock: timelock.toString(),
      },
      atomicLockSettle: {
        txHash: lockSettleReceipt!.hash,
        blockNumber: lockSettleReceipt!.blockNumber,
        gasUsed: lockSettleReceipt!.gasUsed.toString(),
        lockId: lockId.toString(),
        leaf: BigInt(lockSettledArgs.leaf).toString(),
        leafIndex: Number(lockSettledArgs.leafIndex),
        assets: BigInt(lockSettledArgs.assets).toString(),
        shares: BigInt(lockSettledArgs.shares).toString(),
      },
    };

    // Public-only fixtures (zero private secrets: no spendSecret, no noteSalt).
    const spendProofFixture = {
      a: [spendProof1.a[0].toString(), spendProof1.a[1].toString()],
      b: [
        [spendProof1.b[0][0].toString(), spendProof1.b[0][1].toString()],
        [spendProof1.b[1][0].toString(), spendProof1.b[1][1].toString()],
      ],
      c: [spendProof1.c[0].toString(), spendProof1.c[1].toString()],
      publicSignals: spendProof1.publicSignals.map((x) => x.toString()),
      root: merkle1.root.toString(),
      nullifierHash: note1.nullifierHash.toString(),
      withdrawnShares: withdrawnShares1.toString(),
      newCommitment: changeNote.leaf.toString(),
      extDataHash: extDataHash1.toString(),
      domain: domain.toString(),
      ext: {
        recipient: ext1.recipient,
        relayer: ext1.relayer,
        relayerFeeBps: ext1.relayerFeeBps.toString(),
        exitMode: ext1.exitMode,
        zecMemoHash: ext1.zecMemoHash,
      },
    };

    const auditProofFixture = {
      a: [auditProof.a[0].toString(), auditProof.a[1].toString()],
      b: [
        [auditProof.b[0][0].toString(), auditProof.b[0][1].toString()],
        [auditProof.b[1][0].toString(), auditProof.b[1][1].toString()],
      ],
      c: [auditProof.c[0].toString(), auditProof.c[1].toString()],
      publicSignals: auditProof.publicSignals.map((x) => x.toString()),
      viewingKey: note1.viewingKey.toString(),
      depositLeaf: note1.leaf.toString(),
      nullifierHash: note1.nullifierHash.toString(),
      shares: shares1.toString(),
      domain: domain.toString(),
      expectedNullifierSpent: true,
    };

    deployment.demoTxs = demoTxs;
    deployment.spendProofFixture = spendProofFixture;
    deployment.auditProofFixture = auditProofFixture;

    // Hard safety guard: never persist private note secrets.
    const serialized = JSON.stringify(deployment, null, 2);
    if (serialized.includes('spendSecret') || serialized.includes('noteSalt')) {
      throw new Error('SECRET_LEAK_GUARD: Refusing to persist spendSecret/noteSalt field names.');
    }
    for (const secretStr of secretGuardValues) {
      if (serialized.includes(secretStr)) {
        throw new Error('SECRET_LEAK_GUARD: Refusing to persist private secret value in deployment JSON.');
      }
    }

    writeJsonAtomic(deploymentPath, deployment);
    console.log(`[demo] Saved demo TX hashes and public-only Groth16 fixtures to ${deploymentPath}`);
  } finally {
    const g = globalThis as { curve_bn128?: { terminate(): Promise<void> } };
    if (g.curve_bn128) {
      await g.curve_bn128.terminate();
    }
  }
}

main().catch((err) => {
  console.error('[demo] FAILED:', err);
  process.exitCode = 1;
});
