# Qtum'd bot

A Cloudflare Worker that keeps Qtum'd moving. It has no special powers: everything it does, anyone can do.

- Every minute, and whenever an app pings `POST /wake`, it finds requests whose drand round is out, delivers the round, reveals for its providers and fulfils them.
- `POST /roll` is the no-wallet demo: the bot makes the request for a visitor. One per visitor per minute, `DAILY_ROLLS` a day.

## Providers
`node script/setup-provider.mjs <index> [length]` makes a provider list (21,000,000 values by default), keeps every 100th value for the bot, and registers the list's end on chain with the provider's ML-DSA-87 signature. The secret seed and the bot's file stay outside the repo in `../../providers/<address>/`.

Upload a provider's file to the bot's store:

```bash
npx wrangler kv bulk put --binding CHAINS ../../providers/<address>/kv.json
```

## Run locally
Put `BOT_PRIVATE_KEY=0x...` (a testnet key with an open EVM window) in `.dev.vars`, then:

```bash
npx wrangler kv bulk put --binding CHAINS --local ../../providers/<address>/kv.json
npx wrangler dev --test-scheduled
```

## Deploy
```bash
npx wrangler kv namespace create CHAINS
npx wrangler kv namespace create STATE
npx wrangler secret put BOT_PRIVATE_KEY
npx wrangler deploy
```
Put the two namespace ids in `wrangler.toml` first.
