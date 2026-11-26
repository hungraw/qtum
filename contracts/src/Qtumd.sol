// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {DrandEvmnet} from "./DrandEvmnet.sol";
import {QorePQC} from "./QorePQC.sol";

/// Implement to receive results. Check that msg.sender is the Qtumd contract.
interface IQtumdConsumer {
    function onRandom(uint256 id, bytes32 result) external;
}

/// Random numbers mixed from a drand round and the hash-chain reveals of providers the requester picks.
/// drand keeps results unpredictable today; one honest provider keeps them unpredictable after Q-Day.
contract Qtumd {
    enum Status {
        None,
        Pending,
        Fulfilled,
        Expired
    }

    /// `head` is the provider's last revealed value (or its anchor). The next reveal must hash to it.
    struct Provider {
        bytes32 head;
        uint64 revealed;
        uint64 bound;
        uint64 nonce;
        bool dead;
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

    /// Block timestamps lag real time by a few seconds, so the target round must be far enough ahead
    /// that nobody can have seen it when the request lands.
    uint64 public constant MIN_LEAD = 3;
    uint64 public constant EXPIRY = 1200;
    uint256 public constant MAX_PROVIDERS = 4;
    uint32 public constant MAX_CALLBACK_GAS = 500_000;

    uint256 public immutable fee;
    uint256 public requestCount;

    mapping(address => Provider) public providers;
    mapping(address => mapping(uint64 => bytes32)) public revealedValue;
    mapping(uint64 => bytes32) public drandRandomness;
    mapping(address => uint256) public owed;
    mapping(uint256 => Request) internal requests;

    event AnchorSet(address indexed provider, bytes32 anchor, uint64 nonce);
    event Revealed(address indexed provider, uint64 seq, bytes32 value);
    event ProviderFailed(address indexed provider, uint256 indexed id);
    event RoundDelivered(uint64 indexed round, bytes32 randomness);
    event Requested(uint256 indexed id, address indexed requester, uint64 round, bytes32 tag);
    event Fulfilled(uint256 indexed id, bytes32 result, bool callbackOk);
    event Expired(uint256 indexed id);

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
    error NotRevealed(address provider);
    error NotExpired();
    error NotEnoughGas();
    error TransferFailed();

    constructor(uint256 fee_) {
        fee = fee_;
    }

    function currentRound() public view returns (uint64) {
        return DrandEvmnet.roundAt(block.timestamp);
    }

    /// The exact bytes a provider signs with ML-DSA-87 to register or replace its anchor.
    /// The nonce stops an old, already revealed anchor from being set again.
    function anchorMessage(address provider, bytes32 anchor, uint64 nonce) public view returns (bytes memory) {
        return abi.encodePacked("qtumd/anchor/v1", block.chainid, address(this), provider, anchor, nonce);
    }

    /// Anyone may submit; the provider's post-quantum signature is the authorisation.
    function setAnchor(address provider, bytes32 anchor, bytes calldata signature) external {
        Provider storage p = providers[provider];
        if (p.dead) revert ProviderUnavailable(provider);
        if (p.bound > p.revealed) revert HasPendingRequests();
        bytes memory key = QorePQC.keyOf(provider);
        if (key.length == 0) revert NoPostQuantumKey();
        if (!QorePQC.verify(key, signature, anchorMessage(provider, anchor, p.nonce))) revert BadSignature();
        p.head = anchor;
        p.nonce++;
        emit AnchorSet(provider, anchor, p.nonce);
    }

    function reveal(address provider, bytes32 value) external {
        Provider storage p = providers[provider];
        if (p.nonce == 0 || keccak256(abi.encode(value)) != p.head) revert BadReveal();
        p.head = value;
        uint64 seq = ++p.revealed;
        revealedValue[provider][seq] = value;
        emit Revealed(provider, seq, value);
    }

    function deliverRound(uint64 round, bytes calldata signature) external {
        if (drandRandomness[round] != 0) return;
        if (!DrandEvmnet.verify(round, signature)) revert BadSignature();
        bytes32 randomness = DrandEvmnet.randomness(signature);
        drandRandomness[round] = randomness;
        emit RoundDelivered(round, randomness);
    }

    /// `chosen` must be sorted ascending with no repeats. `tag` is logged only, for example the hash of a
    /// giveaway list, so anyone can see it was fixed before the round.
    function request(address[] calldata chosen, uint32 callbackGas, bytes32 tag) external payable returns (uint256 id) {
        if (msg.value != fee) revert WrongFee();
        if (chosen.length == 0 || chosen.length > MAX_PROVIDERS) revert BadProviders();
        if (callbackGas > MAX_CALLBACK_GAS) revert CallbackGasTooHigh();

        id = ++requestCount;
        Request storage r = requests[id];
        r.requester = msg.sender;
        r.round = currentRound() + MIN_LEAD;
        r.callbackGas = callbackGas;
        r.status = Status.Pending;

        for (uint256 i; i < chosen.length; i++) {
            address a = chosen[i];
            if (i > 0 && a <= chosen[i - 1]) revert BadProviders();
            Provider storage p = providers[a];
            if (p.nonce == 0 || p.dead) revert ProviderUnavailable(a);
            uint64 seq = p.revealed + 1;
            if (p.bound < seq) p.bound = seq;
            r.picks.push(Pick(a, seq));
        }
        emit Requested(id, msg.sender, r.round, tag);
    }

    function fulfil(uint256 id) external {
        Request storage r = requests[id];
        if (r.status != Status.Pending) revert NotPending();
        bytes32 randomness = drandRandomness[r.round];
        if (randomness == 0) revert RoundNotDelivered();

        uint256 n = r.picks.length;
        bytes32[] memory values = new bytes32[](n);
        for (uint256 i; i < n; i++) {
            Pick memory pick = r.picks[i];
            if (providers[pick.provider].revealed < pick.seq) revert NotRevealed(pick.provider);
            values[i] = revealedValue[pick.provider][pick.seq];
        }

        bytes32 result = keccak256(abi.encode(randomness, values, id));
        r.result = result;
        r.status = Status.Fulfilled;
        owed[msg.sender] += fee;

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
        emit Fulfilled(id, result, ok);
    }

    /// After EXPIRY rounds, a request a provider never revealed for is closed, the fee goes back, and every
    /// provider that held it up is marked dead for good. Withholding is a one-time act.
    function expire(uint256 id) external {
        Request storage r = requests[id];
        if (r.status != Status.Pending) revert NotPending();
        if (currentRound() <= r.round + EXPIRY) revert NotExpired();

        bool blamed;
        for (uint256 i; i < r.picks.length; i++) {
            Pick memory pick = r.picks[i];
            Provider storage p = providers[pick.provider];
            if (p.revealed < pick.seq) {
                p.dead = true;
                blamed = true;
                emit ProviderFailed(pick.provider, id);
            }
        }
        // If every provider revealed, only the drand round is missing, and anyone can still deliver it.
        if (!blamed) revert NotExpired();

        r.status = Status.Expired;
        owed[r.requester] += fee;
        emit Expired(id);
    }

    function withdraw() external {
        uint256 amount = owed[msg.sender];
        owed[msg.sender] = 0;
        (bool ok,) = msg.sender.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    function resultOf(uint256 id) external view returns (Status, bytes32) {
        return (requests[id].status, requests[id].result);
    }

    function getRequest(uint256 id) external view returns (Request memory) {
        return requests[id];
    }
}
