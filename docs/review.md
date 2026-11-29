# Our review

Three rounds before the QCAI audit (2026-11-27): a line-by-line pass over `contracts/src`, `worker/src` and `js/src` with live timing on testnet; a reviewer looking for ways to cheat; a reviewer hunting bugs and slow paths, whose fixes a third one checked. Not an external audit.

## Contracts

| Finding | Severity | Fix | Proof |
|---|---|---|---|
| A requester could read a reveal from the mempool, front-run it with its own request and be tied to a value it already knows | High | Each request takes an unused value (`bound`); bots reveal only once the request is in a block | `test_everyRequestGetsAFreshValue`, planted bug |
| A contract could make 30 requests and its own in one tx; one-value reveals then missed the deadline | High | `reveal` takes a batch; a flood that fits in one block is caught up in the next | `test_oneRevealCatchesUpABacklog`, 2 planted bugs |
| Copying the start of a pending batch made the whole batch revert | Medium | Values already revealed are skipped | `test_revealMustBeTheNextValue`, 2 planted bugs |
| A giveaway could be rolled again until the owner liked the result | Medium | `firstWithTag` keeps the first request per tag | `test_firstRequestWithATagIsKept`, planted bug |
| The flat fee did not cover a large callback, so spam could leave the fulfiller out of pocket | Medium | `quote` adds 150 gwei per callback gas, all paid to the fulfiller | `test_fullFlowMatchesIndependentResult`, 2 planted bugs |
| A provider with unrevealed values tied to requests could never change its anchor | Low | Allowed after the last waiting deadline; those values are skipped | `test_noAnchorChangeWhileRequestsWait`, 2 planted bugs |
| The default list could include a provider with no anchor, which broke every default request | Low | Each listed provider needs an anchor | planted bug |
| `LAG_MARGIN` was set from lag seen through the RPC node (3.7 s), which includes our polling | Speed | Measured real inclusion (1.85 s max), margin cut by 1 s | `test_requestTargetsARoundNotYetOut`, planted bug |

## Bot

| Finding | Severity | Fix |
|---|---|---|
| Kept progress from the old contract after a move and skipped new requests | High | Progress saved per contract |
| Waited forever on a tx stuck in the mempool after a restart | High | Goes by the chain after 30 s |
| Hashing each value from its checkpoint could pass 10 ms of CPU on a long backlog | High | One pass down the chain: 200 values in about 1 ms |
| Sent the round and fulfil again before seeing the first ones; 5 of 10 had a reverted copy | Medium | Each sent once, again only after 6 s |
| Reveals past a 10-send cap were counted but never sent | Medium | One tx per provider per tick |
| Window renewed below 1 QOR, less than one batch reserves | Medium | Renewed below 3 QOR; windows hold 10 |
| A quiet WebSocket was never replaced, so pushed requests stopped | Medium | Pinged every 30 s, replaced after 90 s |
| A slow drand round could take more subrequests than the free plan allows | Medium | 15 polls per run, from 0.25 s after the round |
| `/status` and `/roll` floods could use up the daily Durable Object quota | Medium | `/status` cached 5 s; most repeat rolls turned away by the Worker |
| Signatures and decodes in one run could pass 10 ms of CPU | Medium | At most 10 sends and 25 reads per run |
| A deploy left the object running old code, because its open WebSocket kept it alive | High | It restarts itself when the cron reports a newer version |
| Held its send lock while waiting for drand, delaying demo rolls | Speed | Waits outside the lock |
| Skipped a whole tick while any tx waited, delaying results | Speed | Tracks its own nonce in memory |
| Reveals landed 1 to 3 s after a request, 3 of 18 right on the deadline | Reliability | The chain pushes requests over a WebSocket; reveals now land 1 to 2 s after |
| Smaller ones: partial reveal of a burst, nonce lowered too far, window tx reusing a sequence, one missing KV chunk stopping every tick, a refused subscription unnoticed, tight gas limits | Low | Each fixed |

Bot fixes were checked live on testnet or by the reviewer's harness.

## Site

| Finding | Severity | Fix |
|---|---|---|
| The check page accepted events from any contract, so a fake one could look checked | High | Only our Qtumd versions count |
| A host could reorder names, change case or add invisible characters to get a new tag | Medium | Names cleaned, deduplicated and sorted before hashing |
| An honest roll could look like a re-roll if someone rolled the list first | Low | The check page shows who rolled first and when |
| Old check links could check a request on a newer contract | Low | Links carry the contract |
| The drand strip stopped after one poll with no new round; one failed read failed a roll; a bad link broke the check page | Low | Fixed, retried, caught |

## Accepted

| Finding | Why |
|---|---|
| Anyone can freeze a provider's anchor by requesting every block | Costs a fee per block; the current chain keeps working |
| No expiry if drand stops | Any past round can be delivered later |
| A provider may reveal values no request uses yet | Only uses up its own chain |
| A block producer could delay an honest reveal | The result comes without it |
| Vendor BLS code not reviewed here | Copied unchanged, audited by zkSecurity |
| The requester can fulfil its own request | It only gets its fee back |
| The site first shows the number from a drand relay | It then checks the contract's number and says if it differs |
| Many IPs can use up 300 free rolls a day | Only the no-wallet demo stops |
| A slow block lets a colluding provider pick between two results | Same bound as after Q-Day; see [protocol.md](protocol.md) |
| Look-alike letters from another alphabet make a new giveaway list | Fixing it would limit names to one alphabet; the check page shows the hashed names |
| A dropped tx holds the bot's sends for up to 30 s | The price of never reusing a nonce |
| Asking drand for a round before it is out | Measured slower than polling (+1 s vs +0.27 s) |
