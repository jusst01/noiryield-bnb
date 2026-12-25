pragma circom 2.0.0;

include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/comparators.circom";

// Selective viewing-key disclosure circuit over BN254 Poseidon.
// Proves ownership of depositLeaf and nullifierHash under viewingKey without revealing spendSecret.
// Public signal order (5): [viewingKey, depositLeaf, nullifierHash, shares, domain]
template NoirYieldAudit() {
    var DOMAIN_VK = 7771337;

    // Public inputs
    signal input viewingKey;
    signal input depositLeaf;
    signal input nullifierHash;
    signal input shares;
    signal input domain;

    // Private inputs
    signal input spendSecret;
    signal input noteSalt;
    signal input issuanceId;

    // 0. Enforce non-zero unique issuance ID
    component isZeroIssuance = IsZero();
    isZeroIssuance.in <== issuanceId;
    isZeroIssuance.out === 0;

    // 1. Bind read-only viewingKey to spendSecret via DOMAIN_VK
    component vkHasher = Poseidon(2);
    vkHasher.inputs[0] <== spendSecret;
    vkHasher.inputs[1] <== DOMAIN_VK;
    viewingKey === vkHasher.out;

    // 2. Bind depositLeaf to viewingKey, noteSalt, issuanceId, shares, and domain
    component preHasher = Poseidon(2);
    preHasher.inputs[0] <== viewingKey;
    preHasher.inputs[1] <== noteSalt;

    component noteCommitHasher = Poseidon(2);
    noteCommitHasher.inputs[0] <== preHasher.out;
    noteCommitHasher.inputs[1] <== issuanceId;

    component leafHasher = Poseidon(3);
    leafHasher.inputs[0] <== noteCommitHasher.out;
    leafHasher.inputs[1] <== shares;
    leafHasher.inputs[2] <== domain;
    depositLeaf === leafHasher.out;

    // 3. Bind nullifierHash to spendSecret, noteSalt, and issuanceId
    component nullifierHasher = Poseidon(3);
    nullifierHasher.inputs[0] <== spendSecret;
    nullifierHasher.inputs[1] <== noteSalt;
    nullifierHasher.inputs[2] <== issuanceId;
    nullifierHash === nullifierHasher.out;
}

component main {public [viewingKey, depositLeaf, nullifierHash, shares, domain]} = NoirYieldAudit();
