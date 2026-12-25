pragma circom 2.0.0;

include "circomlib/circuits/poseidon.circom";
include "circomlib/circuits/bitify.circom";
include "circomlib/circuits/comparators.circom";
include "./merkleTree.circom";

// Zcash-style UTXO partial harvest / full exit circuit over BN254 Poseidon.
// Public signal order (6): [stateRoot, nullifierHash, withdrawnShares, newCommitment, extDataHash, domain]
template NoirYieldSpend(levels) {
    var DOMAIN_VK = 7771337;
    var DOMAIN_ISSUANCE_CHANGE = 7771339;

    // Public inputs
    signal input stateRoot;
    signal input nullifierHash;
    signal input withdrawnShares;
    signal input newCommitment;
    signal input extDataHash;
    signal input domain;

    // Private inputs
    signal input spendSecret;
    signal input noteSalt;
    signal input issuanceId;
    signal input oldShares;
    signal input pathElements[levels];
    signal input pathIndices[levels];
    signal input newSpendSecret;
    signal input newNoteSalt;
    signal input changeShares;

    // 0. Enforce non-zero unique issuance ID (binds each funded note to a unique leaf + nullifier)
    component isZeroIssuance = IsZero();
    isZeroIssuance.in <== issuanceId;
    isZeroIssuance.out === 0;

    // 1. Zcash-style 2-key hierarchy for the spent note (with unique issuanceId binding)
    component vkHasher = Poseidon(2);
    vkHasher.inputs[0] <== spendSecret;
    vkHasher.inputs[1] <== DOMAIN_VK;

    component oldPreHasher = Poseidon(2);
    oldPreHasher.inputs[0] <== vkHasher.out;
    oldPreHasher.inputs[1] <== noteSalt;

    component oldNoteCommitHasher = Poseidon(2);
    oldNoteCommitHasher.inputs[0] <== oldPreHasher.out;
    oldNoteCommitHasher.inputs[1] <== issuanceId;

    component oldLeafHasher = Poseidon(3);
    oldLeafHasher.inputs[0] <== oldNoteCommitHasher.out;
    oldLeafHasher.inputs[1] <== oldShares;
    oldLeafHasher.inputs[2] <== domain;

    // 2. Depth-`levels` Poseidon Merkle inclusion proof against public stateRoot
    component merkle = MerkleTreeInclusionProof(levels);
    merkle.leaf <== oldLeafHasher.out;
    for (var i = 0; i < levels; i++) {
        merkle.pathElements[i] <== pathElements[i];
        merkle.pathIndices[i] <== pathIndices[i];
    }
    stateRoot === merkle.root;

    // 3. Unlinkable nullifier commitment bound to spendSecret + noteSalt + issuanceId
    component nullifierHasher = Poseidon(3);
    nullifierHasher.inputs[0] <== spendSecret;
    nullifierHasher.inputs[1] <== noteSalt;
    nullifierHasher.inputs[2] <== issuanceId;
    nullifierHash === nullifierHasher.out;

    // 4. 96-bit range checks block BN254 modular overflow on share conservation
    component oldSharesBits = Num2Bits(96);
    oldSharesBits.in <== oldShares;

    component withdrawnSharesBits = Num2Bits(96);
    withdrawnSharesBits.in <== withdrawnShares;

    component changeSharesBits = Num2Bits(96);
    changeSharesBits.in <== changeShares;

    // 5. Exact share conservation & strictly positive withdrawal
    oldShares === withdrawnShares + changeShares;

    component isZeroWithdrawn = IsZero();
    isZeroWithdrawn.in <== withdrawnShares;
    isZeroWithdrawn.out === 0;

    // 6. Optional change-note commitment (must equal 0 iff changeShares == 0)
    //    Change-note issuanceId is deterministically derived from spent parent nullifierHash.
    component isZeroChange = IsZero();
    isZeroChange.in <== changeShares;

    component newVkHasher = Poseidon(2);
    newVkHasher.inputs[0] <== newSpendSecret;
    newVkHasher.inputs[1] <== DOMAIN_VK;

    component newPreHasher = Poseidon(2);
    newPreHasher.inputs[0] <== newVkHasher.out;
    newPreHasher.inputs[1] <== newNoteSalt;

    component newIssuanceHasher = Poseidon(2);
    newIssuanceHasher.inputs[0] <== DOMAIN_ISSUANCE_CHANGE;
    newIssuanceHasher.inputs[1] <== nullifierHash;

    component newNoteCommitHasher = Poseidon(2);
    newNoteCommitHasher.inputs[0] <== newPreHasher.out;
    newNoteCommitHasher.inputs[1] <== newIssuanceHasher.out;

    component newLeafHasher = Poseidon(3);
    newLeafHasher.inputs[0] <== newNoteCommitHasher.out;
    newLeafHasher.inputs[1] <== changeShares;
    newLeafHasher.inputs[2] <== domain;

    newCommitment === (1 - isZeroChange.out) * newLeafHasher.out;

    // 7. Non-linear constraint binds external withdrawal metadata hash into R1CS
    signal extDataHashSq;
    extDataHashSq <== extDataHash * extDataHash;
}

component main {public [stateRoot, nullifierHash, withdrawnShares, newCommitment, extDataHash, domain]} = NoirYieldSpend(12);
