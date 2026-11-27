// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {DrandEvmnet} from "./DrandEvmnet.sol";
import {QorePQC} from "./QorePQC.sol";

/// Implement to receive results. Check that msg.sender is the Qtumd contract.
interface IQtumdConsumer {
    function onRandom(uint256 id, bytes32 result) external;
}

/// Random numbers mixed from a drand round and the hash-list values of up to four providers.
/// drand keeps results unpredictable today; one honest provider keeps them unpredictable after Q-Day.
/// Providers reveal before the round: a value revealed after the deadline is left out, so nobody can hold up a result.
contract Qtumd {
    enum Status {
        None,
        Pending,
        Fulfilled
    }

    /// `head` is the provider's last revealed value (or its anchor). The next reveal must hash to it.
    /// `boundUntil` is the reveal deadline of the latest request tied to one of its values.
    struct Provider {
        bytes32 head;
        uint64 revealed;
        uint64 bound;
        uint64 nonce;
        uint64 boundUntil;
    }

    struct Pick {
        address provider;
        uint64 seq;
    }

    struct Request {
        address requester;
        uint64 round;
        uint32 callbackGas;
        Status status;
        bytes32 result;
        Pick[] picks;
    }

    /// A transaction can land in a block up to about 2 s after the block's timestamp (1.85 s at most over 100
    /// measured). Anything that must happen before a round is out happens this many seconds before it by block
    /// time. A slower block can let a provider choose between two results; see docs/protocol.md.
    uint64 public constant LAG_MARGIN = 3;
    /// Seconds providers have to reveal after a request lands, at least.
    uint64 public constant REVEAL_WINDOW = 2;
    uint256 public constant MAX_PROVIDERS = 4;
    uint32 public constant MAX_CALLBACK_GAS = 500_000;
    uint256 public constant DEFAULTS_DELAY = 1 days;

    uint256 public immutable fee;
    /// Paid per unit of callback gas on top of `fee`, so whoever fulfils is not out of pocket for the callback.
    uint256 public immutable callbackGasPrice;
    /// Signs changes to the default providers with its ML-DSA-87 key.
    address public immutable admin;
    uint256 public requestCount;

    mapping(address => Provider) public providers;
    mapping(address => mapping(uint64 => bytes32)) public revealedValue;
    mapping(address => mapping(uint64 => uint64)) public revealedAt;
    mapping(uint64 => bytes32) public drandRandomness;
    mapping(address => uint256) public owed;
    mapping(uint256 => Request) internal requests;
    /// The first request made with each tag. A giveaway rolled again with the same list shows up here.
    mapping(bytes32 => uint256) public firstWithTag;

    address[] internal defaults;
    address[] internal nextDefaults;
    uint256 public nextDefaultsAt;
    uint64 public adminNonce;

    event AnchorSet(address indexed provider, bytes32 anchor, uint64 nonce);
    event Revealed(address indexed provider, uint64 seq, bytes32 value);
    event RoundDelivered(uint64 indexed round, bytes32 randomness);
    event Requested(uint256 indexed id, address indexed requester, uint64 round, bytes32 indexed tag);
    event Fulfilled(uint256 indexed id, bytes32 result, uint256 counted, bool callbackOk);
    event DefaultsProposed(address[] providers, uint256 at);
    event DefaultsSet(address[] providers);

    error WrongFee();
    error BadProviders();
    error CallbackGasTooHigh();
    error ProviderUnavailable(address provider);
    error HasPendingRequests();
    error NoPostQuantumKey();
    error BadSignature();
    error BadReveal();
    error NotPending();
    error RoundNotDelivered();
    error TooEarly();
    error NotEnoughGas();
    error TransferFailed();

    constructor(uint256 fee_, uint256 callbackGasPrice_, address admin_, address[] memory defaults_) {
        _checkList(defaults_);
        fee = fee_;
        callbackGasPrice = callbackGasPrice_;
        admin = admin_;
        defaults = defaults_;
    }

    /// What a request with this much callback gas costs.
    function quote(uint32 callbackGas) public view returns (uint256) {
        return fee + uint256(callbackGas) * callbackGasPrice;
    }

    function currentRound() public view returns (uint64) {
        return DrandEvmnet.roundAt(block.timestamp);
    }

    /// Reveals in blocks stamped after this do not count for `round`.
    function revealDeadline(uint64 round) public pure returns (uint256) {
        return DrandEvmnet.roundTime(round) - LAG_MARGIN;
    }

    /// The exact bytes a provider signs with ML-DSA-87 to register or replace its anchor.
    /// The nonce stops an old, already revealed anchor from being set again.
    function anchorMessage(address provider, bytes32 anchor, uint64 nonce) public view returns (bytes memory) {
        return abi.encodePacked("qtumd/anchor/v1", block.chainid, address(this), provider, anchor, nonce);
    }

    /// Anyone may submit; the provider's post-quantum signature is the authorisation.
    function setAnchor(address provider, bytes32 anchor, bytes calldata signature) external {
        Provider storage p = providers[provider];
        if (p.bound > p.revealed) {
            // Unrevealed bound values can be skipped once none of them can count any more, so a used-up list
            // never locks a provider out. They count as zero.
            if (block.timestamp <= p.boundUntil) revert HasPendingRequests();
            p.revealed = p.bound;
        }
        bytes memory key = QorePQC.keyOf(provider);
        if (key.length == 0) revert NoPostQuantumKey();
        if (!QorePQC.verify(key, signature, anchorMessage(provider, anchor, p.nonce))) revert BadSignature();
        p.head = anchor;
        p.nonce++;
        emit AnchorSet(provider, anchor, p.nonce);
    }

    /// Reveals a provider's values from `fromSeq` on, in order. One transaction can catch up any number of
    /// requests, so a flood of requests cannot push an honest provider's value past its deadline. Values someone
    /// else revealed first are skipped, so copying the start of a pending batch cannot make it fail.
    function reveal(address provider, uint64 fromSeq, bytes32[] calldata values) external {
        Provider storage p = providers[provider];
        uint64 seq = p.revealed;
        if (p.nonce == 0 || fromSeq == 0 || fromSeq > seq + 1) revert BadReveal();
        bytes32 head = p.head;
        for (uint256 i = seq + 1 - fromSeq; i < values.length; i++) {
            if (keccak256(abi.encode(values[i])) != head) revert BadReveal();
            head = values[i];
            seq++;
            revealedValue[provider][seq] = head;
            revealedAt[provider][seq] = uint64(block.timestamp);
            emit Revealed(provider, seq, head);
        }
        p.head = head;
        p.revealed = seq;
    }

    function deliverRound(uint64 round, bytes calldata signature) external {
        if (drandRandomness[round] != 0) return;
        if (!DrandEvmnet.verify(round, signature)) revert BadSignature();
        bytes32 randomness = DrandEvmnet.randomness(signature);
        drandRandomness[round] = randomness;
        emit RoundDelivered(round, randomness);
    }

    /// Uses the default providers. `tag` is logged only, for example the hash of a giveaway list,
    /// so anyone can see it was fixed before the round.
    function request(uint32 callbackGas, bytes32 tag) external payable returns (uint256) {
        return _request(defaults, callbackGas, tag);
    }

    /// Uses providers the app picks, sorted ascending with no repeats.
    function requestWith(address[] calldata chosen, uint32 callbackGas, bytes32 tag)
        external
        payable
        returns (uint256)
    {
        _checkList(chosen);
        return _request(chosen, callbackGas, tag);
    }

    function _request(address[] memory chosen, uint32 callbackGas, bytes32 tag) internal returns (uint256 id) {
        if (callbackGas > MAX_CALLBACK_GAS) revert CallbackGasTooHigh();
        if (msg.value != quote(callbackGas)) revert WrongFee();

        id = ++requestCount;
        Request storage r = requests[id];
        r.requester = msg.sender;
        // The first round after the window and the margin, so it cannot be out yet and providers have time.
        r.round = DrandEvmnet.roundAt(block.timestamp + LAG_MARGIN + REVEAL_WINDOW) + 1;
        r.callbackGas = callbackGas;
        r.status = Status.Pending;
        uint64 deadline = uint64(revealDeadline(r.round));

        for (uint256 i; i < chosen.length; i++) {
            Provider storage p = providers[chosen[i]];
            if (p.nonce == 0) revert ProviderUnavailable(chosen[i]);
            // A fresh value for every request: a value already sent in a pending reveal can be read from the
            // mempool, and a request placed before that reveal would be tied to a value its sender knows.
            uint64 seq = (p.bound > p.revealed ? p.bound : p.revealed) + 1;
            p.bound = seq;
            p.boundUntil = deadline;
            r.picks.push(Pick(chosen[i], seq));
        }
        if (tag != 0 && firstWithTag[tag] == 0) firstWithTag[tag] = id;
        emit Requested(id, msg.sender, r.round, tag);
    }

    /// Each pick's value if it was revealed by the deadline, otherwise zero.
    function valuesOf(uint256 id) public view returns (bytes32[] memory values, uint256 counted) {
        Request storage r = requests[id];
        uint256 deadline = revealDeadline(r.round);
        values = new bytes32[](r.picks.length);
        for (uint256 i; i < values.length; i++) {
            Pick memory pick = r.picks[i];
            uint64 at = revealedAt[pick.provider][pick.seq];
            if (at != 0 && at <= deadline) {
                values[i] = revealedValue[pick.provider][pick.seq];
                counted++;
            }
        }
    }

    function fulfil(uint256 id) external {
        Request storage r = requests[id];
        if (r.status != Status.Pending) revert NotPending();
        bytes32 randomness = drandRandomness[r.round];
        if (randomness == 0) revert RoundNotDelivered();
        // Until then a reveal in a later block could still count.
        if (block.timestamp <= revealDeadline(r.round)) revert TooEarly();

        (bytes32[] memory values, uint256 counted) = valuesOf(id);
        bytes32 result = keccak256(abi.encode(randomness, values, id));
        r.result = result;
        r.status = Status.Fulfilled;
        owed[msg.sender] += quote(r.callbackGas);

        bool ok;
        uint256 gasLimit = r.callbackGas;
        address to = r.requester;
        if (gasLimit > 0 && to.code.length > 0) {
            // Without this a caller could pass just too little gas so the callback fails but fulfil succeeds.
            if (gasleft() < gasLimit * 64 / 63 + 5_000) revert NotEnoughGas();
            bytes memory data = abi.encodeCall(IQtumdConsumer.onRandom, (id, result));
            assembly {
                ok := call(gasLimit, to, 0, add(data, 32), mload(data), 0, 0)
            }
        }
        emit Fulfilled(id, result, counted, ok);
    }

    function withdraw() external {
        uint256 amount = owed[msg.sender];
        owed[msg.sender] = 0;
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    function defaultsMessage(address[] calldata list, uint64 nonce) public view returns (bytes memory) {
        return abi.encodePacked("qtumd/defaults/v1", block.chainid, address(this), list, nonce);
    }

    /// The new list takes effect a day later, so anyone relying on the defaults sees a change coming.
    function proposeDefaults(address[] calldata list, bytes calldata signature) external {
        _checkList(list);
        // An unregistered provider would make every default request revert.
        for (uint256 i; i < list.length; i++) {
            if (providers[list[i]].nonce == 0) revert ProviderUnavailable(list[i]);
        }
        bytes memory key = QorePQC.keyOf(admin);
        if (key.length == 0) revert NoPostQuantumKey();
        if (!QorePQC.verify(key, signature, defaultsMessage(list, adminNonce))) revert BadSignature();
        adminNonce++;
        nextDefaults = list;
        nextDefaultsAt = block.timestamp + DEFAULTS_DELAY;
        emit DefaultsProposed(list, nextDefaultsAt);
    }

    function applyDefaults() external {
        if (nextDefaultsAt == 0 || block.timestamp < nextDefaultsAt) revert TooEarly();
        defaults = nextDefaults;
        delete nextDefaults;
        nextDefaultsAt = 0;
        emit DefaultsSet(defaults);
    }

    function getDefaults() external view returns (address[] memory) {
        return defaults;
    }

    function resultOf(uint256 id) external view returns (Status, bytes32) {
        return (requests[id].status, requests[id].result);
    }

    function getRequest(uint256 id) external view returns (Request memory) {
        return requests[id];
    }

    function _checkList(address[] memory list) internal pure {
        if (list.length == 0 || list.length > MAX_PROVIDERS) revert BadProviders();
        for (uint256 i = 1; i < list.length; i++) {
            if (list[i] <= list[i - 1]) revert BadProviders();
        }
    }
}
