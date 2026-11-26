// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface IQorePQC {
    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external
        view
        returns (bool);

    function pqcKeyStatus(address account)
        external
        view
        returns (bool registered, uint8 algorithmId, bytes memory pubkey, bool possessionProven);
}

/// QoreChain post-quantum precompiles. A malformed call burns all gas it is given, so each call gets a fixed cap.
library QorePQC {
    address internal constant VERIFY = address(0x0A01);
    address internal constant KEY_STATUS = address(0x0A02);
    uint8 internal constant ML_DSA_87 = 1;

    /// The account's ML-DSA-87 public key, or empty if it has none or never proved possession.
    function keyOf(address account) internal view returns (bytes memory) {
        (bool ok, bytes memory out) =
            KEY_STATUS.staticcall{gas: 300_000}(abi.encodeCall(IQorePQC.pqcKeyStatus, (account)));
        if (!ok || out.length < 160) return "";
        (bool registered, uint8 algorithmId, bytes memory pubkey, bool proven) =
            abi.decode(out, (bool, uint8, bytes, bool));
        if (!registered || !proven || algorithmId != ML_DSA_87) return "";
        return pubkey;
    }

    function verify(bytes memory pubkey, bytes memory signature, bytes memory message) internal view returns (bool) {
        (bool ok, bytes memory out) =
            VERIFY.staticcall{gas: 200_000}(abi.encodeCall(IQorePQC.pqcVerify, (pubkey, signature, message)));
        return ok && out.length == 32 && abi.decode(out, (bool));
    }
}
