# How Qtum'd works

## A request
1. An app pays `quote(callbackGas)` (a flat fee plus the callback's gas) and calls `request(callbackGas, tag)`, which uses the default providers, or `requestWith(providers, callbackGas, tag)` with up to four providers of its own.
2. The request is tied to a fresh value from each provider, one no other request uses, and to a drand round 6 to 8 seconds after its block's time.
3. Each provider reveals that value. It counts only if it lands at least 3 seconds before the round, by block time.
4. When the round is out, anyone delivers it (the contract checks drand's signature) and calls `fulfil`.
5. Result = keccak256(drand randomness, provider values, request id). A value that did not count is zero. The `Fulfilled` event says how many counted.

## The timing rules
Block timestamps on QoreChain are whole seconds, and a block is stamped before it is built. The contract only knows block time, so what matters is how long after a block's stamp a transaction can still get into that block: 0.8 s typically, 1.85 s at most over 100 transactions sent at random moments (2026-11-27, `worker/script/inclusion.mjs`). In a slow block it could reach about 4 s; over 4.2 hours (6,624 blocks) stamps were always 1, 2 or 3 s apart, never more.

| Constant | Value | Rule |
|---|---|---|
| `LAG_MARGIN` | 3 s | A reveal counts if its block is stamped at least this long before the round. Covers the 1.85 s measured; not a slow block (see the limit below). |
| `REVEAL_WINDOW` | 2 s | Providers get more than this after a request (3 to 5 s by block time). Bots reveal 1 to 2 s after a request. |
| Target round | first round after request time + 5 s | So the round cannot be out when the request lands, and providers have time. |

`fulfil` only works in a block stamped after the deadline, so no reveal can still count once a result is written.

## Why nobody can block or steer a result (today)
- Providers cannot choose their values: each one is fixed by the hash list registered in advance.
- To count, a reveal has to land before the round is out, so a provider decides without knowing the result.
- A provider that does not reveal, or reveals late, is left out. The result still comes on time, so withholding gains nothing.
- The requester cannot see the round before its request lands, even if it runs every chosen provider.
- A requester cannot take a value it already knows: each request gets a value no request has used, and bots reveal only once the request is in a block, so nothing can be read from the mempool first.
- drand's round cannot be chosen by anyone; the contract checks its signature.

## After Q-Day
- drand rounds could be computed early, so drand no longer hides the result.
- Provider values stay secret until revealed (hashes are not broken by quantum computers). With one honest provider that reveals in time, the result stays unpredictable.
- A provider colluding with a cheater could wait for the honest providers' reveals, then reveal in time or not. That is a choice between two results, never more.
- Provider anchors and default-list changes need ML-DSA-87 signatures, so a stolen classical key cannot swap a provider's list or the defaults.

## Default providers
- The contract keeps a list of up to four providers that `request` uses. Apps store only the Qtum'd address, so new providers need no redeploy of any app.
- A change needs the admin's ML-DSA-87 signature and takes effect only a day later (`proposeDefaults`, then `applyDefaults` by anyone). Anyone can see a change coming.
- Apps that do not want to trust the defaults pass their own list with `requestWith`.

## Providers
- A provider is anyone running a program that holds a hash list and reveals its values. The contract checks the maths, not the program: a value is accepted only if it hashes to the provider's previous one.
- Whatever software a provider runs, it can only reveal its next value, reveal late or not at all, or leak its list. None of these can hold up a result.
- New provider addresses are free to make, but nobody uses one unless an app or the default list picks it, so fake providers change nothing.
- A provider can change its anchor only while no request waits on it. Once the last waiting request's deadline has passed, it can change it anyway; values tied to requests and never revealed are skipped.

## Tags
- A request can carry a tag, for example the hash of a giveaway's list of names. `firstWithTag(tag)` keeps the first request with each tag, so anyone can see whether a giveaway was rolled again until it liked the result. The check page shows it.

## Upgrades
- A Qtumd contract never changes: no proxy, no admin who can swap its code. An upgrade key would let whoever holds it change how results are made, which is the one thing nobody should be able to do.
- A new version is a new contract at a new address. Apps keep the address as a setting their owner can change, as Chainlink VRF consumers do with `setCoordinator`; `examples/CoinFlip.sol` shows it with `setQtumd`.
- An app moves once none of its requests is waiting, and then accepts answers only from the new version. Trusting old versions too would keep a version it left for a reason able to answer, and request ids restart on each version, so an app keyed by id alone would mix them up.
- `setQtumd` lets the app's owner choose where its randomness comes from, including a fake Qtumd of their own. That is fine where players trust the owner anyway. An app whose owner gains from the result (a lottery, a game against the house) should make a change take effect only after a delay, with an event, so players see it coming; a short-lived one (a mint, a one-off giveaway) should have no setter at all (`Qtumd public immutable qtumd`).
- When we move to a new version, the bots keep serving the old one until it has no open requests.

## Known limits
- **Slow block (accepted for speed).** A block is stamped before it is built. Normally a transaction can still get into a block up to 1.85 s after its stamp, inside the 3 s margin. If a block is built more than 3 s after its stamp (a slow block or a stall; stamps 3 s apart happened in 2 of 6,624 blocks measured, which may come close), a reveal sent after the round is out could still be stamped before the deadline.
  - Who can use it: only a provider chosen for the request, working with whoever gains from the result, and only if the slow block falls just before that request's deadline. It cannot be timed: nobody chooses when blocks are slow.
  - What they gain: once the round is out, the provider sees the result both with and without its value, and reveals or not. A choice between two results, never more; it cannot pick a number.
  - Why this is the same bound as after Q-Day: once drand rounds can be computed early, a colluding provider can always wait for the honest reveals and make this same choice. Qtum'd already accepts a choice between two results after Q-Day; the 3 s margin lets it happen today too, but only in a slow block. A 4 s margin would close it today for the cost of 1 s on every result.
  - What keeps it small: provider values are fixed in advance by their hash lists, so the choice is only reveal or not; one honest provider keeps the result unpredictable to everyone else; each reveal's block time is on chain (`revealedAt`), so anyone can check whether a counted reveal was close to its deadline.
  - What an app can do: pass only providers it trusts not to work with its users (`requestWith`). Adding more honest providers does not help here; leaving out a provider that might collude does.
- **Censorship.** A block producer could delay an honest provider's reveal past the deadline. The result still comes, without that value.
- **drand outage.** If drand stops, requests wait; any past round can be delivered later.
- **Requester fulfils its own request.** Anyone can call `fulfil`, the requester too, and is paid the quote. This only gets its fee back; the result is fixed either way.
- **Everything colluding.** After Q-Day, a cheater who runs every chosen provider knows results early. Use providers run by different operators.

## Fees
`quote(callbackGas)` = `fee` + `callbackGas` x `callbackGasPrice` (0.05 QOR + 150 gwei per gas on testnet). Whoever fulfils is paid the whole quote, so a large callback never leaves them out of pocket.

## Measured (testnet, 2026-11-27, contract `0xb6EA...8386`)
- Outside requests (6, sent straight to the contract, 3 s margin): all 12 reveals from both providers' bots, on two Cloudflare accounts, counted. They landed 1 to 2 s after the request, with 1 to 3 s to spare. The chain pushes each request to the bots over a WebSocket.
- Demo roll through the bot (4), click to number shown: 7.5 to 7.9 s; written on chain 0.3 to 0.8 s later. Most of the spread is the request getting into a block (1.8 to 2.9 s). The bots reveal only after the request is in a block, and both values counted every time.
- No round or fulfil sent twice in the last 10 results (5 of 10 had a reverted copy before).
- drand publishes a round 0.27 to 0.85 s after its time; racing two relays gives 0.27 to 0.66 s.
- A reveal sent after its deadline was left out and the result still came (on the previous contract, 4 s margin; see `contracts/deployments/testnet-run.json`).
