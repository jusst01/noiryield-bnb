import { expect } from 'chai';
import { ethers } from 'hardhat';
import { time } from '@nomicfoundation/hardhat-network-helpers';
import { poseidon2 } from 'poseidon-lite';
import { BN254_R, DOMAIN_VK } from '@noiryield/zcash-core';

function makePreCommitment(spendSecret: bigint, noteSalt: bigint): bigint {
  const vk = poseidon2([spendSecret, DOMAIN_VK]);
  return poseidon2([vk, noteSalt]);
}

describe('NoirYieldZapDeposit (CREATE2 Auto-Deposit Box & Factory)', function () {
  async function deployFixture() {
    const [deployer, relayer, refundRecipient, attacker] = await ethers.getSigners();

    const PoseidonT3Factory = await ethers.getContractFactory('PoseidonT3');
    const poseidonT3 = await PoseidonT3Factory.deploy();
    const PoseidonT4Factory = await ethers.getContractFactory('PoseidonT4');
    const poseidonT4 = await PoseidonT4Factory.deploy();

    const SpendVerifierFactory = await ethers.getContractFactory('NoirYieldSpendVerifier');
    const spendVerifier = await SpendVerifierFactory.deploy();
    const AuditVerifierFactory = await ethers.getContractFactory('NoirYieldAuditVerifier');
    const auditVerifier = await AuditVerifierFactory.deploy();

    const TokenFactory = await ethers.getContractFactory('DemoBEP20USDC');
    const usdc = await TokenFactory.deploy();
    const wrongToken = await TokenFactory.deploy();

    const MockVTokenFactory = await ethers.getContractFactory('MockVenusVTokenERC20');
    const mockVToken = await MockVTokenFactory.deploy(await usdc.getAddress());

    const AdapterFactory = await ethers.getContractFactory('VenusERC20Adapter');
    const adapter = await AdapterFactory.deploy(await usdc.getAddress(), await mockVToken.getAddress());

    const VaultFactory = await ethers.getContractFactory('NoirYieldERC20Vault', {
      libraries: {
        PoseidonT3: await poseidonT3.getAddress(),
        PoseidonT4: await poseidonT4.getAddress(),
      },
    });
    const vault = await VaultFactory.deploy(
      await usdc.getAddress(),
      await spendVerifier.getAddress(),
      await auditVerifier.getAddress(),
      await adapter.getAddress(),
      ethers.parseEther('1'),
    );
    await adapter.setVault(await vault.getAddress());

    const ZapFactory = await ethers.getContractFactory('NoirYieldZapFactory');
    const factory = await ZapFactory.deploy();

    const now = await time.latest();
    const minAmount = ethers.parseEther('2');
    const minShares = ((await vault.previewDeposit(minAmount)) * 9950n) / 10000n;
    const preCommitment = makePreCommitment(123456789n, 987654321n);
    const params = {
      vault: await vault.getAddress(),
      asset: await usdc.getAddress(),
      preCommitment,
      refundRecipient: refundRecipient!.address,
      minAmount,
      minShares,
      deadline: BigInt(now + 3600),
    };

    return {
      deployer: deployer!,
      relayer: relayer!,
      refundRecipient: refundRecipient!,
      attacker: attacker!,
      usdc,
      wrongToken,
      mockVToken,
      adapter,
      vault,
      factory,
      params,
      async fund(token: typeof usdc, to: string, amount: bigint) {
        const bal = await token.balanceOf(deployer!.address);
        if (bal < amount) {
          await token.connect(deployer!).faucet();
        }
        await token.connect(deployer!).transfer(to, amount);
      },
    };
  }

  it('predicts deterministic CREATE2 address before deployment and sweeps 100% into earning vault shares with 0 idle balance', async function () {
    const { usdc, mockVToken, adapter, vault, factory, relayer, params, fund } = await deployFixture();

    const predicted = await factory.predictDepositAddress(params);
    expect(await ethers.provider.getCode(predicted)).to.equal('0x');

    // Simulate NEAR Intents 1Click landing 3.103926 USDC (positive slippage over minAmount=2) directly on predicted address
    const landedAmount = ethers.parseEther('3.103926');
    await fund(usdc, predicted, landedAmount);
    expect(await usdc.balanceOf(predicted)).to.equal(landedAmount);

    // Permissionless relayer calls sweepAndDeposit — user needs 0 BNB gas
    await expect(factory.connect(relayer).sweepAndDeposit(params)).to.emit(factory, 'ZapDeposited');

    // Box holds ZERO idle USDC; vault holds earning Venus vTokens
    expect(await usdc.balanceOf(predicted)).to.equal(0n);
    expect(await vault.nextLeafIndex()).to.equal(1n);
    expect(await vault.totalShares()).to.be.gt(0n);
    expect(await mockVToken.balanceOf(await adapter.getAddress())).to.be.gt(0n);

    // Double sweep reverts
    await expect(factory.connect(relayer).sweepAndDeposit(params)).to.be.revertedWithCustomError(
      await ethers.getContractAt('NoirYieldDepositBox', predicted),
      'AlreadySettled',
    );
  });

  it('recovers late/duplicate transfers arriving AFTER sweep even before deadline (CRITICAL-01)', async function () {
    const { usdc, factory, relayer, refundRecipient, params, fund } = await deployFixture();
    const predicted = await factory.predictDepositAddress(params);

    await fund(usdc, predicted, ethers.parseEther('3'));
    await factory.connect(relayer).sweepAndDeposit(params);

    // Second/late transfer arrives while still before deadline
    const lateAmount = ethers.parseEther('5');
    await fund(usdc, predicted, lateAmount);
    const before = await usdc.balanceOf(refundRecipient.address);

    await expect(factory.connect(relayer).refundExpired(params)).to.emit(factory, 'ZapRefunded');
    expect((await usdc.balanceOf(refundRecipient.address)) - before).to.equal(lateAmount);
    expect(await usdc.balanceOf(predicted)).to.equal(0n);
  });

  it('stays immune to 1-wei post-deadline griefing and refunds delayed real transfers repeatedly (CRITICAL-01)', async function () {
    const { usdc, factory, attacker, refundRecipient, params, fund } = await deployFixture();
    const predicted = await factory.predictDepositAddress(params);

    // Advance past deadline before 1Click finishes settling
    await time.increaseTo(Number(params.deadline) + 1);

    // Attacker sends 1 wei and triggers refundExpired
    await fund(usdc, predicted, 1n);
    await factory.connect(attacker).refundExpired(params);

    // Delayed real 10 USDC arrives from 1Click afterwards
    const realAmount = ethers.parseEther('10');
    await fund(usdc, predicted, realAmount);
    const before = await usdc.balanceOf(refundRecipient.address);

    await expect(factory.connect(attacker).refundExpired(params)).to.emit(factory, 'ZapRefunded');
    expect((await usdc.balanceOf(refundRecipient.address)) - before).to.equal(realAmount);
    expect(await usdc.balanceOf(attacker.address)).to.equal(0n);
    expect(await usdc.balanceOf(predicted)).to.equal(0n);

    const box = await ethers.getContractAt('NoirYieldDepositBox', predicted);
    expect(await box.totalRefunded()).to.equal(realAmount + 1n);
  });

  it('blocks refund before deadline (when unswept) and strictly refunds only to pinned refundRecipient after deadline', async function () {
    const { usdc, factory, attacker, refundRecipient, params, fund } = await deployFixture();
    const predicted = await factory.predictDepositAddress(params);
    const amount = ethers.parseEther('5');
    await fund(usdc, predicted, amount);

    // Refund before deadline reverts while unswept
    await expect(factory.connect(attacker).refundExpired(params)).to.be.revertedWithCustomError(
      await ethers.getContractAt('NoirYieldDepositBox', predicted),
      'DeadlineNotReached',
    );

    // Advance past deadline
    await time.increaseTo(Number(params.deadline) + 1);

    // Sweep after deadline reverts
    await expect(factory.connect(attacker).sweepAndDeposit(params)).to.be.revertedWithCustomError(
      await ethers.getContractAt('NoirYieldDepositBox', predicted),
      'DeadlineExpired',
    );

    // Even when attacker triggers refund, 100% goes to pinned refundRecipient
    const before = await usdc.balanceOf(refundRecipient.address);
    await expect(factory.connect(attacker).refundExpired(params)).to.emit(factory, 'ZapRefunded');
    expect((await usdc.balanceOf(refundRecipient.address)) - before).to.equal(amount);
    expect(await usdc.balanceOf(attacker.address)).to.equal(0n);
    expect(await usdc.balanceOf(predicted)).to.equal(0n);
  });

  it('rejects invalid ZapParams in predictDepositAddress so burn addresses cannot be returned (CRITICAL-02)', async function () {
    const { vault, wrongToken, factory, params } = await deployFixture();

    await expect(
      factory.predictDepositAddress({ ...params, preCommitment: BN254_R }),
    ).to.be.revertedWithCustomError(factory, 'InvalidFieldElement');

    await expect(
      factory.predictDepositAddress({ ...params, preCommitment: 0n }),
    ).to.be.revertedWithCustomError(factory, 'InvalidFieldElement');

    await expect(
      factory.predictDepositAddress({ ...params, asset: await wrongToken.getAddress() }),
    ).to.be.revertedWithCustomError(factory, 'AssetMismatch');

    await expect(
      factory.predictDepositAddress({ ...params, minAmount: (await vault.MIN_DEPOSIT()) - 1n }),
    ).to.be.revertedWithCustomError(factory, 'InvalidZapParams');

    await expect(
      factory.predictDepositAddress({ ...params, minShares: (await vault.MAX_SHARES_96()) + 1n }),
    ).to.be.revertedWithCustomError(factory, 'InvalidZapParams');

    await expect(
      factory.predictDepositAddress({ ...params, refundRecipient: ethers.ZeroAddress }),
    ).to.be.revertedWithCustomError(factory, 'ZeroAddress');
  });

  it('enforces onlyFactory on NoirYieldDepositBox to guarantee canonical factory events (LOW-02)', async function () {
    const { usdc, wrongToken, factory, relayer, attacker, params, fund } = await deployFixture();
    const predicted = await factory.predictDepositAddress(params);
    await fund(usdc, predicted, ethers.parseEther('3'));
    await fund(wrongToken, predicted, ethers.parseEther('1'));

    // Pre-deploy box via wrong-token rescue
    await expect(
      factory.connect(relayer).rescueWrongToken(params, await wrongToken.getAddress()),
    ).to.emit(factory, 'ZapWrongTokenRescued');

    const box = await ethers.getContractAt('NoirYieldDepositBox', predicted);
    await expect(box.connect(attacker).executeDeposit()).to.be.revertedWithCustomError(box, 'OnlyFactory');
    await expect(box.connect(attacker).refund()).to.be.revertedWithCustomError(box, 'OnlyFactory');
    await expect(box.connect(attacker).rescueWrongToken(await wrongToken.getAddress())).to.be.revertedWithCustomError(
      box,
      'OnlyFactory',
    );
  });

  it('enforces minAmount and minShares slippage guards', async function () {
    const { usdc, vault, factory, relayer, params, fund } = await deployFixture();
    const predicted = await factory.predictDepositAddress(params);

    // Below minAmount (1.5 < 2.0)
    await fund(usdc, predicted, ethers.parseEther('1.5'));
    await expect(factory.connect(relayer).sweepAndDeposit(params)).to.be.revertedWithCustomError(
      await ethers.getContractAt('NoirYieldDepositBox', predicted),
      'AmountBelowMinimum',
    );

    // New box with impossibly high (yet <= MAX_SHARES_96) minShares reverts SlippageTooHigh inside vault
    const highMinSharesParams = {
      ...params,
      preCommitment: makePreCommitment(555n, 666n),
      minShares: await vault.MAX_SHARES_96(),
    };
    const p2 = await factory.predictDepositAddress(highMinSharesParams);
    await fund(usdc, p2, ethers.parseEther('5'));
    await expect(factory.connect(relayer).sweepAndDeposit(highMinSharesParams)).to.be.reverted;
  });

  it('rescues wrong tokens strictly to refundRecipient and blocks rescuing primary asset', async function () {
    const { usdc, wrongToken, factory, attacker, refundRecipient, params, fund } = await deployFixture();
    const predicted = await factory.predictDepositAddress(params);

    await fund(usdc, predicted, ethers.parseEther('3'));
    await fund(wrongToken, predicted, ethers.parseEther('7'));

    await expect(
      factory.connect(attacker).rescueWrongToken(params, await usdc.getAddress()),
    ).to.be.revertedWithCustomError(
      await ethers.getContractAt('NoirYieldDepositBox', predicted),
      'CannotRescuePrimaryAsset',
    );

    await factory.connect(attacker).rescueWrongToken(params, await wrongToken.getAddress());
    expect(await wrongToken.balanceOf(refundRecipient.address)).to.equal(ethers.parseEther('7'));
    expect(await wrongToken.balanceOf(attacker.address)).to.equal(0n);
    // Primary asset untouched until sweep
    expect(await usdc.balanceOf(predicted)).to.equal(ethers.parseEther('3'));
  });

  it('supports split deposits across distinct CREATE2 addresses', async function () {
    const { usdc, vault, factory, relayer, params, fund } = await deployFixture();
    const splitA = { ...params, preCommitment: makePreCommitment(11n, 22n) };
    const splitB = { ...params, preCommitment: makePreCommitment(33n, 44n) };
    const addrA = await factory.predictDepositAddress(splitA);
    const addrB = await factory.predictDepositAddress(splitB);
    expect(addrA).to.not.equal(addrB);

    await fund(usdc, addrA, ethers.parseEther('2.5'));
    await fund(usdc, addrB, ethers.parseEther('3.5'));

    await factory.connect(relayer).sweepAndDeposit(splitA);
    await factory.connect(relayer).sweepAndDeposit(splitB);

    expect(await vault.nextLeafIndex()).to.equal(2n);
    expect(await usdc.balanceOf(addrA)).to.equal(0n);
    expect(await usdc.balanceOf(addrB)).to.equal(0n);
  });

  it('allows recovery via refundExpired even if an off-chain script bypassed predictDepositAddress with bad vault', async function () {
    const { usdc, factory, attacker, refundRecipient, params, fund } = await deployFixture();
    const badVaultParams = { ...params, vault: ethers.ZeroAddress };

    // predictDepositAddress MUST refuse
    await expect(factory.predictDepositAddress(badVaultParams)).to.be.revertedWithCustomError(factory, 'ZeroAddress');

    // Compute raw CREATE2 address matching factory._predictUnchecked
    const salt = await factory.computeSalt(badVaultParams);
    const initCodeHash = await factory.computeInitCodeHash(badVaultParams);
    const rawAddr = ethers.getCreate2Address(await factory.getAddress(), salt, initCodeHash);

    await fund(usdc, rawAddr, ethers.parseEther('4'));
    await time.increaseTo(Number(badVaultParams.deadline) + 1);

    const before = await usdc.balanceOf(refundRecipient.address);
    await expect(factory.connect(attacker).refundExpired(badVaultParams)).to.emit(factory, 'ZapRefunded');
    expect((await usdc.balanceOf(refundRecipient.address)) - before).to.equal(ethers.parseEther('4'));
  });
});
