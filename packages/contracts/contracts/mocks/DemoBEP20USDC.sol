// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title DemoBEP20USDC
/// @notice 18-decimal BEP-20 demo USDC for BSC Testnet Chain 97 mirroring Binance-Peg USDC (18 decimals).
///         Not for production or real value.
contract DemoBEP20USDC is ERC20 {
    uint256 public constant FAUCET_AMOUNT = 1_000 ether;

    constructor() ERC20("NoirYield Demo USDC (Chain 97)", "dUSDC") {}

    /// @notice Testnet faucet allowing judges to claim 1,000 dUSDC to test NoirYieldERC20Vault.
    function faucet() external {
        _mint(msg.sender, FAUCET_AMOUNT);
    }
}
