// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {BLS} from "./vendor/randa-mu/BLS.sol";

/// drand "evmnet" beacon (bls-bn254-unchained-on-g1), https://api.drand.sh/v2/beacons/evmnet/info
library DrandEvmnet {
    uint256 internal constant GENESIS = 1727521075;
    uint256 internal constant PERIOD = 3;

    bytes internal constant DST = "BLS_SIG_BN254G1_XMD:KECCAK-256_SVDW_RO_NUL_";
    bytes internal constant PUBLIC_KEY =
        hex"07e1d1d335df83fa98462005690372c643340060d205306a9aa8106b6bd0b3820557ec32c2ad488e4d4f6008f89a346f18492092ccc0d594610de2732c8b808f0095685ae3a85ba243747b1b2f426049010f6b73a0cf1d389351d5aaaa1047f6297d3a4f9749b33eb2d904c9d9ebf17224150ddd7abd7567a9bec6c74480ee0b";

    /// Latest round whose scheduled time is at or before `timestamp`.
    function roundAt(uint256 timestamp) internal pure returns (uint64) {
        return uint64((timestamp - GENESIS) / PERIOD + 1);
    }

    /// When drand schedules `round`. It is published a little later.
    function roundTime(uint64 round) internal pure returns (uint256) {
        return GENESIS + (uint256(round) - 1) * PERIOD;
    }

    /// Returns false for any input that is not drand's signature for `round`.
    function verify(uint64 round, bytes memory signature) internal view returns (bool) {
        if (signature.length != 64) return false;
        BLS.PointG1 memory sig = BLS.g1Unmarshal(signature);
        // Checked before pairing: an off-curve point makes the precompile burn all forwarded gas.
        if (!BLS.isValidSignature([sig.x, sig.y])) return false;
        bytes memory message = abi.encodePacked(keccak256(abi.encodePacked(round)));
        (bool pairingOk, bool callOk) =
            BLS.verifySingle(sig, BLS.g2Unmarshal(PUBLIC_KEY), BLS.hashToPoint(DST, message));
        return pairingOk && callOk;
    }

    function randomness(bytes memory signature) internal pure returns (bytes32) {
        return sha256(signature);
    }
}
