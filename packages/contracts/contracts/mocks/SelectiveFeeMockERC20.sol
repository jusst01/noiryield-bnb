// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @title SelectiveFeeMockERC20
/// @notice Test-only ERC-20 that burns 1% only on transfers FROM one configured sender,
///         simulating a token whose fee applies to a single leg (e.g. adapter->vault or
///         vault->recipient) while deposits stay exact. BNB-2612-014 M1 regression.
contract SelectiveFeeMockERC20 is ERC20 {
    address public taxedSender;

    constructor() ERC20("Selective Fee Token", "SFEE") {
        _mint(msg.sender, 1_000_000 ether);
    }

    function setTaxedSender(address sender) external {
        taxedSender = sender;
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from == taxedSender && from != address(0) && to != address(0)) {
            uint256 fee = value / 100;
            super._update(from, address(0), fee);
            super._update(from, to, value - fee);
        } else {
            super._update(from, to, value);
        }
    }
}
