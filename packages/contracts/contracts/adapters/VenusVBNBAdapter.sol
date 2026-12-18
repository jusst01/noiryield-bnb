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
    error OnlyVBNB();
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

    receive() external payable {
        if (msg.sender != _vbnb) revert OnlyVBNB();
    }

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
    /// @dev On near-full drains (`remainingUnderlying <= needed + dustMargin`), calls `vBNB.redeem(vBal)`
    ///      directly so 8-decimal Venus `vBNB` (~2.2e26 exchange rate) never strands 1 dust vToken (~2.2e8 wei)
    ///      that would spike `sharePriceRay()`. Enforces a bounded shortfall guard (`actualOut + dustMargin >= assets`)
    ///      so severe under-delivery reverts `WithdrawFailed()` instead of silently burning user shares.
    function withdraw(uint256 assets) external override onlyVault nonReentrant returns (uint256 actualOut) {
        if (assets == 0) return 0;

        uint256 preBal = address(this).balance;
        if (preBal >= assets) {
            _sendToVault(assets);
            emit AdapterWithdrawn(assets, assets);
            return assets;
        }

        uint256 needed = assets - preBal;
        uint256 vBal = IVBNB(_vbnb).balanceOf(address(this));
        uint256 rate = IVBNB(_vbnb).exchangeRateStored();
        // Covers 1 minimal 8-decimal vBNB unit (rate / 1e18) plus ERC-4626 virtual-share rounding dust.
        uint256 dustMargin = (rate / 1e18) + 10_000;
        uint256 remainingUnderlying = Math.mulDiv(vBal, rate, 1e18, Math.Rounding.Floor);

        bool redeemOk = false;
        bool fallbackOk = false;

        if (vBal > 0 && remainingUnderlying <= needed + dustMargin) {
            // Near-full drain: burn 100% of vBNB balance directly to avoid stranding 1 minimal vToken.
            try IVBNB(_vbnb).redeem(vBal) returns (uint256 redeemErr) {
                redeemOk = (redeemErr == 0);
            } catch {
                redeemOk = false;
            }
            if (!redeemOk) {
                try IVBNB(_vbnb).redeemUnderlying(needed) returns (uint256 errCode) {
                    fallbackOk = (errCode == 0);
                } catch {
                    fallbackOk = false;
                }
            }
        } else {
            try IVBNB(_vbnb).redeemUnderlying(needed) returns (uint256 errCode) {
                redeemOk = (errCode == 0);
            } catch {
                redeemOk = false;
            }

            uint256 midBal = address(this).balance;
            if (!redeemOk || midBal < assets) {
                uint256 vBalAfter = IVBNB(_vbnb).balanceOf(address(this));
                if (vBalAfter > 0) {
                    uint256 remAfter = Math.mulDiv(vBalAfter, rate, 1e18, Math.Rounding.Floor);
                    uint256 shortfall = midBal < assets ? assets - midBal : 0;
                    bool isNearFullDrainAfter = redeemOk
                        ? (remAfter <= shortfall + dustMargin)
                        : (remAfter <= needed + dustMargin);

                    if (isNearFullDrainAfter) {
                        try IVBNB(_vbnb).redeem(vBalAfter) returns (uint256 redeemErr) {
                            fallbackOk = (redeemErr == 0);
                        } catch {
                            fallbackOk = false;
                        }
                    }
                }
            }
        }

        if (!redeemOk && !fallbackOk) revert WithdrawFailed();

        uint256 currentBal = address(this).balance;
        actualOut = currentBal < assets ? currentBal : assets;
        if (actualOut == 0 || actualOut + dustMargin < assets) revert WithdrawFailed();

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
