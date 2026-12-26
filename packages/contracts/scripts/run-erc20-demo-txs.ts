import { ethers } from 'hardhat';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { poseidon2, poseidon3 } from 'poseidon-lite';
import { BN254_R, DOMAIN_VK, deriveChangeIssuanceId } from '@noiryield/zcash-core';

// eslint-disable-next-line @typescript-eslint/no-require-imports
const snarkjs = require('snarkjs');

const CIRCUITS_BUILD_DIR = path.resolve(__dirname, '../../circuits/build');
const SPEND_WASM = path.join(CIRCUITS_BUILD_DIR, 'NoirYieldSpend_js', 'NoirYieldSpend.wasm');
const SPEND_ZKEY = path.join(CIRCUITS_BUILD_DIR, 'NoirYieldSpend_final.zkey');
const TREE_DEPTH = 12;

function randomField(): bigint {
  return (BigInt('0x' + crypto.randomBytes(31).toString('hex')) % (BN254_R - 1n)) + 1n;
}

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

async function main() {
  const manifestPath = path.resolve(__dirname, '../deployments/bscTestnetUsdc.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));

  const signers = await ethers.getSigners();
  const deployer = signers[0];
  if (!deployer) throw new Error('No deployer signer configured');
  const usdcAddr = manifest.contracts.DemoBEP20USDC.address;
  const vUsdcAddr = manifest.contracts.MockVenusVTokenERC20.address;
  const vaultAddr = manifest.contracts.NoirYieldERC20Vault.address;
  const domain = BigInt(manifest.domain);

  const usdc = await ethers.getContractAt('DemoBEP20USDC', usdcAddr);
  const vUsdc = await ethers.getContractAt('MockVenusVTokenERC20', vUsdcAddr);
  const vault = await ethers.getContractAt('NoirYieldERC20Vault', vaultAddr);

  const freshRecipient = ethers.Wallet.createRandom().address;
  console.log(`Running Chain 97 dUSDC demo TXs on vault=${vaultAddr}`);
  console.log(`  deployer=${deployer.address}, freshRecipient=${freshRecipient}`);

  // 1. Faucet + approve + deposit 100 dUSDC
  const faucetTx = await usdc.faucet();
  await faucetTx.wait();
  const appTx = await usdc.approve(vaultAddr, ethers.MaxUint256);
  await appTx.wait();

  const keys1 = makePre(randomField(), randomField());
  const depositAmt = ethers.parseEther('100');
  const depTx = await vault.depositToPrivateYield(depositAmt, keys1.preCommitment, { gasLimit: 1_500_000n });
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
  const leaf1 = BigInt(depLog.args.leaf);
  const issuance1 = BigInt(depLog.args.issuanceId);
  const shares1 = BigInt(depLog.args.shares);
  const leafIndex1 = Number(depLog.args.leafIndex);
  console.log(`  [1/4] deposit 100 dUSDC tx=${depRec!.hash} (leafIndex=${leafIndex1})`);

  // 2. Yield epoch representing 3.77% APY (3.77 dUSDC donated)
  const appVTx = await usdc.approve(vUsdcAddr, ethers.MaxUint256);
  await appVTx.wait();
  const yieldAmt = ethers.parseEther('3.77');
  const yieldTx = await vault.donateYield(yieldAmt, { gasLimit: 700_000n });
  const yieldRec = await yieldTx.wait();
  console.log(`  [2/4] donateYield 3.77 dUSDC tx=${yieldRec!.hash}`);

  // Build Merkle tree from local state (single note deposited)
  const tree = new PoseidonMerkleTree();
  tree.insert(leaf1);

  // 3. 30% partial harvest with 50 bps relayer fee
  const withdrawShares = (shares1 * 30n) / 100n;
  const changeShares = shares1 - withdrawShares;
  const nullifier1 = poseidon3([keys1.spendSecret, keys1.noteSalt, issuance1]);
  const changeKeys = makePre(randomField(), randomField());
  const changeIssuance = deriveChangeIssuanceId(nullifier1);
  const changeLeaf = poseidon3([
    poseidon2([changeKeys.preCommitment, changeIssuance]),
    changeShares,
    domain,
  ]);
  const ext1 = {
    recipient: freshRecipient,
    relayer: deployer.address,
    relayerFeeBps: 50n,
    exitMode: 0,
    zecMemoHash: ethers.ZeroHash,
  };
  const p1Proof = tree.getProof(leafIndex1);
  const p1 = await snarkjs.groth16.fullProve(
    {
      stateRoot: tree.getRoot().toString(),
      nullifierHash: nullifier1.toString(),
      withdrawnShares: withdrawShares.toString(),
      newCommitment: changeLeaf.toString(),
      extDataHash: computeExtDataHash(ext1).toString(),
      domain: domain.toString(),
      spendSecret: keys1.spendSecret.toString(),
      noteSalt: keys1.noteSalt.toString(),
      issuanceId: issuance1.toString(),
      oldShares: shares1.toString(),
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
  const harvestTx = await vault.privateWithdrawOrHarvest(
    s1.a,
    s1.b,
    s1.c,
    tree.getRoot(),
    nullifier1,
    withdrawShares,
    changeLeaf,
    ext1,
    { gasLimit: 1_500_000n },
  );
  const harvestRec = await harvestTx.wait();
  const harvestLog = harvestRec!.logs
    .map((l) => {
      try {
        return vault.interface.parseLog({ topics: [...l.topics], data: l.data });
      } catch {
        return null;
      }
    })
    .find((p) => p?.name === 'PrivateYieldExit')!;
  const changeLeafIndex = Number(harvestLog.args.changeLeafIndex);
  tree.insert(changeLeaf);
  console.log(
    `  [3/4] partialHarvest 30% (50 bps) tx=${harvestRec!.hash} out=${ethers.formatEther(harvestLog.args.assetsOut)} fee=${ethers.formatEther(harvestLog.args.relayerFee)}`,
  );

  // 4. Full exit of remaining 70% change-note
  const nullifier2 = poseidon3([changeKeys.spendSecret, changeKeys.noteSalt, changeIssuance]);
  const ext2 = {
    recipient: freshRecipient,
    relayer: ethers.ZeroAddress,
    relayerFeeBps: 0n,
    exitMode: 1,
    zecMemoHash: ethers.keccak256(ethers.toUtf8Bytes('noiryield-usdc-chain97-exit')),
  };
  const p2Proof = tree.getProof(changeLeafIndex);
  const p2 = await snarkjs.groth16.fullProve(
    {
      stateRoot: tree.getRoot().toString(),
      nullifierHash: nullifier2.toString(),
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
  const exitTx = await vault.privateWithdrawOrHarvest(
    s2.a,
    s2.b,
    s2.c,
    tree.getRoot(),
    nullifier2,
    changeShares,
    0n,
    ext2,
    { gasLimit: 1_200_000n },
  );
  const exitRec = await exitTx.wait();
  const exitLog = exitRec!.logs
    .map((l) => {
      try {
        return vault.interface.parseLog({ topics: [...l.topics], data: l.data });
      } catch {
        return null;
      }
    })
    .find((p) => p?.name === 'PrivateYieldExit')!;
  console.log(`  [4/4] fullExit tx=${exitRec!.hash} out=${ethers.formatEther(exitLog.args.assetsOut)}`);

  const remainingShares = await vault.totalShares();
  const residue = await vault.protocolResidue();
  manifest.demoTxs = {
    executedAt: new Date().toISOString(),
    freshExitAddress: freshRecipient,
    faucetTxHash: faucetTx.hash,
    deposit: {
      txHash: depRec!.hash,
      blockNumber: depRec!.blockNumber,
      leafIndex: leafIndex1,
      assetsFormatted: '100.0',
      shares: shares1.toString(),
    },
    donateYield: {
      txHash: yieldRec!.hash,
      blockNumber: yieldRec!.blockNumber,
      assetsFormatted: '3.77',
    },
    partialHarvest: {
      txHash: harvestRec!.hash,
      blockNumber: harvestRec!.blockNumber,
      relayerFeeBps: 50,
      assetsOutFormatted: ethers.formatEther(harvestLog.args.assetsOut),
      relayerFeeFormatted: ethers.formatEther(harvestLog.args.relayerFee),
      changeLeafIndex,
      gasUsed: harvestRec!.gasUsed.toString(),
    },
    fullExit: {
      txHash: exitRec!.hash,
      blockNumber: exitRec!.blockNumber,
      exitMode: 1,
      assetsOutFormatted: ethers.formatEther(exitLog.args.assetsOut),
      gasUsed: exitRec!.gasUsed.toString(),
    },
    postState: {
      totalShares: remainingShares.toString(),
      protocolResidueWei: residue.toString(),
      sharePriceRay: (await vault.sharePriceRay()).toString(),
    },
  };

  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  console.log(`\nUPDATED MANIFEST: ${manifestPath}`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
