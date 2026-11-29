#!/usr/bin/env bash
# Plants one bug at a time and checks the tests catch it. Run from contracts/.
set -u
caught=0; missed=0

plant() { # file, exact text, replacement, description
  cp "$1" "$1.orig"
  python3 -c 'import sys; p,a,b=sys.argv[1:4]; s=open(p).read(); assert s.count(a)==1, a; open(p,"w").write(s.replace(a,b))' "$1" "$2" "$3" || { mv "$1.orig" "$1"; echo "BAD PATTERN: $4"; missed=$((missed+1)); return; }
  if forge test >/dev/null 2>&1; then echo "MISSED: $4"; missed=$((missed+1)); else echo "caught: $4"; caught=$((caught+1)); fi
  mv "$1.orig" "$1"
}

Q=src/Qtumd.sol; P=src/QorePQC.sol; D=src/DrandEvmnet.sol
plant $Q 'keccak256(abi.encode(values[i])) != head' 'keccak256(abi.encode(values[i])) == head' "reveal check flipped"
plant $Q '            head = values[i];
            seq++;' '            seq++;' "a batch checks every value against the old head"
plant $Q 'for (uint256 i = seq + 1 - fromSeq;' 'for (uint256 i = 0;' "values revealed by someone else not skipped"
plant $Q 'fromSeq > seq + 1' 'fromSeq > seq + 2' "a gap before the batch allowed"
plant $Q '        p.head = head;
        p.revealed = seq;' '        p.revealed = seq;' "head not moved after a reveal"
plant $Q 'call(gasLimit, to,' 'call(gas(), to,' "callback gas cap removed"
plant $Q 'if (gasleft() < gasLimit * 64 / 63 + 5_000) revert NotEnoughGas();' '' "starved-callback check removed"
plant $Q 'keccak256(abi.encode(randomness, values, id))' 'keccak256(abi.encode(randomness, values))' "request id left out of the result"
plant $Q 'p.nonce++;' '' "anchor nonce not advanced"
plant $Q 'if (block.timestamp <= p.boundUntil) revert HasPendingRequests();' '' "anchor change allowed while requests wait"
plant $Q 'if (block.timestamp <= p.boundUntil) revert HasPendingRequests();' 'if (block.timestamp < p.boundUntil) revert HasPendingRequests();' "anchor change allowed at the deadline"
plant $Q 'p.revealed = p.bound;' '' "skipped values not skipped on a new anchor"
plant $Q 'uint64 seq = (p.bound > p.revealed ? p.bound : p.revealed) + 1;' 'uint64 seq = p.revealed + 1;' "requests share a value that may be in a pending reveal"
plant $Q 'p.boundUntil = deadline;' '' "bound deadline not stored"
plant $Q 'if (tag != 0 && firstWithTag[tag] == 0) firstWithTag[tag] = id;' 'if (tag != 0) firstWithTag[tag] = id;' "a later roll replaces the first one with a tag"
plant $Q 'list[i] <= list[i - 1]' 'list[i] < list[i - 1]' "duplicate providers allowed"
plant $Q 'owed[msg.sender] += quote(r.callbackGas);' 'owed[r.requester] += quote(r.callbackGas);' "fee paid to the wrong account"
plant $Q 'owed[msg.sender] += quote(r.callbackGas);' 'owed[msg.sender] += fee;' "callback gas not paid to the fulfiller"
plant $Q 'return fee + uint256(callbackGas) * callbackGasPrice;' 'return fee;' "callback gas not charged"
plant $Q 'if (providers[list[i]].nonce == 0) revert ProviderUnavailable(list[i]);' '' "unregistered provider accepted as a default"
plant $Q 'uint64 public constant LAG_MARGIN = 3;' 'uint64 public constant LAG_MARGIN = 2;' "margin for block-time lag one second too small"
plant $Q 'block.timestamp + LAG_MARGIN + REVEAL_WINDOW) + 1;' 'block.timestamp + LAG_MARGIN) + 1;' "no reveal window"
plant $Q 'if (at != 0 && at <= deadline) {' 'if (at != 0) {' "late reveals counted"
plant $Q 'if (at != 0 && at <= deadline) {' 'if (at != 0 && at < deadline) {' "reveal at the deadline left out"
plant $Q 'if (block.timestamp <= revealDeadline(r.round)) revert TooEarly();' '' "fulfil before the deadline"
plant $Q 'revealedAt[provider][seq] = uint64(block.timestamp);' '' "reveal time not stored"
plant $Q 'adminNonce++;' '' "admin nonce not advanced"
plant $Q 'if (nextDefaultsAt == 0 || block.timestamp < nextDefaultsAt) revert TooEarly();' '' "defaults applied without the delay"
plant $Q 'list.length == 0 || list.length > MAX_PROVIDERS' 'list.length > MAX_PROVIDERS' "a request with no provider allowed"
plant $Q 'list.length > MAX_PROVIDERS' 'list.length > MAX_PROVIDERS + 1' "five providers allowed"
plant $Q 'msg.value != quote(callbackGas)' 'msg.value < quote(callbackGas)' "overpayment kept"
plant $Q '        delete nextDefaults;
        nextDefaultsAt = 0;' '        delete nextDefaults;' "defaults applied twice, leaving an empty list"
plant $Q 'abi.encodePacked("qtumd/defaults/v1", block.chainid, address(this), list, nonce)' 'abi.encodePacked("qtumd/defaults/v1", block.chainid, list, nonce)' "admin signature replayable on another Qtumd"
plant $P 'return ok && out.length == 32 && abi.decode(out, (bool));' 'return ok;' "pqcVerify answer ignored"
plant $P '!registered || !proven ||' '!registered ||' "unproven post-quantum key accepted"
plant $D 'if (!BLS.isValidSignature([sig.x, sig.y])) return false;' '' "curve check before pairing removed"
plant $D 'return sha256(signature);' 'return keccak256(signature);' "drand randomness derived wrongly"
plant $D 'keccak256(abi.encodePacked(round))' 'keccak256(abi.encodePacked(uint256(round)))' "round encoded as 32 bytes"
C=src/examples/CoinFlip.sol
plant $C 'require(msg.sender == owner, "only owner");' '' "anyone can move the game"
plant $C 'heads[msg.sender][id] =' 'heads[address(0)][id] =' "results not kept per Qtumd"
plant $C '        qtumd = next;' '' "setQtumd does not move the game"
plant $C 'require(msg.sender == address(qtumd), "only qtumd");' 'require(msg.sender != address(0), "only qtumd");' "callback from an old or any Qtumd accepted"

N=src/examples/RarityNFT.sol
plant $N 'roll < 60 ? 1' 'roll <= 60 ? 1' "rarity edge off by one"
plant $N 'roll < 99 ? 3 : 4' 'roll < 98 ? 3 : 4' "legendary odds doubled"
plant $N 'require(msg.sender == address(qtumd), "only qtumd");' '' "anyone can set a rarity"
plant $N 'require(msg.sender == from && ownerOf[tokenId] == from, "not owner");' 'require(ownerOf[tokenId] == from, "not owner");' "anyone can move a token"

echo "caught $caught, missed $missed"
[ "$missed" -eq 0 ]
