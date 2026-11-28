# Qtum'd

![Qtum'd: randomness nobody can rig](docs/media/cover.png)

Fair random numbers on QoreChain that nobody controls, and that stay fair after Q-Day.

An app asks for a random number. The result mixes a drand round, which nobody can know in advance today, with secret values from providers, fixed in advance by hash lists and guarded by ML-DSA-87 signatures, so they stay secret after Q-Day. A late or missing provider is left out and the result still comes. Testnet only.

**Live demo: [qtumd.pages.dev](https://qtumd.pages.dev)** · **Video: [docs/media/qtumd.mp4](docs/media/qtumd.mp4)** (77 s). Roll a number or pick a giveaway winner with no wallet, then open the check page: it recomputes the result in your browser from the chain and drand, without trusting our server.

| Home | Roll | Check page |
|---|---|---|
| ![Home](docs/media/site-hero.png) | ![Roll a number](docs/media/site-roll.png) | ![Check page](docs/media/site-check.png) |

## Results

Measured on QoreChain testnet. Each row can be rerun with the script named.

| What was tested | Result | Rerun |
|---|---|---|
| A provider value revealed in time counts; one revealed after its deadline is left out, and the result still comes | Counted 1 of 1, then 0 of 1; both results match an off-chain recomputation | `contracts/script/e2e.mjs`, output in [testnet-run.json](contracts/deployments/testnet-run.json) |
| Changing a provider's list with a tampered or replayed ML-DSA-87 signature | Refused (`BadSignature`), 2 of 2 | same |
| Delivering a drand signature for the wrong round | Refused (`BadSignature`), 2 of 2 | same |
| Changing a provider's list while a request waits on it | Refused (`HasPendingRequests`) | same |
| Requests sent straight to the contract, revealed by our two provider bots on two Cloudflare accounts | 12 of 12 reveals counted, with 1 to 3 s to spare | `worker/script/reveal-timing.mjs` |
| Demo roll, click to number shown | 7.5 to 7.9 s (4 rolls); on chain 0.3 to 0.8 s later | `worker/script/roll-timing.mjs` |
| How late a transaction can join a block after its timestamp (sets the 3 s margin) | 0.8 s typical, 1.85 s at most over 100 | `worker/script/inclusion.mjs` |
| Foundry tests, then the same tests against 37 planted bugs | 26 pass; 37 of 37 bugs caught | `forge test`, `contracts/test/planted-bugs.sh` |

To rerun rows 1 to 4 with your own testnet account (about 3 QOR from the faucet), put `MNEMONIC` and `EVM_ADDRESS` in an env file and run `cd contracts && npm install && forge build && ACCOUNT_ENV=../my.env node script/e2e.mjs`. It registers the post-quantum keys and opens an EVM window if they are missing, and uses a spare provider from the same mnemonic, never a default one.

drand rounds in the tests are real ones, and ML-DSA-87 vectors come from a separate library. In Foundry the post-quantum precompiles are a stand-in ([MockPQC.sol](contracts/test/MockPQC.sol)) because a local EVM does not have them; the real precompiles are used on testnet (rows 2 and 3, and the live anchors below).

## For the judges

| Requirement | Where | How to check |
|---|---|---|
| Scoped EVM window | Each bot opens its own window limited to the Qtumd contract, 1,000 txs, 10 QOR and 17,280 blocks, and renews it before it runs low ([worker/src/index.js](worker/src/index.js), `upkeep`) | Window of `qor1w04j8683s9pkj8mq7rlj70klsh99gcazleuk7j` or `qor1z2y5sf290ej95a9hht0y60jv49mxrjtl2df9mv` on the testnet REST API |
| pqcVerify | [QorePQC.sol](contracts/src/QorePQC.sol) calls `0x0A01` (verify) and `0x0A02` (key status, proven ML-DSA-87 keys only). Used for provider anchors (`setAnchor`) and default-list changes (`proposeDefaults`) | Live anchors on the current contract: `0xa6c1ea6a4684b50d0c65c9ff985f018ca169649230bb9a210701fb25c8b5acc5`, `0x6c64b99c26180f7301d19a6812e8459336aefd462c7f471d8d22a868291067ef`. Tests: `test_anchorNeedsTheProvidersSignature`, `test_anchorNeedsProvenKey`, `test_defaultsChangeOnlyWithAdminSignatureAndAfterADay` |
| QCAI audit | [docs/audit](docs/audit/README.md) | Two runs on the deployed source (commit f111cd4, unchanged since): 65/100 both times, every finding answered |
| Foundry tests | [contracts/test](contracts/test) | `cd contracts && forge test`; CI runs them on every push |
| MIT licence | [LICENSE](LICENSE) | |
| Testnet addresses | Below | |
| Featured image, video | [cover.png](docs/media/cover.png) (16:9), [qtumd.mp4](docs/media/qtumd.mp4) (77 s) | |

## Addresses (QoreChain testnet, chain 9800)

| What | Address |
|---|---|
| Qtumd | `0xb6EAFf4a525E711Cb90bf9DD57c389390a748386` |
| CoinFlip (example app) | `0x08bFE69d2E630930847754B819B4Ca0008640908` |
| Default providers | `0x066501a147bF2C161B2B957d1201BAFf8e34caF9`, `0x3384dEb6de3F86eAE7da63fab5C2F712051882A3` |
| Bots | `qor1w04j8683s9pkj8mq7rlj70klsh99gcazleuk7j`, `qor1z2y5sf290ej95a9hht0y60jv49mxrjtl2df9mv` |
| Admin (signs default-list changes) | `0xE6f003D5c30A4Bf3DF6693e61f3cDE5C6Cd8b662` |

## Read more
- [How it works](docs/protocol.md): requests, timing, providers, upgrades, fees, known limits.
- [Threat model](docs/threat-model.md): who could attack, what stops them, what is left.
- [Our own review](docs/review.md) and [QCAI audit](docs/audit/README.md).

## Layout
- `contracts/`: Solidity contracts and Foundry tests
- `worker/`: Cloudflare Worker that delivers drand rounds and provider reveals
- `js/`: JavaScript library for apps
- `site/`: website and demo; `node site/build.mjs` bundles it for Cloudflare Pages

## Credits
- [randa-mu/bls-solidity](https://github.com/randa-mu/bls-solidity) (MIT), copied unchanged into `contracts/src/vendor/randa-mu/`, for checking drand signatures.
- [drand](https://drand.love) evmnet beacon.
- QoreChain kits: `@qorechain/sdk`.
- Voice in the video: [ElevenLabs](https://elevenlabs.io). Video made with Remotion.
- [noble](https://paulmillr.com/noble/) curves, hashes and post-quantum; viem; ethers; Foundry and forge-std; Cloudflare Workers.

## Licence
MIT. `contracts/src/vendor/randa-mu/` is MIT, Randamu (see its README).
