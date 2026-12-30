// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {IVenusERC20YieldAdapter} from "../interfaces/IVenusERC20Adapter.sol";

interface IERC4626Minimal {
    function asset() external view returns (address);

    function deposit(uint256 assets, address receiver) external returns (uint256 shares);

    function redeem(uint256 shares, address receiver, address owner) external returns (uint256 assets);

    function withdraw(uint256 assets, address receiver, address owner) external returns (uint256 shares);

    function balanceOf(address owner) external view returns (uint256);

    function convertToAssets(uint256 shares) external view returns (uint256);

    function convertToShares(uint256 assets) external view returns (uint256);

    function previewRedeem(uint256 shares) external view returns (uint256);

    function previewWithdraw(uint256 assets) external view returns (uint256);
}

/// @title ERC4626YieldAdapter
/// @notice Composable adapter implementing `IVenusERC20YieldAdapter` so `NoirYieldERC20Vault`
///         can route BEP-20 tokens into any instant-redeem ERC-4626 vault on BSC Mainnet
///         (e.g. `sUSDD` wrapping `USDD`, or `0xbow ppUSDT` wrapping Aave v3 `aBnbUSDT`)
///         with exact-delivery fee-on-transfer rejection, `previewRedeem` accounting
///         (immune to `convertToAssets` vs exit-fee mismatch), and token-unit residue quarantine.
contract ERC4626YieldAdapter is IVenusERC20YieldAdapter, ReentrancyGuard {
    using SafeERC20 for IERC20;

    address private immutable _asset;
    address private immutable _erc4626;
    address public immutable initializer;
    address public override vault;

    uint256 public override quarantinedVTokens;
    uint256 public override quarantinedUnderlyingTokens;

    error ZeroAddress();
    error ZeroAmount();
    error UnderlyingMismatch();
    error Unauthorized();
    error VaultAlreadySet();
    error OnlyVault();
    error UnsupportedFeeOnTransferToken();
    error DepositFailed();
    error WithdrawFailed();

    event VaultSet(address indexed vault);
    event AdapterDeposited(uint256 assets, uint256 sharesMinted);
    event AdapterWithdrawn(uint256 requested, uint256 actualOut);
    event UnownedBalanceQuarantined(
        uint256 addedShares,
        uint256 addedUnderlying,
        uint256 totalQuarantinedShares,
        uint256 totalQuarantinedUnderlyingTokens
    );

    modifier onlyVault() {
        if (msg.sender != vault) revert OnlyVault();
        _;
    }

    constructor(address asset_, address erc4626_) {
        if (asset_ == address(0) || erc4626_ == address(0)) revert ZeroAddress();
        if (IERC4626Minimal(erc4626_).asset() != asset_) revert UnderlyingMismatch();
        _asset = asset_;
        _erc4626 = erc4626_;
        initializer = msg.sender;
    }

    function setVault(address vault_) external {
        if (msg.sender != initializer) revert Unauthorized();
        if (vault != address(0)) revert VaultAlreadySet();
        if (vault_ == address(0)) revert ZeroAddress();
        vault = vault_;
        emit VaultSet(vault_);
    }

    function asset() external view override returns (address) {
        return _asset;
    }

    /// @notice Returns the underlying ERC-4626 share token address (`sUSDD`, `ppUSDT`, etc.).
    function vToken() external view override returns (address) {
        return _erc4626;
    }

    function deposit(uint256 assets) external override onlyVault nonReentrant {
        if (assets == 0) revert ZeroAmount();

        uint256 balBefore = IERC20(_asset).balanceOf(address(this));
        uint256 vaultBefore = IERC20(_asset).balanceOf(vault);
        IERC20(_asset).safeTransferFrom(vault, address(this), assets);
        uint256 balAfter = IERC20(_asset).balanceOf(address(this));
        uint256 vaultAfter = IERC20(_asset).balanceOf(vault);
        if (
            balAfter < balBefore ||
            balAfter - balBefore != assets ||
            vaultAfter > vaultBefore ||
            vaultBefore - vaultAfter != assets
        ) {
            revert UnsupportedFeeOnTransferToken();
        }

        IERC20(_asset).forceApprove(_erc4626, assets);
        uint256 sharesMinted = IERC4626Minimal(_erc4626).deposit(assets, address(this));
        IERC20(_asset).forceApprove(_erc4626, 0);
        if (sharesMinted == 0) revert DepositFailed();

        emit AdapterDeposited(assets, sharesMinted);
    }

    function quarantineUnownedBalance()
        external
        override
        onlyVault
        nonReentrant
        returns (uint256 addedShares, uint256 addedUnderlying)
    {
        uint256 sBal = IERC4626Minimal(_erc4626).balanceOf(address(this));
        uint256 uBal = IERC20(_asset).balanceOf(address(this));

        if (sBal > quarantinedVTokens) {
            addedShares = sBal - quarantinedVTokens;
            quarantinedVTokens = sBal;
        }
        if (uBal > quarantinedUnderlyingTokens) {
            addedUnderlying = uBal - quarantinedUnderlyingTokens;
            quarantinedUnderlyingTokens = uBal;
        }

        if (addedShares > 0 || addedUnderlying > 0) {
            emit UnownedBalanceQuarantined(
                addedShares,
                addedUnderlying,
                quarantinedVTokens,
                quarantinedUnderlyingTokens
            );
        }
    }

    function _transferExactToVault(uint256 amount) internal {
        uint256 vaultBefore = IERC20(_asset).balanceOf(vault);
        uint256 adapterBefore = IERC20(_asset).balanceOf(address(this));
        IERC20(_asset).safeTransfer(vault, amount);
        uint256 vaultAfter = IERC20(_asset).balanceOf(vault);
        uint256 adapterAfter = IERC20(_asset).balanceOf(address(this));
        if (
            vaultAfter < vaultBefore ||
            vaultAfter - vaultBefore != amount ||
            adapterAfter > adapterBefore ||
            adapterBefore - adapterAfter != amount
        ) {
            revert UnsupportedFeeOnTransferToken();
        }
    }

    function _activeUnderlyingBalance() internal view returns (uint256) {
        uint256 uBal = IERC20(_asset).balanceOf(address(this));
        return uBal > quarantinedUnderlyingTokens ? uBal - quarantinedUnderlyingTokens : 0;
    }

    function _activeShareBalance() internal view returns (uint256) {
        uint256 sBal = IERC4626Minimal(_erc4626).balanceOf(address(this));
        return sBal > quarantinedVTokens ? sBal - quarantinedVTokens : 0;
    }

    function withdraw(uint256 assets) external override onlyVault nonReentrant returns (uint256 actualOut) {
        if (assets == 0) return 0;

        uint256 activePreBal = _activeUnderlyingBalance();
        if (activePreBal >= assets) {
            _transferExactToVault(assets);
            emit AdapterWithdrawn(assets, assets);
            return assets;
        }

        uint256 needed = assets - activePreBal;
        uint256 activeShares = _activeShareBalance();
        uint256 oneShareValue = IERC4626Minimal(_erc4626).previewRedeem(1);
        uint256 routingTolerance = oneShareValue + 1;
        uint256 remainingUnderlying = IERC4626Minimal(_erc4626).previewRedeem(activeShares);

        bool redeemedOk = false;
        // Try exact withdraw(needed) FIRST, strictly gated by previewWithdraw(needed) <= activeShares
        // so quarantinedVTokens can never be burned and residual shares stay compounding.
        if (activeShares > 0) {
            try IERC4626Minimal(_erc4626).previewWithdraw(needed) returns (uint256 sharesNeeded) {
                if (sharesNeeded <= activeShares) {
                    try IERC4626Minimal(_erc4626).withdraw(needed, address(this), address(this)) returns (uint256) {
                        redeemedOk = true;
                    } catch {
                        redeemedOk = false;
                    }
                }
            } catch {
                redeemedOk = false;
            }
        }
        // Fallback to redeem(activeShares) near full drain only when exact withdraw did not run/succeed.
        if (!redeemedOk && activeShares > 0 && remainingUnderlying <= needed + routingTolerance) {
            try IERC4626Minimal(_erc4626).redeem(activeShares, address(this), address(this)) returns (uint256) {
                redeemedOk = true;
            } catch {
                redeemedOk = false;
            }
        }

        if (!redeemedOk) revert WithdrawFailed();
        if (IERC4626Minimal(_erc4626).balanceOf(address(this)) < quarantinedVTokens) revert WithdrawFailed();

        uint256 availUnderlying = _activeUnderlyingBalance();
        actualOut = availUnderlying < assets ? availUnderlying : assets;
        if (actualOut != assets) revert WithdrawFailed();

        _transferExactToVault(actualOut);
        emit AdapterWithdrawn(assets, actualOut);
    }

    function accrueInterest() external pure override {
        // ERC-4626 vaults accrue yield lazily via previewRedeem(shares); no-op hook.
    }

    function totalUnderlying() external view override returns (uint256) {
        uint256 sBal = IERC4626Minimal(_erc4626).balanceOf(address(this));
        uint256 activeShares = sBal > quarantinedVTokens ? sBal - quarantinedVTokens : 0;
        uint256 uBal = IERC20(_asset).balanceOf(address(this));
        uint256 activeUnderlying = uBal > quarantinedUnderlyingTokens ? uBal - quarantinedUnderlyingTokens : 0;
        return IERC4626Minimal(_erc4626).previewRedeem(activeShares) + activeUnderlying;
    }

    function grossUnderlying() public view override returns (uint256) {
        uint256 sBal = IERC4626Minimal(_erc4626).balanceOf(address(this));
        return IERC4626Minimal(_erc4626).previewRedeem(sBal) + IERC20(_asset).balanceOf(address(this));
    }

    function quarantinedUnderlying() public view override returns (uint256) {
        return IERC4626Minimal(_erc4626).previewRedeem(quarantinedVTokens) + quarantinedUnderlyingTokens;
    }

    function supplyRatePerBlock() external pure override returns (uint256) {
        return 0;
    }
}
