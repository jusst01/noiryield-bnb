// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Exact interface for Venus Protocol vBNB on BSC (Testnet: 0x2E7222e51c0f6e98610A1543Aa3836E092CDe62c).
interface IVBNB {
    /// @notice Supplies native BNB to Venus Protocol and mints vBNB to msg.sender.
    /// @dev Real Venus vBNB mint() returns NO value (void).
    function mint() external payable;

    /// @notice Redeems a specified amount of underlying BNB.
    /// @return Error code (0 == success).
    function redeemUnderlying(uint256 redeemAmount) external returns (uint256);

    /// @notice Redeems a specified amount of vBNB tokens.
    /// @return Error code (0 == success).
    function redeem(uint256 redeemTokens) external returns (uint256);

    /// @notice Accrues pending block-by-block Venus interest into exchangeRateStored.
    /// @return Error code (0 == success).
    function accrueInterest() external returns (uint256);

    function balanceOf(address owner) external view returns (uint256);

    function exchangeRateStored() external view returns (uint256);

    function supplyRatePerBlock() external view returns (uint256);
}

/// @notice Yield adapter interface consumed by NoirYieldVault.
interface IVenusYieldAdapter {
    function deposit() external payable;

    function withdraw(uint256 assets) external returns (uint256 actualOut);

    function accrueInterest() external;

    function totalUnderlying() external view returns (uint256);

    function supplyRatePerBlock() external view returns (uint256);

    function vault() external view returns (address);

    function vbnb() external view returns (address);
}
