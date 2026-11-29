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

    function ask(Qtumd q, uint32 gas) external payable returns (uint256) {
        return q.request{value: msg.value}(gas, bytes32(0));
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
    uint256 constant GAS_PRICE = 150 gwei;
    MockPQC constant VERIFY = MockPQC(address(0x0A01));
    MockPQC constant KEYS = MockPQC(address(0x0A02));
    address constant ADMIN = address(0xAD);

    string json;
    Qtumd q;
    Consumer app;
    address p1;
    address p2;
    uint64 round;
    uint256 roundTime;
    bytes roundSig;

    function setUp() public {
        json = vm.readFile("test/fixtures/fixtures.json");
        vm.chainId(vm.parseJsonUint(json, ".chainId"));
        vm.etch(address(VERIFY), type(MockPQC).runtimeCode);
        vm.etch(address(KEYS), type(MockPQC).runtimeCode);
        p1 = vm.parseJsonAddress(json, ".providers[0].address");
        p2 = vm.parseJsonAddress(json, ".providers[1].address");
        deployCodeTo("Qtumd.sol:Qtumd", abi.encode(FEE, GAS_PRICE, ADMIN, _both()), vm.parseJsonAddress(json, ".qtumd"));
        q = Qtumd(vm.parseJsonAddress(json, ".qtumd"));
        app = new Consumer();

        for (uint256 i; i < 2; i++) {
            address p = i == 0 ? p1 : p2;
            KEYS.setKey(p, _p(i, "publicKey"), true);
            VERIFY.addValid(_p(i, "publicKey"), _p(i, "setFirst.signature"), _p(i, "setFirst.message"));
            VERIFY.addValid(_p(i, "publicKey"), _p(i, "setSecond.signature"), _p(i, "setSecond.message"));
        }

        round = uint64(vm.parseJsonUint(json, ".expected.round"));
        roundSig = vm.parseJsonBytes(json, ".rounds[3].signature");
        // drand schedules round r at genesis + (r - 1) * 3. A request 8 s before that targets `round`,
        // and reveals count until 3 s before it.
        roundTime = DrandEvmnet.GENESIS + (round - 1) * 3;
        vm.warp(roundTime - 8);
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

    function _next(address p) internal view returns (uint64) {
        (, uint64 revealed,,,) = q.providers(p);
        return revealed + 1;
    }

    function _one(bytes32 v) internal pure returns (bytes32[] memory a) {
        a = new bytes32[](1);
        a[0] = v;
    }

    function _both() internal view returns (address[] memory a) {
        a = new address[](2);
        (a[0], a[1]) = (p1, p2);
    }

    function _request(uint32 gas) internal returns (uint256) {
        _register(0);
        _register(1);
        return app.ask{value: FEE + gas * GAS_PRICE}(q, gas);
    }

    function _revealBoth() internal {
        q.reveal(p1, _next(p1), _one(_value(0, 1)));
        q.reveal(p2, _next(p2), _one(_value(1, 1)));
    }

    function _deliverAndWait() internal {
        q.deliverRound(round, roundSig);
        vm.warp(roundTime);
    }

    function test_fullFlowMatchesIndependentResult() public {
        uint256 id = _request(100_000);
        assertEq(q.getRequest(id).round, round);
        _revealBoth();
        _deliverAndWait();
        vm.prank(address(0xBEEF));
        q.fulfil(id);

        (Qtumd.Status status, bytes32 result) = q.resultOf(id);
        assertEq(uint256(status), uint256(Qtumd.Status.Fulfilled));
        assertEq(result, vm.parseJsonBytes32(json, ".expected.result"));
        assertEq(app.result(), result);
        // 100,000 callback gas at 150 gwei is 0.015 QOR on top of the fee, paid to whoever fulfils.
        assertEq(q.owed(address(0xBEEF)), 0.025 ether);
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

    /// A provider can change its list only once no value tied to a request can still count, then the skipped
    /// value counts as zero and the new list starts after it.
    function test_noAnchorChangeWhileRequestsWait() public {
        _request(0);
        vm.warp(roundTime - 3);
        vm.expectRevert(Qtumd.HasPendingRequests.selector);
        q.setAnchor(p1, bytes32(_p(0, "setSecond.anchor")), _p(0, "setSecond.signature"));

        vm.warp(roundTime - 2);
        q.setAnchor(p1, bytes32(_p(0, "setSecond.anchor")), _p(0, "setSecond.signature"));
        uint256 next = app.ask{value: FEE}(q, 0);
        assertEq(q.getRequest(next).picks[0].seq, 2);
        q.reveal(p1, _next(p1), _one(vm.parseJsonBytes32(json, ".providers[0].second[1]")));
        assertEq(q.revealedValue(p1, 2), vm.parseJsonBytes32(json, ".providers[0].second[1]"));
    }

    function test_revealMustBeTheNextValue() public {
        _register(0);
        vm.expectRevert(Qtumd.BadReveal.selector);
        q.reveal(p1, 1, _one(_value(0, 2)));
        vm.expectRevert(Qtumd.BadReveal.selector);
        q.reveal(p1, 2, _one(_value(0, 1)));

        q.reveal(p1, 1, _one(_value(0, 1)));
        // Value 1 again is skipped, not an error; as value 2 it is refused.
        q.reveal(p1, 1, _one(_value(0, 1)));
        vm.expectRevert(Qtumd.BadReveal.selector);
        q.reveal(p1, 2, _one(_value(0, 1)));
        q.reveal(p1, 2, _one(_value(0, 2)));
        assertEq(q.revealedValue(p1, 2), _value(0, 2));
    }

    /// Every second of the round's 3 s cycle: the round is 5 to 8 s after the request, never out yet.
    function test_requestTargetsARoundNotYetOut() public {
        _register(0);
        _register(1);
        for (uint256 t = roundTime - 8; t < roundTime - 5; t++) {
            vm.warp(t);
            uint256 at = DrandEvmnet.roundTime(q.getRequest(app.ask{value: FEE}(q, 0)).round);
            assertGt(at, t + 5);
            assertLe(at, t + 8);
        }
    }

    function test_lateRevealIsLeftOut() public {
        uint256 id = _request(0);
        // Exactly at the deadline still counts; one second later does not.
        vm.warp(roundTime - 3);
        q.reveal(p1, _next(p1), _one(_value(0, 1)));
        vm.warp(roundTime - 2);
        q.reveal(p2, _next(p2), _one(_value(1, 1)));
        _deliverAndWait();
        q.fulfil(id);

        (, bytes32 result) = q.resultOf(id);
        assertEq(result, vm.parseJsonBytes32(json, ".expected.resultSecondLate"));
        (, uint256 counted) = q.valuesOf(id);
        assertEq(counted, 1);
    }

    function test_fulfilWaitsForRoundAndDeadline() public {
        uint256 id = _request(0);
        vm.expectRevert(Qtumd.RoundNotDelivered.selector);
        q.fulfil(id);

        q.deliverRound(round, roundSig);
        vm.warp(roundTime - 3);
        vm.expectRevert(Qtumd.TooEarly.selector);
        q.fulfil(id);

        // Nobody revealed: the result still comes, from drand alone.
        vm.warp(roundTime - 2);
        q.fulfil(id);
        vm.expectRevert(Qtumd.NotPending.selector);
        q.fulfil(id);
    }

    /// Two requests never share a value, revealed or not: a pending reveal can be read from the mempool.
    function test_everyRequestGetsAFreshValue() public {
        uint256 first = _request(0);
        uint256 second = app.ask{value: FEE}(q, 0);
        _revealBoth();
        uint256 third = app.ask{value: FEE}(q, 0);
        assertEq(q.getRequest(first).picks[0].seq, 1);
        assertEq(q.getRequest(second).picks[0].seq, 2);
        assertEq(q.getRequest(third).picks[0].seq, 3);
    }

    function test_firstRequestWithATagIsKept() public {
        _register(0);
        _register(1);
        uint256 first = q.request{value: FEE}(0, keccak256("list"));
        q.request{value: FEE}(0, keccak256("list"));
        q.request{value: FEE}(0, 0);
        assertEq(q.firstWithTag(keccak256("list")), first);
        assertEq(q.firstWithTag(0), 0);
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
        q.requestWith{value: FEE - 1}(a, 0, 0);
        vm.expectRevert(Qtumd.WrongFee.selector);
        q.requestWith{value: FEE + 1}(a, 0, 0);

        (a[0], a[1]) = (p2, p1);
        vm.expectRevert(Qtumd.BadProviders.selector);
        q.requestWith{value: FEE}(a, 0, 0);

        a[0] = p1;
        a[1] = p1;
        vm.expectRevert(Qtumd.BadProviders.selector);
        q.requestWith{value: FEE}(a, 0, 0);

        a[1] = address(0x4444444444444444444444444444444444444444);
        vm.expectRevert(abi.encodeWithSelector(Qtumd.ProviderUnavailable.selector, a[1]));
        q.requestWith{value: FEE}(a, 0, 0);

        vm.expectRevert(Qtumd.WrongFee.selector);
        q.request{value: FEE}(100_000, 0);

        uint32 tooHigh = q.MAX_CALLBACK_GAS() + 1;
        vm.expectRevert(Qtumd.CallbackGasTooHigh.selector);
        q.request{value: FEE}(tooHigh, 0);
    }

    /// No provider would leave a result to drand alone, which a quantum computer could work out early.
    function test_aRequestNeedsOneToFourProviders() public {
        vm.expectRevert(Qtumd.BadProviders.selector);
        q.requestWith{value: FEE}(new address[](0), 0, 0);

        address[] memory five = new address[](5);
        for (uint256 i; i < 5; i++) five[i] = address(uint160(i + 1));
        vm.expectRevert(Qtumd.BadProviders.selector);
        q.requestWith{value: FEE}(five, 0, 0);
    }

    function test_failingCallbackStillStoresResult() public {
        app.setMode(Consumer.Mode.Revert);
        uint256 id = _request(100_000);
        _revealBoth();
        _deliverAndWait();
        q.fulfil(id);
        (Qtumd.Status status,) = q.resultOf(id);
        assertEq(uint256(status), uint256(Qtumd.Status.Fulfilled));
    }

    function test_callbackGetsOnlyItsGasAndCannotBeStarved() public {
        app.setMode(Consumer.Mode.Burn);
        uint256 id = _request(100_000);
        _revealBoth();
        _deliverAndWait();

        vm.expectRevert(Qtumd.NotEnoughGas.selector);
        q.fulfil{gas: 90_000}(id);

        // Uncapped, the burner would take nearly all of the 1,000,000 forwarded.
        uint256 start = gasleft();
        q.fulfil{gas: 1_000_000}(id);
        assertLt(start - gasleft(), 300_000);
    }

    function test_defaultsChangeOnlyWithAdminSignatureAndAfterADay() public {
        _register(0);
        address[] memory one = new address[](1);
        one[0] = p1;
        // The message and signature come from the fixture, built outside the contract.
        bytes memory sig = vm.parseJsonBytes(json, ".admin.signature");
        KEYS.setKey(ADMIN, vm.parseJsonBytes(json, ".admin.publicKey"), true);
        VERIFY.addValid(vm.parseJsonBytes(json, ".admin.publicKey"), sig, vm.parseJsonBytes(json, ".admin.message"));

        address[] memory unregistered = new address[](1);
        unregistered[0] = p2;
        vm.expectRevert(abi.encodeWithSelector(Qtumd.ProviderUnavailable.selector, p2));
        q.proposeDefaults(unregistered, sig);
        vm.expectRevert(Qtumd.BadSignature.selector);
        q.proposeDefaults(one, hex"02");
        q.proposeDefaults(one, sig);
        vm.expectRevert(Qtumd.BadSignature.selector);
        q.proposeDefaults(one, sig);

        vm.warp(vm.getBlockTimestamp() + 1 days - 1);
        vm.expectRevert(Qtumd.TooEarly.selector);
        q.applyDefaults();
        vm.warp(vm.getBlockTimestamp() + 1);
        q.applyDefaults();
        assertEq(q.getRequest(app.ask{value: FEE}(q, 0)).picks.length, 1);
        // A second apply would set an empty list: requests with no provider at all.
        vm.expectRevert(Qtumd.TooEarly.selector);
        q.applyDefaults();
    }

    function test_withdrawPaysWhatIsOwed() public {
        uint256 id = _request(0);
        _revealBoth();
        _deliverAndWait();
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

        bytes32[] memory batch = new bytes32[](length);
        for (uint256 k = 1; k <= length; k++) {
            batch[k - 1] = v[k];
        }
        // A wrong value anywhere in a batch refuses the whole batch.
        uint256 at = uint256(seed) % length;
        if (wrong != batch[at]) {
            bytes32 right = batch[at];
            batch[at] = wrong;
            vm.expectRevert(Qtumd.BadReveal.selector);
            q.reveal(p1, 1, batch);
            batch[at] = right;
        }
        q.reveal(p1, 1, batch);
        (bytes32 head, uint64 revealed,,,) = q.providers(p1);
        assertEq(head, seed);
        assertEq(revealed, length);
        for (uint256 k = 1; k <= length; k++) {
            assertEq(q.revealedValue(p1, uint64(k)), v[k]);
        }
    }

    /// A flood of requests ties a later request to a value far down each list; one reveal per provider still
    /// gets every value in before the deadline.
    function test_oneRevealCatchesUpABacklog() public {
        _register(0);
        _register(1);
        for (uint256 i; i < 5; i++) {
            q.request{value: FEE}(0, bytes32(0));
        }
        uint256 target = q.request{value: FEE}(0, bytes32(0));
        assertEq(q.getRequest(target).picks[0].seq, 6);
        bytes32[] memory a = new bytes32[](6);
        bytes32[] memory b = new bytes32[](6);
        for (uint256 k = 1; k <= 6; k++) {
            (a[k - 1], b[k - 1]) = (_value(0, k), _value(1, k));
        }
        // Someone copies the first values of our pending batch and gets them in first: the batch still lands.
        bytes32[] memory prefix = new bytes32[](4);
        for (uint256 k; k < 4; k++) {
            prefix[k] = a[k];
        }
        q.reveal(p1, 1, prefix);
        q.reveal(p1, 1, a);
        q.reveal(p2, 1, b);
        vm.expectRevert(Qtumd.BadReveal.selector);
        q.reveal(p2, 8, b);
        _deliverAndWait();
        (, uint256 counted) = q.valuesOf(target);
        assertEq(counted, 2);
    }
}
