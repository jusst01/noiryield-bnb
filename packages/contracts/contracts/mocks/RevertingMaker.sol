// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {NoirYieldVault} from "../NoirYieldVault.sol";

/// @title RevertingMaker
/// @notice Adversarial maker contract that reverts on direct ETH reception, proving
///         NoirYieldVault.expireAtomicLock is immune to push-refund griefing and claimRefund recovers funds.
contract RevertingMaker {
    bool public rejectEth = true;

    receive() external payable {
        if (rejectEth) {
            revert("RevertingMaker: direct ETH rejected");
        }
    }

    function setRejectEth(bool reject_) external {
        rejectEth = reject_;
    }

    function createLock(
        NoirYieldVault vault,
        bytes32 hashlock,
        uint256 preCommitment,
        bytes32 recoveryCommitment,
        uint256 minShares,
        uint64 timelock
    ) external payable returns (uint256 lockId) {
        return
            vault.createAtomicYieldLock{value: msg.value}(
                hashlock,
                preCommitment,
                recoveryCommitment,
                minShares,
                timelock
            );
    }

    function claimFromVault(NoirYieldVault vault) external {
        vault.claimRefund();
    }
}
