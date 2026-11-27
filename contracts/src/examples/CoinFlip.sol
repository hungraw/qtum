// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Qtumd, IQtumdConsumer} from "../Qtumd.sol";

/// Minimal example app: asks Qtumd for a number and keeps heads or tails.
contract CoinFlip is IQtumdConsumer {
    Qtumd public immutable qtumd;
    mapping(uint256 => bool) public heads;
    mapping(uint256 => bool) public settled;

    constructor(Qtumd qtumd_) {
        qtumd = qtumd_;
    }

    /// Uses Qtumd's default providers, so the game never lists them and needs no redeploy when they change.
    function flip() external payable returns (uint256) {
        return qtumd.request{value: msg.value}(60_000, bytes32(0));
    }

    function onRandom(uint256 id, bytes32 result) external {
        require(msg.sender == address(qtumd), "only qtumd");
        heads[id] = uint256(result) % 2 == 0;
        settled[id] = true;
    }
}
