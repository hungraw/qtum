// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Qtumd, IQtumdConsumer} from "../Qtumd.sol";

/// Minimal example app: asks Qtumd for a number and keeps heads or tails.
/// Qtumd contracts never change, so a new version has a new address. The owner moves the game to it with
/// `setQtumd`; requests already sent to an older one still get their answer from it.
contract CoinFlip is IQtumdConsumer {
    address public immutable owner;
    Qtumd public qtumd;
    mapping(address => bool) public trusted;
    // Request ids restart at 1 on each Qtumd, so results are kept per Qtumd address.
    mapping(address => mapping(uint256 => bool)) public heads;
    mapping(address => mapping(uint256 => bool)) public settled;

    constructor(Qtumd qtumd_) {
        owner = msg.sender;
        qtumd = qtumd_;
        trusted[address(qtumd_)] = true;
    }

    function setQtumd(Qtumd next) external {
        require(msg.sender == owner, "only owner");
        qtumd = next;
        trusted[address(next)] = true;
    }

    /// Uses Qtumd's default providers, so the game never lists them and needs no redeploy when they change.
    function flip() external payable returns (uint256) {
        return qtumd.request{value: msg.value}(60_000, bytes32(0));
    }

    function onRandom(uint256 id, bytes32 result) external {
        require(trusted[msg.sender], "only qtumd");
        heads[msg.sender][id] = uint256(result) % 2 == 0;
        settled[msg.sender][id] = true;
    }
}
