// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IVBNB, IVenusYieldAdapter} from "../interfaces/IVenusYieldAdapter.sol";

/// @title VenusVBNBAdapter
/// @notice Composable yield adapter routing native BNB into live Venus Protocol vBNB
///         with dust-safe full-drain redemption fallback and live token-unit residue quarantine.
contract VenusVBNBAdapter is IVenusYieldAdapter, ReentrancyGuard {
    address private immutable _vbnb;
    address public immutable initializer;
    address public override vault;

    // Quarantined unowned balances tracked in exact token/native units so accrued Venus
    // yield on quarantined donations never revalues into active shareholder backing (BNB-2612-011 M2).
    uint256 public override quarantinedVTokens;
    uint256 public override quarantinedNativeWei;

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
    event UnownedBalanceQuarantined(
        uint256 addedVTokens,
        uint256 addedNativeWei,
        uint256 totalQuarantinedVTokens,
        uint256 totalQuarantinedNativeWei
    );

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

    /// @notice Quarantines all currently held vBNB token units and native BNB wei so they
    ///         are permanently isolated from active shareholder accounting and redemptions.
    function quarantineUnownedBalance()
        external
        override
        onlyVault
        nonReentrant
        returns (uint256 addedVTokens, uint256 addedNativeWei)
    {
        uint256 vBal = IVBNB(_vbnb).balanceOf(address(this));
        uint256 nBal = address(this).balance;

        if (vBal > quarantinedVTokens) {
            addedVTokens = vBal - quarantinedVTokens;
            quarantinedVTokens = vBal;
        }
        if (nBal > quarantinedNativeWei) {
            addedNativeWei = nBal - quarantinedNativeWei;
            quarantinedNativeWei = nBal;
        }

        if (addedVTokens > 0 || addedNativeWei > 0) {
            emit UnownedBalanceQuarantined(
                addedVTokens,
                addedNativeWei,
                quarantinedVTokens,
                quarantinedNativeWei
            );
        }
    }

    function _activeNativeBalance() internal view returns (uint256) {
        uint256 nBal = address(this).balance;
        return nBal > quarantinedNativeWei ? nBal - quarantinedNativeWei : 0;
    }

    function _activeVTokenBalance() internal view returns (uint256) {
        uint256 vBal = IVBNB(_vbnb).balanceOf(address(this));
        return vBal > quarantinedVTokens ? vBal - quarantinedVTokens : 0;
    }

    /// @notice Withdraws up to `assets` wei from active (non-quarantined) Venus vBNB back to the vault.
    /// @dev Never touches `quarantinedVTokens` or `quarantinedNativeWei`. On near-full drains,
    ///      redeems strictly `activeVTokens` (never `vBal`). Enforces `balanceOf >= quarantinedVTokens`
    ///      after redemption so quarantined positions can never be drawn down by active shareholders.
    function withdraw(uint256 assets) external override onlyVault nonReentrant returns (uint256 actualOut) {
        if (assets == 0) return 0;

        uint256 activePreBal = _activeNativeBalance();
        if (activePreBal >= assets) {
            _sendToVault(assets);
            emit AdapterWithdrawn(assets, assets);
            return assets;
        }

        uint256 needed = assets - activePreBal;
        uint256 activeVTokens = _activeVTokenBalance();
        uint256 rate = IVBNB(_vbnb).exchangeRateStored();
        // Covers 1 minimal 8-decimal vBNB unit (rate / 1e18) plus ERC-4626 virtual-share rounding dust.
        uint256 dustMargin = (rate / 1e18) + 10_000;
        uint256 remainingUnderlying = Math.mulDiv(activeVTokens, rate, 1e18, Math.Rounding.Floor);

        bool redeemOk = false;
        bool fallbackOk = false;

        if (activeVTokens > 0 && remainingUnderlying <= needed + dustMargin) {
            // Near-full drain: burn 100% of active vBNB balance only (never quarantinedVTokens).
            try IVBNB(_vbnb).redeem(activeVTokens) returns (uint256 redeemErr) {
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

            uint256 activeMidBal = _activeNativeBalance();
            if (!redeemOk || activeMidBal < assets) {
                fallbackOk = _tryFallbackRedeemActive(redeemOk, needed, activeMidBal < assets ? assets - activeMidBal : 0, rate, dustMargin);
            }
        }

        if (!redeemOk && !fallbackOk) revert WithdrawFailed();
        // Hard isolation invariant: quarantined vBNB token balance must never decrease.
        if (IVBNB(_vbnb).balanceOf(address(this)) < quarantinedVTokens) revert WithdrawFailed();

        uint256 availNative = _activeNativeBalance();
        actualOut = availNative < assets ? availNative : assets;
        if (actualOut == 0 || actualOut + dustMargin < assets) revert WithdrawFailed();

        _sendToVault(actualOut);
        emit AdapterWithdrawn(assets, actualOut);
    }

    function _tryFallbackRedeemActive(
        bool redeemOk,
        uint256 needed,
        uint256 shortfall,
        uint256 rate,
        uint256 dustMargin
    ) internal returns (bool) {
        uint256 activeVTokensAfter = _activeVTokenBalance();
        if (activeVTokensAfter == 0) return false;
        uint256 remAfter = Math.mulDiv(activeVTokensAfter, rate, 1e18, Math.Rounding.Floor);
        bool isNearFullDrainAfter = redeemOk
            ? (remAfter <= shortfall + dustMargin)
            : (remAfter <= needed + dustMargin);
        if (!isNearFullDrainAfter) return false;
        try IVBNB(_vbnb).redeem(activeVTokensAfter) returns (uint256 redeemErr) {
            return redeemErr == 0;
        } catch {
            return false;
        }
    }

    function accrueInterest() external override {
        uint256 errCode = IVBNB(_vbnb).accrueInterest();
        if (errCode != 0) revert VenusAccrueFailed(errCode);
    }

    /// @notice Active shareholder-owned underlying computed strictly from non-quarantined units.
    function totalUnderlying() external view override returns (uint256) {
        uint256 vBal = IVBNB(_vbnb).balanceOf(address(this));
        uint256 activeVTokens = vBal > quarantinedVTokens ? vBal - quarantinedVTokens : 0;
        uint256 activeNative = address(this).balance > quarantinedNativeWei
            ? address(this).balance - quarantinedNativeWei
            : 0;
        uint256 rate = IVBNB(_vbnb).exchangeRateStored();
        return Math.mulDiv(activeVTokens, rate, 1e18, Math.Rounding.Floor) + activeNative;
    }

    /// @notice Total raw underlying held by the adapter (active + quarantined).
    function grossUnderlying() public view override returns (uint256) {
        uint256 vBal = IVBNB(_vbnb).balanceOf(address(this));
        uint256 rate = IVBNB(_vbnb).exchangeRateStored();
        return Math.mulDiv(vBal, rate, 1e18, Math.Rounding.Floor) + address(this).balance;
    }

    /// @notice Live underlying value of quarantined vBNB tokens plus quarantined native wei.
    function quarantinedUnderlying() public view override returns (uint256) {
        uint256 rate = IVBNB(_vbnb).exchangeRateStored();
        return Math.mulDiv(quarantinedVTokens, rate, 1e18, Math.Rounding.Floor) + quarantinedNativeWei;
    }

    function supplyRatePerBlock() external view override returns (uint256) {
        return IVBNB(_vbnb).supplyRatePerBlock();
    }

    function _sendToVault(uint256 amount) internal {
        (bool ok, ) = payable(vault).call{value: amount}("");
        if (!ok) revert NativeTransferFailed();
    }
}
