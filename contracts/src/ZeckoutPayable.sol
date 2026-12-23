// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IERC721} from "@openzeppelin/contracts/token/ERC721/IERC721.sol";
import {IZeckoutOrders} from "./IZeckoutOrders.sol";
import {IZeckoutNotify} from "./interfaces/IZeckoutNotify.sol";

/// @title ZeckoutPayable
/// @notice Minimal, inheritable merchant base contract for accepting trustless shielded ZEC
///         payments on BNB Smart Chain backed by ZeckoutOrders (on-chain Equihash 200,9 PoW
///         header relay + ownerless RISC Zero 3.1.0 Groth16 payment verification, zero
///         transparent Zcash addresses, zero custodian).
/// @dev    Security invariants:
///         1. Both push (`onZeckoutSettled`) and pull (`claimZeckoutSettlement`) strictly enforce
///            `ord.opener == address(this)` — an arbitrary third party CANNOT forge a settlement
///            by calling `ZeckoutOrders.open(notify = merchant, asset = fakeToken)` + `release()`.
///         2. Both paths pass the full `IZeckoutOrders.Order` struct (including `payee`, `assetKind`,
///            `asset`, `amountOrTokenId`, `settlementKind`, `mode`, `masked`, `zatoshiOrMask`) so
///            merchants have identical, complete order provenance regardless of push vs. pull.
///         3. `ZeckoutOrders.NOTIFY_GAS_STIPEND` is `100,000` gas (best-effort push so merchant
///            hooks can never block buyer delivery). Lightweight accounting fits within the stipend;
///            heavier hooks (e.g., ERC-721 minting or complex storage updates) gracefully degrade
///            to `NotifyFailed` on `ZeckoutOrders` and complete via permissionless
///            `claimZeckoutSettlement(orderId)` with full gas.
///         4. `_openZecOrder` MUST be gated by merchant access control (e.g., `onlyOwner` or
///            hardcoded asset/payee/releaseKey rules) so unauthorized callers cannot escrow
///            merchant-held funds or choose an attacker-controlled `releaseKey`.
abstract contract ZeckoutPayable is IZeckoutNotify {
    using SafeERC20 for IERC20;

    /// @notice Immutable ZeckoutOrders escrow contract trusted for settlement callbacks.
    IZeckoutOrders public immutable zeckout;

    /// @notice Replay guard ensuring each settled order triggers `_onZeckoutSettled` at most once.
    mapping(bytes32 orderId => bool) public zeckoutOrderHandled;

    event ZeckoutSettlementHandled(
        bytes32 indexed orderId,
        address indexed payee,
        address indexed asset,
        uint256 amountOrTokenId,
        IZeckoutOrders.SettlementKind settlementKind
    );

    error ZeroZeckoutAddress();
    error UnauthorizedZeckoutCaller(address caller);
    error OrderAlreadyHandled(bytes32 orderId);
    error OrderNotSettled(bytes32 orderId, IZeckoutOrders.Status status);
    error OrderNotOpenedByMerchant(bytes32 orderId, address opener);

    constructor(IZeckoutOrders zeckout_) {
        if (address(zeckout_) == address(0)) revert ZeroZeckoutAddress();
        zeckout = zeckout_;
    }

    /// @inheritdoc IZeckoutNotify
    /// @dev Called automatically by `zeckout` within `NOTIFY_GAS_STIPEND` (100,000 gas) when an order settles.
    ///      Strictly requires `ord.opener == address(this)` so third parties cannot spoof callbacks via `notify`.
    function onZeckoutSettled(bytes32 orderId, IZeckoutOrders.SettlementKind, address) external override {
        if (msg.sender != address(zeckout)) revert UnauthorizedZeckoutCaller(msg.sender);
        _handleSettlement(orderId);
    }

    /// @notice Permissionless pull-based fallback for settled orders whose automatic push callback
    ///         exceeded `NOTIFY_GAS_STIPEND` (or when `notify` was omitted). Verifies directly against
    ///         `zeckout.order(orderId)` that the order is `Settled` and was opened by `address(this)`.
    function claimZeckoutSettlement(bytes32 orderId) external {
        _handleSettlement(orderId);
    }

    function _handleSettlement(bytes32 orderId) internal {
        if (zeckoutOrderHandled[orderId]) revert OrderAlreadyHandled(orderId);

        IZeckoutOrders.Order memory ord = zeckout.order(orderId);
        if (ord.status != IZeckoutOrders.Status.Settled) {
            revert OrderNotSettled(orderId, ord.status);
        }
        if (ord.opener != address(this)) {
            revert OrderNotOpenedByMerchant(orderId, ord.opener);
        }

        zeckoutOrderHandled[orderId] = true;
        emit ZeckoutSettlementHandled(orderId, ord.payee, ord.asset, ord.amountOrTokenId, ord.settlementKind);
        _onZeckoutSettled(orderId, ord);
    }

    /// @notice Convenience helper for merchant contracts to open an escrowed Zeckout order with
    ///         `notify` automatically wired to `address(this)`.
    /// @dev    SECURITY: Subclasses MUST restrict who can invoke this helper (e.g., `onlyOwner` or
    ///         validated product pricing + pinned `releaseKey`) so external attackers cannot escrow
    ///         contract balances or set an attacker-controlled `releaseKey`.
    function _openZecOrder(IZeckoutOrders.OpenParams memory p)
        internal
        returns (bytes32 orderId, bytes32 paymentRef)
    {
        if (p.notify == address(0)) {
            p.notify = address(this);
        }

        if (p.assetKind == IZeckoutOrders.AssetKind.Native) {
            return zeckout.open{value: p.amountOrTokenId}(p);
        }
        if (p.assetKind == IZeckoutOrders.AssetKind.Erc20) {
            IERC20(p.asset).forceApprove(address(zeckout), p.amountOrTokenId);
            return zeckout.open(p);
        }

        IERC721(p.asset).approve(address(zeckout), p.amountOrTokenId);
        return zeckout.open(p);
    }

    /// @notice Merchant business logic executed exactly once after a merchant-opened shielded ZEC order settles.
    /// @param orderId      Unique Zeckout order identifier (`keccak256(abi.encode(address(this), openNonce))`).
    /// @param settledOrder Full canonical `IZeckoutOrders.Order` struct verified on-chain (`opener == address(this)`,
    ///                     `status == Status.Settled`), providing consistent `payee`, `assetKind`, `asset`,
    ///                     `amountOrTokenId`, and `settlementKind` across both push and pull paths.
    function _onZeckoutSettled(bytes32 orderId, IZeckoutOrders.Order memory settledOrder) internal virtual;
}
