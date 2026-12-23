// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {ZeckoutOrders} from "../src/ZeckoutOrders.sol";
import {IZeckoutOrders} from "../src/IZeckoutOrders.sol";
import {ZeckoutPayable} from "../src/ZeckoutPayable.sol";
import {ZcashPaymentVerifier} from "../src/ZcashPaymentVerifier.sol";
import {ZcashMaskedPaymentVerifier} from "../src/ZcashMaskedPaymentVerifier.sol";
import {ZcashNetworks} from "../src/interfaces/IZcashHeaderRelayReader.sol";
import {MockHeaderRelay, MockRiscZeroVerifier, MockERC20, MockERC721} from "./Mocks.sol";

/// @dev Minimal concrete merchant inheriting `ZeckoutPayable` with owner-gated order creation.
///      Packs fulfillment record into a single storage slot so lightweight push accounting fits
///      inside ZeckoutOrders.NOTIFY_GAS_STIPEND (100,000 gas).
contract DemoMerchantStore is ZeckoutPayable {
    struct Fulfillment {
        address payee;
        uint8 kind;
        uint88 amountTruncated;
    }

    address public immutable owner;
    mapping(bytes32 orderId => Fulfillment) public fulfillments;
    uint256 public fulfilledCount;

    error NotOwner();

    constructor(IZeckoutOrders zeckout_, address owner_) ZeckoutPayable(zeckout_) {
        owner = owner_;
    }

    function openStoreOrder(IZeckoutOrders.OpenParams memory p)
        external
        payable
        returns (bytes32 orderId, bytes32 paymentRef)
    {
        if (msg.sender != owner) revert NotOwner();
        return _openZecOrder(p);
    }

    function _onZeckoutSettled(bytes32 orderId, IZeckoutOrders.Order memory ord) internal override {
        fulfilledCount++;
        fulfillments[orderId] = Fulfillment({
            payee: ord.payee,
            kind: uint8(ord.settlementKind),
            amountTruncated: uint88(ord.amountOrTokenId)
        });
    }
}

/// @dev Heavy merchant hook that intentionally exceeds ZeckoutOrders.NOTIFY_GAS_STIPEND (100k gas)
///      to verify `NotifyFailed` isolation + permissionless `claimZeckoutSettlement` pull fallback.
contract HeavyHookMerchant is ZeckoutPayable {
    address public immutable owner;
    mapping(uint256 => uint256) public heavyStorage;
    uint256 public handledOrders;
    bytes32 public lastOrderId;

    error NotOwner();

    constructor(IZeckoutOrders zeckout_, address owner_) ZeckoutPayable(zeckout_) {
        owner = owner_;
    }

    function openStoreOrder(IZeckoutOrders.OpenParams memory p)
        external
        payable
        returns (bytes32 orderId, bytes32 paymentRef)
    {
        if (msg.sender != owner) revert NotOwner();
        return _openZecOrder(p);
    }

    function _onZeckoutSettled(bytes32 orderId, IZeckoutOrders.Order memory) internal override {
        // 6 cold SSTOREs (>120,000 gas) exceeds the 100,000 gas best-effort stipend.
        for (uint256 i = 0; i < 6; ++i) {
            heavyStorage[uint256(orderId) + i] = i + 1;
        }
        handledOrders++;
        lastOrderId = orderId;
    }
}

contract ZeckoutPayableTest is Test {
    uint32 internal constant NU8_BRANCH_ID = 0x42E13092;
    bytes4 internal constant SELECTOR = 0xe71e6620;
    bytes32 internal constant PLAIN_IMAGE_ID = keccak256("zeckout-nu8-plain-guest");
    bytes32 internal constant MASKED_IMAGE_ID = keccak256("zeckout-nu8-masked-guest");

    uint256 internal constant MIN_WORK = 1_000;
    uint64 internal constant FINALIZE_DEPTH = 6;
    uint64 internal constant FINALIZE_DELAY = 150;
    uint64 internal constant PROVE_GRACE = 1 days;
    uint64 internal constant STALL_GRACE = 24 hours;

    uint256 internal releaseKeyPk = 0xBEEF02;
    address internal releaseKey;
    address internal buyer = address(0x2002);
    address internal stranger = address(0x9999);
    address internal attacker = address(0xBAD1);

    MockHeaderRelay internal relay;
    MockRiscZeroVerifier internal r0;
    ZcashPaymentVerifier internal plainVerifier;
    ZcashMaskedPaymentVerifier internal maskedVerifier;
    ZeckoutOrders internal escrow;
    DemoMerchantStore internal store;
    HeavyHookMerchant internal heavyStore;
    MockERC20 internal token;
    MockERC721 internal nft;

    bytes32 internal constant COMMITMENT = keccak256("merchant-salt-and-orchard-receiver43");
    bytes32 internal constant ANCHOR = keccak256("zcash-nu8-anchor-4762303");

    function setUp() public {
        vm.warp(1_797_600_000);
        releaseKey = vm.addr(releaseKeyPk);

        relay = new MockHeaderRelay(ZcashNetworks.TESTNET, 4_762_300);
        r0 = new MockRiscZeroVerifier();

        uint32[] memory branches = new uint32[](1);
        branches[0] = NU8_BRANCH_ID;

        plainVerifier = new ZcashPaymentVerifier(relay, r0, SELECTOR, PLAIN_IMAGE_ID, ZcashNetworks.TESTNET, branches);
        maskedVerifier =
            new ZcashMaskedPaymentVerifier(relay, r0, SELECTOR, MASKED_IMAGE_ID, ZcashNetworks.TESTNET, branches);

        escrow = new ZeckoutOrders(
            plainVerifier, maskedVerifier, MIN_WORK, FINALIZE_DEPTH, FINALIZE_DELAY, PROVE_GRACE, STALL_GRACE
        );
        store = new DemoMerchantStore(escrow, address(this));
        heavyStore = new HeavyHookMerchant(escrow, address(this));

        token = new MockERC20();
        nft = new MockERC721();
        token.mint(address(store), 10_000 ether);
        nft.mint(address(store), 42);
        vm.deal(address(this), 10 ether);
        vm.deal(attacker, 1 ether);
    }

    function _seal() internal pure returns (bytes memory) {
        return abi.encodePacked(SELECTOR, bytes32(uint256(1)));
    }

    function _maskedJournal(bytes32 paymentRef, uint64 maskedAmount) internal pure returns (bytes memory) {
        return abi.encode(
            uint256(2),
            uint256(NU8_BRANCH_ID),
            ANCHOR,
            paymentRef,
            COMMITMENT,
            uint256(maskedAmount)
        );
    }

    function test_constructor_rejectsZeroZeckoutAddress() public {
        vm.expectRevert(ZeckoutPayable.ZeroZeckoutAddress.selector);
        new DemoMerchantStore(IZeckoutOrders(address(0)), address(this));
    }

    function test_proofOnlyMaskedSettlement_triggersMerchantHookWithinStipend() public {
        uint64 deadline = uint64(block.timestamp + 3600);
        uint64 maskedM = 12259966637501236319;

        IZeckoutOrders.OpenParams memory p = IZeckoutOrders.OpenParams({
            openNonce: keccak256("order-proof-only-1"),
            assetKind: IZeckoutOrders.AssetKind.Erc20,
            asset: address(token),
            amountOrTokenId: 250 ether,
            payee: buyer,
            receiverCommitment: COMMITMENT,
            masked: true,
            zatoshiOrMask: maskedM,
            deadline: deadline,
            releaseKey: address(0),
            mode: IZeckoutOrders.OrderMode.ProofOnly,
            notify: address(0) // auto-wired by _openZecOrder
        });

        (bytes32 orderId, bytes32 paymentRef) = store.openStoreOrder(p);
        assertEq(escrow.order(orderId).notify, address(store));

        // Anchor mined before deadline with sufficient confirmation work
        relay.setHeader(ANCHOR, 4_762_303, block.timestamp + 60, MIN_WORK + 500, true);
        escrow.prove(orderId, _maskedJournal(paymentRef, maskedM), _seal());

        // Advance relay tip and wall clock past finalize window
        relay.setTipHeight(4_762_303 + FINALIZE_DEPTH);
        vm.warp(block.timestamp + FINALIZE_DELAY + 1);

        // Anyone calls finalize -> delivers ERC20 to buyer AND invokes store._onZeckoutSettled inside 100k gas
        vm.prank(stranger);
        escrow.finalize(orderId);

        assertEq(token.balanceOf(buyer), 250 ether);
        assertTrue(store.zeckoutOrderHandled(orderId));
        assertEq(store.fulfilledCount(), 1);
        (address fPayee, uint8 fKind, uint88 fAmount) = store.fulfillments(orderId);
        assertEq(fPayee, buyer);
        assertEq(fAmount, 250 ether);
        assertEq(fKind, uint8(IZeckoutOrders.SettlementKind.PaymentProven));
    }

    function test_fastReleaseWithSig_triggersMerchantHookForNativeAndErc721() public {
        uint64 deadline = uint64(block.timestamp + 3600);

        // Native BNB order
        IZeckoutOrders.OpenParams memory pNative = IZeckoutOrders.OpenParams({
            openNonce: keccak256("order-native-1"),
            assetKind: IZeckoutOrders.AssetKind.Native,
            asset: address(0),
            amountOrTokenId: 0.25 ether,
            payee: buyer,
            receiverCommitment: COMMITMENT,
            masked: false,
            zatoshiOrMask: 300_000,
            deadline: deadline,
            releaseKey: releaseKey,
            mode: IZeckoutOrders.OrderMode.PayerEnforceable,
            notify: address(0)
        });
        (bytes32 orderId,) = store.openStoreOrder{value: 0.25 ether}(pNative);

        uint64 validUntil = uint64(block.timestamp + 600);
        bytes32 digest = escrow.releaseDigest(orderId, validUntil);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(releaseKeyPk, digest);

        uint256 buyerBalBefore = buyer.balance;
        escrow.releaseWithSig(orderId, validUntil, abi.encodePacked(r, s, v));

        assertEq(buyer.balance - buyerBalBefore, 0.25 ether);
        assertTrue(store.zeckoutOrderHandled(orderId));
        (, uint8 fKind1, uint88 fAmt1) = store.fulfillments(orderId);
        assertEq(fKind1, uint8(IZeckoutOrders.SettlementKind.ReceiverReleased));
        assertEq(fAmt1, 0.25 ether);

        // ERC-721 order
        IZeckoutOrders.OpenParams memory pNft = IZeckoutOrders.OpenParams({
            openNonce: keccak256("order-nft-42"),
            assetKind: IZeckoutOrders.AssetKind.Erc721,
            asset: address(nft),
            amountOrTokenId: 42,
            payee: buyer,
            receiverCommitment: COMMITMENT,
            masked: false,
            zatoshiOrMask: 500_000,
            deadline: deadline,
            releaseKey: releaseKey,
            mode: IZeckoutOrders.OrderMode.PayerEnforceable,
            notify: address(0)
        });
        (bytes32 nftOrderId,) = store.openStoreOrder(pNft);
        bytes32 nftDigest = escrow.releaseDigest(nftOrderId, validUntil);
        (v, r, s) = vm.sign(releaseKeyPk, nftDigest);
        escrow.releaseWithSig(nftOrderId, validUntil, abi.encodePacked(r, s, v));

        assertEq(nft.ownerOf(42), buyer);
        assertEq(store.fulfilledCount(), 2);
        (,, uint88 fAmt2) = store.fulfillments(nftOrderId);
        assertEq(fAmt2, 42);
    }

    /// @notice C1 regression test: an external attacker opening a 1-wei or fake-ERC20 order with
    ///         `notify = address(store)` and self-releasing MUST NOT trigger `_onZeckoutSettled`
    ///         via either push (`onZeckoutSettled`) or pull (`claimZeckoutSettlement`).
    function test_attackerCannotForgeSettlementWithArbitraryNotifyAndFakeToken() public {
        uint64 deadline = uint64(block.timestamp + 3600);
        MockERC20 fakeToken = new MockERC20();
        fakeToken.mint(attacker, 1e30);

        vm.startPrank(attacker);
        fakeToken.approve(address(escrow), 1e30);
        IZeckoutOrders.OpenParams memory forged = IZeckoutOrders.OpenParams({
            openNonce: keccak256("attacker-forged-order"),
            assetKind: IZeckoutOrders.AssetKind.Erc20,
            asset: address(fakeToken),
            amountOrTokenId: 1e30,
            payee: attacker,
            receiverCommitment: COMMITMENT,
            masked: false,
            zatoshiOrMask: 1,
            deadline: deadline,
            releaseKey: attacker,
            mode: IZeckoutOrders.OrderMode.PayerEnforceable,
            notify: address(store) // Attacker points notify at victim merchant!
        });
        (bytes32 forgedId,) = escrow.open(forged);

        // Self-release attempts push callback into `store`, which MUST reject with OrderNotOpenedByMerchant
        vm.expectEmit(true, false, false, true, address(escrow));
        emit IZeckoutOrders.NotifyFailed(forgedId, address(store));
        escrow.release(forgedId);
        vm.stopPrank();

        assertFalse(store.zeckoutOrderHandled(forgedId));
        assertEq(store.fulfilledCount(), 0);

        // Pull fallback MUST also reject attacker's order
        vm.expectRevert(
            abi.encodeWithSelector(ZeckoutPayable.OrderNotOpenedByMerchant.selector, forgedId, attacker)
        );
        store.claimZeckoutSettlement(forgedId);

        // Non-owner cannot call openStoreOrder either (M2)
        vm.prank(attacker);
        vm.expectRevert(DemoMerchantStore.NotOwner.selector);
        store.openStoreOrder(forged);
    }

    function test_unauthorizedCallerAndReplayReverts() public {
        bytes32 fakeOrderId = keccak256("fake");
        vm.prank(stranger);
        vm.expectRevert(abi.encodeWithSelector(ZeckoutPayable.UnauthorizedZeckoutCaller.selector, stranger));
        store.onZeckoutSettled(fakeOrderId, IZeckoutOrders.SettlementKind.PaymentProven, buyer);

        // Even if zeckout calls for an unsettled order, onZeckoutSettled fails closed
        vm.prank(address(escrow));
        vm.expectRevert(
            abi.encodeWithSelector(ZeckoutPayable.OrderNotSettled.selector, fakeOrderId, IZeckoutOrders.Status.None)
        );
        store.onZeckoutSettled(fakeOrderId, IZeckoutOrders.SettlementKind.PaymentProven, buyer);

        // Settle a real order and verify both onZeckoutSettled and claimZeckoutSettlement reject replays
        uint64 deadline = uint64(block.timestamp + 3600);
        IZeckoutOrders.OpenParams memory p = IZeckoutOrders.OpenParams({
            openNonce: keccak256("order-replay"),
            assetKind: IZeckoutOrders.AssetKind.Native,
            asset: address(0),
            amountOrTokenId: 0.1 ether,
            payee: buyer,
            receiverCommitment: COMMITMENT,
            masked: false,
            zatoshiOrMask: 100_000,
            deadline: deadline,
            releaseKey: releaseKey,
            mode: IZeckoutOrders.OrderMode.PayerEnforceable,
            notify: address(0)
        });
        (bytes32 orderId,) = store.openStoreOrder{value: 0.1 ether}(p);
        uint64 validUntil = uint64(block.timestamp + 600);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(releaseKeyPk, escrow.releaseDigest(orderId, validUntil));
        escrow.releaseWithSig(orderId, validUntil, abi.encodePacked(r, s, v));

        vm.prank(address(escrow));
        vm.expectRevert(abi.encodeWithSelector(ZeckoutPayable.OrderAlreadyHandled.selector, orderId));
        store.onZeckoutSettled(orderId, IZeckoutOrders.SettlementKind.ReceiverReleased, buyer);

        vm.expectRevert(abi.encodeWithSelector(ZeckoutPayable.OrderAlreadyHandled.selector, orderId));
        store.claimZeckoutSettlement(orderId);
    }

    function test_heavyHookExceedsStipend_fallsBackCleanlyToPullClaim() public {
        uint64 deadline = uint64(block.timestamp + 3600);
        IZeckoutOrders.OpenParams memory p = IZeckoutOrders.OpenParams({
            openNonce: keccak256("order-heavy-1"),
            assetKind: IZeckoutOrders.AssetKind.Native,
            asset: address(0),
            amountOrTokenId: 0.5 ether,
            payee: buyer,
            receiverCommitment: COMMITMENT,
            masked: false,
            zatoshiOrMask: 150_000,
            deadline: deadline,
            releaseKey: releaseKey,
            mode: IZeckoutOrders.OrderMode.PayerEnforceable,
            notify: address(0)
        });
        (bytes32 orderId,) = heavyStore.openStoreOrder{value: 0.5 ether}(p);

        // Settlement succeeds for buyer even though heavyStore runs out of the 100k stipend
        uint64 validUntil = uint64(block.timestamp + 600);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(releaseKeyPk, escrow.releaseDigest(orderId, validUntil));

        vm.expectEmit(true, false, false, true, address(escrow));
        emit IZeckoutOrders.NotifyFailed(orderId, address(heavyStore));
        escrow.releaseWithSig(orderId, validUntil, abi.encodePacked(r, s, v));

        assertEq(uint8(escrow.order(orderId).status), uint8(IZeckoutOrders.Status.Settled));
        assertFalse(heavyStore.zeckoutOrderHandled(orderId));
        assertEq(heavyStore.handledOrders(), 0);

        // Anyone completes merchant accounting via pull fallback with full gas
        vm.prank(stranger);
        heavyStore.claimZeckoutSettlement(orderId);

        assertTrue(heavyStore.zeckoutOrderHandled(orderId));
        assertEq(heavyStore.handledOrders(), 1);
        assertEq(heavyStore.lastOrderId(), orderId);
        assertEq(heavyStore.heavyStorage(uint256(orderId) + 5), 6);
    }

    function test_claimZeckoutSettlement_rejectsUnrelatedAndUnsettledOrders() public {
        uint64 deadline = uint64(block.timestamp + 3600);

        // Order opened by `this` (unrelated to `store`)
        IZeckoutOrders.OpenParams memory unrelated = IZeckoutOrders.OpenParams({
            openNonce: keccak256("unrelated-1"),
            assetKind: IZeckoutOrders.AssetKind.Native,
            asset: address(0),
            amountOrTokenId: 0.1 ether,
            payee: buyer,
            receiverCommitment: COMMITMENT,
            masked: false,
            zatoshiOrMask: 100_000,
            deadline: deadline,
            releaseKey: releaseKey,
            mode: IZeckoutOrders.OrderMode.PayerEnforceable,
            notify: address(0)
        });
        (bytes32 unrelatedId,) = escrow.open{value: 0.1 ether}(unrelated);

        // Rejects while Open
        vm.expectRevert(
            abi.encodeWithSelector(ZeckoutPayable.OrderNotSettled.selector, unrelatedId, IZeckoutOrders.Status.Open)
        );
        store.claimZeckoutSettlement(unrelatedId);

        // Even after settlement, rejects because opener is `this`, not `store`
        escrow.release(unrelatedId);
        vm.expectRevert(
            abi.encodeWithSelector(ZeckoutPayable.OrderNotOpenedByMerchant.selector, unrelatedId, address(this))
        );
        store.claimZeckoutSettlement(unrelatedId);
    }
}
