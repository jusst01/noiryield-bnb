// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {IVBNB} from "../interfaces/IVenusYieldAdapter.sol";

/// @title MockVenusVBNB
/// @notice Exact-ABI local test mock for Venus Protocol vBNB (BSC Testnet 0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c).
///         Supports real ETH-backed yield accrual and configurable rounding-dust simulation.
contract MockVenusVBNB is IVBNB {
    uint256 public exchangeRate = 1e18;
    // Matches live BSC Testnet Venus vBNB supplyRatePerBlock (~5.28% APY)
    uint256 public supplyRate = 5_024_257_989;
    uint256 public totalVSupply;
    uint256 public roundingDustWei;
    bool public failRedeemUnderlyingNearFullDrain;
    bool public failMint;

    mapping(address => uint256) private _balances;

    receive() external payable {}

    /// @notice Exact real Venus vBNB mint() signature (returns no value / void).
    function mint() external payable override {
        require(!failMint, "MockVenusVBNB: mint disabled");
        require(msg.value > 0, "MockVenusVBNB: zero mint");
        uint256 vTokens = Math.mulDiv(msg.value, 1e18, exchangeRate, Math.Rounding.Floor);
        require(vTokens > 0, "MockVenusVBNB: zero vTokens");
        _balances[msg.sender] += vTokens;
        totalVSupply += vTokens;
    }

    function redeemUnderlying(uint256 redeemAmount) external override returns (uint256) {
        if (redeemAmount == 0) return 0;
        uint256 userVBal = _balances[msg.sender];
        uint256 userUnderlying = Math.mulDiv(userVBal, exchangeRate, 1e18, Math.Rounding.Floor);

        if (failRedeemUnderlyingNearFullDrain && redeemAmount + roundingDustWei + 10 >= userUnderlying) {
            return 9; // Simulates Venus TOKEN_INSUFFICIENT_BALANCE on full-drain rounding
        }

        uint256 vTokensRequired = Math.mulDiv(redeemAmount, 1e18, exchangeRate, Math.Rounding.Ceil);
        if (vTokensRequired > userVBal) {
            return 9;
        }

        _balances[msg.sender] = userVBal - vTokensRequired;
        totalVSupply -= vTokensRequired;

        uint256 payout = redeemAmount;
        if (roundingDustWei > 0 && payout > roundingDustWei) {
            payout -= roundingDustWei;
        }
        if (payout > address(this).balance) {
            payout = address(this).balance;
        }

        (bool ok, ) = payable(msg.sender).call{value: payout}("");
        require(ok, "MockVenusVBNB: transfer failed");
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
        if (payout > address(this).balance) {
            payout = address(this).balance;
        }

        _balances[msg.sender] = userVBal - redeemTokens;
        totalVSupply -= redeemTokens;

        (bool ok, ) = payable(msg.sender).call{value: payout}("");
        require(ok, "MockVenusVBNB: transfer failed");
        return 0;
    }

    function accrueInterest() external pure override returns (uint256) {
        return 0;
    }

    function balanceOf(address owner) external view override returns (uint256) {
        return _balances[owner];
    }

    /// @notice Test helper simulating direct ERC-20 vBNB transfer (e.g. pre-bootstrap griefing).
    function transfer(address to, uint256 amount) external returns (bool) {
        require(_balances[msg.sender] >= amount, "MockVenusVBNB: insufficient balance");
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

    /// @notice Test helper: injects real ETH backing and bumps exchangeRateStored to simulate Venus interest accrual.
    function simulateYield() external payable {
        require(msg.value > 0, "MockVenusVBNB: zero yield");
        require(totalVSupply > 0, "MockVenusVBNB: no supply");
        uint256 deltaRate = Math.mulDiv(msg.value, 1e18, totalVSupply, Math.Rounding.Floor);
        require(deltaRate > 0, "MockVenusVBNB: yield too small");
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

    function setSupplyRatePerBlock(uint256 rate) external {
        supplyRate = rate;
    }

    function setExchangeRate(uint256 newExchangeRate) external {
        require(totalVSupply == 0, "MockVenusVBNB: supply active");
        require(newExchangeRate > 0, "MockVenusVBNB: zero rate");
        exchangeRate = newExchangeRate;
    }
}
