// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Exact interface for Venus Protocol BEP-20 vTokens (e.g. BSC Mainnet vUSDC 0xecA8...67C8, vUSDT 0xfD58...0255).
interface IVTokenERC20 {
    /// @notice Supplies underlying BEP-20/ERC-20 tokens to Venus Protocol and mints vTokens to msg.sender.
    /// @return Error code (0 == success).
    function mint(uint256 mintAmount) external returns (uint256);

    /// @notice Redeems a specified amount of underlying tokens.
    /// @return Error code (0 == success).
    function redeemUnderlying(uint256 redeemAmount) external returns (uint256);

    /// @notice Redeems a specified amount of vTokens.
    /// @return Error code (0 == success).
    function redeem(uint256 redeemTokens) external returns (uint256);

    /// @notice Accrues pending block-by-block Venus interest into exchangeRateStored.
    /// @return Error code (0 == success).
    function accrueInterest() external returns (uint256);

    function balanceOf(address owner) external view returns (uint256);

    function exchangeRateStored() external view returns (uint256);

    function supplyRatePerBlock() external view returns (uint256);

    function underlying() external view returns (address);
}

/// @notice Composable ERC-20/BEP-20 yield adapter interface consumed by NoirYieldERC20Vault.
interface IVenusERC20YieldAdapter {
    function asset() external view returns (address);

    function vToken() external view returns (address);

    function vault() external view returns (address);

    /// @notice Adapter deployer; pinned destination for vault surplus recovery.
    function initializer() external view returns (address);

    function deposit(uint256 assets) external;

    function withdraw(uint256 assets) external returns (uint256 actualOut);

    function accrueInterest() external;

    /// @notice Locks any unowned vToken / underlying balances in exact token units so future yield
    ///         on quarantined donations never leaks into active shareholder backing.
    function quarantineUnownedBalance() external returns (uint256 addedVTokens, uint256 addedUnderlying);

    /// @notice Active shareholder-owned underlying (strictly excluding quarantined units).
    function totalUnderlying() external view returns (uint256);

    /// @notice Total raw underlying held by the adapter, including quarantined units.
    function grossUnderlying() external view returns (uint256);

    /// @notice Live underlying value of quarantined vToken units plus quarantined underlying tokens.
    function quarantinedUnderlying() external view returns (uint256);

    function quarantinedVTokens() external view returns (uint256);

    function quarantinedUnderlyingTokens() external view returns (uint256);

    function supplyRatePerBlock() external view returns (uint256);
}
