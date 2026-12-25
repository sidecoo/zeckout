// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Script, console2} from "forge-std/Script.sol";
import {ZcashHeaderRelay} from "../src/relay/ZcashHeaderRelay.sol";

/// @title DeployMainnetLightClient
/// @notice Deploys the zero-custody, read-only Zcash Mainnet NU8 Equihash (200,9) light client
///         (ZcashEquihash library + ZcashHeaderRelay) and verifies consecutive real Zcash Mainnet NU8
///         block headers on-chain via BSC's BLAKE2b precompile (0x09). Holds zero user funds.
contract DeployMainnetLightClient is Script {
    struct CheckpointInput {
        bytes32 cpHash;
        uint256 cpHeight;
        uint32[] times;
        uint32[] bits;
        bytes[] headers;
    }

    function _loadParams() internal view returns (ZcashHeaderRelay.RelayParams memory p) {
        string memory paramsPath = vm.envOr("ZECKOUT_RELAY_PARAMS", string("./config/relay-mainnet.json"));
        string memory paramsJson = vm.readFile(paramsPath);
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
    }

    function _loadCheckpoint() internal view returns (CheckpointInput memory cp) {
        string memory cpPath = vm.envOr("ZECKOUT_RELAY_CHECKPOINT", string("./config/mainnet-checkpoint-nu8.json"));
        string memory cpJson = vm.readFile(cpPath);
        cp.cpHash = vm.parseJsonBytes32(cpJson, ".checkpoint_hash");
        cp.cpHeight = vm.parseJsonUint(cpJson, ".checkpoint_height");
        uint256[] memory rawTimes = vm.parseJsonUintArray(cpJson, ".context_times");
        uint256[] memory rawBits = vm.parseJsonUintArray(cpJson, ".context_bits");
        cp.headers = vm.parseJsonBytesArray(cpJson, ".raw_headers");
        require(rawTimes.length == 113 && rawBits.length == 113, "expected 113 context blocks");
        require(cp.headers.length >= 3 && cp.headers.length <= 8, "expected 3..8 consecutive headers");

        cp.times = new uint32[](rawTimes.length);
        cp.bits = new uint32[](rawBits.length);
        for (uint256 i; i < rawTimes.length; ++i) {
            cp.times[i] = uint32(rawTimes[i]);
            cp.bits[i] = uint32(rawBits[i]);
        }
    }

    function run() external returns (ZcashHeaderRelay relay) {
        ZcashHeaderRelay.RelayParams memory p = _loadParams();
        CheckpointInput memory cp = _loadCheckpoint();

        vm.startBroadcast();
        relay = new ZcashHeaderRelay(p, cp.cpHash, cp.cpHeight, cp.times, cp.bits);
        relay.submitHeaders(cp.headers);
        vm.stopBroadcast();

        (bytes32 tipHash, uint256 tipHeight, uint256 tipWork) = relay.bestChainTip();
        require(tipHeight == cp.cpHeight + cp.headers.length, "relay tip height mismatch");
        require(tipWork > 0, "relay chainWork must be > 0");

        console2.log("ZcashHeaderRelay:", address(relay));
        console2.log("checkpointHeight:", cp.cpHeight);
        console2.log("tipHeight:", tipHeight);
        console2.log("chainWork:", tipWork);
        console2.logBytes32(tipHash);
    }
}
