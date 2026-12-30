// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

interface INoirYieldERC20VaultDeposit {
    function asset() external view returns (address);

    function MIN_DEPOSIT() external view returns (uint256);

    function MAX_SHARES_96() external view returns (uint256);

    function depositToPrivateYieldWithMinShares(
        uint256 assets,
        uint256 preCommitment,
        uint256 minShares
    ) external returns (uint256 leaf, uint32 leafIndex, uint256 shares);
}

/// @title NoirYieldDepositBox
/// @notice Ownerless, single-use CREATE2 deposit box pinned to one private note commitment.
///         Bridged tokens (e.g. from NEAR Intents 1Click) land directly at this deterministic
///         address — zero idle funds in an EOA, zero BNB gas needed by the Zcash user.
///         Funds can ONLY flow into `vault.depositToPrivateYieldWithMinShares(...)` before
///         `deadline`, or repeatedly back to `refundRecipient` after `swept` or `deadline`
///         so late, duplicate, or griefed transfers can never permanently freeze.
contract NoirYieldDepositBox is ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant BN254_R =
        21888242871839275222246405745257275088548364400416034343698204186575808495617;

    address public immutable factory;
    address public immutable vault;
    address public immutable asset;
    uint256 public immutable preCommitment;
    address public immutable refundRecipient;
    uint256 public immutable minAmount;
    uint256 public immutable minShares;
    uint64 public immutable deadline;

    bool public swept;
    uint256 public totalRefunded;

    error OnlyFactory();
    error ZeroAddress();
    error InvalidFieldElement();
    error InvalidParams();
    error AssetMismatch();
    error AlreadySettled();
    error DeadlineExpired();
    error DeadlineNotReached();
    error AmountBelowMinimum(uint256 balance, uint256 minRequired);
    error CannotRescuePrimaryAsset();
    error ZeroBalance();

    event Deposited(
        address indexed vault,
        uint256 indexed preCommitment,
        uint256 amount,
        uint256 leaf,
        uint32 leafIndex,
        uint256 shares
    );
    event Refunded(address indexed refundRecipient, uint256 amount);
    event WrongTokenRescued(address indexed token, address indexed refundRecipient, uint256 amount);

    modifier onlyFactory() {
        if (msg.sender != factory) revert OnlyFactory();
        _;
    }

    /// @dev Constructor intentionally validates only factory, asset, and refundRecipient so
    ///      `refundExpired` / `rescueWrongToken` can always deploy the box and recover funds
    ///      even if an off-chain script bypassed `NoirYieldZapFactory.predictDepositAddress`.
    constructor(
        address factory_,
        address vault_,
        address asset_,
        uint256 preCommitment_,
        address refundRecipient_,
        uint256 minAmount_,
        uint256 minShares_,
        uint64 deadline_
    ) {
        if (factory_ == address(0) || asset_ == address(0) || refundRecipient_ == address(0)) {
            revert ZeroAddress();
        }

        factory = factory_;
        vault = vault_;
        asset = asset_;
        preCommitment = preCommitment_;
        refundRecipient = refundRecipient_;
        minAmount = minAmount_;
        minShares = minShares_;
        deadline = deadline_;
    }

    /// @notice Sweeps 100% of `asset` held by this box into the pinned private yield vault note.
    ///         Only callable through `factory` so canonical `ZapDeposited` events always fire.
    ///         Reverts after `deadline` or if balance < `minAmount` or invariants fail.
    function executeDeposit()
        external
        onlyFactory
        nonReentrant
        returns (uint256 leaf, uint32 leafIndex, uint256 shares, uint256 depositedAmount)
    {
        if (swept) revert AlreadySettled();
        if (block.timestamp > deadline) revert DeadlineExpired();
        if (vault == address(0)) revert ZeroAddress();
        if (preCommitment == 0 || preCommitment >= BN254_R) revert InvalidFieldElement();
        if (minAmount == 0 || minShares == 0 || deadline == 0) revert InvalidParams();
        if (INoirYieldERC20VaultDeposit(vault).asset() != asset) revert AssetMismatch();

        uint256 balance = IERC20(asset).balanceOf(address(this));
        if (balance < minAmount) revert AmountBelowMinimum(balance, minAmount);

        swept = true;
        depositedAmount = balance;

        IERC20(asset).forceApprove(vault, balance);
        (leaf, leafIndex, shares) = INoirYieldERC20VaultDeposit(vault).depositToPrivateYieldWithMinShares(
            balance,
            preCommitment,
            minShares
        );
        IERC20(asset).forceApprove(vault, 0);

        emit Deposited(vault, preCommitment, balance, leaf, leafIndex, shares);
    }

    /// @notice Refunds 100% of `asset` strictly to `refundRecipient`.
    ///         Callable repeatedly once `swept == true` OR `block.timestamp > deadline`,
    ///         preventing permanent freezes from 1-wei post-deadline griefing, pre-sweep dust
    ///         front-runs, or late/multi-tx transfers.
    function refund() external onlyFactory nonReentrant returns (uint256 amount) {
        if (!swept && block.timestamp <= deadline) revert DeadlineNotReached();

        uint256 balance = IERC20(asset).balanceOf(address(this));
        if (balance == 0) revert ZeroBalance();

        totalRefunded += balance;
        amount = balance;
        IERC20(asset).safeTransfer(refundRecipient, balance);
        emit Refunded(refundRecipient, balance);
    }

    /// @notice Returns any accidentally sent non-primary token strictly to `refundRecipient`.
    function rescueWrongToken(address wrongToken) external onlyFactory nonReentrant returns (uint256 amount) {
        if (wrongToken == asset) revert CannotRescuePrimaryAsset();
        if (wrongToken == address(0)) revert ZeroAddress();

        uint256 balance = IERC20(wrongToken).balanceOf(address(this));
        if (balance == 0) revert ZeroBalance();

        amount = balance;
        IERC20(wrongToken).safeTransfer(refundRecipient, balance);
        emit WrongTokenRescued(wrongToken, refundRecipient, balance);
    }
}

/// @title NoirYieldZapFactory
/// @notice Ownerless, zero-fee CREATE2 factory predicting and sweeping single-use
///         `NoirYieldDepositBox` addresses directly into `NoirYieldERC20Vault`.
///         Supports Split Deposits (multiple independent boxes & commitments) with zero custody.
contract NoirYieldZapFactory {
    uint256 public constant BN254_R =
        21888242871839275222246405745257275088548364400416034343698204186575808495617;

    error ZeroAddress();
    error InvalidFieldElement();
    error InvalidZapParams();
    error AssetMismatch();

    event ZapDeposited(
        address indexed box,
        address indexed vault,
        address indexed asset,
        uint256 preCommitment,
        uint256 amount,
        uint256 leaf,
        uint32 leafIndex,
        uint256 shares
    );
    event ZapRefunded(address indexed box, address indexed refundRecipient, uint256 amount);
    event ZapWrongTokenRescued(
        address indexed box,
        address indexed token,
        address indexed refundRecipient,
        uint256 amount
    );

    struct ZapParams {
        address vault;
        address asset;
        uint256 preCommitment;
        address refundRecipient;
        uint256 minAmount;
        uint256 minShares;
        uint64 deadline;
    }

    function _validateParams(ZapParams calldata p) internal view {
        if (p.vault == address(0) || p.asset == address(0) || p.refundRecipient == address(0)) {
            revert ZeroAddress();
        }
        if (p.preCommitment == 0 || p.preCommitment >= BN254_R) revert InvalidFieldElement();
        if (p.deadline == 0 || p.minAmount == 0 || p.minShares == 0) revert InvalidZapParams();
        INoirYieldERC20VaultDeposit v = INoirYieldERC20VaultDeposit(p.vault);
        if (v.asset() != p.asset) revert AssetMismatch();
        if (p.minAmount < v.MIN_DEPOSIT()) revert InvalidZapParams();
        if (p.minShares > v.MAX_SHARES_96()) revert InvalidZapParams();
    }

    function computeSalt(ZapParams calldata p) public pure returns (bytes32) {
        return
            keccak256(
                abi.encode(p.vault, p.asset, p.preCommitment, p.refundRecipient, p.minAmount, p.minShares, p.deadline)
            );
    }

    function computeInitCodeHash(ZapParams calldata p) public view returns (bytes32) {
        bytes memory initCode = abi.encodePacked(
            type(NoirYieldDepositBox).creationCode,
            abi.encode(
                address(this),
                p.vault,
                p.asset,
                p.preCommitment,
                p.refundRecipient,
                p.minAmount,
                p.minShares,
                p.deadline
            )
        );
        return keccak256(initCode);
    }

    function _predictUnchecked(ZapParams calldata p) internal view returns (address) {
        bytes32 salt = computeSalt(p);
        bytes32 initCodeHash = computeInitCodeHash(p);
        bytes32 raw = keccak256(abi.encodePacked(bytes1(0xff), address(this), salt, initCodeHash));
        return address(uint160(uint256(raw)));
    }

    /// @notice Validates all `ZapParams` invariants and returns the exact deterministic deposit
    ///         address before deployment (0 gas). Refuses to return undeployable burn addresses.
    function predictDepositAddress(ZapParams calldata p) public view returns (address) {
        _validateParams(p);
        return _predictUnchecked(p);
    }

    function _getOrDeployBoxUnchecked(ZapParams calldata p) internal returns (address box) {
        if (p.asset == address(0) || p.refundRecipient == address(0)) revert ZeroAddress();
        box = _predictUnchecked(p);
        if (box.code.length == 0) {
            bytes32 salt = computeSalt(p);
            new NoirYieldDepositBox{salt: salt}(
                address(this),
                p.vault,
                p.asset,
                p.preCommitment,
                p.refundRecipient,
                p.minAmount,
                p.minShares,
                p.deadline
            );
        }
    }

    /// @notice Permissionlessly deploys (if needed) and sweeps 100% of bridged `asset`
    ///         from the deterministic box straight into the earning vault note.
    function sweepAndDeposit(
        ZapParams calldata p
    ) external returns (address box, uint256 leaf, uint32 leafIndex, uint256 shares, uint256 depositedAmount) {
        _validateParams(p);
        box = _getOrDeployBoxUnchecked(p);
        (leaf, leafIndex, shares, depositedAmount) = NoirYieldDepositBox(box).executeDeposit();
        emit ZapDeposited(box, p.vault, p.asset, p.preCommitment, depositedAmount, leaf, leafIndex, shares);
    }

    /// @notice Permissionlessly deploys (if needed) and refunds 100% of `asset` to the
    ///         pinned `refundRecipient` after `swept == true` or `block.timestamp > deadline`.
    function refundExpired(ZapParams calldata p) external returns (address box, uint256 amount) {
        box = _getOrDeployBoxUnchecked(p);
        amount = NoirYieldDepositBox(box).refund();
        emit ZapRefunded(box, p.refundRecipient, amount);
    }

    /// @notice Returns any accidentally sent non-primary token strictly to `refundRecipient`.
    function rescueWrongToken(ZapParams calldata p, address wrongToken) external returns (address box, uint256 amount) {
        box = _getOrDeployBoxUnchecked(p);
        amount = NoirYieldDepositBox(box).rescueWrongToken(wrongToken);
        emit ZapWrongTokenRescued(box, wrongToken, p.refundRecipient, amount);
    }
}
