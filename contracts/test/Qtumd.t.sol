// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {Qtumd, IQtumdConsumer} from "../src/Qtumd.sol";
import {DrandEvmnet} from "../src/DrandEvmnet.sol";
import {MockPQC} from "./MockPQC.sol";

contract Consumer is IQtumdConsumer {
    enum Mode {
        Store,
        Revert,
        Burn
    }

    Mode public mode;
    uint256 public id;
    bytes32 public result;

    function setMode(Mode m) external {
        mode = m;
    }

    function ask(Qtumd q, address[] calldata providers, uint32 gas) external payable returns (uint256) {
        return q.request{value: msg.value}(providers, gas, bytes32(0));
    }

    function onRandom(uint256 id_, bytes32 result_) external {
        if (mode == Mode.Revert) revert("no");
        if (mode == Mode.Burn) {
            while (true) {}
        }
        id = id_;
        result = result_;
    }
}

contract QtumdTest is Test {
    uint256 constant FEE = 0.01 ether;
    MockPQC constant VERIFY = MockPQC(address(0x0A01));
    MockPQC constant KEYS = MockPQC(address(0x0A02));

    string json;
    Qtumd q;
    Consumer app;
    address p1;
    address p2;
    uint64 round;
    bytes roundSig;

    function setUp() public {
        json = vm.readFile("test/fixtures/fixtures.json");
        vm.chainId(vm.parseJsonUint(json, ".chainId"));
        vm.etch(address(VERIFY), type(MockPQC).runtimeCode);
        vm.etch(address(KEYS), type(MockPQC).runtimeCode);
        deployCodeTo("Qtumd.sol:Qtumd", abi.encode(FEE), vm.parseJsonAddress(json, ".qtumd"));
        q = Qtumd(vm.parseJsonAddress(json, ".qtumd"));
        app = new Consumer();

        p1 = vm.parseJsonAddress(json, ".providers[0].address");
        p2 = vm.parseJsonAddress(json, ".providers[1].address");
        for (uint256 i; i < 2; i++) {
            address p = i == 0 ? p1 : p2;
            KEYS.setKey(p, _p(i, "publicKey"), true);
            VERIFY.addValid(_p(i, "publicKey"), _p(i, "setFirst.signature"), _p(i, "setFirst.message"));
            VERIFY.addValid(_p(i, "publicKey"), _p(i, "setSecond.signature"), _p(i, "setSecond.message"));
        }

        round = uint64(vm.parseJsonUint(json, ".expected.round"));
        roundSig = vm.parseJsonBytes(json, ".rounds[3].signature");
        // Requests made now target `round`.
        vm.warp(DrandEvmnet.GENESIS + (round - 1 - q.MIN_LEAD()) * 3);
        vm.deal(address(this), 10 ether);
    }

    function _p(uint256 i, string memory key) internal view returns (bytes memory) {
        return vm.parseJsonBytes(json, string.concat(".providers[", vm.toString(i), "].", key));
    }

    function _value(uint256 i, uint256 k) internal view returns (bytes32) {
        return vm.parseJsonBytes32(json, string.concat(".providers[", vm.toString(i), "].first[", vm.toString(k), "]"));
    }

    function _register(uint256 i) internal {
        q.setAnchor(i == 0 ? p1 : p2, bytes32(_p(i, "setFirst.anchor")), _p(i, "setFirst.signature"));
    }

    function _both() internal view returns (address[] memory a) {
        a = new address[](2);
        (a[0], a[1]) = (p1, p2);
    }

    function _request(uint32 gas) internal returns (uint256) {
        _register(0);
        _register(1);
        return app.ask{value: FEE}(q, _both(), gas);
    }

    function test_fullFlowMatchesIndependentResult() public {
        uint256 id = _request(100_000);
        assertEq(q.getRequest(id).round, round);
        // drand schedules round r at genesis + (r - 1) * 3; it must be at least 6 s after the request.
        assertGe(DrandEvmnet.GENESIS + (round - 1) * 3, block.timestamp + 6);

        q.deliverRound(round, roundSig);
        q.reveal(p1, _value(0, 1));
        q.reveal(p2, _value(1, 1));
        vm.prank(address(0xBEEF));
        q.fulfil(id);

        (Qtumd.Status status, bytes32 result) = q.resultOf(id);
        assertEq(uint256(status), uint256(Qtumd.Status.Fulfilled));
        assertEq(result, vm.parseJsonBytes32(json, ".expected.result"));
        assertEq(app.result(), result);
        assertEq(q.owed(address(0xBEEF)), FEE);
    }

    function test_anchorNeedsTheProvidersSignature() public {
        bytes memory sig = _p(0, "setFirst.signature");
        sig[10] ^= 0x01;
        vm.expectRevert(Qtumd.BadSignature.selector);
        q.setAnchor(p1, bytes32(_p(0, "setFirst.anchor")), sig);

        vm.expectRevert(Qtumd.BadSignature.selector);
        q.setAnchor(p1, keccak256("another anchor"), _p(0, "setFirst.signature"));
    }

    function test_oldAnchorCannotBeSetAgain() public {
        _register(0);
        q.setAnchor(p1, bytes32(_p(0, "setSecond.anchor")), _p(0, "setSecond.signature"));
        vm.expectRevert(Qtumd.BadSignature.selector);
        q.setAnchor(p1, bytes32(_p(0, "setFirst.anchor")), _p(0, "setFirst.signature"));
    }

    function test_anchorNeedsProvenKey() public {
        KEYS.setKey(p1, _p(0, "publicKey"), false);
        vm.expectRevert(Qtumd.NoPostQuantumKey.selector);
        _register(0);
    }

    function test_noAnchorChangeWhileRequestsWait() public {
        uint256 id = _request(0);
        vm.expectRevert(Qtumd.HasPendingRequests.selector);
        q.setAnchor(p1, bytes32(_p(0, "setSecond.anchor")), _p(0, "setSecond.signature"));

        q.reveal(p1, _value(0, 1));
        q.setAnchor(p1, bytes32(_p(0, "setSecond.anchor")), _p(0, "setSecond.signature"));
        assertEq(uint256(q.getRequest(id).status), uint256(Qtumd.Status.Pending));
    }

    function test_revealMustBeTheNextValue() public {
        _register(0);
        vm.expectRevert(Qtumd.BadReveal.selector);
        q.reveal(p1, _value(0, 2));

        q.reveal(p1, _value(0, 1));
        vm.expectRevert(Qtumd.BadReveal.selector);
        q.reveal(p1, _value(0, 1));
        q.reveal(p1, _value(0, 2));
        assertEq(q.revealedValue(p1, 2), _value(0, 2));
    }

    function test_fulfilWaitsForRoundAndEveryReveal() public {
        uint256 id = _request(0);
        vm.expectRevert(Qtumd.RoundNotDelivered.selector);
        q.fulfil(id);

        q.deliverRound(round, roundSig);
        q.reveal(p1, _value(0, 1));
        vm.expectRevert(abi.encodeWithSelector(Qtumd.NotRevealed.selector, p2));
        q.fulfil(id);

        q.reveal(p2, _value(1, 1));
        q.fulfil(id);
        vm.expectRevert(Qtumd.NotPending.selector);
        q.fulfil(id);
    }

    function test_requestAfterRevealUsesTheNextValue() public {
        uint256 first = _request(0);
        q.reveal(p1, _value(0, 1));
        q.reveal(p2, _value(1, 1));
        uint256 second = app.ask{value: FEE}(q, _both(), 0);
        assertEq(q.getRequest(first).picks[0].seq, 1);
        assertEq(q.getRequest(second).picks[0].seq, 2);
    }

    function test_deliverRejectsAWrongStamp() public {
        vm.expectRevert(Qtumd.BadSignature.selector);
        q.deliverRound(round + 1, roundSig);
    }

    function test_requestChecksItsInputs() public {
        _register(0);
        _register(1);
        address[] memory a = _both();

        vm.expectRevert(Qtumd.WrongFee.selector);
        q.request{value: FEE - 1}(a, 0, 0);

        (a[0], a[1]) = (p2, p1);
        vm.expectRevert(Qtumd.BadProviders.selector);
        q.request{value: FEE}(a, 0, 0);

        a[0] = p1;
        a[1] = p1;
        vm.expectRevert(Qtumd.BadProviders.selector);
        q.request{value: FEE}(a, 0, 0);

        a[1] = address(0x4444444444444444444444444444444444444444);
        vm.expectRevert(abi.encodeWithSelector(Qtumd.ProviderUnavailable.selector, a[1]));
        q.request{value: FEE}(a, 0, 0);

        uint32 tooHigh = q.MAX_CALLBACK_GAS() + 1;
        vm.expectRevert(Qtumd.CallbackGasTooHigh.selector);
        q.request{value: FEE}(_both(), tooHigh, 0);
    }

    function test_failingCallbackStillStoresResult() public {
        app.setMode(Consumer.Mode.Revert);
        uint256 id = _request(100_000);
        q.deliverRound(round, roundSig);
        q.reveal(p1, _value(0, 1));
        q.reveal(p2, _value(1, 1));
        q.fulfil(id);
        (Qtumd.Status status,) = q.resultOf(id);
        assertEq(uint256(status), uint256(Qtumd.Status.Fulfilled));
    }

    function test_callbackGetsOnlyItsGasAndCannotBeStarved() public {
        app.setMode(Consumer.Mode.Burn);
        uint256 id = _request(100_000);
        q.deliverRound(round, roundSig);
        q.reveal(p1, _value(0, 1));
        q.reveal(p2, _value(1, 1));

        vm.expectRevert(Qtumd.NotEnoughGas.selector);
        q.fulfil{gas: 90_000}(id);

        // Uncapped, the burner would take nearly all of the 1,000,000 forwarded.
        uint256 start = gasleft();
        q.fulfil{gas: 1_000_000}(id);
        assertLt(start - gasleft(), 300_000);
    }

    function test_expireKillsOnlyTheWithholdingProvider() public {
        uint256 id = _request(0);
        q.deliverRound(round, roundSig);
        q.reveal(p1, _value(0, 1));

        vm.warp(block.timestamp + (q.MIN_LEAD() + q.EXPIRY()) * 3);
        vm.expectRevert(Qtumd.NotExpired.selector);
        q.expire(id);

        vm.warp(block.timestamp + 3);
        q.expire(id);
        (,,,, bool p1Dead) = q.providers(p1);
        (,,,, bool p2Dead) = q.providers(p2);
        assertFalse(p1Dead);
        assertTrue(p2Dead);
        assertEq(q.owed(address(app)), FEE);

        vm.expectRevert(abi.encodeWithSelector(Qtumd.ProviderUnavailable.selector, p2));
        app.ask{value: FEE}(q, _both(), 0);
    }

    function test_expireNeverBlamesProvidersForAMissingRound() public {
        uint256 id = _request(0);
        q.reveal(p1, _value(0, 1));
        q.reveal(p2, _value(1, 1));
        vm.warp(block.timestamp + (q.MIN_LEAD() + q.EXPIRY() + 1) * 3);
        vm.expectRevert(Qtumd.NotExpired.selector);
        q.expire(id);
    }

    function test_withdrawPaysWhatIsOwed() public {
        uint256 id = _request(0);
        q.deliverRound(round, roundSig);
        q.reveal(p1, _value(0, 1));
        q.reveal(p2, _value(1, 1));
        vm.prank(address(0xBEEF));
        q.fulfil(id);
        vm.prank(address(0xBEEF));
        q.withdraw();
        assertEq(address(0xBEEF).balance, FEE);
        assertEq(q.owed(address(0xBEEF)), 0);
    }

    /// Any honest hash chain is accepted step by step; any other value is refused.
    function testFuzz_revealAcceptsOnlyTheChain(bytes32 seed, bytes32 wrong, uint8 length) public {
        length = uint8(bound(length, 1, 20));
        bytes32[] memory v = new bytes32[](length + 1);
        v[length] = seed;
        for (uint256 k = length; k > 0; k--) {
            v[k - 1] = keccak256(abi.encode(v[k]));
        }
        // This test is about reveals, so the anchor's signature is simply accepted by the stand-in.
        VERIFY.addValid(_p(0, "publicKey"), hex"01", q.anchorMessage(p1, v[0], 0));
        q.setAnchor(p1, v[0], hex"01");

        for (uint256 k = 1; k <= length; k++) {
            if (wrong != v[k]) {
                vm.expectRevert(Qtumd.BadReveal.selector);
                q.reveal(p1, wrong);
            }
            q.reveal(p1, v[k]);
        }
    }
}
