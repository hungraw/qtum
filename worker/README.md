# Qtum'd bot

A Cloudflare Worker that keeps Qtum'd moving. It has no special powers: everything it does, anyone can do.

- **One tick per drand round.** A Durable Object wakes 0.6 s before each round (every 3 s). It reveals its providers' values as soon as it sees a request, from our site or any contract. When a request's round appears, it sends the round and the fulfil in one batch, so both usually land in the same block, about 2 s after the round. A roll takes about 11 s from click to result, most of it the 3-round lead the contract requires.
- **`POST /roll`** is the no-wallet demo: the bot makes the request for a visitor. One per visitor per minute, `DAILY_ROLLS` a day.
- **Its own EVM window.** About once a minute it checks its window and opens a new one before blocks, txs or value run low. That tx needs an ML-DSA-87 signature, which takes about 11 ms in JavaScript, over the free plan's 10 ms of CPU. So signing (ML-DSA-87 and secp256k1) and list hashing run in WebAssembly, built from `signer/`.
- The cron trigger only restarts the schedule if it ever stopped.

## Signer
`src/signer.wasm` is built from `signer/` (Rust: `fips204`, `k256`, `sha3`, pinned in `Cargo.toml`):

```bash
cd signer && cargo build --release --target wasm32-unknown-unknown && cp target/wasm32-unknown-unknown/release/qtumd_signer.wasm ../src/signer.wasm
```

`test/signer.test.js` checks its output against noble's ML-DSA-87, secp256k1 and keccak.

## Bot account
`node script/setup-bot.mjs [qor]` creates the bot's own account, saves its mnemonic to `../../bot-account.env` (outside the repo), funds it from the test account (30 QOR by default) and registers its ML-DSA-87 key. It writes `BOT_PRIVATE_KEY` and `BOT_PQC_SEED` to `.dev.vars` and prints the `BOT` and `BOT_COSMOS` values for `wrangler.toml`.

## Providers
`node script/setup-provider.mjs <index> [length]` makes a provider list (21,000,000 values by default), keeps every 100th value for the bot, and registers the list's end on chain with the provider's ML-DSA-87 signature. The secret seed and the bot's file stay outside the repo in `../../providers/<address>/`.

Upload a provider's file to the bot's store:

```bash
npx wrangler kv bulk put --binding CHAINS ../../providers/<address>/kv.json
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
