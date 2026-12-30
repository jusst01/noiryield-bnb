import { expect } from 'chai';
import { ethers } from 'hardhat';

describe('ERC4626YieldAdapter (HIGH-01, HIGH-02, MEDIUM-01, LOW-02)', function () {
  async function deployFixture(exitFeeBps = 0) {
    const [deployer, mockVault, donor, stranger] = await ethers.getSigners();

    const TokenFactory = await ethers.getContractFactory('DemoBEP20USDC');
    const asset = await TokenFactory.deploy();
    await asset.faucet();

    const MockVault4626Factory = await ethers.getContractFactory('MockERC4626Vault');
    const erc4626 = await MockVault4626Factory.deploy(await asset.getAddress(), exitFeeBps);

    const AdapterFactory = await ethers.getContractFactory('ERC4626YieldAdapter');
    const adapter = await AdapterFactory.deploy(await asset.getAddress(), await erc4626.getAddress());
    await adapter.setVault(mockVault!.address);

    return {
      deployer: deployer!,
      mockVault: mockVault!,
      donor: donor!,
      stranger: stranger!,
      asset,
      erc4626,
      adapter,
    };
  }

  it('handles full deposit -> yield -> partial withdraw -> full exit with 0 leftover shares', async function () {
    const { deployer, mockVault, asset, erc4626, adapter } = await deployFixture(0);

    const depAmount = ethers.parseEther('100');
    await asset.transfer(mockVault.address, depAmount);
    await asset.connect(mockVault).approve(await adapter.getAddress(), depAmount);

    await adapter.connect(mockVault).deposit(depAmount);
    const sharesAfterDep = await erc4626.balanceOf(await adapter.getAddress());
    expect(sharesAfterDep).to.be.gt(0n);

    // Yield accrues inside ERC-4626 vault (+10%)
    const yieldAmount = ethers.parseEther('10');
    await asset.connect(deployer).approve(await erc4626.getAddress(), yieldAmount);
    await erc4626.connect(deployer).donateYield(yieldAmount);

    const totalBefore = await adapter.totalUnderlying();
    expect(totalBefore).to.be.gt(depAmount);

    // Partial withdraw leaves remaining active shares earning yield (HIGH-02)
    const partial = ethers.parseEther('40');
    await adapter.connect(mockVault).withdraw(partial);
    expect(await asset.balanceOf(mockVault.address)).to.equal(partial);
    expect(await erc4626.balanceOf(await adapter.getAddress())).to.be.gt(0n);
    expect(await asset.balanceOf(await adapter.getAddress())).to.equal(0n);

    // Full exit drains exact totalUnderlying() without reverting
    const rem = await adapter.totalUnderlying();
    await adapter.connect(mockVault).withdraw(rem);
    expect(await asset.balanceOf(mockVault.address)).to.equal(partial + rem);
    expect(await adapter.totalUnderlying()).to.be.lte(1n);
  });

  it('uses previewRedeem instead of convertToAssets so exit fees / 1-wei deltas never DoS full exit (HIGH-01)', async function () {
    const { mockVault, asset, erc4626, adapter } = await deployFixture(100); // 1% exit fee

    const depAmount = ethers.parseEther('100');
    await asset.transfer(mockVault.address, depAmount);
    await asset.connect(mockVault).approve(await adapter.getAddress(), depAmount);
    await adapter.connect(mockVault).deposit(depAmount);

    const shares = await erc4626.balanceOf(await adapter.getAddress());
    const ideal = await erc4626.convertToAssets(shares);
    const preview = await erc4626.previewRedeem(shares);
    expect(preview).to.be.lt(ideal);

    // totalUnderlying MUST equal previewRedeem (not ideal convertToAssets)
    expect(await adapter.totalUnderlying()).to.equal(preview);

    // Full exit of exact totalUnderlying() succeeds cleanly
    await adapter.connect(mockVault).withdraw(preview);
    expect(await asset.balanceOf(mockVault.address)).to.equal(preview);
  });

  it('never burns quarantinedVTokens during active partial or full withdrawals (HIGH-02)', async function () {
    const { mockVault, donor, asset, erc4626, adapter } = await deployFixture(0);

    // Donor sends raw ERC-4626 shares directly to adapter, then vault quarantines them
    await asset.connect(donor).faucet();
    const donateAmt = ethers.parseEther('25');
    await asset.connect(donor).approve(await erc4626.getAddress(), donateAmt);
    await erc4626.connect(donor).deposit(donateAmt, await adapter.getAddress());
    await adapter.connect(mockVault).quarantineUnownedBalance();

    const quarantined = await adapter.quarantinedVTokens();
    expect(quarantined).to.be.gt(0n);
    expect(await adapter.totalUnderlying()).to.equal(0n);

    // Now active user deposits 50
    const depAmount = ethers.parseEther('50');
    await asset.transfer(mockVault.address, depAmount);
    await asset.connect(mockVault).approve(await adapter.getAddress(), depAmount);
    await adapter.connect(mockVault).deposit(depAmount);

    // Partial withdraw of 20
    await adapter.connect(mockVault).withdraw(ethers.parseEther('20'));
    expect(await erc4626.balanceOf(await adapter.getAddress())).to.be.gt(quarantined);
    expect(await asset.balanceOf(await adapter.getAddress())).to.equal(0n);

    // Full active exit drains all active backing while quarantined shares remain untouched
    const activeRem = await adapter.totalUnderlying();
    await adapter.connect(mockVault).withdraw(activeRem);
    expect(await erc4626.balanceOf(await adapter.getAddress())).to.equal(quarantined);
  });

  it('reverts with DepositFailed (not WithdrawFailed) when ERC-4626 mints 0 shares (LOW-02)', async function () {
    const { mockVault, asset, erc4626, adapter } = await deployFixture(0);
    await erc4626.setZeroSharesOnDeposit(true);

    const depAmount = ethers.parseEther('10');
    await asset.transfer(mockVault.address, depAmount);
    await asset.connect(mockVault).approve(await adapter.getAddress(), depAmount);

    await expect(adapter.connect(mockVault).deposit(depAmount)).to.be.revertedWithCustomError(
      adapter,
      'DepositFailed',
    );
  });

  it('rejects fee-on-transfer underlying tokens on deposit (MEDIUM-01)', async function () {
    const [, mockVault] = await ethers.getSigners();
    const FotFactory = await ethers.getContractFactory('MockFeeOnTransferERC20');
    const fot = await FotFactory.deploy();
    const MockVault4626Factory = await ethers.getContractFactory('MockERC4626Vault');
    const erc4626 = await MockVault4626Factory.deploy(await fot.getAddress(), 0);
    const AdapterFactory = await ethers.getContractFactory('ERC4626YieldAdapter');
    const adapter = await AdapterFactory.deploy(await fot.getAddress(), await erc4626.getAddress());
    await adapter.setVault(mockVault!.address);

    await fot.transfer(mockVault!.address, ethers.parseEther('100'));
    await fot.connect(mockVault!).approve(await adapter.getAddress(), ethers.parseEther('10'));

    await expect(adapter.connect(mockVault!).deposit(ethers.parseEther('10'))).to.be.revertedWithCustomError(
      adapter,
      'UnsupportedFeeOnTransferToken',
    );
  });

  it('restricts deposit/withdraw/quarantine strictly to vault', async function () {
    const { stranger, adapter } = await deployFixture(0);
    await expect(adapter.connect(stranger).deposit(1n)).to.be.revertedWithCustomError(adapter, 'OnlyVault');
    await expect(adapter.connect(stranger).withdraw(1n)).to.be.revertedWithCustomError(adapter, 'OnlyVault');
    await expect(adapter.connect(stranger).quarantineUnownedBalance()).to.be.revertedWithCustomError(
      adapter,
      'OnlyVault',
    );
  });
});
