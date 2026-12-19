// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {ControlID} from "../src/risc0/groth16/ControlID.sol";
import {RiscZeroGroth16Verifier} from "../src/risc0/groth16/RiscZeroGroth16Verifier.sol";

/// @title DeployRisc0Verifier310
/// @notice Deploys the immutable, ownerless RISC Zero v3.1.0 Groth16 verifier (selector 0xe71e6620)
///         to BSC Testnet (Chain 97) with zero admin/pause keys.
contract DeployRisc0Verifier310 is Script {
    bytes4 public constant EXPECTED_SELECTOR = 0xe71e6620;

    function run() external returns (RiscZeroGroth16Verifier verifier) {
        vm.startBroadcast();
        verifier = new RiscZeroGroth16Verifier(ControlID.CONTROL_ROOT, ControlID.BN254_CONTROL_ID);
        vm.stopBroadcast();

        bytes4 actual = verifier.SELECTOR();
        require(actual == EXPECTED_SELECTOR, "unexpected RISC Zero 3.1.0 selector");

        console2.log("RiscZeroGroth16Verifier (3.1.0):", address(verifier));
        console2.logBytes4(actual);
    }
}
