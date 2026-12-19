// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {ZcashHeaderRelay} from "../src/relay/ZcashHeaderRelay.sol";

/// @title DeployRelay
/// @notice Deploys ZcashHeaderRelay (adapted from Seam, MIT) for Zcash Testnet on BSC Testnet from ./config/*.json.
contract DeployRelay is Script {
    function run() external returns (ZcashHeaderRelay relay) {
        string memory paramsPath = vm.envOr("ZECKOUT_RELAY_PARAMS", string("./config/relay-testnet.json"));
        string memory cpPath = vm.envOr("ZECKOUT_RELAY_CHECKPOINT", string("./config/testnet-checkpoint-nu8-v2.json"));
        string memory paramsJson = vm.readFile(paramsPath);
        string memory cpJson = vm.readFile(cpPath);

        ZcashHeaderRelay.RelayParams memory p;
        string memory zcashNetwork = vm.parseJsonString(paramsJson, ".zcashNetwork");
        p.networkId = keccak256(bytes(zcashNetwork));
        p.powLimit = vm.parseJsonUint(paramsJson, ".powLimit");
        p.powLimitBits = uint32(vm.parseJsonUint(paramsJson, ".powLimitBits"));
        p.minDifficultyBlocks = vm.parseJsonBool(paramsJson, ".minDifficultyBlocks");
        p.minDifficultyStartHeight = uint32(vm.parseJsonUint(paramsJson, ".minDifficultyStartHeight"));
        p.maxTimeStartHeight = uint32(vm.parseJsonUint(paramsJson, ".maxTimeStartHeight"));
        p.nu7ActivationHeight = uint32(vm.parseJsonUint(paramsJson, ".nu7ActivationHeight"));
        p.preNu7TargetSpacing = uint32(vm.parseJsonUint(paramsJson, ".preNu7TargetSpacing"));
        p.preNu7AveragingWindow = uint32(vm.parseJsonUint(paramsJson, ".preNu7AveragingWindow"));
        p.postNu7TargetSpacing = uint32(vm.parseJsonUint(paramsJson, ".postNu7TargetSpacing"));
        p.postNu7AveragingWindow = uint32(vm.parseJsonUint(paramsJson, ".postNu7AveragingWindow"));
        p.minCheckpointHeight = uint32(vm.parseJsonUint(paramsJson, ".minCheckpointHeight"));

        bytes32 cpHash = vm.parseJsonBytes32(cpJson, ".checkpoint_hash");
        uint256 cpHeight = vm.parseJsonUint(cpJson, ".checkpoint_height");
        uint256[] memory rawTimes = vm.parseJsonUintArray(cpJson, ".context_times");
        uint256[] memory rawBits = vm.parseJsonUintArray(cpJson, ".context_bits");
        require(rawTimes.length == rawBits.length, "context_times and context_bits length mismatch");
        uint32[] memory times = new uint32[](rawTimes.length);
        uint32[] memory bits = new uint32[](rawBits.length);
        for (uint256 i; i < rawTimes.length; ++i) {
            times[i] = uint32(rawTimes[i]);
            bits[i] = uint32(rawBits[i]);
        }

        vm.startBroadcast();
        relay = new ZcashHeaderRelay(p, cpHash, cpHeight, times, bits);
        vm.stopBroadcast();

        console2.log("ZcashHeaderRelay:", address(relay));
        console2.log("checkpointHeight:", cpHeight);
    }
}
