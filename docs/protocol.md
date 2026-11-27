# How Qtum'd works

## A request
1. An app calls `request(callbackGas, tag)`, which uses the default providers, or `requestWith(providers, callbackGas, tag)` with up to four providers of its own.
2. The request is tied to each provider's next unrevealed value and to a drand round 7 to 10 seconds ahead.
3. Each provider reveals that value. It counts only if it lands at least 5 seconds before the round, by block time.
4. When the round is out, anyone delivers it (the contract checks drand's signature) and calls `fulfil`.
5. Result = keccak256(drand randomness, provider values, request id). A value that did not count is zero. The `Fulfilled` event says how many counted.

## The timing rules
Block timestamps on QoreChain are whole seconds and run behind real time: about 2 s typically, 3.7 s at most over 958 blocks measured on 2026-11-27. The contract only knows block time, so it keeps a margin.

| Constant | Value | Rule |
|---|---|---|
| `LAG_MARGIN` | 5 s | A reveal counts if its block is stamped at least this long before the round. |
| `REVEAL_WINDOW` | 2 s | Providers get at least this long after a request (3 to 5 s in practice). |
| Target round | first round after request time + 7 s | So the round cannot be out when the request lands, and providers have time. |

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
- **Chain stall.** The first block after a stall longer than about 5 s carries an old timestamp. A provider that held back its reveal during the stall could then choose to count or not. Needs a colluding provider at exactly that moment; at most a choice between two results.
- **Censorship.** A block producer could delay an honest provider's reveal past the deadline. The result still comes, without that value.
- **drand outage.** If drand stops, requests wait; any past round can be delivered later.
- **Everything colluding.** After Q-Day, a cheater who runs every chosen provider knows results early. Use providers run by different operators.

## Measured (testnet, 2026-11-27)
- Demo roll through the bot, click to number shown: 7.5 to 10.8 s; written on chain about 1.5 s later. The bot's reveals land in the same block as the request.
- An outside request (CoinFlip): the bot revealed 1 s after it, 5 s before the deadline.
- A reveal sent 4 s after its deadline was left out and the result still came (see `contracts/deployments/testnet-run.json`).
