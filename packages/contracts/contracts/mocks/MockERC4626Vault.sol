// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";

/// @title MockERC4626Vault
/// @notice Test-only ERC-4626 vault supporting configurable exit fees (so `previewRedeem` can
///         be strictly less than `convertToAssets`) and a `zeroSharesOnDeposit` toggle.
contract MockERC4626Vault is ERC20 {
    using SafeERC20 for IERC20;

    IERC20 private immutable _asset;
    uint256 public exitFeeBps;
    uint256 public virtualDeltaWei;
    bool public zeroSharesOnDeposit;
    uint256 public managedAssets;

    constructor(address asset_, uint256 exitFeeBps_) ERC20("Mock ERC4626 Vault", "m4626") {
        _asset = IERC20(asset_);
        exitFeeBps = exitFeeBps_;
    }

    function setExitFeeBps(uint256 bps) external {
        exitFeeBps = bps;
    }

    function setVirtualDeltaWei(uint256 deltaWei) external {
        virtualDeltaWei = deltaWei;
    }

    function setZeroSharesOnDeposit(bool enabled) external {
        zeroSharesOnDeposit = enabled;
    }

    function donateYield(uint256 amount) external {
        _asset.safeTransferFrom(msg.sender, address(this), amount);
        managedAssets += amount;
    }

    function asset() external view returns (address) {
        return address(_asset);
    }

    function totalAssets() public view returns (uint256) {
        return managedAssets;
    }

    function convertToShares(uint256 assets) public view returns (uint256) {
        return Math.mulDiv(assets, totalSupply() + 1, totalAssets() + 1, Math.Rounding.Floor);
    }

    function convertToAssets(uint256 shares) public view returns (uint256) {
        return Math.mulDiv(shares, totalAssets() + 1, totalSupply() + 1, Math.Rounding.Floor);
    }

    function previewRedeem(uint256 shares) public view returns (uint256) {
        uint256 gross = convertToAssets(shares);
        if (exitFeeBps > 0) {
            gross -= Math.mulDiv(gross, exitFeeBps, 10_000, Math.Rounding.Ceil);
        }
        if (virtualDeltaWei > 0 && shares > 0) {
            gross = gross > virtualDeltaWei ? gross - virtualDeltaWei : 0;
        }
        return gross;
    }

    function previewWithdraw(uint256 assets) public view returns (uint256) {
        uint256 grossNeeded = assets;
        if (exitFeeBps > 0) {
            grossNeeded = Math.mulDiv(assets, 10_000, 10_000 - exitFeeBps, Math.Rounding.Ceil);
        }
        if (virtualDeltaWei > 0) {
            grossNeeded += virtualDeltaWei;
        }
        return Math.mulDiv(grossNeeded, totalSupply() + 1, totalAssets() + 1, Math.Rounding.Ceil);
    }

    function deposit(uint256 assets, address receiver) external returns (uint256 shares) {
        if (zeroSharesOnDeposit) return 0;
        shares = convertToShares(assets);
        _asset.safeTransferFrom(msg.sender, address(this), assets);
        managedAssets += assets;
        _mint(receiver, shares);
    }

    function withdraw(uint256 assets, address receiver, address owner) external returns (uint256 shares) {
        require(msg.sender == owner, "only owner");
        shares = previewWithdraw(assets);
        _burn(owner, shares);
        managedAssets = managedAssets > assets ? managedAssets - assets : 0;
        _asset.safeTransfer(receiver, assets);
    }

    function redeem(uint256 shares, address receiver, address owner) external returns (uint256 assets) {
        require(msg.sender == owner, "only owner");
        assets = previewRedeem(shares);
        _burn(owner, shares);
        managedAssets = managedAssets > assets ? managedAssets - assets : 0;
        _asset.safeTransfer(receiver, assets);
    }
}

/// @notice Test-only fee-on-transfer ERC20 charging 1% on every transfer.
contract MockFeeOnTransferERC20 is ERC20 {
    uint256 public constant FEE_BPS = 100;
    address public constant SINK = address(0x000000000000000000000000000000000000dEaD);

    constructor() ERC20("Mock FoT Token", "mFOT") {
        _mint(msg.sender, 1_000_000 ether);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0) && to != SINK) {
            uint256 fee = (value * FEE_BPS) / 10_000;
            super._update(from, SINK, fee);
            super._update(from, to, value - fee);
        } else {
            super._update(from, to, value);
        }
    }
}
