<div align="center">

<img src="docs/media/cover.png" alt="Qtum'd: randomness nobody can rig" width="720">

**Verifiable randomness on QoreChain that stays fair after Q-Day.**

[![Built on QoreChain](https://build.qorechain.io/badge/qtum-d.svg)](https://build.qorechain.io/p/qtum-d)
[![CI](https://github.com/hungraw/qtum/actions/workflows/ci.yml/badge.svg)](https://github.com/hungraw/qtum/actions/workflows/ci.yml)
[![Licence: MIT](https://img.shields.io/badge/licence-MIT-blue.svg)](LICENSE)
[![Testnet: chain 9800](https://img.shields.io/badge/testnet-chain%209800-orange.svg)](#addresses)

[**Try it**](https://qtumd.pages.dev) · [**Watch the video**](docs/media/qtumd.mp4) (77 s) · [**Build with it**](docs/build.md) · [**Run a provider**](docs/provider.md)

</div>

| Home | Roll and giveaway |
|---|---|
| ![Home](docs/media/site-hero.png) | ![Roll a number and pick a winner](docs/media/site-roll.png) |
| **Coin flip and NFT contracts** | **Check page** |
| ![Flip a coin and mint an NFT](docs/media/site-apps.png) | ![Check page](docs/media/site-check.png) |

## How it works

- **Result = drand round + provider values.** drand is a public beacon; nobody knows a round before it is out.
- **Providers commit first.** Each provider's values are fixed in advance by a hash chain, anchored with an ML-DSA-87 signature. A quantum computer cannot forge that, so the values stay secret after Q-Day.
- **Quiet providers are skipped.** A value that arrives late is left out and the result still comes.
- **Anyone can check.** The check page recomputes the result in your browser from the chain and drand.

**Why two sources.** Each covers the other's gap. drand is public and unbiased today, but a quantum computer could work out its rounds early. A hash chain stays secret after Q-Day, but whoever runs it knows its next value, and in a commit-reveal between two parties the last to reveal can walk away from a result it dislikes. Mixed, nobody has to be trusted alone: before Q-Day drand hides the result from every provider, and after Q-Day one honest provider keeps it unpredictable.

**Where the quantum safety comes from.** Not from signatures alone. The secret part of every result is a hash chain value, and hashes survive a quantum computer. ML-DSA-87 then guards the only thing an attacker with a stolen classical key could change: which chain a provider is bound to, and which providers are the defaults.

Full design: [How it works](docs/protocol.md).

## Use it

```solidity
// ask for a number
uint256 id = qtumd.request{value: qtumd.quote(60_000)}(60_000, bytes32(0));

// get it back
function onRandom(uint256 id, bytes32 result) external { ... }
```

How to build with it, with recipes and ideas: [docs/build.md](docs/build.md).

Two example apps, both live in the showcase:

- [CoinFlip.sol](contracts/src/examples/CoinFlip.sol): heads if the result is even.
- [RarityNFT.sol](contracts/src/examples/RarityNFT.sol): each mint gets one trait, its rarity, from `result mod 100`.

## Run a provider

Anyone can run one; no approval needed. A provider is a hash chain of secret values plus a bot that reveals them, and the bot here runs on a free Cloudflare account.

- **It spreads trust.** A result stays unpredictable after Q-Day as long as one provider in the request is honest. More independent providers means less reliance on any one of them, us included.
- **Back your own app.** If you do not trust the others, run your own provider and name it with `requestWith`. Your app then only needs to trust you.
- **A quiet provider cannot block anything.** A late or missing value is left out and the result still comes.

**Both default providers are ours today, so we want more operators.** One command sets one up on a free Cloudflare account ([docs/provider.md](docs/provider.md)), then [apply here](https://github.com/hungraw/qtum/issues/new?template=provider.yml) to join the default list.

## Tested on testnet

| Check | Result | Script |
|---|---|---|
| Value on time counts, late value is left out | 1 of 1, then 0 of 1, both match an off-chain recomputation | `contracts/script/e2e.mjs` |
| Forged or replayed ML-DSA-87 signature | Refused, 2 of 2 | same |
| drand signature for the wrong round | Refused, 2 of 2 | same |
| Reveals from our two bots on two Cloudflare accounts | 12 of 12 counted, 1 to 3 s to spare | `worker/script/reveal-timing.mjs` |
| Demo roll, click to number | 7.5 to 7.9 s | `worker/script/roll-timing.mjs` |
| Foundry tests, then 46 planted bugs | 29 pass, 46 of 46 caught | `forge test`, `contracts/test/planted-bugs.sh` |

Output of the first run: [testnet-run.json](contracts/deployments/testnet-run.json). To rerun it with your own account (about 3 QOR from the faucet), put `MNEMONIC` and `EVM_ADDRESS` in an env file, then:

```bash
cd contracts && npm install && forge build && ACCOUNT_ENV=../my.env node script/e2e.mjs
```

Foundry has no post-quantum precompiles, so tests use a stand-in ([MockPQC.sol](contracts/test/MockPQC.sol)). The real ones are used on testnet.

## Hackathon requirements

| Requirement | Where |
|---|---|
| Scoped EVM window | Each bot opens a window for Qtumd and the two example apps only (1,000 txs, 10 QOR, 17,280 blocks) and renews it: `upkeep` in [worker/src/index.js](worker/src/index.js) |
| pqcVerify | [QorePQC.sol](contracts/src/QorePQC.sol) calls `0x0A01` and `0x0A02` for provider anchors and default-list changes. Anchor txs: `0xa6c1ea6a4684b50d0c65c9ff985f018ca169649230bb9a210701fb25c8b5acc5`, `0x6c64b99c26180f7301d19a6812e8459336aefd462c7f471d8d22a868291067ef` |
| QCAI audit | 65/100 on two runs, every finding answered: [docs/audit](docs/audit/README.md) |
| Foundry tests | [contracts/test](contracts/test), run by CI on every push |
| MIT licence | [LICENSE](LICENSE) |
| Featured image, video | [cover.png](docs/media/cover.png), [qtumd.mp4](docs/media/qtumd.mp4) |
| AI usage | [AI_USAGE.md](AI_USAGE.md) |

## Addresses

QoreChain testnet, chain 9800.

| | Address |
|---|---|
| Qtumd | `0xb6EAFf4a525E711Cb90bf9DD57c389390a748386` |
| CoinFlip | `0x08bFE69d2E630930847754B819B4Ca0008640908` |
| RarityNFT | `0x6fA45DB87D72fCc35195EB113bEa9A8bfF6752E8` |
| Providers | `0x066501a147bF2C161B2B957d1201BAFf8e34caF9`, `0x3384dEb6de3F86eAE7da63fab5C2F712051882A3` |
| Bots, which reveal values, deliver drand rounds and renew their EVM windows | `qor1w04j8683s9pkj8mq7rlj70klsh99gcazleuk7j`, `qor1z2y5sf290ej95a9hht0y60jv49mxrjtl2df9mv` |
| Admin | `0xE6f003D5c30A4Bf3DF6693e61f3cDE5C6Cd8b662` |

## Docs

- **Use it:** [build with it](docs/build.md)
- **Run a provider:** [provider guide](docs/provider.md), [bot internals](worker/README.md)
- **How it works:** [protocol](docs/protocol.md), [threat model](docs/threat-model.md)
- **Proof:** [testnet results](#tested-on-testnet), [our review](docs/review.md), [QCAI audit](docs/audit/README.md), [AI usage](AI_USAGE.md)

## Layout

- `contracts/`: Solidity and Foundry tests
- `worker/`: Cloudflare Worker that delivers drand rounds and reveals
- `js/`: library for apps
- `site/`: website; `node site/build.mjs` bundles it for Cloudflare Pages

## Credits

- [randa-mu/bls-solidity](https://github.com/randa-mu/bls-solidity) (MIT) for drand signatures, copied unchanged into `contracts/src/vendor/`
- [drand](https://drand.love) evmnet beacon
- `@qorechain/sdk`, [noble](https://paulmillr.com/noble/), viem, ethers, Foundry, Cloudflare Workers
- Video: [Remotion](https://remotion.dev), voice by [ElevenLabs](https://elevenlabs.io)

## Licence

MIT. The vendored randa-mu code is MIT, Randamu.
