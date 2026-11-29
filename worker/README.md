# Qtum'd bot

A Cloudflare Worker that delivers drand rounds, reveals provider values and fulfils requests. It has no special powers: anyone can do what it does.

## What it does

- **Hears requests at once.** A WebSocket subscription to `Requested` events, so it reveals about a block after any request.
- **Ticks with drand.** Twice per round while a request is open, every 6 s otherwise. It polls drand from 0.25 s after a round and sends the round and fulfil together.
- **One reveal per provider per tick**, however many requests wait, so a flood cannot push a value past its deadline.
- **Sends once.** A round or fulfil is only resent after 6 s.
- **Sends over the open WebSocket** in one ordered batch; a fresh https connection took 0.8 to 2.4 s. http is the fallback.
- **Keeps nonces in memory.** It is the only sender for its account. After a restart it waits up to 30 s for its last txs.
- **`POST /roll`** makes a request for a no-wallet visitor and returns the tx hash. With `"app": "flip"` or `"mint"` it calls CoinFlip or RarityNFT instead, which make the request themselves. Reveals follow a block later, so nobody can copy them from the mempool. One roll per visitor every 15 s, 300 a day.
- **`GET /status`** shows the worst block lag seen and restarts the schedule if needed. Cached for 5 s.
- **Renews its own EVM window**, scoped to Qtumd, CoinFlip and RarityNFT, before it runs low. That needs an ML-DSA-87 signature, about 11 ms in JavaScript, over the free plan's 10 ms of CPU, so signing and hashing run in WebAssembly.

## Free plan budget, per day

| Limit | Free | Used |
|---|---|---|
| Durable Object requests | 100,000 | about 15,000 idle, up to 59,000 if a request were open all day |
| Rows written | 100,000 | about 64,000 |
| Duration | 13,000 GB-s | about 11,000: the WebSocket keeps the object awake all day |
| CPU per run | 10 ms | signing and hashing in WebAssembly |

State lives in memory and is saved at most once a minute.

A deploy does not restart the object while it holds its WebSocket, so the cron passes the Worker's version each minute and an object on older code restarts itself.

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
- `node script/usage.mjs [hours]` prints Cloudflare usage against the free daily limits, using the wrangler login. Under 24 hours it also scales the figures up to a day. For the second account, run it with `XDG_CONFIG_HOME=~/.config/wrangler-account2`.

## Providers
Outside providers use `node script/provider.mjs`: see [docs/provider.md](../docs/provider.md). It deploys this same Worker with `REVEAL_ONLY`.

Our own two come from the test account's mnemonic. `node script/setup-provider.mjs <index> [length]` makes a provider list (21,000,000 values by default), keeps every 100th value for the bot, and registers the list's end on chain with the provider's ML-DSA-87 signature. The secret seed and the bot's file stay outside the repo in `../../providers/<address>/`.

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
