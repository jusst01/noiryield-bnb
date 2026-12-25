// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {PoseidonT3} from "poseidon-solidity/PoseidonT3.sol";
import {PoseidonT4} from "poseidon-solidity/PoseidonT4.sol";
import {INoirYieldSpendVerifier, INoirYieldAuditVerifier} from "./interfaces/IGroth16Verifiers.sol";
import {IVenusYieldAdapter} from "./interfaces/IVenusYieldAdapter.sol";

/// @title NoirYieldVault
/// @notice Privacy-preserving yield-bearing UTXO note pool backed by live Venus Protocol vBNB,
///         with BN254 Groth16 partial yield harvesting (atomic change-note insertion),
///         unique per-issuance note & nullifier binding, Zcash OP_SHA256 atomic lock-to-yield
///         settlement with beneficiary native recovery credential, token-unit residue isolation,
///         opt-in proof-authorized dust burn, and selective viewing-key audit verification.
contract NoirYieldVault is ReentrancyGuard {
    uint256 public constant BN254_R =
        21888242871839275222246405745257275088548364400416034343698204186575808495617;

    uint256 public constant DOMAIN_ISSUANCE_DEPOSIT = 7771338;

    uint32 public constant TREE_DEPTH = 12;
    uint32 public constant MAX_LEAVES = uint32(1) << TREE_DEPTH; // 4,096 leaves
    uint32 public constant ROOT_HISTORY_SIZE = 256;

    uint256 public constant VIRTUAL_SHARES = 1000;
    uint256 public constant VIRTUAL_ASSETS = 1;
    uint256 public constant MIN_DEPOSIT = 0.0005 ether;
    uint256 public constant MAX_RELAYER_FEE_BPS = 500; // 5.00%
    uint256 public constant MAX_SHARES_96 = (uint256(1) << 96) - 1;
    uint256 public constant RAY = 1e27;

    uint8 public constant EXIT_MODE_BNB = 0;
    uint8 public constant EXIT_MODE_ZEC = 1;
    uint8 public constant EXIT_MODE_DUST_BURN = 2;

    bytes32 private constant EIP712_DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant _EIP712_NAME_HASH = keccak256("NoirYieldVault");
    bytes32 private constant _EIP712_VERSION_HASH = keccak256("3.2");
    bytes32 public constant ATOMIC_INTENT_TYPEHASH =
        keccak256(
            "AtomicYieldIntent(address maker,address counterparty,bytes32 hashlock,uint256 preCommitment,bytes32 recoveryCommitment,uint256 minAmount,uint256 minShares,uint64 minTimelock,uint64 deadline,uint256 nonce)"
        );
    bytes32 public constant ESCROW_RECOVERY_TYPEHASH =
        keccak256("EscrowRecovery(uint256 lockId,address recipient,uint256 amount)");

    uint256 public immutable DOMAIN;
    uint256 private immutable _CACHED_CHAIN_ID;
    bytes32 private immutable _CACHED_DOMAIN_SEPARATOR;
    INoirYieldSpendVerifier public immutable spendVerifier;
    INoirYieldAuditVerifier public immutable auditVerifier;
    IVenusYieldAdapter public immutable yieldAdapter;

    enum LockStatus {
        None,
        Pending,
        Settled,
        Expired
    }

    struct AtomicYieldLock {
        address maker;
        address intentSigner;
        uint256 amount;
        uint256 minShares;
        bytes32 hashlock;
        uint256 preCommitment;
        bytes32 recoveryCommitment;
        uint64 timelock;
        LockStatus status;
    }

    /// @notice Irrevocable claim recorded when an atomic lock settles but conversion to a
    ///         shielded yield note cannot complete yet (Venus revert, full tree, or minted shares
    ///         below beneficiary-authorized `minShares`). The preimage reveal is final: the maker
    ///         can never refund a settled lock, and only the beneficiary holding `recoveryCommitment`
    ///         can claim native BNB.
    struct SettledEscrow {
        uint256 amount;
        uint256 minShares;
        uint256 preCommitment;
        bytes32 recoveryCommitment;
        bytes32 preimage;
        bool active;
    }

    struct AtomicYieldIntent {
        address maker;
        address counterparty;
        bytes32 hashlock;
        uint256 preCommitment;
        bytes32 recoveryCommitment;
        uint256 minAmount;
        uint256 minShares;
        uint64 minTimelock;
        uint64 deadline;
        uint256 nonce;
    }

    struct WithdrawExtData {
        address recipient;
        address relayer;
        uint256 relayerFeeBps;
        uint8 exitMode;
        bytes32 zecMemoHash;
    }

    // Incremental Poseidon Depth-12 Merkle tree state (with epoch rotation at 4,096 leaves)
    uint256[TREE_DEPTH] public zeros;
    uint256[TREE_DEPTH] public filledSubtrees;
    uint256[ROOT_HISTORY_SIZE] public roots;
    uint32 public currentRootIndex;
    uint32 public nextLeafIndex;
    uint32 public currentEpoch;
    mapping(uint32 => uint256) public archivedEpochFinalRoot;
    mapping(uint256 => bool) public archivedRoots;

    // Vault share accounting, monotonic issuance counter & global replay protection
    uint256 public totalShares;
    uint256 public nextNoteNonce;
    mapping(uint256 => bool) public nullifierSpent;
    mapping(uint256 => bool) public leafExists;

    // Atomic Zcash OP_SHA256 lock state & maker/intent-bound anti-squatting reservations
    uint256 public nextLockId;
    mapping(bytes32 => bool) public hashlockSettled;
    mapping(bytes32 => bool) public makerHashlockReserved;
    mapping(bytes32 => bool) public makerPreCommitmentReserved;
    mapping(bytes32 => bool) public intentDigestUsed;
    mapping(uint256 => AtomicYieldLock) public atomicLocks;
    mapping(address => uint256) public claimableRefunds;
    mapping(uint256 => SettledEscrow) public settledEscrow;

    // Custom errors
    error ZeroAddress();
    error ZeroAmount();
    error ZeroShares();
    error OnlyAdapter();
    error DepositTooSmall();
    error NoActiveShares();
    error SharesOverflow();
    error InvalidFieldElement();
    error PreCommitmentAlreadyUsed();
    error LeafAlreadyExists();
    error MerkleTreeFull();
    error UnknownMerkleRoot();
    error NullifierAlreadySpent();
    error InvalidWithdrawnShares();
    error InvalidRecipient();
    error FeeTooHigh();
    error UnauthorizedRelayer();
    error InvalidExitMode();
    error InvalidZecMemoHash();
    error InvalidProof();
    error WithdrawFailed();
    error NativeTransferFailed();
    error InvalidHashlock();
    error InvalidRecoveryCommitment();
    error InvalidRecoveryCredential();
    error InvalidRecoverySignature();
    error HashlockAlreadyUsed();
    error InvalidTimelock();
    error LockNotPending();
    error LockExpired();
    error LockNotExpired();
    error InvalidPreimage();
    error NothingToClaim();
    error ZeroDepositDelta();
    error SlippageTooHigh();
    error NoSettledEscrow();
    error OnlySelf();
    error UnauthorizedMaker();
    error CounterpartyMismatch();
    error SelfAuthorizedIntent();
    error InsufficientLockAmount();
    error InvalidMinShares();
    error IntentExpired();
    error IntentAlreadyUsed();
    error InvalidIntentSignature();

    // Events
    event MerkleTreeRotated(uint32 indexed closedEpoch, uint32 indexed newEpoch, uint256 archivedFinalRoot);
    event UnownedResidueQuarantined(
        uint256 indexed triggerNullifierHash,
        uint256 addedVTokens,
        uint256 addedNativeWei,
        uint256 totalQuarantinedVTokens,
        uint256 totalQuarantinedUnderlying
    );
    /// @notice Emitted when an atomic lock is signed by `intentSigner`.
    ///         Integrators MUST independently pin/compare `intentSigner` (and `recoveryCommitment`)
    ///         against their expected counterparty key rather than treating this event alone as global trust.
    event AtomicYieldLockSignedBy(
        uint256 indexed lockId,
        address indexed maker,
        address indexed intentSigner,
        bytes32 intentDigest
    );
    event PrivateYieldDeposit(
        uint256 indexed leaf,
        uint256 indexed preCommitment,
        uint32 indexed leafIndex,
        uint256 issuanceId,
        uint256 assets,
        uint256 shares,
        uint256 newRoot
    );

    event PrivateYieldExit(
        uint256 indexed nullifierHash,
        address indexed recipient,
        uint256 withdrawnShares,
        uint256 assetsOut,
        uint256 relayerFee,
        uint256 newCommitment,
        uint32 changeLeafIndex,
        bool hasChangeNote,
        uint8 exitMode,
        bytes32 zecMemoHash,
        uint256 newRoot
    );

    event AtomicYieldLockCreated(
        uint256 indexed lockId,
        address indexed maker,
        bytes32 indexed hashlock,
        uint256 preCommitment,
        bytes32 recoveryCommitment,
        uint256 amount,
        uint256 minShares,
        uint64 timelock
    );

    event AtomicYieldLockSettled(
        uint256 indexed lockId,
        bytes32 preimage,
        uint256 indexed leaf,
        uint32 indexed leafIndex,
        uint256 issuanceId,
        uint256 assets,
        uint256 shares
    );

    event AtomicLockSettledToEscrow(
        uint256 indexed lockId,
        bytes32 preimage,
        uint256 indexed preCommitment,
        bytes32 recoveryCommitment,
        uint256 amount
    );

    event SettledEscrowClaimedNative(
        uint256 indexed lockId,
        address indexed recipient,
        address indexed recoverySigner,
        uint256 amount
    );

    event AtomicYieldLockExpired(uint256 indexed lockId, address indexed maker, uint256 amount);
    event RefundClaimed(address indexed maker, uint256 amount);
    event YieldDonated(address indexed donor, uint256 assets, uint256 totalAssets, uint256 sharePriceRay);

    constructor(address spendVerifier_, address auditVerifier_, address yieldAdapter_) {
        if (spendVerifier_ == address(0) || auditVerifier_ == address(0) || yieldAdapter_ == address(0)) {
            revert ZeroAddress();
        }

        spendVerifier = INoirYieldSpendVerifier(spendVerifier_);
        auditVerifier = INoirYieldAuditVerifier(auditVerifier_);
        yieldAdapter = IVenusYieldAdapter(yieldAdapter_);

        DOMAIN = PoseidonT3.hash([block.chainid, uint256(uint160(address(this)))]);
        _CACHED_CHAIN_ID = block.chainid;
        _CACHED_DOMAIN_SEPARATOR = _buildDomainSeparator();

        zeros[0] = 0;
        filledSubtrees[0] = 0;
        for (uint32 i = 1; i < TREE_DEPTH; ) {
            uint256 prev = zeros[i - 1];
            uint256 z = PoseidonT3.hash([prev, prev]);
            zeros[i] = z;
            filledSubtrees[i] = z;
            unchecked {
                ++i;
            }
        }

        uint256 topZero = zeros[TREE_DEPTH - 1];
        roots[0] = PoseidonT3.hash([topZero, topZero]);
        currentRootIndex = 0;
    }

    receive() external payable {
        if (msg.sender != address(yieldAdapter)) revert OnlyAdapter();
    }

    /// @notice Deposits native BNB into the private yield pool backed by Venus vBNB.
    function depositToPrivateYield(
        uint256 preCommitment
    ) external payable nonReentrant returns (uint256 leaf, uint32 leafIndex, uint256 shares) {
        return _depositWithMinShares(preCommitment, 1);
    }

    /// @notice Deposit with a slippage guard: reverts SlippageTooHigh if minted shares < minShares.
    /// @dev Shares are minted from the measured delta of totalManagedAssets() around the Venus
    ///      deposit, so vBNB mint rounding is never charged to existing shareholders.
    function depositToPrivateYieldWithMinShares(
        uint256 preCommitment,
        uint256 minShares
    ) external payable nonReentrant returns (uint256 leaf, uint32 leafIndex, uint256 shares) {
        return _depositWithMinShares(preCommitment, minShares);
    }

    function _depositWithMinShares(
        uint256 preCommitment,
        uint256 minShares
    ) internal returns (uint256 leaf, uint32 leafIndex, uint256 shares) {
        if (msg.value < MIN_DEPOSIT) revert DepositTooSmall();
        if (preCommitment == 0 || preCommitment >= BN254_R) revert InvalidFieldElement();

        // Scope duplicate check to (msg.sender, preCommitment) so callers cannot front-run
        // unrelated deposits or locks; unique `issuanceId` guarantees distinct leaf + nullifier
        // even if two funded notes share the same preCommitment (BNB-2612-011 HIGH 1).
        bytes32 makerPreKey = keccak256(abi.encode(msg.sender, preCommitment));
        if (makerPreCommitmentReserved[makerPreKey]) revert PreCommitmentAlreadyUsed();
        makerPreCommitmentReserved[makerPreKey] = true;

        return _depositToPool(preCommitment, msg.value, minShares);
    }

    /// @notice Backward-compatible view returning whether a hashlock has been permanently settled.
    function hashlockUsed(bytes32 hashlock) external view returns (bool) {
        return hashlockSettled[hashlock];
    }

    /// @notice Fork-safe EIP-712 domain separator (BNB-2612-012 L-01).
    ///         Returns the cached separator when `block.chainid` is unchanged, otherwise recomputes it.
    function EIP712_DOMAIN_SEPARATOR() public view returns (bytes32) {
        return block.chainid == _CACHED_CHAIN_ID ? _CACHED_DOMAIN_SEPARATOR : _buildDomainSeparator();
    }

    function _buildDomainSeparator() internal view returns (bytes32) {
        return
            keccak256(
                abi.encode(EIP712_DOMAIN_TYPEHASH, _EIP712_NAME_HASH, _EIP712_VERSION_HASH, block.chainid, address(this))
            );
    }

    /// @notice Creates an OP_SHA256-compatible atomic lock scoped to `(msg.sender, hashlock)` and
    ///         `(msg.sender, preCommitment)`. Enforces `minShares` on conversion so the beneficiary
    ///         never accepts a below-floor share mint, and requires a non-zero `recoveryCommitment`
    ///         (`keccak256(abi.encode(recoverySigner))`) for native recovery (BNB-2612-011 H2 / 012 M-01).
    function createAtomicYieldLock(
        bytes32 hashlock,
        uint256 preCommitment,
        bytes32 recoveryCommitment,
        uint256 minShares,
        uint64 timelock
    ) external payable nonReentrant returns (uint256 lockId) {
        return _createAtomicLock(hashlock, preCommitment, recoveryCommitment, minShares, timelock, address(0));
    }

    /// @notice Creates an atomic lock authorized by an EIP-712 `AtomicYieldIntent` signed by an
    ///         independent counterparty (`expectedCounterparty != msg.sender`).
    /// @dev Integrators MUST verify `atomicLocks[lockId].intentSigner` (or the `AtomicYieldLockSignedBy`
    ///      event) matches their pinned counterparty address.
    function createAuthorizedAtomicYieldLock(
        AtomicYieldIntent calldata intent,
        uint64 timelock,
        address expectedCounterparty,
        bytes calldata signature
    ) external payable nonReentrant returns (uint256 lockId) {
        if (expectedCounterparty == address(0) || intent.counterparty == address(0)) revert ZeroAddress();
        if (intent.counterparty != expectedCounterparty) revert CounterpartyMismatch();
        if (intent.counterparty == msg.sender) revert SelfAuthorizedIntent();
        if (msg.sender != intent.maker) revert UnauthorizedMaker();
        if (block.timestamp > intent.deadline) revert IntentExpired();
        if (msg.value < intent.minAmount) revert InsufficientLockAmount();
        if (timelock < intent.minTimelock) revert InvalidTimelock();

        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", EIP712_DOMAIN_SEPARATOR(), _hashAtomicIntent(intent)));
        if (intentDigestUsed[digest]) revert IntentAlreadyUsed();
        if (ECDSA.recover(digest, signature) != expectedCounterparty) revert InvalidIntentSignature();
        intentDigestUsed[digest] = true;

        lockId = _createAtomicLock(
            intent.hashlock,
            intent.preCommitment,
            intent.recoveryCommitment,
            intent.minShares,
            timelock,
            expectedCounterparty
        );
        emit AtomicYieldLockSignedBy(lockId, msg.sender, expectedCounterparty, digest);
    }

    function _hashAtomicIntent(AtomicYieldIntent calldata intent) internal pure returns (bytes32) {
        return
            keccak256(
                bytes.concat(
                    abi.encode(
                        ATOMIC_INTENT_TYPEHASH,
                        intent.maker,
                        intent.counterparty,
                        intent.hashlock,
                        intent.preCommitment,
                        intent.recoveryCommitment
                    ),
                    abi.encode(
                        intent.minAmount,
                        intent.minShares,
                        intent.minTimelock,
                        intent.deadline,
                        intent.nonce
                    )
                )
            );
    }

    function _createAtomicLock(
        bytes32 hashlock,
        uint256 preCommitment,
        bytes32 recoveryCommitment,
        uint256 minShares,
        uint64 timelock,
        address intentSigner
    ) internal returns (uint256 lockId) {
        if (msg.value < MIN_DEPOSIT) revert DepositTooSmall();
        if (hashlock == bytes32(0)) revert InvalidHashlock();
        if (hashlockSettled[hashlock]) revert HashlockAlreadyUsed();
        if (preCommitment == 0 || preCommitment >= BN254_R) revert InvalidFieldElement();
        if (recoveryCommitment == bytes32(0)) revert InvalidRecoveryCommitment();
        if (minShares == 0 || minShares > MAX_SHARES_96) revert InvalidMinShares();
        if (timelock <= block.timestamp) revert InvalidTimelock();

        bytes32 makerHashKey = keccak256(abi.encode(msg.sender, hashlock));
        bytes32 makerPreKey = keccak256(abi.encode(msg.sender, preCommitment));
        if (makerHashlockReserved[makerHashKey]) revert HashlockAlreadyUsed();
        if (makerPreCommitmentReserved[makerPreKey]) revert PreCommitmentAlreadyUsed();

        makerHashlockReserved[makerHashKey] = true;
        makerPreCommitmentReserved[makerPreKey] = true;

        lockId = nextLockId;
        unchecked {
            ++nextLockId;
        }

        atomicLocks[lockId] = AtomicYieldLock({
            maker: msg.sender,
            intentSigner: intentSigner,
            amount: msg.value,
            minShares: minShares,
            hashlock: hashlock,
            preCommitment: preCommitment,
            recoveryCommitment: recoveryCommitment,
            timelock: timelock,
            status: LockStatus.Pending
        });

        emit AtomicYieldLockCreated(
            lockId,
            msg.sender,
            hashlock,
            preCommitment,
            recoveryCommitment,
            msg.value,
            minShares,
            timelock
        );
    }

    /// @notice Settles a pending atomic lock via EVM SHA-256 (0x02), inserting a uniquely issued
    ///         private yield leaf into Venus. Maker never learns the Groth16 withdrawal recipient.
    function settleAtomicLockToYield(
        uint256 lockId,
        bytes32 preimage
    ) external nonReentrant returns (uint256 leaf, uint32 leafIndex, uint256 shares) {
        AtomicYieldLock storage lock = atomicLocks[lockId];
        if (lock.status != LockStatus.Pending) revert LockNotPending();
        if (block.timestamp >= lock.timelock) revert LockExpired();
        if (sha256(abi.encodePacked(preimage)) != lock.hashlock) revert InvalidPreimage();

        // Irrevocable from this point: preimage disclosure can never be undone by a
        // downstream Venus revert, full Merkle tree, or below-floor minShares (BNB-2612-006/012).
        lock.status = LockStatus.Settled;
        hashlockSettled[lock.hashlock] = true;
        settledEscrow[lockId] = SettledEscrow({
            amount: lock.amount,
            minShares: lock.minShares,
            preCommitment: lock.preCommitment,
            recoveryCommitment: lock.recoveryCommitment,
            preimage: preimage,
            active: true
        });

        try this.convertSettledLock(lockId) returns (uint256 l, uint32 i, uint256 sh) {
            (leaf, leafIndex, shares) = (l, i, sh);
        } catch {
            // Conversion deferred; beneficiary can either retry conversion once Venus recovers
            // or exit directly in native BNB using the bound recoveryCommitment credential.
            emit AtomicLockSettledToEscrow(
                lockId,
                preimage,
                lock.preCommitment,
                lock.recoveryCommitment,
                lock.amount
            );
            return (0, 0, 0);
        }
    }

    /// @notice Converts a settled escrow claim into a shielded yield note. Self-call only,
    ///         so settleAtomicLockToYield can isolate conversion failures with try/catch.
    function convertSettledLock(
        uint256 lockId
    ) external returns (uint256 leaf, uint32 leafIndex, uint256 shares) {
        if (msg.sender != address(this)) revert OnlySelf();
        return _convertSettledLock(lockId);
    }

    /// @notice Permissionlessly finishes converting a settled-but-escrowed lock into a
    ///         shielded yield note once Venus / tree capacity allows. Reverts (leaving the
    ///         escrow claim intact) if conversion still cannot complete.
    function retryConvertSettledLock(
        uint256 lockId
    ) external nonReentrant returns (uint256 leaf, uint32 leafIndex, uint256 shares) {
        return _convertSettledLock(lockId);
    }

    /// @notice Beneficiary recovery path for a settled-but-unconverted escrow when Venus minting
    ///         is unavailable. Authorized strictly by an EIP-712 signature from the secret
    ///         `recoverySigner` matching `escrow.recoveryCommitment`; the public `preimage`
    ///         NEVER authorizes payout (BNB-2612-011 HIGH 2).
    function claimSettledEscrowNative(
        uint256 lockId,
        address recipient,
        address recoverySigner,
        bytes calldata signature
    ) external nonReentrant {
        SettledEscrow storage escrow = settledEscrow[lockId];
        if (!escrow.active) revert NoSettledEscrow();
        if (recipient == address(0)) revert InvalidRecipient();
        if (recoverySigner == address(0)) revert ZeroAddress();
        if (keccak256(abi.encode(recoverySigner)) != escrow.recoveryCommitment) {
            revert InvalidRecoveryCredential();
        }

        bytes32 structHash = keccak256(
            abi.encode(ESCROW_RECOVERY_TYPEHASH, lockId, recipient, escrow.amount)
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", EIP712_DOMAIN_SEPARATOR(), structHash));
        if (ECDSA.recover(digest, signature) != recoverySigner) revert InvalidRecoverySignature();

        uint256 amount = escrow.amount;
        delete settledEscrow[lockId];

        (bool ok, ) = payable(recipient).call{value: amount}("");
        if (!ok) revert NativeTransferFailed();

        emit SettledEscrowClaimedNative(lockId, recipient, recoverySigner, amount);
    }

    function _convertSettledLock(
        uint256 lockId
    ) internal returns (uint256 leaf, uint32 leafIndex, uint256 shares) {
        SettledEscrow storage escrow = settledEscrow[lockId];
        if (!escrow.active) revert NoSettledEscrow();

        uint256 amount = escrow.amount;
        uint256 minShares = escrow.minShares;
        uint256 preCommitment = escrow.preCommitment;
        bytes32 preimage = escrow.preimage;
        delete settledEscrow[lockId];

        uint256 issuanceId;
        (leaf, leafIndex, shares, issuanceId) = _depositToPoolInternal(preCommitment, amount, minShares);
        emit AtomicYieldLockSettled(lockId, preimage, leaf, leafIndex, issuanceId, amount, shares);
    }

    /// @notice Expires a past-timelock atomic lock and credits the maker via pull-over-push refund storage.
    function expireAtomicLock(uint256 lockId) external nonReentrant {
        AtomicYieldLock storage lock = atomicLocks[lockId];
        if (lock.status != LockStatus.Pending) revert LockNotPending();
        if (block.timestamp < lock.timelock) revert LockNotExpired();

        lock.status = LockStatus.Expired;
        claimableRefunds[lock.maker] += lock.amount;

        emit AtomicYieldLockExpired(lockId, lock.maker, lock.amount);
    }

    /// @notice Pulls any accumulated expired-lock refund to msg.sender.
    function claimRefund() external nonReentrant {
        uint256 amount = claimableRefunds[msg.sender];
        if (amount == 0) revert NothingToClaim();

        claimableRefunds[msg.sender] = 0;

        (bool ok, ) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert NativeTransferFailed();

        emit RefundClaimed(msg.sender, amount);
    }

    /// @notice Privately harvests partial yield (atomically inserting a change-note) or exits fully via Groth16.
    ///         Opt-in `ext.exitMode == EXIT_MODE_DUST_BURN (2)` allows proof-authorized zero-payout burn of
    ///         dust shares that round to 0 assets so `totalShares` can cleanly reset to 0 (BNB-2612-011 LOW).
    function privateWithdrawOrHarvest(
        uint256[2] calldata a,
        uint256[2][2] calldata b,
        uint256[2] calldata c,
        uint256 root,
        uint256 nullifierHash,
        uint256 withdrawnShares,
        uint256 newCommitment,
        WithdrawExtData calldata ext
    ) external nonReentrant {
        _validateWithdrawParams(root, nullifierHash, withdrawnShares, newCommitment, ext);
        _verifySpendProof(a, b, c, root, nullifierHash, withdrawnShares, newCommitment, ext);

        yieldAdapter.accrueInterest();
        uint256 assetsOwed = _computeRedeemAssets(withdrawnShares);
        if (assetsOwed == 0 && ext.exitMode != EXIT_MODE_DUST_BURN) revert ZeroAmount();

        // Checks-Effects-Interactions: commit nullifier, share burn, and change-note BEFORE external transfers.
        nullifierSpent[nullifierHash] = true;
        totalShares -= withdrawnShares;

        bool hasChangeNote = newCommitment != 0;
        uint32 changeLeafIndex = 0;
        if (hasChangeNote) {
            leafExists[newCommitment] = true;
            changeLeafIndex = _insertLeaf(newCommitment);
        }

        (uint256 actualOut, uint256 relayerFee) = _executePayout(assetsOwed, ext);

        if (totalShares == 0) {
            _quarantineUnownedResidue(nullifierHash);
        }

        emit PrivateYieldExit(
            nullifierHash,
            ext.recipient,
            withdrawnShares,
            actualOut,
            relayerFee,
            newCommitment,
            changeLeafIndex,
            hasChangeNote,
            ext.exitMode,
            ext.zecMemoHash,
            getLastRoot()
        );
    }

    /// @notice Permissionlessly donates native BNB directly into Venus vBNB without minting shares (yield epoch boost).
    function donateYield() external payable nonReentrant {
        if (msg.value == 0) revert ZeroAmount();
        if (totalShares == 0) revert NoActiveShares();

        yieldAdapter.accrueInterest();
        yieldAdapter.deposit{value: msg.value}();

        emit YieldDonated(msg.sender, msg.value, totalManagedAssets(), sharePriceRay());
    }

    /// @notice Convenience on-chain verifier for NoirYieldAudit selective viewing-key disclosure proofs.
    /// @dev Enforces that `depositLeaf` actually exists in this vault before verifying the Groth16 proof.
    ///      Auditors verifying exit/harvest status should also check `nullifierSpent[nullifierHash]`.
    function verifyAuditDisclosure(
        uint256[2] calldata a,
        uint256[2][2] calldata b,
        uint256[2] calldata c,
        uint256 viewingKey,
        uint256 depositLeaf,
        uint256 nullifierHash,
        uint256 shares
    ) external view returns (bool) {
        if (!leafExists[depositLeaf]) return false;
        uint256[5] memory pubSignals = [viewingKey, depositLeaf, nullifierHash, shares, DOMAIN];
        return auditVerifier.verifyProof(a, b, c, pubSignals);
    }

    /// @notice Computes the exact BN254-reduced external metadata hash bound inside NoirYieldSpend.
    function computeExtDataHash(WithdrawExtData calldata ext) public pure returns (uint256) {
        return
            uint256(
                keccak256(abi.encode(ext.recipient, ext.relayer, ext.relayerFeeBps, ext.exitMode, ext.zecMemoHash))
            ) % BN254_R;
    }

    /// @notice Live underlying value of quarantined vBNB token units plus quarantined native wei.
    function protocolResidue() public view returns (uint256) {
        return yieldAdapter.quarantinedUnderlying();
    }

    /// @notice Exact count of quarantined vBNB token units excluded from active accounting.
    function protocolResidueVTokens() external view returns (uint256) {
        return yieldAdapter.quarantinedVTokens();
    }

    /// @notice Total raw underlying held by the Venus adapter, including quarantined units.
    function totalVaultBacking() public view returns (uint256) {
        return yieldAdapter.grossUnderlying();
    }

    /// @notice Active shareholder-owned assets (computed strictly from non-quarantined adapter units).
    function totalManagedAssets() public view returns (uint256) {
        return yieldAdapter.totalUnderlying();
    }

    /// @notice Vault index price scaled by RAY (1e27), resetting to 1e27 (1.0x) whenever `totalShares == 0`.
    function sharePriceRay() public view returns (uint256) {
        uint256 activeAssets = totalShares == 0 ? 0 : totalManagedAssets();
        return Math.mulDiv(activeAssets + VIRTUAL_ASSETS, RAY * VIRTUAL_SHARES, totalShares + VIRTUAL_SHARES);
    }

    function previewDeposit(uint256 assets) public view returns (uint256) {
        uint256 activeAssets = totalShares == 0 ? 0 : totalManagedAssets();
        return Math.mulDiv(assets, totalShares + VIRTUAL_SHARES, activeAssets + VIRTUAL_ASSETS, Math.Rounding.Floor);
    }

    function previewRedeem(uint256 shares) public view returns (uint256) {
        uint256 managed = totalManagedAssets();
        uint256 raw = Math.mulDiv(shares, managed + VIRTUAL_ASSETS, totalShares + VIRTUAL_SHARES, Math.Rounding.Floor);
        return raw > managed ? managed : raw;
    }

    function venusSupplyRatePerBlock() external view returns (uint256) {
        return yieldAdapter.supplyRatePerBlock();
    }

    function isKnownRoot(uint256 root) public view returns (bool) {
        if (root == 0) return false;
        if (archivedRoots[root]) return true;
        uint32 i = currentRootIndex;
        do {
            if (roots[i] == root) return true;
            if (i == 0) {
                i = ROOT_HISTORY_SIZE - 1;
            } else {
                unchecked {
                    --i;
                }
            }
        } while (i != currentRootIndex);
        return false;
    }

    function getLastRoot() public view returns (uint256) {
        return roots[currentRootIndex];
    }

    /// @notice Quarantines any unowned residual vBNB tokens / native wei in exact unit terms
    ///         so future yield on quarantined balances never leaks into active shareholder backing.
    function _quarantineUnownedResidue(uint256 triggerNullifierHash) internal {
        (uint256 addedVTokens, uint256 addedNativeWei) = yieldAdapter.quarantineUnownedBalance();
        if (addedVTokens > 0 || addedNativeWei > 0) {
            emit UnownedResidueQuarantined(
                triggerNullifierHash,
                addedVTokens,
                addedNativeWei,
                yieldAdapter.quarantinedVTokens(),
                yieldAdapter.quarantinedUnderlying()
            );
        }
    }

    function _depositToPool(
        uint256 preCommitment,
        uint256 assets,
        uint256 minShares
    ) internal returns (uint256 leaf, uint32 leafIndex, uint256 shares) {
        (leaf, leafIndex, shares, ) = _depositToPoolInternal(preCommitment, assets, minShares);
    }

    function _depositToPoolInternal(
        uint256 preCommitment,
        uint256 assets,
        uint256 minShares
    ) internal returns (uint256 leaf, uint32 leafIndex, uint256 shares, uint256 issuanceId) {
        yieldAdapter.accrueInterest();
        if (totalShares == 0) {
            _quarantineUnownedResidue(0);
        }

        // Delta-value accounting (BNB-2612-006 LOW): mint shares from the value the
        // active Venus position actually gained, so vBNB mint rounding dust is borne
        // by the depositor instead of existing shareholders.
        uint256 assetsBefore = totalManagedAssets();
        yieldAdapter.deposit{value: assets}();
        uint256 assetsAfter = totalManagedAssets();
        uint256 deltaAssets = assetsAfter > assetsBefore ? assetsAfter - assetsBefore : 0;
        if (deltaAssets == 0) revert ZeroDepositDelta();

        shares = Math.mulDiv(
            deltaAssets,
            totalShares + VIRTUAL_SHARES,
            assetsBefore + VIRTUAL_ASSETS,
            Math.Rounding.Floor
        );
        if (shares == 0) revert ZeroShares();
        if (shares < minShares) revert SlippageTooHigh();
        if (shares > MAX_SHARES_96 || totalShares + shares > MAX_SHARES_96) revert SharesOverflow();

        // Unique issuance ID bound into BOTH leaf and nullifierHash (BNB-2612-011 HIGH 1).
        uint256 noteNonce = ++nextNoteNonce;
        issuanceId = PoseidonT3.hash([DOMAIN_ISSUANCE_DEPOSIT, noteNonce]);
        uint256 noteCommit = PoseidonT3.hash([preCommitment, issuanceId]);
        leaf = PoseidonT4.hash([noteCommit, shares, DOMAIN]);
        if (leafExists[leaf]) revert LeafAlreadyExists();

        leafExists[leaf] = true;
        totalShares += shares;
        leafIndex = _insertLeaf(leaf);

        emit PrivateYieldDeposit(leaf, preCommitment, leafIndex, issuanceId, assets, shares, getLastRoot());
    }

    function _validateWithdrawParams(
        uint256 root,
        uint256 nullifierHash,
        uint256 withdrawnShares,
        uint256 newCommitment,
        WithdrawExtData calldata ext
    ) internal view {
        if (!isKnownRoot(root)) revert UnknownMerkleRoot();
        if (nullifierHash == 0 || nullifierHash >= BN254_R) revert InvalidFieldElement();
        if (nullifierSpent[nullifierHash]) revert NullifierAlreadySpent();
        if (withdrawnShares == 0 || withdrawnShares > MAX_SHARES_96 || withdrawnShares > totalShares) {
            revert InvalidWithdrawnShares();
        }
        if (ext.recipient == address(0)) revert InvalidRecipient();
        if (ext.relayerFeeBps > MAX_RELAYER_FEE_BPS) revert FeeTooHigh();
        if (
            (ext.relayer != address(0) && msg.sender != ext.relayer) ||
            (ext.relayerFeeBps > 0 && ext.relayer == address(0))
        ) {
            revert UnauthorizedRelayer();
        }
        if (ext.exitMode > EXIT_MODE_DUST_BURN) revert InvalidExitMode();
        if (ext.exitMode == EXIT_MODE_ZEC && ext.zecMemoHash == bytes32(0)) revert InvalidZecMemoHash();
        if (newCommitment != 0) {
            if (newCommitment >= BN254_R) revert InvalidFieldElement();
            if (leafExists[newCommitment]) revert LeafAlreadyExists();
        }
    }

    function _verifySpendProof(
        uint256[2] calldata a,
        uint256[2][2] calldata b,
        uint256[2] calldata c,
        uint256 root,
        uint256 nullifierHash,
        uint256 withdrawnShares,
        uint256 newCommitment,
        WithdrawExtData calldata ext
    ) internal view {
        uint256 extDataHash = computeExtDataHash(ext);
        uint256[6] memory pubSignals = [root, nullifierHash, withdrawnShares, newCommitment, extDataHash, DOMAIN];
        if (!spendVerifier.verifyProof(a, b, c, pubSignals)) revert InvalidProof();
    }

    function _computeRedeemAssets(uint256 withdrawnShares) internal view returns (uint256) {
        uint256 managed = totalManagedAssets();
        uint256 assetsOwed = Math.mulDiv(
            withdrawnShares,
            managed + VIRTUAL_ASSETS,
            totalShares + VIRTUAL_SHARES,
            Math.Rounding.Floor
        );
        return assetsOwed > managed ? managed : assetsOwed;
    }

    function _executePayout(
        uint256 assetsOwed,
        WithdrawExtData calldata ext
    ) internal returns (uint256 actualOut, uint256 relayerFee) {
        if (assetsOwed > 0) {
            actualOut = yieldAdapter.withdraw(assetsOwed);
            if (actualOut == 0) revert WithdrawFailed();
        }

        relayerFee = (actualOut * ext.relayerFeeBps) / 10_000;
        uint256 recipientAmount = actualOut - relayerFee;

        if (relayerFee > 0) {
            (bool feeOk, ) = payable(ext.relayer).call{value: relayerFee}("");
            if (!feeOk) revert NativeTransferFailed();
        }
        if (recipientAmount > 0) {
            (bool recOk, ) = payable(ext.recipient).call{value: recipientAmount}("");
            if (!recOk) revert NativeTransferFailed();
        }
    }

    function _rotateEpoch() internal {
        uint256 closingRoot = roots[currentRootIndex];
        uint32 closedEpoch = currentEpoch;
        archivedEpochFinalRoot[closedEpoch] = closingRoot;
        archivedRoots[closingRoot] = true;
        currentEpoch = closedEpoch + 1;
        nextLeafIndex = 0;

        for (uint32 i = 0; i < TREE_DEPTH; ) {
            filledSubtrees[i] = zeros[i];
            unchecked {
                ++i;
            }
        }

        emit MerkleTreeRotated(closedEpoch, closedEpoch + 1, closingRoot);
    }

    function _insertLeaf(uint256 leaf) internal returns (uint32 index) {
        uint32 currentIndex = nextLeafIndex;
        if (currentIndex >= MAX_LEAVES) {
            if (currentEpoch == type(uint32).max) revert MerkleTreeFull();
            _rotateEpoch();
            currentIndex = 0;
        }
        nextLeafIndex = currentIndex + 1;

        uint256 currentLevelHash = leaf;
        uint256 left;
        uint256 right;
        uint32 idx = currentIndex;

        for (uint32 i = 0; i < TREE_DEPTH; ) {
            if (idx % 2 == 0) {
                left = currentLevelHash;
                right = zeros[i];
                filledSubtrees[i] = currentLevelHash;
            } else {
                left = filledSubtrees[i];
                right = currentLevelHash;
            }
            currentLevelHash = PoseidonT3.hash([left, right]);
            idx >>= 1;
            unchecked {
                ++i;
            }
        }

        uint32 newRootIndex = (currentRootIndex + 1) % ROOT_HISTORY_SIZE;
        currentRootIndex = newRootIndex;
        roots[newRootIndex] = currentLevelHash;

        return currentIndex;
    }
}
