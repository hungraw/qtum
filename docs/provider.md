# Run a provider

A provider is a list of secret values fixed in advance, plus a bot that reveals the next one whenever a request picks it. Anyone can run one; the contract only checks that the list is signed with the provider's own ML-DSA-87 key.

- **It spreads trust.** A result stays unpredictable after Q-Day as long as one provider in the request is honest.
- **Back your own app.** Name your provider with `requestWith` and your app only needs to trust you.
- **A quiet provider blocks nothing.** A late or missing value is left out and the result still comes.

## Set up

Needs Node 22 and a free Cloudflare account.

```bash
git clone https://github.com/hungraw/qtum && cd qtum/js && npm ci && cd ../worker && npm ci
node script/provider.mjs
```

The command:

1. Makes a new account and saves its key to `~/.qtumd-provider/account.env`. Back that file up; it is the only copy.
2. Prints the new account's `qor1…` address and pauses, since every later step needs gas. Paste the address into the [faucet](https://dashboard.qorechain.io/faucet) (100 QOR a day). The command sees the QOR within 10 s and carries on by itself. It asks for 20 QOR: setup costs about 0.16, the rest pays for the bot's reveals.
3. Registers the account's post-quantum key.
4. Builds a list of 21,000,000 values (`--length` to change it) and anchors it on chain.
5. Deploys the bot to your Cloudflare account. Wrangler opens a browser to log in the first time.

Run it again at any time: finished steps are skipped. With more than one Cloudflare account, set `CLOUDFLARE_ACCOUNT_ID` first. `--dry-run` does everything except the Cloudflare upload.

## What then runs by itself

- The bot hears each request over a WebSocket and reveals your value about a block later.
- It renews its own EVM window before it runs low.
- It restarts itself after you deploy a new version.

The setup itself cost 0.16 QOR on testnet; after that, gas for each reveal. If the bot stops, requests that picked you still get results, without your value. Run the command again to bring it back.

## Join the default list

`request` uses a default list of up to four providers; `requestWith` takes any. Being on the default list means apps that never chose a provider rely on you.

The list stays curated, since a cheater who runs several default providers gains more choices after Q-Day. To join:

1. Run your provider for a while; reveals are public on chain.
2. [Apply here](https://github.com/hungraw/qtum/issues/new?template=provider.yml). The setup command prints a link with your address filled in.
3. Approved providers are added with the admin's ML-DSA-87 signature and take effect a day later.

## Providers

| Provider | Default | Run by |
|---|---|---|
| `0x066501a147bF2C161B2B957d1201BAFf8e34caF9` | Yes | [@rawxbt](https://x.com/rawxbt), Cloudflare account 1 |
| `0x3384dEb6de3F86eAE7da63fab5C2F712051882A3` | Yes | [@rawxbt](https://x.com/rawxbt), Cloudflare account 2 |

Approved applications are added here.
