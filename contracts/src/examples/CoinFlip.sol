// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Qtumd, IQtumdConsumer} from "../Qtumd.sol";

/// Minimal example app: asks Qtumd for a number and keeps heads or tails.
/// Qtumd contracts never change, so a new version has a new address. The owner moves the game to it with
/// `setQtumd`, once no request is waiting: only the current Qtumd can answer. Players trust the owner not to point
/// the game at a fake Qtumd; a game whose players should not have to would delay the change, or have no setter.
contract CoinFlip is IQtumdConsumer {
    address public immutable owner;
    Qtumd public qtumd;
    // Request ids restart at 1 on each Qtumd, so results are kept per Qtumd address.
    mapping(address => mapping(uint256 => bool)) public heads;
    mapping(address => mapping(uint256 => bool)) public settled;

    constructor(Qtumd qtumd_) {
        owner = msg.sender;
        qtumd = qtumd_;
    }

    function setQtumd(Qtumd next) external {
        require(msg.sender == owner, "only owner");
        qtumd = next;
    }

    /// Uses Qtumd's default providers, so the game never lists them and needs no redeploy when they change.
    function flip() external payable returns (uint256) {
        return qtumd.request{value: msg.value}(60_000, bytes32(0));
    }

    function onRandom(uint256 id, bytes32 result) external {
        require(msg.sender == address(qtumd), "only qtumd");
        heads[msg.sender][id] = uint256(result) % 2 == 0;
        settled[msg.sender][id] = true;
    }
}
