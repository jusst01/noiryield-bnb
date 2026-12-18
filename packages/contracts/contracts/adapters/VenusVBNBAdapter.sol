// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IVBNB, IVenusYieldAdapter} from "../interfaces/IVenusYieldAdapter.sol";

/// @title VenusVBNBAdapter
/// @notice Composable yield adapter routing native BNB into live Venus Protocol vBNB
///         with dust-safe full-drain redemption fallback.
contract VenusVBNBAdapter is IVenusYieldAdapter, ReentrancyGuard {
    address private immutable _vbnb;
    address public immutable initializer;
    address public override vault;

    error ZeroAddress();
    error ZeroAmount();
    error Unauthorized();
    error VaultAlreadySet();
    error OnlyVault();
    error VenusAccrueFailed(uint256 errorCode);
    error WithdrawFailed();
    error NativeTransferFailed();

    event VaultSet(address indexed vault);
    event AdapterDeposited(uint256 assets);
    event AdapterWithdrawn(uint256 requested, uint256 actualOut);

    modifier onlyVault() {
        if (msg.sender != vault) revert OnlyVault();
        _;
    }

    constructor(address vbnb_) {
        if (vbnb_ == address(0)) revert ZeroAddress();
        _vbnb = vbnb_;
        initializer = msg.sender;
    }

    receive() external payable {}

    /// @notice One-time vault binding restricted to the deployer/initializer.
    function setVault(address vault_) external {
        if (msg.sender != initializer) revert Unauthorized();
        if (vault != address(0)) revert VaultAlreadySet();
        if (vault_ == address(0)) revert ZeroAddress();
        vault = vault_;
        emit VaultSet(vault_);
    }

    function vbnb() external view override returns (address) {
        return _vbnb;
    }

    function deposit() external payable override onlyVault nonReentrant {
        if (msg.value == 0) revert ZeroAmount();
        IVBNB(_vbnb).mint{value: msg.value}();
        emit AdapterDeposited(msg.value);
    }

    /// @notice Withdraws up to `assets` wei from Venus vBNB back to the vault.
    /// @dev Handles Venus integer-truncation dust on full vault drains by falling back to
    ///      `vBNB.redeem(vBalance)` when `redeemUnderlying` returns non-zero, reverts, or
    ///      leaves only dust vBNB, and capping transfer to actual wei received.
    function withdraw(uint256 assets) external override onlyVault nonReentrant returns (uint256 actualOut) {
        if (assets == 0) return 0;

        uint256 preBal = address(this).balance;
        if (preBal >= assets) {
            _sendToVault(assets);
            emit AdapterWithdrawn(assets, assets);
            return assets;
        }

        uint256 needed = assets - preBal;
        bool redeemOk = false;
        try IVBNB(_vbnb).redeemUnderlying(needed) returns (uint256 errCode) {
            redeemOk = (errCode == 0);
        } catch {
            redeemOk = false;
        }

        uint256 currentBal = address(this).balance;
        bool fallbackOk = false;
        if (!redeemOk || currentBal < assets) {
            uint256 vBal = IVBNB(_vbnb).balanceOf(address(this));
            if (vBal > 0) {
                uint256 rate = IVBNB(_vbnb).exchangeRateStored();
                uint256 remainingUnderlying = Math.mulDiv(vBal, rate, 1e18, Math.Rounding.Floor);
                uint256 shortfall = currentBal < assets ? assets - currentBal : 0;
                // Bound full-vBNB sweep to near-full drains (1 minimal vToken + virtual-share dust)
                // so a partial withdrawal failure can never liquidate other depositors' vBNB.
                uint256 dustMargin = (rate / 1e18) + 10_000;
                bool isNearFullDrain = redeemOk
                    ? (remainingUnderlying <= shortfall + dustMargin)
                    : (remainingUnderlying <= needed + dustMargin);

                if (isNearFullDrain) {
                    try IVBNB(_vbnb).redeem(vBal) returns (uint256 redeemErr) {
                        fallbackOk = (redeemErr == 0);
                    } catch {
                        fallbackOk = false;
                    }
                    currentBal = address(this).balance;
                }
            }
        }

        if (!redeemOk && !fallbackOk) revert WithdrawFailed();

        actualOut = currentBal < assets ? currentBal : assets;
        if (actualOut == 0) revert WithdrawFailed();

        _sendToVault(actualOut);
        emit AdapterWithdrawn(assets, actualOut);
    }

    function accrueInterest() external override {
        uint256 errCode = IVBNB(_vbnb).accrueInterest();
        if (errCode != 0) revert VenusAccrueFailed(errCode);
    }

    function totalUnderlying() external view override returns (uint256) {
        uint256 vBal = IVBNB(_vbnb).balanceOf(address(this));
        uint256 rate = IVBNB(_vbnb).exchangeRateStored();
        return Math.mulDiv(vBal, rate, 1e18, Math.Rounding.Floor) + address(this).balance;
    }

    function supplyRatePerBlock() external view override returns (uint256) {
        return IVBNB(_vbnb).supplyRatePerBlock();
    }

    function _sendToVault(uint256 amount) internal {
        (bool ok, ) = payable(vault).call{value: amount}("");
        if (!ok) revert NativeTransferFailed();
    }
}
