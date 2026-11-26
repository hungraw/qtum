// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {DrandEvmnet} from "../src/DrandEvmnet.sol";

contract DrandEvmnetTest is Test {
    string json;

    function setUp() public {
        json = vm.readFile("test/fixtures/fixtures.json");
    }

    function _round(uint256 i) internal view returns (uint64 round, bytes memory sig, bytes32 randomness) {
        string memory k = string.concat(".rounds[", vm.toString(i), "]");
        round = uint64(vm.parseJsonUint(json, string.concat(k, ".round")));
        sig = vm.parseJsonBytes(json, string.concat(k, ".signature"));
        randomness = vm.parseJsonBytes32(json, string.concat(k, ".randomness"));
    }

    function verify(uint64 round, bytes memory sig) external view returns (bool) {
        return DrandEvmnet.verify(round, sig);
    }

    function test_realRoundsVerifyAndMatchDrandRandomness() public view {
        for (uint256 i; i < 4; i++) {
            (uint64 round, bytes memory sig, bytes32 randomness) = _round(i);
            assertTrue(DrandEvmnet.verify(round, sig));
            assertEq(DrandEvmnet.randomness(sig), randomness);
        }
    }

    function test_signatureForAnotherRoundFails() public view {
        (uint64 round, bytes memory sig,) = _round(3);
        assertFalse(DrandEvmnet.verify(round + 1, sig));
        assertFalse(DrandEvmnet.verify(round - 1, sig));
    }

    function test_tamperedSignatureFails() public view {
        (uint64 round, bytes memory sig,) = _round(3);
        sig[63] ^= 0x01;
        assertFalse(DrandEvmnet.verify(round, sig));
    }

    function test_wrongLengthFails() public view {
        (uint64 round, bytes memory sig,) = _round(3);
        assertFalse(DrandEvmnet.verify(round, bytes.concat(sig, hex"00")));
        assertFalse(DrandEvmnet.verify(round, ""));
    }

    // An off-curve point must be refused before the pairing precompile, which would burn all forwarded gas.
    function test_offCurvePointFailsCheaply() public view {
        (uint64 round, bytes memory sig,) = _round(3);
        bytes memory bad = bytes.concat(bytes32(uint256(1)), bytes32(uint256(3)));
        uint256 start = gasleft();
        assertFalse(this.verify{gas: 2_000_000}(round, bad));
        assertLt(start - gasleft(), 100_000);
        assertTrue(this.verify{gas: 2_000_000}(round, sig));
    }

    function test_roundAtFollowsDrandSchedule() public pure {
        uint256 g = DrandEvmnet.GENESIS;
        assertEq(DrandEvmnet.roundAt(g), 1);
        assertEq(DrandEvmnet.roundAt(g + 2), 1);
        assertEq(DrandEvmnet.roundAt(g + 3), 2);
        // Round 22731359 was scheduled at genesis + (22731359 - 1) * 3.
        assertEq(DrandEvmnet.roundAt(g + 22731358 * 3), 22731359);
    }
}
