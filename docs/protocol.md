# How Qtum'd works

## A request
1. An app pays `quote(callbackGas)` (a flat fee plus the callback's gas) and calls `request(callbackGas, tag)`, which uses the default providers, or `requestWith(providers, callbackGas, tag)` with up to four providers of its own.
2. The request is tied to each provider's next unrevealed value and to a drand round 6 to 9 seconds ahead.
3. Each provider reveals that value. It counts only if it lands at least 4 seconds before the round, by block time.
4. When the round is out, anyone delivers it (the contract checks drand's signature) and calls `fulfil`.
5. Result = keccak256(drand randomness, provider values, request id). A value that did not count is zero. The `Fulfilled` event says how many counted.

## The timing rules
Block timestamps on QoreChain are whole seconds, and a block is stamped before it is built. The contract only knows block time, so what matters is how long after a block's stamp a transaction can still get into that block: 0.8 s typically, 1.85 s at most over 100 transactions sent at random moments (2026-11-27, `worker/script/inclusion.mjs`). In a slow block it could reach about 4 s; over 4.2 hours (6,624 blocks) stamps were always 1, 2 or 3 s apart, never more.

| Constant | Value | Rule |
|---|---|---|
| `LAG_MARGIN` | 4 s | A reveal counts if its block is stamped at least this long before the round. Covers the 1.85 s measured and a slow block. |
| `REVEAL_WINDOW` | 2 s | Providers get more than this after a request (3 to 5 s by block time). Bots reveal 1 to 2 s after a request. |
| Target round | first round after request time + 6 s | So the round cannot be out when the request lands, and providers have time. |

`fulfil` only works in a block stamped after the deadline, so no reveal can still count once a result is written.

## Why nobody can block or steer a result (today)
- Providers cannot choose their values: each one is fixed by the hash list registered in advance.
- To count, a reveal has to land before the round is out, so a provider decides without knowing the result.
- A provider that does not reveal, or reveals late, is left out. The result still comes on time, so withholding gains nothing.
- The requester cannot see the round before its request lands, even if it runs every chosen provider.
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

## Known limits
- **Chain stall.** The first block after a stall longer than about 4 s carries an old timestamp. A provider that held back its reveal during the stall could then choose to count or not. Needs a colluding provider at exactly that moment; at most a choice between two results.
- **Censorship.** A block producer could delay an honest provider's reveal past the deadline. The result still comes, without that value.
- **drand outage.** If drand stops, requests wait; any past round can be delivered later.
- **Everything colluding.** After Q-Day, a cheater who runs every chosen provider knows results early. Use providers run by different operators.

## Fees
`quote(callbackGas)` = `fee` + `callbackGas` x `callbackGasPrice` (0.05 QOR + 150 gwei per gas on testnet). Whoever fulfils is paid the whole quote, so a large callback never leaves them out of pocket.

## Measured (testnet, 2026-11-27)
- Outside requests (12, sent straight to the contract): both providers' bots, on two Cloudflare accounts, revealed 1 to 2 s after the request, with 1 to 4 s to spare. The chain pushes each request to the bots over a WebSocket.
- Demo roll through the bot, click to number shown: 7.3 to 11.1 s; written on chain 0.9 to 2.1 s later. Most of the spread is the request getting into a block (1.5 to 3.8 s).
- drand publishes a round 0.27 to 0.85 s after its time; racing two relays gives 0.27 to 0.66 s.
- A reveal sent after its deadline was left out and the result still came (see `contracts/deployments/testnet-run.json`).
