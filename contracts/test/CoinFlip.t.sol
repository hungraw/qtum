// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Qtumd} from "../src/Qtumd.sol";
import {CoinFlip} from "../src/examples/CoinFlip.sol";

contract CoinFlipTest is Test {
    address constant OLD = address(0xA1);
    address constant NEW = address(0xB2);

    function test_movesToANewQtumdAndOnlyItCanAnswer() public {
        CoinFlip game = new CoinFlip(Qtumd(payable(OLD)));
        vm.prank(OLD);
        game.onRandom(1, bytes32(uint256(2)));

        vm.prank(address(0xBAD));
        vm.expectRevert("only owner");
        game.setQtumd(Qtumd(payable(NEW)));
        game.setQtumd(Qtumd(payable(NEW)));
        assertEq(address(game.qtumd()), NEW);

        // Request ids restart on the new Qtumd, so its request 1 does not overwrite the old result.
        vm.prank(NEW);
        game.onRandom(1, bytes32(uint256(3)));
        assertTrue(game.heads(OLD, 1));
        assertFalse(game.heads(NEW, 1));

        vm.prank(OLD);
        vm.expectRevert("only qtumd");
        game.onRandom(2, bytes32(0));
    }
}
