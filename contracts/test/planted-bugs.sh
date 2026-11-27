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
plant $Q 'keccak256(abi.encode(value)) != p.head' 'keccak256(abi.encode(value)) == p.head' "reveal check flipped"
plant $Q 'call(gasLimit, to,' 'call(gas(), to,' "callback gas cap removed"
plant $Q 'if (gasleft() < gasLimit * 64 / 63 + 5_000) revert NotEnoughGas();' '' "starved-callback check removed"
plant $Q 'keccak256(abi.encode(randomness, values, id))' 'keccak256(abi.encode(randomness, values))' "request id left out of the result"
plant $Q 'p.nonce++;' '' "anchor nonce not advanced"
plant $Q 'if (p.bound > p.revealed) revert HasPendingRequests();' '' "anchor change allowed while requests wait"
plant $Q 'list[i] <= list[i - 1]' 'list[i] < list[i - 1]' "duplicate providers allowed"
plant $Q 'owed[msg.sender] += fee;' 'owed[r.requester] += fee;' "fee paid to the wrong account"
plant $Q 'uint64 public constant LAG_MARGIN = 5;' 'uint64 public constant LAG_MARGIN = 2;' "margin for block-time lag too small"
plant $Q 'block.timestamp + LAG_MARGIN + REVEAL_WINDOW) + 1;' 'block.timestamp + LAG_MARGIN) + 1;' "no reveal window"
plant $Q 'if (at != 0 && at <= deadline) {' 'if (at != 0) {' "late reveals counted"
plant $Q 'if (at != 0 && at <= deadline) {' 'if (at != 0 && at < deadline) {' "reveal at the deadline left out"
plant $Q 'if (block.timestamp <= revealDeadline(r.round)) revert TooEarly();' '' "fulfil before the deadline"
plant $Q 'revealedAt[provider][seq] = uint64(block.timestamp);' '' "reveal time not stored"
plant $Q 'adminNonce++;' '' "admin nonce not advanced"
plant $Q 'if (nextDefaultsAt == 0 || block.timestamp < nextDefaultsAt) revert TooEarly();' '' "defaults applied without the delay"
plant $P 'return ok && out.length == 32 && abi.decode(out, (bool));' 'return ok;' "pqcVerify answer ignored"
plant $P '!registered || !proven ||' '!registered ||' "unproven post-quantum key accepted"
plant $D 'if (!BLS.isValidSignature([sig.x, sig.y])) return false;' '' "curve check before pairing removed"
plant $D 'return sha256(signature);' 'return keccak256(signature);' "drand randomness derived wrongly"
plant $D 'keccak256(abi.encodePacked(round))' 'keccak256(abi.encodePacked(uint256(round)))' "round encoded as 32 bytes"

echo "caught $caught, missed $missed"
[ "$missed" -eq 0 ]
