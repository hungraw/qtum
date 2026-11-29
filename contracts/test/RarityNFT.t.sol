// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Qtumd} from "../src/Qtumd.sol";
import {RarityNFT} from "../src/examples/RarityNFT.sol";

contract RarityNFTTest is Test {
    address constant QTUMD = address(0xA1);
    RarityNFT nft;

    function setUp() public {
        nft = new RarityNFT(Qtumd(payable(QTUMD)));
    }

    function mintAs(address who, uint256 requestId) internal returns (uint256) {
        vm.mockCall(QTUMD, abi.encodeWithSelector(Qtumd.request.selector), abi.encode(requestId));
        vm.prank(who);
        return nft.mint();
    }

    // Tier edges from the odds in the contract's comment: 0-59 Common, 60-89 Rare, 90-98 Epic, 99 Legendary.
    function test_rarityFollowsTheResult() public {
        uint256[8] memory rolls = [uint256(59), 60, 89, 90, 98, 99, 100, 199];
        uint8[8] memory tiers = [1, 2, 2, 3, 3, 4, 1, 4];
        for (uint256 i; i < rolls.length; i++) {
            uint256 tokenId = mintAs(address(this), 100 + i);
            vm.prank(QTUMD);
            nft.onRandom(100 + i, bytes32(rolls[i]));
            assertEq(nft.rarity(tokenId), tiers[i]);
        }
    }

    function test_onlyQtumdSetsRarityAndOnlyOwnerTransfers() public {
        uint256 tokenId = mintAs(address(0xB0B), 7);
        assertEq(nft.ownerOf(tokenId), address(0xB0B));

        vm.expectRevert("only qtumd");
        nft.onRandom(7, bytes32(uint256(99)));

        vm.expectRevert("not owner");
        nft.transferFrom(address(0xB0B), address(this), tokenId);
        vm.prank(address(0xB0B));
        nft.transferFrom(address(0xB0B), address(this), tokenId);
        assertEq(nft.ownerOf(tokenId), address(this));
        assertEq(nft.balanceOf(address(0xB0B)), 0);
    }
}
