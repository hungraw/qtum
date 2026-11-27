// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Qtumd} from "../src/Qtumd.sol";
import {CoinFlip} from "../src/examples/CoinFlip.sol";

contract CoinFlipTest is Test {
    address constant OLD = address(0xA1);
    address constant NEW = address(0xB2);

    function test_movesToANewQtumdAndStillTakesOldAnswers() public {
        CoinFlip game = new CoinFlip(Qtumd(payable(OLD)));

        vm.prank(address(0xBAD));
        vm.expectRevert("only owner");
        game.setQtumd(Qtumd(payable(NEW)));
        game.setQtumd(Qtumd(payable(NEW)));
        assertEq(address(game.qtumd()), NEW);

        // Both Qtumds answer their own request 1 and neither overwrites the other.
        vm.prank(OLD);
        game.onRandom(1, bytes32(uint256(2)));
        vm.prank(NEW);
        game.onRandom(1, bytes32(uint256(3)));
        assertTrue(game.heads(OLD, 1));
        assertFalse(game.heads(NEW, 1));
        assertTrue(game.settled(OLD, 1) && game.settled(NEW, 1));

        vm.prank(address(0xBAD));
        vm.expectRevert("only qtumd");
        game.onRandom(2, bytes32(0));
    }
}
