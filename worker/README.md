# Qtum'd bot

A Cloudflare Worker that keeps Qtum'd moving. It has no special powers: everything it does, anyone can do.

- **Requests pushed by the chain.** The bot keeps a WebSocket subscription to Qtumd's `Requested` events, so it reveals its providers' values about a block after any request, from our site or any contract.
- **Two ticks per drand round.** A Durable Object also wakes 0.6 s before each round and half a round later, which covers anything missed while the WebSocket is down. When a request's round appears, it sends the round and the fulfil in one batch. Waiting for drand happens outside the send lock, so a demo roll is never held up behind it.
- **`POST /roll`** is the no-wallet demo: the bot makes the request for a visitor, with its reveals in the same batch so they land in the same block. It returns the tx hash; the site reads the receipt and works out the number itself as soon as the round is out. One per visitor per minute, `DAILY_ROLLS` a day.
- **`GET /status`** shows the biggest block-time lag the bot has seen since it started, and restarts the schedule if it ever stopped.
- **Its own EVM window.** About once a minute it checks its window and opens a new one before blocks, txs or value run low. That tx needs an ML-DSA-87 signature, which takes about 11 ms in JavaScript, over the free plan's 10 ms of CPU. So signing (ML-DSA-87 and secp256k1) and list hashing run in WebAssembly, built from `signer/`.
- The cron trigger only restarts the schedule if it ever stopped.

## Free plan budget (per day)
| Limit | Free | Used |
|---|---|---|
| Durable Object requests | 100,000 | about 59,500 (57,600 alarms, 1,440 cron, rolls) |
| Rows written | 100,000 | about 64,000 (one per alarm, state at most once a minute, one per roll) |
| Duration | 13,000 GB-s | at most 10,800: the WebSocket keeps the one object awake all day (128 MB x 86,400 s) |
| CPU per invocation | 10 ms | ML-DSA signing and list hashing run in WebAssembly |

State is kept in memory and saved at most once a minute; after a restart a few requests are read again, which is harmless.

## Signer
`src/signer.wasm` is built from `signer/` (Rust: `fips204`, `k256`, `sha3`, pinned in `Cargo.toml`):

```bash
cd signer && cargo build --release --target wasm32-unknown-unknown && cp target/wasm32-unknown-unknown/release/qtumd_signer.wasm ../src/signer.wasm
```

`test/signer.test.js` checks its output against noble's ML-DSA-87, secp256k1 and keccak.

## Bot account
`node script/setup-bot.mjs [qor]` creates the bot's own account, saves its mnemonic to `../../bot-account.env` (outside the repo), funds it from the test account (30 QOR by default) and registers its ML-DSA-87 key. It writes `BOT_PRIVATE_KEY` and `BOT_PQC_SEED` to `.dev.vars` and prints the `BOT` and `BOT_COSMOS` values for `wrangler.toml`.

## Tools
- `node script/lag.mjs <csv>` logs how far each block's timestamp is behind real time. Rows with a slow round trip or skipped block numbers are the RPC node lagging, not the chain.
- `node script/roll-timing.mjs [rolls] [bot url]` times demo rolls the way the site does them.
- `node script/inclusion.mjs [txs] [clock offset ms]` measures how long after a block's timestamp a transaction can still land in it, the number `LAG_MARGIN` must cover.
- `node script/reveal-timing.mjs [requests]` sends requests from the test account, not through the bot, and prints how long before each deadline the reveals landed.
- `node script/usage.mjs [hours]` prints Cloudflare usage against the free daily limits, using the wrangler login. Under 24 hours it also scales the figures up to a day.

## Providers
`node script/setup-provider.mjs <index> [length]` makes a provider list (21,000,000 values by default), keeps every 100th value for the bot, and registers the list's end on chain with the provider's ML-DSA-87 signature. The secret seed and the bot's file stay outside the repo in `../../providers/<address>/`.

`node script/move-provider.mjs <index> <old qtumd>` moves an existing list to a new contract: the new anchor is the last value revealed on the old one.

Upload a provider's file to the bot's store:

```bash
npx wrangler kv bulk put --binding CHAINS ../../providers/<address>/kv.json
```

## Provider 2 on a second account
`[env.reveal]` in `wrangler.toml` is a second bot, `qtumd-reveal`, that only reveals for provider 2 (`REVEAL_ONLY`: no rounds, fulfils or `/roll`). It has its own chain account (`node script/setup-bot.mjs 20 reveal`, which writes `.dev.vars.reveal`) and runs on a second Cloudflare account, so one account going down cannot stop both providers. The second login is kept apart from the first:

```bash
export XDG_CONFIG_HOME=~/.config/wrangler-account2
npx wrangler login
npx wrangler kv namespace create CHAINS --env reveal
npx wrangler kv bulk put --env reveal --binding CHAINS ../../providers/0x3384dEb6de3F86eAE7da63fab5C2F712051882A3/kv.json
npx wrangler secret bulk --env reveal .dev.vars.reveal
npx wrangler deploy --env reveal
```

## Run locally
```bash
npx wrangler kv bulk put --binding CHAINS --local ../../providers/<address>/kv.json
npx wrangler dev --test-scheduled
curl "http://localhost:8787/__scheduled?cron=*+*+*+*+*"
```

The last line starts the bot's schedule.

## Deploy
```bash
npx wrangler kv namespace create CHAINS
npx wrangler secret put BOT_PRIVATE_KEY
npx wrangler secret put BOT_PQC_SEED
npx wrangler deploy
```
Put the namespace id in `wrangler.toml` first.
