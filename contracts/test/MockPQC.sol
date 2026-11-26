// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// Stand-in for QoreChain's 0x0A01 and 0x0A02 precompiles, which do not exist in a local EVM.
/// It accepts only (key, signature, message) triples the test registers, and those come from
/// fixtures already checked by a real ML-DSA-87 library. The live tests check the real precompiles.
contract MockPQC {
    mapping(bytes32 => bool) public known;
    mapping(address => bytes) public keys;
    mapping(address => bool) public proven;

    function addValid(bytes calldata pubkey, bytes calldata signature, bytes calldata message) external {
        known[keccak256(abi.encode(pubkey, signature, message))] = true;
    }

    function setKey(address account, bytes calldata pubkey, bool possessionProven) external {
        keys[account] = pubkey;
        proven[account] = possessionProven;
    }

    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external
        view
        returns (bool)
    {
        return known[keccak256(abi.encode(pubkey, signature, message))];
    }

    function pqcKeyStatus(address account) external view returns (bool, uint8, bytes memory, bool) {
        bytes memory key = keys[account];
        return (key.length > 0, key.length > 0 ? 1 : 0, key, proven[account]);
    }
}
