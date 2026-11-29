// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Qtumd, IQtumdConsumer} from "../Qtumd.sol";

/// Minimal example NFT: each mint asks Qtumd for a number, which sets the token's one trait, its rarity.
/// result mod 100: 0-59 Common, 60-89 Rare, 90-98 Epic, 99 Legendary. No setter for Qtumd: a mint whose odds
/// matter should not let its owner swap the randomness source.
contract RarityNFT is IQtumdConsumer {
    string public constant name = "Qtum'd Rarity";
    string public constant symbol = "QRAR";
    uint32 public constant CALLBACK_GAS = 60_000;

    Qtumd public immutable qtumd;
    uint256 public totalSupply;
    mapping(uint256 => address) public ownerOf;
    mapping(address => uint256) public balanceOf;
    /// 0 while waiting for Qtumd, then 1 Common, 2 Rare, 3 Epic, 4 Legendary.
    mapping(uint256 => uint8) public rarity;
    mapping(uint256 => uint256) public tokenOfRequest;

    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    event Revealed(uint256 indexed tokenId, uint8 rarity);

    constructor(Qtumd qtumd_) {
        qtumd = qtumd_;
    }

    /// Pay `qtumd.quote(CALLBACK_GAS)`.
    function mint() external payable returns (uint256 tokenId) {
        tokenId = ++totalSupply;
        ownerOf[tokenId] = msg.sender;
        balanceOf[msg.sender]++;
        tokenOfRequest[qtumd.request{value: msg.value}(CALLBACK_GAS, bytes32(0))] = tokenId;
        emit Transfer(address(0), msg.sender, tokenId);
    }

    function transferFrom(address from, address to, uint256 tokenId) external {
        require(msg.sender == from && ownerOf[tokenId] == from, "not owner");
        require(to != address(0), "zero address");
        ownerOf[tokenId] = to;
        balanceOf[from]--;
        balanceOf[to]++;
        emit Transfer(from, to, tokenId);
    }

    function onRandom(uint256 id, bytes32 result) external {
        require(msg.sender == address(qtumd), "only qtumd");
        uint256 tokenId = tokenOfRequest[id];
        uint256 roll = uint256(result) % 100;
        uint8 r = roll < 60 ? 1 : roll < 90 ? 2 : roll < 99 ? 3 : 4;
        rarity[tokenId] = r;
        emit Revealed(tokenId, r);
    }
}
