// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IRiscZeroVerifier} from "../src/interfaces/IRiscZeroVerifier.sol";
import {ZcashPaymentVerifier} from "../src/ZcashPaymentVerifier.sol";
import {ZcashMaskedPaymentVerifier} from "../src/ZcashMaskedPaymentVerifier.sol";
import {ZeckoutOrders} from "../src/ZeckoutOrders.sol";
import {ZcashPayment} from "../src/interfaces/IZcashPaymentVerifier.sol";
import {IZcashHeaderRelayReader, ZcashNetworks} from "../src/interfaces/IZcashHeaderRelayReader.sol";
import {IZeckoutOrders} from "../src/IZeckoutOrders.sol";
import {DeployZeckout} from "../script/DeployZeckout.s.sol";
import {MockHeaderRelay} from "./Mocks.sol";

/// @notice BSC Testnet fork verification:
///         1) EIP-152 BLAKE2b F precompile (0x09) returns test vector 5 output on BSC testnet (chainId 97).
///         2) Official RISC Zero Groth16 Verifier 3.0.0 runtime bytecode verifies Seam's real Zcash testnet
///            payment Groth16 seal (~256k gas) on BSC testnet fork and rejects tampered journal/imageId.
///         3) Real ZcashPaymentVerifier wired to the etched RISC Zero Groth16 Verifier accepts the real
///            payment journal & seal and returns the exact payment fields.
/// @dev Run with: forge test --match-contract BscTestnetForkTest --fork-url https://data-seed-prebsc-1-s1.bnbchain.org:8545 -vv
contract BscTestnetForkTest is Test {
    address internal constant BLAKE2F = address(0x09);
    address internal constant REAL_GROTH16_ADDR = address(0x00000000000000000000000000000000000c0De0);

    // EIP-152 test vector 5 (12 rounds, "abc")
    bytes internal constant VECTOR5_INPUT = hex"0000000c"
        hex"48c9bdf267e6096a3ba7ca8485ae67bb2bf894fe72f36e3cf1361d5f3af54fa5"
        hex"d182e6ad7f520e511f6c3e2b8c68059b6bbd41fbabd9831f79217e1319cde05b"
        hex"6162630000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0300000000000000000000000000000001";

    bytes internal constant VECTOR5_EXPECTED =
        hex"ba80a53f981c4d0d6a2797b69f12f6e94c212f14685ac4b74b12bb6fdbffa2d1"
        hex"7d87c5392aab792dc252d5de4533cc9518d38aa8dbf1925ab92386edd4009923";

    function _loadRealFixture()
        internal
        view
        returns (bytes32 imageId, bytes memory journal, bytes memory seal, bytes32 receiverCommitment)
    {
        string memory json = vm.readFile("./test/fixtures/testnet_real_payment.json");
        imageId = vm.parseJsonBytes32(json, ".imageId");
        journal = vm.parseJsonBytes(json, ".journal");
        seal = vm.parseJsonBytes(json, ".seal");
        receiverCommitment = vm.parseJsonBytes32(json, ".receiverCommitment");
    }

    function _etchRealGroth16Verifier() internal {
        string memory hexCode = vm.readLine("../research/day1/groth16-verifier-3.0.0.runtime.hex");
        bytes memory code = vm.parseBytes(hexCode);
        vm.etch(REAL_GROTH16_ADDR, code);
    }

    function test_bscFork_blake2bPrecompileVector5() public view {
        (bool ok, bytes memory out) = BLAKE2F.staticcall(VECTOR5_INPUT);
        assertTrue(ok, "BLAKE2b precompile call failed");
        assertEq(out, VECTOR5_EXPECTED, "BLAKE2b EIP-152 vector 5 mismatch");
    }

    function test_bscFork_realRiscZeroGroth16Verifier() public {
        _etchRealGroth16Verifier();
        (bytes32 imageId, bytes memory journal, bytes memory seal,) = _loadRealFixture();

        // 1. Direct official RISC Zero Groth16 verify passes on BN254 precompiles
        bytes32 digest = sha256(journal);
        uint256 gasBefore = gasleft();
        IRiscZeroVerifier(REAL_GROTH16_ADDR).verify(seal, imageId, digest);
        uint256 gasUsed = gasBefore - gasleft();
        assertLt(gasUsed, 400_000, "Groth16 verification gas unexpectedly high");

        // 2. Tampered journal must revert VerificationFailed() (0x439cc0cd)
        bytes memory badJournal = bytes.concat(journal);
        badJournal[badJournal.length - 1] = bytes1(uint8(badJournal[badJournal.length - 1]) ^ 0x01);
        bytes32 badDigest = sha256(badJournal);
        vm.expectRevert(bytes4(0x439cc0cd));
        IRiscZeroVerifier(REAL_GROTH16_ADDR).verify(seal, imageId, badDigest);

        // 3. Tampered imageId must revert VerificationFailed() (0x439cc0cd)
        bytes32 badImageId = bytes32(uint256(imageId) ^ 1);
        vm.expectRevert(bytes4(0x439cc0cd));
        IRiscZeroVerifier(REAL_GROTH16_ADDR).verify(seal, badImageId, digest);
    }

    function test_bscFork_realZcashPaymentVerifierEndToEnd() public {
        _etchRealGroth16Verifier();
        (bytes32 imageId, bytes memory journal, bytes memory seal, bytes32 receiverCommitment) = _loadRealFixture();

        (, uint256 branchId, bytes32 anchor, bytes32 paymentRef,, uint256 zatoshi) =
            abi.decode(journal, (uint256, uint256, bytes32, bytes32, bytes32, uint256));

        MockHeaderRelay relay = new MockHeaderRelay(ZcashNetworks.TESTNET, 4_557_440);
        relay.setHeader(anchor, 4_557_390, 1_761_800_000, 423_543_202, true);

        uint32[] memory branches = new uint32[](2);
        branches[0] = uint32(branchId);
        branches[1] = 0x42E13092; // NU8

        bytes4 selector;
        assembly {
            selector := mload(add(seal, 32))
        }
        ZcashPaymentVerifier pv = new ZcashPaymentVerifier(
            relay, IRiscZeroVerifier(REAL_GROTH16_ADDR), selector, imageId, ZcashNetworks.TESTNET, branches
        );

        (ZcashPayment memory payment, uint256 anchorWork) = pv.verify(journal, seal);
        assertEq(payment.branchId, uint32(branchId));
        assertEq(payment.anchor, anchor);
        assertEq(payment.paymentRef, paymentRef);
        assertEq(payment.receiverCommitment, receiverCommitment);
        assertEq(payment.zatoshi, uint64(zatoshi));
        assertEq(payment.zatoshi, 1_000_000); // 0.01 TAZ
        assertEq(anchorWork, 423_543_202);
    }

    function test_bscFork_deployScriptDryRun() public {
        _etchRealGroth16Verifier();
        MockHeaderRelay relay = new MockHeaderRelay(ZcashNetworks.TESTNET, 4_758_600);

        vm.setEnv("ZECKOUT_RELAY", vm.toString(address(relay)));
        vm.setEnv("ZECKOUT_RISC0_VERIFIER", vm.toString(REAL_GROTH16_ADDR));
        vm.setEnv("ZECKOUT_PLAIN_IMAGE_ID", vm.toString(keccak256("nu8-plain-guest")));
        vm.setEnv("ZECKOUT_MASKED_IMAGE_ID", vm.toString(keccak256("nu8-masked-guest")));

        DeployZeckout deployer = new DeployZeckout();
        (ZcashPaymentVerifier pv, ZcashMaskedPaymentVerifier mv, ZeckoutOrders orders) = deployer.run();

        assertEq(pv.relay(), address(relay));
        assertEq(pv.riscZeroVerifier(), REAL_GROTH16_ADDR);
        assertTrue(pv.branchAllowed(0x42E13092));
        assertEq(mv.relay(), address(relay));
        assertEq(address(orders.verifier()), address(pv));
        assertEq(address(orders.maskedVerifier()), address(mv));
        assertEq(address(orders.relay()), address(relay));
    }

    /// @notice Verifies the live deployed v2 Chain-97 stack (Sourcify-verified):
    ///         ownerless RiscZeroGroth16Verifier 3.1.0 (0xe71e6620), ZcashMaskedPaymentVerifier (NU8),
    ///         ZcashHeaderRelay (tip >= 4,762,308), and ZeckoutOrders Order #1 Settled(PaymentProven).
    function test_bscFork_v2LiveChain97StackAndNu8Groth16Proof() public {
        address liveRisc0 = 0xB02f18E3270a2468Be03d1c57DC90e9605Eb19e6;
        address liveRelay = 0xA3Adfe568dc6E6189FB494c3eA9455e7A70aEbE0;
        address liveMasked = 0x62c83ED3b162774b414d56e30C81e8640FD93168;
        address liveOrders = 0x3b25cDec0D652923921B34a9D5Cc261955f2B56b;

        bytes32 order1Id = 0x9c88a1c3e24cd24ef80240947cd8f3c7acf6a356ddab0329982740b9f35bf213;
        bytes32 order3Id = 0x57e89e3151c1ca9b695c0501a8d4f868f41222f3c2ee0b58e9c3b09d7cfcdafd;
        bytes memory journal1 =
            hex"0000000000000000000000000000000000000000000000000000000000000002"
            hex"0000000000000000000000000000000000000000000000000000000042e13092"
            hex"503580713727aea6b2868d62fcc0f638e74225cbbd86600f144cc88ed21f0000"
            hex"e55ae8ab18eb68da024b7e9535855e97365e15e5022a82fa9941b61b7a9d6690"
            hex"8f97ff56096072a9eda55f4cdfee6b3f03c0c0e53b9b4f370aab967f49c8a5c1"
            hex"000000000000000000000000000000000000000000000000aa2426b36266c45f";
        bytes memory seal1 =
            hex"e71e662020fb1ab0773f33ba55a721c2f1a55373248343aa53fc7ae746157bde"
            hex"b4acfaeb270b759a3c23c8be465762e0155a9c94127931b4ab9e7e971f852274"
            hex"313093e714bcac53fd19e94c134f14a78a98a3dcb833f1ec72d8034c419b936d"
            hex"daa5d9391fff9778c3917ae6cc92c4629a9448d651e232fc3a646b2c52afb06c"
            hex"fb65d1a8234b5804682447cb98f63812a1f3519890aa4eb4d0b20359b5784647"
            hex"aa23639d28173cfeb8ca55d89120c07a0092e83e07eecdcf6adceb0cfa1455e6"
            hex"a3e8bb0522c7362876e66d4ab257a76b6f91eebd07659e1e70f4edf93272f738"
            hex"d0caeeb11881b4bd31011c3eeeb3d39da5137204330c5077c557f44640148585"
            hex"4c2f5f55";

        // 1. Live relay tip >= 4,762,308
        (, uint256 tipHeight,) = IZcashHeaderRelayReader(liveRelay).bestChainTip();
        assertGe(tipHeight, 4_762_308, "live relay tip below 4,762,308");

        // 2. Live Order #1 is Settled(PaymentProven) on Chain 97
        IZeckoutOrders.Order memory o1 = ZeckoutOrders(liveOrders).order(order1Id);
        assertEq(uint8(o1.status), uint8(IZeckoutOrders.Status.Settled), "Order #1 not Settled");
        assertEq(
            uint8(o1.settlementKind),
            uint8(IZeckoutOrders.SettlementKind.PaymentProven),
            "Order #1 not PaymentProven"
        );

        // 3. Live ZcashMaskedPaymentVerifier verifies real NU8 Groth16 proof (0xe71e6620)
        (, uint256 anchorWork) = ZcashMaskedPaymentVerifier(liveMasked).verify(journal1, seal1);
        assertGe(anchorWork, 200_000, "anchorWork below minWork");

        // 4. Flipping 1 bit in journal reverts VerificationFailed() (0x439cc0cd) on live RiscZeroGroth16Verifier 3.1.0
        bytes memory badJournal = bytes.concat(journal1);
        badJournal[188] = bytes1(uint8(badJournal[188]) ^ 0x01);
        vm.expectRevert(bytes4(0x439cc0cd));
        ZcashMaskedPaymentVerifier(liveMasked).verify(badJournal, seal1);
        assertEq(ZcashMaskedPaymentVerifier(liveMasked).riscZeroVerifier(), liveRisc0);

        // 5. Replaying Order #1's valid proof into Open Order #3 reverts ReferenceMismatch(bytes32) (0x0a85dcc5)
        vm.expectRevert(
            abi.encodeWithSelector(
                bytes4(0x0a85dcc5),
                bytes32(0xe55ae8ab18eb68da024b7e9535855e97365e15e5022a82fa9941b61b7a9d6690)
            )
        );
        ZeckoutOrders(liveOrders).prove(order3Id, journal1, seal1);

        // 6. Live Order #2 (plain NU8 ZcashPaymentVerifier) is Pending and blocks opener refund() with SettlementIsPending (0x8d4c50e5)
        bytes32 order2Id = 0x78a71ca0d779b6e0409915c3b5ffe75e8b0041d502c0576858b2b3177dffdd84;
        IZeckoutOrders.Order memory o2 = ZeckoutOrders(liveOrders).order(order2Id);
        assertEq(uint8(o2.status), uint8(IZeckoutOrders.Status.Pending), "Order #2 not Pending");
        vm.prank(o2.opener);
        vm.expectRevert(abi.encodeWithSelector(bytes4(0x8d4c50e5), order2Id));
        ZeckoutOrders(liveOrders).refund(order2Id);
    }
}
