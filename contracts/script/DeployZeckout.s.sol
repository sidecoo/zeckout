// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {ZeckoutOrders} from "../src/ZeckoutOrders.sol";
import {ZcashPaymentVerifier} from "../src/ZcashPaymentVerifier.sol";
import {ZcashMaskedPaymentVerifier} from "../src/ZcashMaskedPaymentVerifier.sol";
import {IZcashHeaderRelayReader, ZcashNetworks} from "../src/interfaces/IZcashHeaderRelayReader.sol";
import {IRiscZeroVerifier} from "../src/interfaces/IRiscZeroVerifier.sol";
import {IZcashMaskedPaymentVerifier} from "../src/interfaces/IZcashMaskedPaymentVerifier.sol";

/// @title DeployZeckout
/// @notice BSC Testnet deployment script for Zeckout payment verifiers and ZeckoutOrders.
///         Dry-run against BSC testnet fork without --broadcast:
///           forge script script/DeployZeckout.s.sol --fork-url https://data-seed-prebsc-1-s1.bnbchain.org:8545 -vv
contract DeployZeckout is Script {
    uint32 internal constant NU8_BRANCH_ID = 0x42E13092;
    bytes4 internal constant GROTH16_3_1_0_SELECTOR = 0xe71e6620;

    struct DeployConfig {
        address relay;
        address riscZeroVerifier;
        bytes4 riscZeroSelector;
        bytes32 plainImageId;
        bytes32 maskedImageId; // bytes32(0) to skip masked verifier
        uint256 minWork;
        uint64 finalizeDepth;
        uint64 finalizeDelay;
        uint64 proveGrace;
        uint64 stallGrace;
    }

    function run()
        external
        returns (
            ZcashPaymentVerifier plainVerifier,
            ZcashMaskedPaymentVerifier maskedVerifier,
            ZeckoutOrders orders
        )
    {
        DeployConfig memory cfg = _loadConfig();

        uint32[] memory branches = new uint32[](1);
        branches[0] = NU8_BRANCH_ID;

        vm.startBroadcast();

        plainVerifier = new ZcashPaymentVerifier(
            IZcashHeaderRelayReader(cfg.relay),
            IRiscZeroVerifier(cfg.riscZeroVerifier),
            cfg.riscZeroSelector,
            cfg.plainImageId,
            ZcashNetworks.TESTNET,
            branches
        );

        if (cfg.maskedImageId != bytes32(0)) {
            maskedVerifier = new ZcashMaskedPaymentVerifier(
                IZcashHeaderRelayReader(cfg.relay),
                IRiscZeroVerifier(cfg.riscZeroVerifier),
                cfg.riscZeroSelector,
                cfg.maskedImageId,
                ZcashNetworks.TESTNET,
                branches
            );
        }

        orders = new ZeckoutOrders(
            plainVerifier,
            IZcashMaskedPaymentVerifier(address(maskedVerifier)),
            cfg.minWork,
            cfg.finalizeDepth,
            cfg.finalizeDelay,
            cfg.proveGrace,
            cfg.stallGrace
        );

        vm.stopBroadcast();

        console2.log("ZcashPaymentVerifier:", address(plainVerifier));
        console2.log("ZcashMaskedPaymentVerifier:", address(maskedVerifier));
        console2.log("ZeckoutOrders:", address(orders));
    }

    function _loadConfig() internal view returns (DeployConfig memory cfg) {
        cfg.relay = vm.envAddress("ZECKOUT_RELAY");
        cfg.riscZeroVerifier = vm.envAddress("ZECKOUT_RISC0_VERIFIER");
        cfg.riscZeroSelector = bytes4(vm.envOr("ZECKOUT_RISC0_SELECTOR", bytes32(GROTH16_3_1_0_SELECTOR)));
        cfg.plainImageId = vm.envBytes32("ZECKOUT_PLAIN_IMAGE_ID");
        cfg.maskedImageId = vm.envOr("ZECKOUT_MASKED_IMAGE_ID", bytes32(0));
        cfg.minWork = vm.envOr("ZECKOUT_MIN_WORK", uint256(1_000_000));
        cfg.finalizeDepth = uint64(vm.envOr("ZECKOUT_FINALIZE_DEPTH", uint256(6)));
        cfg.finalizeDelay = uint64(vm.envOr("ZECKOUT_FINALIZE_DELAY", uint256(150)));
        cfg.proveGrace = uint64(vm.envOr("ZECKOUT_PROVE_GRACE", uint256(1 days)));
        // ZK-RT-04: enforce >= 24h stall grace floor so short relay outages never bypass finalizeDepth
        cfg.stallGrace = uint64(vm.envOr("ZECKOUT_STALL_GRACE", uint256(24 hours)));
    }
}
