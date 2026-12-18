// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

interface INoirYieldSpendVerifier {
    /// @notice Verifies a BN254 Groth16 proof for NoirYieldSpend.
    /// @dev Public signals order: [stateRoot, nullifierHash, withdrawnShares, newCommitment, extDataHash, domain]
    function verifyProof(
        uint256[2] calldata _pA,
        uint256[2][2] calldata _pB,
        uint256[2] calldata _pC,
        uint256[6] calldata _pubSignals
    ) external view returns (bool);
}

interface INoirYieldAuditVerifier {
    /// @notice Verifies a BN254 Groth16 proof for NoirYieldAudit selective viewing-key disclosure.
    /// @dev Public signals order: [viewingKey, depositLeaf, nullifierHash, shares, domain]
    function verifyProof(
        uint256[2] calldata _pA,
        uint256[2][2] calldata _pB,
        uint256[2] calldata _pC,
        uint256[5] calldata _pubSignals
    ) external view returns (bool);
}
