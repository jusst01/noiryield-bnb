// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IVTokenERC20, IVenusERC20YieldAdapter} from "../interfaces/IVenusERC20Adapter.sol";

/// @title VenusERC20Adapter
/// @notice Composable yield adapter routing standard BEP-20/ERC-20 tokens (e.g. USDC/USDT) into
///         Venus Protocol Core Pool vTokens with dust-safe full-drain redemption fallback,
///         fee-on-transfer rejection, and token-unit residue quarantine.
contract VenusERC20Adapter is IVenusERC20YieldAdapter, ReentrancyGuard {
    using SafeERC20 for IERC20;

    address private immutable _asset;
    address private immutable _vToken;
    address public immutable initializer;
    address public override vault;

    // Quarantined unowned balances tracked in exact token units so accrued Venus yield on
    // quarantined donations never revalues into active shareholder backing.
    uint256 public override quarantinedVTokens;
    uint256 public override quarantinedUnderlyingTokens;

    error ZeroAddress();
    error ZeroAmount();
    error UnderlyingMismatch();
    error Unauthorized();
    error VaultAlreadySet();
    error OnlyVault();
    error UnsupportedFeeOnTransferToken();
    error VenusMintFailed(uint256 errorCode);
    error VenusAccrueFailed(uint256 errorCode);
    error WithdrawFailed();

    event VaultSet(address indexed vault);
    event AdapterDeposited(uint256 assets);
    event AdapterWithdrawn(uint256 requested, uint256 actualOut);
    event UnownedBalanceQuarantined(
        uint256 addedVTokens,
        uint256 addedUnderlying,
        uint256 totalQuarantinedVTokens,
        uint256 totalQuarantinedUnderlyingTokens
    );

    modifier onlyVault() {
        if (msg.sender != vault) revert OnlyVault();
        _;
    }

    constructor(address asset_, address vToken_) {
        if (asset_ == address(0) || vToken_ == address(0)) revert ZeroAddress();
        if (IVTokenERC20(vToken_).underlying() != asset_) revert UnderlyingMismatch();
        _asset = asset_;
        _vToken = vToken_;
        initializer = msg.sender;
    }

    /// @notice One-time vault binding restricted to the deployer/initializer.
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

    function vToken() external view override returns (address) {
        return _vToken;
    }

    function deposit(uint256 assets) external override onlyVault nonReentrant {
        if (assets == 0) revert ZeroAmount();

        uint256 balBefore = IERC20(_asset).balanceOf(address(this));
        uint256 vaultBefore = IERC20(_asset).balanceOf(vault);
        IERC20(_asset).safeTransferFrom(vault, address(this), assets);
        uint256 balAfter = IERC20(_asset).balanceOf(address(this));
        uint256 vaultAfter = IERC20(_asset).balanceOf(vault);
        // Exact on both sides: adapter credit AND vault debit (a token charging the
        // sender an extra fee on top of nominal credit would underfund liabilities).
        if (
            balAfter < balBefore ||
            balAfter - balBefore != assets ||
            vaultAfter > vaultBefore ||
            vaultBefore - vaultAfter != assets
        ) {
            revert UnsupportedFeeOnTransferToken();
        }

        IERC20(_asset).forceApprove(_vToken, assets);
        uint256 errCode = IVTokenERC20(_vToken).mint(assets);
        IERC20(_asset).forceApprove(_vToken, 0);
        if (errCode != 0) revert VenusMintFailed(errCode);

        emit AdapterDeposited(assets);
    }

    /// @notice Quarantines all currently held vToken units and raw underlying tokens so they
    ///         are permanently isolated from active shareholder accounting and redemptions.
    function quarantineUnownedBalance()
        external
        override
        onlyVault
        nonReentrant
        returns (uint256 addedVTokens, uint256 addedUnderlying)
    {
        uint256 vBal = IVTokenERC20(_vToken).balanceOf(address(this));
        uint256 uBal = IERC20(_asset).balanceOf(address(this));

        if (vBal > quarantinedVTokens) {
            addedVTokens = vBal - quarantinedVTokens;
            quarantinedVTokens = vBal;
        }
        if (uBal > quarantinedUnderlyingTokens) {
            addedUnderlying = uBal - quarantinedUnderlyingTokens;
            quarantinedUnderlyingTokens = uBal;
        }

        if (addedVTokens > 0 || addedUnderlying > 0) {
            emit UnownedBalanceQuarantined(
                addedVTokens,
                addedUnderlying,
                quarantinedVTokens,
                quarantinedUnderlyingTokens
            );
        }
    }

    /// @notice Exact-delivery transfer to the vault (BNB-2612-014 M1): reverts unless
    ///         the vault is credited exactly `amount`, so a fee-on-transfer leg rolls
    ///         back the whole redemption instead of shorting the vault.
    function _transferExactToVault(uint256 amount) internal {
        uint256 vaultBefore = IERC20(_asset).balanceOf(vault);
        uint256 adapterBefore = IERC20(_asset).balanceOf(address(this));
        IERC20(_asset).safeTransfer(vault, amount);
        uint256 vaultAfter = IERC20(_asset).balanceOf(vault);
        uint256 adapterAfter = IERC20(_asset).balanceOf(address(this));
        // Exact on both sides: vault credit AND adapter debit, so an extra sender-side
        // fee can never consume quarantined raw underlying.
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

    function _activeVTokenBalance() internal view returns (uint256) {
        uint256 vBal = IVTokenERC20(_vToken).balanceOf(address(this));
        return vBal > quarantinedVTokens ? vBal - quarantinedVTokens : 0;
    }

    /// @notice Withdraws up to `assets` underlying units from active (non-quarantined) Venus vTokens.
    /// @dev Never touches `quarantinedVTokens` or `quarantinedUnderlyingTokens`.
    function withdraw(uint256 assets) external override onlyVault nonReentrant returns (uint256 actualOut) {
        if (assets == 0) return 0;

        uint256 activePreBal = _activeUnderlyingBalance();
        if (activePreBal >= assets) {
            _transferExactToVault(assets);
            emit AdapterWithdrawn(assets, assets);
            return assets;
        }

        uint256 needed = assets - activePreBal;
        uint256 activeVTokens = _activeVTokenBalance();
        uint256 rate = IVTokenERC20(_vToken).exchangeRateStored();
        // BNB-2612-014 L1: routing tolerance ONLY (choosing redeem-all vs
        // redeemUnderlying near full drain) = underlying value of one vToken base
        // unit plus one base unit of floor rounding. It is never payout acceptance:
        // proceeds must be exact (checked below), so no fixed padding can settle a
        // short payout against a full share burn.
        uint256 routingTolerance = (rate / 1e18) + 1;
        uint256 remainingUnderlying = Math.mulDiv(activeVTokens, rate, 1e18, Math.Rounding.Floor);

        bool redeemOk = false;
        bool fallbackOk = false;

        if (activeVTokens > 0 && remainingUnderlying <= needed + routingTolerance) {
            try IVTokenERC20(_vToken).redeem(activeVTokens) returns (uint256 redeemErr) {
                redeemOk = (redeemErr == 0);
            } catch {
                redeemOk = false;
            }
            if (!redeemOk) {
                try IVTokenERC20(_vToken).redeemUnderlying(needed) returns (uint256 errCode) {
                    fallbackOk = (errCode == 0);
                } catch {
                    fallbackOk = false;
                }
            }
        } else {
            try IVTokenERC20(_vToken).redeemUnderlying(needed) returns (uint256 errCode) {
                redeemOk = (errCode == 0);
            } catch {
                redeemOk = false;
            }

            uint256 activeMidBal = _activeUnderlyingBalance();
            if (!redeemOk || activeMidBal < assets) {
                fallbackOk = _tryFallbackRedeemActive(
                    redeemOk,
                    needed,
                    activeMidBal < assets ? assets - activeMidBal : 0,
                    rate,
                    routingTolerance
                );
            }
        }

        if (!redeemOk && !fallbackOk) revert WithdrawFailed();
        // Hard isolation invariant: quarantined vToken balance must never decrease.
        if (IVTokenERC20(_vToken).balanceOf(address(this)) < quarantinedVTokens) revert WithdrawFailed();

        uint256 availUnderlying = _activeUnderlyingBalance();
        actualOut = availUnderlying < assets ? availUnderlying : assets;
        // Exact payout acceptance (BNB-2612-014 L1): Venus redeemUnderlying pays the
        // requested amount or fails, and redeem-all pays floor(vTokens * rate / 1e18),
        // which covers `assets` whenever the vault requests at most managed backing.
        // Any shortfall reverts instead of settling a full share burn for less.
        if (actualOut != assets) revert WithdrawFailed();

        _transferExactToVault(actualOut);
        emit AdapterWithdrawn(assets, actualOut);
    }

    function _tryFallbackRedeemActive(
        bool redeemOk,
        uint256 needed,
        uint256 shortfall,
        uint256 rate,
        uint256 routingTolerance
    ) internal returns (bool) {
        uint256 activeVTokensAfter = _activeVTokenBalance();
        if (activeVTokensAfter == 0) return false;
        uint256 remAfter = Math.mulDiv(activeVTokensAfter, rate, 1e18, Math.Rounding.Floor);
        bool isNearFullDrainAfter = redeemOk
            ? (remAfter <= shortfall + routingTolerance)
            : (remAfter <= needed + routingTolerance);
        if (!isNearFullDrainAfter) return false;
        try IVTokenERC20(_vToken).redeem(activeVTokensAfter) returns (uint256 redeemErr) {
            return redeemErr == 0;
        } catch {
            return false;
        }
    }

    function accrueInterest() external override {
        uint256 errCode = IVTokenERC20(_vToken).accrueInterest();
        if (errCode != 0) revert VenusAccrueFailed(errCode);
    }

    /// @notice Active shareholder-owned underlying computed strictly from non-quarantined units.
    function totalUnderlying() external view override returns (uint256) {
        uint256 vBal = IVTokenERC20(_vToken).balanceOf(address(this));
        uint256 activeVTokens = vBal > quarantinedVTokens ? vBal - quarantinedVTokens : 0;
        uint256 uBal = IERC20(_asset).balanceOf(address(this));
        uint256 activeUnderlying = uBal > quarantinedUnderlyingTokens ? uBal - quarantinedUnderlyingTokens : 0;
        uint256 rate = IVTokenERC20(_vToken).exchangeRateStored();
        return Math.mulDiv(activeVTokens, rate, 1e18, Math.Rounding.Floor) + activeUnderlying;
    }

    /// @notice Total raw underlying held by the adapter (active + quarantined).
    function grossUnderlying() public view override returns (uint256) {
        uint256 vBal = IVTokenERC20(_vToken).balanceOf(address(this));
        uint256 rate = IVTokenERC20(_vToken).exchangeRateStored();
        return Math.mulDiv(vBal, rate, 1e18, Math.Rounding.Floor) + IERC20(_asset).balanceOf(address(this));
    }

    /// @notice Live underlying value of quarantined vTokens plus quarantined underlying tokens.
    function quarantinedUnderlying() public view override returns (uint256) {
        uint256 rate = IVTokenERC20(_vToken).exchangeRateStored();
        return Math.mulDiv(quarantinedVTokens, rate, 1e18, Math.Rounding.Floor) + quarantinedUnderlyingTokens;
    }

    function supplyRatePerBlock() external view override returns (uint256) {
        return IVTokenERC20(_vToken).supplyRatePerBlock();
    }
}
