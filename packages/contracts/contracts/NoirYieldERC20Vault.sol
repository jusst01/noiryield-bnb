// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {PoseidonT3} from "poseidon-solidity/PoseidonT3.sol";
import {PoseidonT4} from "poseidon-solidity/PoseidonT4.sol";
import {INoirYieldSpendVerifier, INoirYieldAuditVerifier} from "./interfaces/IGroth16Verifiers.sol";
import {IVenusERC20YieldAdapter} from "./interfaces/IVenusERC20Adapter.sol";

/// @title NoirYieldERC20Vault
/// @notice Privacy-preserving yield-bearing UTXO note pool for standard BEP-20/ERC-20 assets
///         (e.g. BSC Mainnet USDC / USDT routed into Venus Protocol vUSDC / vUSDT).
///         Reuses the exact same BN254 Groth16 circuits & Poseidon libraries as NoirYieldVault V3.2
///         and enforces all 7 Astra V3.2 security controls from Day 1 (unique issuanceId,
///         beneficiary recovery credential, counterparty pinning, minShares enforcement,
///         fork-safe EIP-712 domain separator, token-unit residue quarantine, opt-in dust burn,
///         plus fee-on-transfer token rejection).
contract NoirYieldERC20Vault is ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant BN254_R =
        21888242871839275222246405745257275088548364400416034343698204186575808495617;

    uint256 public constant DOMAIN_ISSUANCE_DEPOSIT = 7771338;

    uint32 public constant TREE_DEPTH = 12;
    uint32 public constant MAX_LEAVES = uint32(1) << TREE_DEPTH; // 4,096 leaves
    uint32 public constant ROOT_HISTORY_SIZE = 256;

    uint256 public constant VIRTUAL_SHARES = 1000;
    uint256 public constant VIRTUAL_ASSETS = 1;
    uint256 public constant MAX_RELAYER_FEE_BPS = 500; // 5.00%
    uint256 public constant MAX_SHARES_96 = (uint256(1) << 96) - 1;
    uint256 public constant RAY = 1e27;

    uint8 public constant EXIT_MODE_TOKEN = 0;
    uint8 public constant EXIT_MODE_ZEC = 1;
    uint8 public constant EXIT_MODE_DUST_BURN = 2;

    bytes32 private constant EIP712_DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant _EIP712_NAME_HASH = keccak256("NoirYieldERC20Vault");
    bytes32 private constant _EIP712_VERSION_HASH = keccak256("3.2");
    bytes32 public constant ATOMIC_INTENT_TYPEHASH =
        keccak256(
            "AtomicYieldIntent(address maker,address counterparty,bytes32 hashlock,uint256 preCommitment,bytes32 recoveryCommitment,uint256 minAmount,uint256 minShares,uint64 minTimelock,uint64 deadline,uint256 nonce)"
        );
    bytes32 public constant ESCROW_RECOVERY_TYPEHASH =
        keccak256("EscrowRecovery(uint256 lockId,address recipient,uint256 amount)");

    IERC20 public immutable asset;
    uint256 public immutable MIN_DEPOSIT;
    uint256 public immutable DOMAIN;
    uint256 private immutable _CACHED_CHAIN_ID;
    bytes32 private immutable _CACHED_DOMAIN_SEPARATOR;
    INoirYieldSpendVerifier public immutable spendVerifier;
    INoirYieldAuditVerifier public immutable auditVerifier;
    IVenusERC20YieldAdapter public immutable yieldAdapter;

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

    // Aggregate raw-token liabilities held in the vault balance: pending atomic locks +
    // settled-but-unconverted escrows + claimable refunds (BNB-2612-014 L2). Any vault
    // balance above this is provable surplus (e.g. a mistaken direct ERC-20 transfer,
    // which mints no shares and no refund credit) and is the only recoverable amount.
    uint256 public totalOutstandingLiabilities;

    // Custom errors
    error ZeroAddress();
    error ZeroAmount();
    error ZeroShares();
    error AssetMismatch();
    error UnsupportedFeeOnTransferToken();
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
    error NoSurplusToRecover();
    error SurplusExceeded();
    error InvalidIntentSignature();

    // Events
    event MerkleTreeRotated(uint32 indexed closedEpoch, uint32 indexed newEpoch, uint256 archivedFinalRoot);
    event UnownedResidueQuarantined(
        uint256 indexed triggerNullifierHash,
        uint256 addedVTokens,
        uint256 addedUnderlying,
        uint256 totalQuarantinedVTokens,
        uint256 totalQuarantinedUnderlying
    );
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
    event SettledEscrowClaimedToken(
        uint256 indexed lockId,
        address indexed recipient,
        address indexed recoverySigner,
        uint256 amount
    );
    event AtomicYieldLockExpired(uint256 indexed lockId, address indexed maker, uint256 amount);
    event RefundClaimed(address indexed maker, uint256 amount);
    event YieldDonated(address indexed donor, uint256 assets, uint256 totalAssets, uint256 sharePriceRay);
    event SurplusRecovered(address indexed recipient, uint256 amount);

    constructor(
        address asset_,
        address spendVerifier_,
        address auditVerifier_,
        address yieldAdapter_,
        uint256 minDeposit_
    ) {
        if (
            asset_ == address(0) ||
            spendVerifier_ == address(0) ||
            auditVerifier_ == address(0) ||
            yieldAdapter_ == address(0)
        ) revert ZeroAddress();
        if (minDeposit_ == 0) revert ZeroAmount();
        if (IVenusERC20YieldAdapter(yieldAdapter_).asset() != asset_) revert AssetMismatch();

        asset = IERC20(asset_);
        MIN_DEPOSIT = minDeposit_;
        spendVerifier = INoirYieldSpendVerifier(spendVerifier_);
        auditVerifier = INoirYieldAuditVerifier(auditVerifier_);
        yieldAdapter = IVenusERC20YieldAdapter(yieldAdapter_);

        // Explicitly bind chainId, vault address, and underlying asset into the BN254 proof domain.
        DOMAIN = uint256(keccak256(abi.encode(block.chainid, address(this), asset_))) % BN254_R;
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

    function _pullExact(address from, uint256 amount) internal {
        uint256 balBefore = asset.balanceOf(address(this));
        asset.safeTransferFrom(from, address(this), amount);
        uint256 balAfter = asset.balanceOf(address(this));
        if (balAfter < balBefore || balAfter - balBefore != amount) {
            revert UnsupportedFeeOnTransferToken();
        }
    }

    /// @notice Exact-delivery push (BNB-2612-014 M1): reverts unless the vault is debited
    ///         exactly `amount` AND the recipient is credited exactly `amount`, so a
    ///         fee-on-transfer leg can never silently short a payout/refund/recovery or
    ///         consume another user's lock/escrow/refund balance.
    function _pushExact(address to, uint256 amount) internal {
        if (to == address(this)) revert InvalidRecipient();
        uint256 vaultBefore = asset.balanceOf(address(this));
        uint256 toBefore = asset.balanceOf(to);
        asset.safeTransfer(to, amount);
        uint256 vaultAfter = asset.balanceOf(address(this));
        uint256 toAfter = asset.balanceOf(to);
        if (
            vaultAfter > vaultBefore ||
            vaultBefore - vaultAfter != amount ||
            toAfter < toBefore ||
            toAfter - toBefore != amount
        ) {
            revert UnsupportedFeeOnTransferToken();
        }
    }

    /// @notice Deposits BEP-20/ERC-20 tokens into the private yield pool backed by Venus.
    function depositToPrivateYield(
        uint256 assets,
        uint256 preCommitment
    ) external nonReentrant returns (uint256 leaf, uint32 leafIndex, uint256 shares) {
        return _depositWithMinShares(assets, preCommitment, 1);
    }

    /// @notice Deposit with a slippage guard: reverts SlippageTooHigh if minted shares < minShares.
    function depositToPrivateYieldWithMinShares(
        uint256 assets,
        uint256 preCommitment,
        uint256 minShares
    ) external nonReentrant returns (uint256 leaf, uint32 leafIndex, uint256 shares) {
        return _depositWithMinShares(assets, preCommitment, minShares);
    }

    function _depositWithMinShares(
        uint256 assets,
        uint256 preCommitment,
        uint256 minShares
    ) internal returns (uint256 leaf, uint32 leafIndex, uint256 shares) {
        if (assets < MIN_DEPOSIT) revert DepositTooSmall();
        if (preCommitment == 0 || preCommitment >= BN254_R) revert InvalidFieldElement();

        bytes32 makerPreKey = keccak256(abi.encode(msg.sender, preCommitment));
        if (makerPreCommitmentReserved[makerPreKey]) revert PreCommitmentAlreadyUsed();
        makerPreCommitmentReserved[makerPreKey] = true;

        _pullExact(msg.sender, assets);
        (leaf, leafIndex, shares, ) = _depositToPoolInternal(preCommitment, assets, minShares);
    }

    function hashlockUsed(bytes32 hashlock) external view returns (bool) {
        return hashlockSettled[hashlock];
    }

    /// @notice Fork-safe EIP-712 domain separator.
    function EIP712_DOMAIN_SEPARATOR() public view returns (bytes32) {
        return block.chainid == _CACHED_CHAIN_ID ? _CACHED_DOMAIN_SEPARATOR : _buildDomainSeparator();
    }

    function _buildDomainSeparator() internal view returns (bytes32) {
        return
            keccak256(
                abi.encode(EIP712_DOMAIN_TYPEHASH, _EIP712_NAME_HASH, _EIP712_VERSION_HASH, block.chainid, address(this))
            );
    }

    /// @notice Creates an OP_SHA256-compatible atomic lock funded with ERC-20 tokens.
    function createAtomicYieldLock(
        uint256 amount,
        uint256 minShares,
        bytes32 hashlock,
        uint256 preCommitment,
        bytes32 recoveryCommitment,
        uint64 timelock
    ) external nonReentrant returns (uint256 lockId) {
        return _createAtomicLock(amount, hashlock, preCommitment, recoveryCommitment, minShares, timelock, address(0));
    }

    /// @notice Creates an atomic lock authorized by an EIP-712 `AtomicYieldIntent` signed by an
    ///         independent counterparty (`expectedCounterparty != msg.sender`).
    function createAuthorizedAtomicYieldLock(
        uint256 amount,
        AtomicYieldIntent calldata intent,
        uint64 timelock,
        address expectedCounterparty,
        bytes calldata signature
    ) external nonReentrant returns (uint256 lockId) {
        if (expectedCounterparty == address(0) || intent.counterparty == address(0)) revert ZeroAddress();
        if (intent.counterparty != expectedCounterparty) revert CounterpartyMismatch();
        if (intent.counterparty == msg.sender) revert SelfAuthorizedIntent();
        if (msg.sender != intent.maker) revert UnauthorizedMaker();
        if (block.timestamp > intent.deadline) revert IntentExpired();
        if (amount < intent.minAmount) revert InsufficientLockAmount();
        if (timelock < intent.minTimelock) revert InvalidTimelock();

        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", EIP712_DOMAIN_SEPARATOR(), _hashAtomicIntent(intent)));
        if (intentDigestUsed[digest]) revert IntentAlreadyUsed();
        if (ECDSA.recover(digest, signature) != expectedCounterparty) revert InvalidIntentSignature();
        intentDigestUsed[digest] = true;

        lockId = _createAtomicLock(
            amount,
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
        uint256 amount,
        bytes32 hashlock,
        uint256 preCommitment,
        bytes32 recoveryCommitment,
        uint256 minShares,
        uint64 timelock,
        address intentSigner
    ) internal returns (uint256 lockId) {
        if (amount < MIN_DEPOSIT) revert DepositTooSmall();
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

        _pullExact(msg.sender, amount);
        totalOutstandingLiabilities += amount;

        lockId = nextLockId;
        unchecked {
            ++nextLockId;
        }

        atomicLocks[lockId] = AtomicYieldLock({
            maker: msg.sender,
            intentSigner: intentSigner,
            amount: amount,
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
            amount,
            minShares,
            timelock
        );
    }

    /// @notice Settles a pending atomic lock via EVM SHA-256 (0x02), inserting a uniquely issued
    ///         private yield leaf into Venus.
    function settleAtomicLockToYield(
        uint256 lockId,
        bytes32 preimage
    ) external nonReentrant returns (uint256 leaf, uint32 leafIndex, uint256 shares) {
        AtomicYieldLock storage lock = atomicLocks[lockId];
        if (lock.status != LockStatus.Pending) revert LockNotPending();
        if (block.timestamp >= lock.timelock) revert LockExpired();
        if (sha256(abi.encodePacked(preimage)) != lock.hashlock) revert InvalidPreimage();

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

    function convertSettledLock(
        uint256 lockId
    ) external returns (uint256 leaf, uint32 leafIndex, uint256 shares) {
        if (msg.sender != address(this)) revert OnlySelf();
        return _convertSettledLock(lockId);
    }

    function retryConvertSettledLock(
        uint256 lockId
    ) external nonReentrant returns (uint256 leaf, uint32 leafIndex, uint256 shares) {
        return _convertSettledLock(lockId);
    }

    /// @notice Beneficiary recovery path for a settled-but-unconverted escrow when Venus minting
    ///         is unavailable or below `minShares`. Public preimage NEVER authorizes payout.
    function claimSettledEscrowToken(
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
        totalOutstandingLiabilities -= amount;

        _pushExact(recipient, amount);
        emit SettledEscrowClaimedToken(lockId, recipient, recoverySigner, amount);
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
        totalOutstandingLiabilities -= amount;

        uint256 issuanceId;
        (leaf, leafIndex, shares, issuanceId) = _depositToPoolInternal(preCommitment, amount, minShares);
        emit AtomicYieldLockSettled(lockId, preimage, leaf, leafIndex, issuanceId, amount, shares);
    }

    function expireAtomicLock(uint256 lockId) external nonReentrant {
        AtomicYieldLock storage lock = atomicLocks[lockId];
        if (lock.status != LockStatus.Pending) revert LockNotPending();
        if (block.timestamp < lock.timelock) revert LockNotExpired();

        lock.status = LockStatus.Expired;
        claimableRefunds[lock.maker] += lock.amount;

        emit AtomicYieldLockExpired(lockId, lock.maker, lock.amount);
    }

    function claimRefund() external nonReentrant {
        uint256 amount = claimableRefunds[msg.sender];
        if (amount == 0) revert NothingToClaim();

        claimableRefunds[msg.sender] = 0;
        totalOutstandingLiabilities -= amount;
        _pushExact(msg.sender, amount);

        emit RefundClaimed(msg.sender, amount);
    }

    /// @notice Privately harvests partial yield (atomically inserting a change-note) or exits fully via Groth16.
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

    /// @notice Provable surplus: vault token balance above aggregate lock/escrow/refund
    ///         liabilities (BNB-2612-014 L2). Direct ERC-20 transfers to the vault mint
    ///         no shares and create no credit; use depositToPrivateYield instead. Only
    ///         this surplus is recoverable — liabilities can never be swept.
    function recoverableSurplus() public view returns (uint256) {
        uint256 bal = asset.balanceOf(address(this));
        return bal > totalOutstandingLiabilities ? bal - totalOutstandingLiabilities : 0;
    }

    /// @notice Recovers provable surplus only (see recoverableSurplus), always to the
    ///         pinned recovery treasury: the adapter initializer/deployer. The caller
    ///         cannot choose the recipient, so a mistaken direct transfer can never be
    ///         front-run into an attacker's wallet. Reverts if the amount exceeds
    ///         surplus, so pending locks, settled escrows and refunds are untouchable.
    ///         Exact-delivery checked like every other payout.
    function recoverSurplus(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        uint256 surplus = recoverableSurplus();
        if (surplus == 0) revert NoSurplusToRecover();
        if (amount > surplus) revert SurplusExceeded();
        address recipient = yieldAdapter.initializer();
        if (recipient == address(0)) revert InvalidRecipient();
        _pushExact(recipient, amount);
        emit SurplusRecovered(recipient, amount);
    }

    /// @notice Permissionlessly donates underlying tokens directly into Venus without minting shares.
    function donateYield(uint256 assets) external nonReentrant {
        if (assets == 0) revert ZeroAmount();
        if (totalShares == 0) revert NoActiveShares();

        _pullExact(msg.sender, assets);
        yieldAdapter.accrueInterest();
        asset.forceApprove(address(yieldAdapter), assets);
        yieldAdapter.deposit(assets);
        asset.forceApprove(address(yieldAdapter), 0);

        emit YieldDonated(msg.sender, assets, totalManagedAssets(), sharePriceRay());
    }

    /// @notice Convenience on-chain verifier for NoirYieldAudit selective viewing-key disclosure proofs.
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

    function computeExtDataHash(WithdrawExtData calldata ext) public pure returns (uint256) {
        return
            uint256(
                keccak256(abi.encode(ext.recipient, ext.relayer, ext.relayerFeeBps, ext.exitMode, ext.zecMemoHash))
            ) % BN254_R;
    }

    function protocolResidue() public view returns (uint256) {
        return yieldAdapter.quarantinedUnderlying();
    }

    function protocolResidueVTokens() external view returns (uint256) {
        return yieldAdapter.quarantinedVTokens();
    }

    function totalVaultBacking() public view returns (uint256) {
        return yieldAdapter.grossUnderlying();
    }

    function totalManagedAssets() public view returns (uint256) {
        return yieldAdapter.totalUnderlying();
    }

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

    function _quarantineUnownedResidue(uint256 triggerNullifierHash) internal {
        (uint256 addedVTokens, uint256 addedUnderlying) = yieldAdapter.quarantineUnownedBalance();
        if (addedVTokens > 0 || addedUnderlying > 0) {
            emit UnownedResidueQuarantined(
                triggerNullifierHash,
                addedVTokens,
                addedUnderlying,
                yieldAdapter.quarantinedVTokens(),
                yieldAdapter.quarantinedUnderlying()
            );
        }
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

        uint256 assetsBefore = totalManagedAssets();
        asset.forceApprove(address(yieldAdapter), assets);
        yieldAdapter.deposit(assets);
        asset.forceApprove(address(yieldAdapter), 0);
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
            // BNB-2612-014 M1: the adapter's returned amount is not proof of receipt.
            // Snapshot the vault balance around the withdrawal and revert unless the
            // vault was credited exactly actualOut, before paying either recipient —
            // otherwise a taxed adapter->vault leg would be covered by other users'
            // pending locks, settled escrows or refunds held in the same balance.
            uint256 balBefore = asset.balanceOf(address(this));
            actualOut = yieldAdapter.withdraw(assetsOwed);
            uint256 balAfter = asset.balanceOf(address(this));
            if (actualOut == 0) revert WithdrawFailed();
            if (balAfter < balBefore || balAfter - balBefore != actualOut) {
                revert UnsupportedFeeOnTransferToken();
            }
        }

        relayerFee = (actualOut * ext.relayerFeeBps) / 10_000;
        uint256 recipientAmount = actualOut - relayerFee;

        if (relayerFee > 0) {
            _pushExact(ext.relayer, relayerFee);
        }
        if (recipientAmount > 0) {
            _pushExact(ext.recipient, recipientAmount);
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
