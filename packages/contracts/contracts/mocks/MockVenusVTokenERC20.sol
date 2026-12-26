// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IVTokenERC20} from "../interfaces/IVenusERC20Adapter.sol";

/// @title MockVenusVTokenERC20
/// @notice Exact-ABI Venus Core Pool BEP-20 vToken (e.g. vUSDC / vUSDT) for unit tests and
///         Chain 97 testnet demos (where live Venus testnet vUSDC/vUSDT supplyRatePerBlock == 0).
contract MockVenusVTokenERC20 is IVTokenERC20 {
    using SafeERC20 for IERC20;

    address private immutable _underlying;
    uint256 public exchangeRate = 269_447_959_137_857_931_602_381_979; // Live Mainnet vUSDC rate snapshot (2.694e26)
    // Corresponds to ~3.77% APY at 28,800 blocks/day (~3s) / calibrated display rate
    uint256 public supplyRate = 3_528_000_000;
    uint256 public totalVSupply;
    uint256 public roundingDustWei;
    bool public failMint;
    bool public failRedeemUnderlyingNearFullDrain;

    mapping(address => uint256) private _balances;

    constructor(address underlying_) {
        require(underlying_ != address(0), "MockVenusVToken: zero underlying");
        _underlying = underlying_;
    }

    function underlying() external view override returns (address) {
        return _underlying;
    }

    function decimals() external pure returns (uint8) {
        return 8;
    }

    function mint(uint256 mintAmount) external override returns (uint256) {
        if (failMint) return 9;
        if (mintAmount == 0) return 0;

        IERC20(_underlying).safeTransferFrom(msg.sender, address(this), mintAmount);
        uint256 vTokens = Math.mulDiv(mintAmount, 1e18, exchangeRate, Math.Rounding.Floor);
        if (vTokens == 0) return 9;

        _balances[msg.sender] += vTokens;
        totalVSupply += vTokens;
        return 0;
    }

    function redeemUnderlying(uint256 redeemAmount) external override returns (uint256) {
        if (redeemAmount == 0) return 0;
        uint256 userVBal = _balances[msg.sender];
        uint256 userUnderlying = Math.mulDiv(userVBal, exchangeRate, 1e18, Math.Rounding.Floor);

        if (failRedeemUnderlyingNearFullDrain && redeemAmount + roundingDustWei + 10 >= userUnderlying) {
            return 9;
        }

        uint256 vTokensRequired = Math.mulDiv(redeemAmount, 1e18, exchangeRate, Math.Rounding.Ceil);
        if (vTokensRequired > userVBal) return 9;

        _balances[msg.sender] = userVBal - vTokensRequired;
        totalVSupply -= vTokensRequired;

        uint256 payout = redeemAmount;
        if (roundingDustWei > 0 && payout > roundingDustWei) {
            payout -= roundingDustWei;
        }
        uint256 bal = IERC20(_underlying).balanceOf(address(this));
        if (payout > bal) payout = bal;

        IERC20(_underlying).safeTransfer(msg.sender, payout);
        return 0;
    }

    function redeem(uint256 redeemTokens) external override returns (uint256) {
        if (redeemTokens == 0) return 0;
        uint256 userVBal = _balances[msg.sender];
        if (redeemTokens > userVBal) return 9;

        uint256 payout = Math.mulDiv(redeemTokens, exchangeRate, 1e18, Math.Rounding.Floor);
        if (roundingDustWei > 0 && payout > roundingDustWei) {
            payout -= roundingDustWei;
        }
        uint256 bal = IERC20(_underlying).balanceOf(address(this));
        if (payout > bal) payout = bal;

        _balances[msg.sender] = userVBal - redeemTokens;
        totalVSupply -= redeemTokens;

        IERC20(_underlying).safeTransfer(msg.sender, payout);
        return 0;
    }

    function accrueInterest() external pure override returns (uint256) {
        return 0;
    }

    function balanceOf(address owner) external view override returns (uint256) {
        return _balances[owner];
    }

    /// @notice Test helper simulating direct vToken transfer (e.g. pre-bootstrap griefing).
    function transfer(address to, uint256 amount) external returns (bool) {
        require(_balances[msg.sender] >= amount, "MockVenusVToken: insufficient");
        _balances[msg.sender] -= amount;
        _balances[to] += amount;
        return true;
    }

    function exchangeRateStored() external view override returns (uint256) {
        return exchangeRate;
    }

    function supplyRatePerBlock() external view override returns (uint256) {
        return supplyRate;
    }

    /// @notice Injects real underlying tokens and increases exchangeRateStored to simulate yield accrual.
    function simulateYield(uint256 yieldAmount) external {
        require(yieldAmount > 0, "MockVenusVToken: zero yield");
        require(totalVSupply > 0, "MockVenusVToken: no supply");
        IERC20(_underlying).safeTransferFrom(msg.sender, address(this), yieldAmount);
        uint256 deltaRate = Math.mulDiv(yieldAmount, 1e18, totalVSupply, Math.Rounding.Floor);
        require(deltaRate > 0, "MockVenusVToken: yield too small");
        exchangeRate += deltaRate;
    }

    function setRoundingDustWei(uint256 dustWei) external {
        roundingDustWei = dustWei;
    }

    function setFailRedeemUnderlyingNearFullDrain(bool shouldFail) external {
        failRedeemUnderlyingNearFullDrain = shouldFail;
    }

    function setFailMint(bool shouldFail) external {
        failMint = shouldFail;
    }

    function setExchangeRate(uint256 newRate) external {
        require(totalVSupply == 0, "MockVenusVToken: supply active");
        require(newRate > 0, "MockVenusVToken: zero rate");
        exchangeRate = newRate;
    }
}
