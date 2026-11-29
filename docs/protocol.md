# How Qtum'd works

## A request

1. An app pays `quote(callbackGas)` and calls `request(callbackGas, tag)` for the default providers, or `requestWith(providers, callbackGas, tag)` for up to four of its own.
2. The request takes a fresh value from each provider, one no other request uses, and a drand round 6 to 8 s ahead.
3. Each provider reveals its value. It counts if it lands at least 3 s before the round, by block time.
4. Once the round is out, anyone delivers it (the contract checks drand's signature) and calls `fulfil`.
5. Result = keccak256(drand randomness, provider values, request id). A value that did not count is zero. `Fulfilled` says how many counted.

## Timing

QoreChain stamps a block in whole seconds, before building it. So what matters is how late a transaction can still join a block after its stamp: 0.8 s typical, 1.85 s at most over 100 txs (`worker/script/inclusion.mjs`).

| Constant | Value | Rule |
|---|---|---|
| `LAG_MARGIN` | 3 s | A reveal counts if its block is stamped at least this long before the round |
| `REVEAL_WINDOW` | 2 s | Providers get at least this after a request; bots reveal 1 to 2 s after |
| Target round | first after request + 5 s | The round cannot be out when the request lands |

`fulfil` only works after the deadline, so no reveal can count once a result is written.

## Why nobody can steer a result today

- Provider values are fixed in advance by hash chains.
- A reveal must land before the round is out, so a provider decides blind.
- A late or missing value is left out and the result still comes, so withholding gains nothing.
- The requester cannot see the round before its request lands.
- Each request takes an unused value, and bots reveal only once the request is in a block, so nothing can be copied from the mempool.
- Nobody chooses the drand round; the contract checks its signature.

## After Q-Day

- drand rounds could be worked out early, so drand alone no longer hides the result.
- Provider values stay secret until revealed: quantum computers do not break hashes. One honest provider that reveals in time keeps the result unpredictable.
- A provider colluding with a cheater could wait for the honest reveals, then reveal or not. That is a choice between two results, never a chosen number.
- Anchors and default-list changes need ML-DSA-87 signatures, so a stolen classical key cannot swap them.

## Providers

- Anyone can run one ([guide](provider.md)): a program with a hash chain that reveals the next value. The contract checks each value hashes to the previous one.
- A provider can only reveal its next value, reveal late, stay quiet or leak its chain. None of these holds up a result.
- New provider addresses are free, but nobody uses one unless an app or the default list picks it.
- A provider changes its anchor only when no request waits on it, or once the last waiting request's deadline has passed.

## Default providers

- `request` uses a list of up to four. Apps store only the Qtumd address, so new providers need no app redeploy.
- A change needs the admin's ML-DSA-87 signature and takes effect a day later (`proposeDefaults`, then anyone calls `applyDefaults`).
- The list is curated: a cheater running several default providers gains more choices after Q-Day. Providers apply through the [provider guide](provider.md#join-the-default-list).
- Today both defaults are run by the author, on two Cloudflare accounts. After Q-Day a result on the defaults is only as safe as that operator until outside providers join.
- Apps that do not trust the defaults use `requestWith`, which takes any registered provider.

## Tags

A request can carry a tag, such as the hash of a giveaway's names. `firstWithTag(tag)` keeps the first request per tag, so a re-rolled giveaway shows. The check page says whether a roll was the first.

## Example apps

- **Giveaway** (site only): a tagged request, then `result mod n` over the sorted names. It needs no contract of its own.
- **[CoinFlip](../contracts/src/examples/CoinFlip.sol)**: heads if the result is even. Has `setQtumd`, so its owner can move it to a new version.
- **[RarityNFT](../contracts/src/examples/RarityNFT.sol)**: each mint requests a number; `result mod 100` sets the rarity (0 to 59 Common, 60 to 89 Rare, 90 to 98 Epic, 99 Legendary). No setter, since the odds matter.

The check page reads each one's result the same way as its contract.

## Upgrades

- A Qtumd contract never changes: no proxy, no upgrade key. A key would let its holder change how results are made.
- A new version gets a new address. Apps keep the address as a setting, like `setCoordinator` in Chainlink VRF; [CoinFlip.sol](../contracts/src/examples/CoinFlip.sol) has `setQtumd`.
- An app moves once none of its requests is waiting, then accepts only the new version. Request ids restart on each version.
- An app whose owner gains from the result should delay a change and emit an event. A one-off app should have no setter (`Qtumd public immutable qtumd`).
- The bots keep serving an old version until it has no open requests.

## Known limits

- **Slow block.** If a block is built more than 3 s after its stamp, a reveal sent after the round is out could still count. 2 of 6,624 blocks measured had stamps 3 s apart.
  - Only a chosen provider colluding with someone who gains could use it, and nobody can time a slow block.
  - The gain is reveal or not: two results, the same bound accepted after Q-Day.
  - A 4 s margin closes it, at 1 s on every result. Each reveal's time is on chain (`revealedAt`).
  - Apps that care pass only providers they trust (`requestWith`).
- **Censorship.** A block producer could delay an honest reveal. The result still comes, without it.
- **drand outage.** Requests wait; any past round can be delivered later.
- **Self-fulfil.** A requester that fulfils its own request just gets its fee back.
- **Full collusion.** After Q-Day, someone running every chosen provider knows results early. Use providers with different operators.

## Fees

`quote(callbackGas)` = 0.05 QOR + 150 gwei per callback gas. Whoever fulfils gets the whole quote, so a large callback never costs them.

## Measured on testnet (2026-11-27)

- 6 requests sent straight to the contract: 12 of 12 reveals from two bots on two Cloudflare accounts counted, 1 to 3 s to spare.
- 4 demo rolls: 7.5 to 7.9 s from click to number, on chain 0.3 to 0.8 s later. Most of it is the request joining a block.
- drand publishes a round 0.27 to 0.85 s after its time.
- A late reveal was left out and the result still came ([testnet-run.json](../contracts/deployments/testnet-run.json)).
