# Build with Qtum'd

Qtumd on QoreChain testnet: `0xb6EAFf4a525E711Cb90bf9DD57c389390a748386`. Sending a transaction needs a post-quantum key and an EVM window; the QoreX wallet sets both up.

## From a contract

```solidity
// Qtumd.sol from contracts/src, for the interface
import {Qtumd, IQtumdConsumer} from "./Qtumd.sol";

contract Dice is IQtumdConsumer {
    Qtumd public immutable qtumd;
    mapping(uint256 => uint8) public rolled;

    constructor(Qtumd qtumd_) { qtumd = qtumd_; }

    function roll() external payable returns (uint256 id) {
        id = qtumd.request{value: qtumd.quote(60_000)}(60_000, bytes32(0));
    }

    function onRandom(uint256 id, bytes32 result) external {
        require(msg.sender == address(qtumd), "only qtumd");
        rolled[id] = uint8(uint256(result) % 6 + 1);
    }
}
```

1. **Pay exactly `quote(callbackGas)`**: 0.05 QOR plus 150 gwei per callback gas. Any other amount reverts.
2. **Pick `callbackGas`** for what `onRandom` does, up to 500,000. 60,000 covers a couple of storage writes. Use 0 for no callback, then read `resultOf(id)` later.
3. **Check `msg.sender`** in `onRandom`, or anyone can feed you a number.
4. **Expect it in about 8 s.** The result waits for a drand round 6 to 8 s ahead.
5. **A failing callback does not lose the result.** It is stored first; read it with `resultOf(id)`.

Options:
- `requestWith(providers, callbackGas, tag)` uses your own providers (up to four, sorted) instead of the defaults.
- A non-zero `tag` marks a draw; `firstWithTag(tag)` returns the first request with it, so re-rolls show.

## From an app

The library in [`js/`](../js/src/index.js) uses viem.

```js
import { request, waitForResult, checkResult } from './js/src/index.js';

const { id } = await request({ walletClient, publicClient });   // default providers, no callback
const result = await waitForResult({ publicClient, id });        // bytes32, about 8 s later
const check = await checkResult({ publicClient, id });           // recomputed from the chain and drand
console.log(check.matches);                                      // true if the stored result is right
```

Anyone can open `https://qtumd.pages.dev/check?id=<id>` to check a result too.

## Turning one result into what you need

A result is a 256-bit number, so `mod n` has no bias worth counting.

| Need | Recipe |
|---|---|
| Number from 1 to 100 | `result % 100 + 1` |
| Coin flip | `result % 2 == 0` is heads |
| Pick one of n | `result % n` |
| Weighted odds | `result % 100` against thresholds (RarityNFT: < 60 Common, < 90 Rare, < 99 Epic, else Legendary) |
| Several picks from one request | `uint256(keccak256(abi.encode(result, i))) % n` for i = 0, 1, 2… |
| Shuffle a list | Fisher-Yates, drawing each swap with the line above |

## Ideas

- **Games:** dice, card draws, coin duels, loot drops, random map seeds.
- **NFTs:** traits or rarity at mint ([RarityNFT.sol](../contracts/src/examples/RarityNFT.sol)).
- **Raffles and giveaways:** pick a winner; tag the entry list so a re-roll is visible.
- **Fair order:** speaking order, tournament brackets, matchmaking, queue position.
- **Sampling:** pick which claims or validators to audit, without anyone choosing.

Working examples: [CoinFlip.sol](../contracts/src/examples/CoinFlip.sol), [RarityNFT.sol](../contracts/src/examples/RarityNFT.sol), and the giveaway in [site/app.js](../site/app.js).
