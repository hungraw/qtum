# Our own review (2026-11-27)

A line-by-line pass over `contracts/src`, `worker/src` and `js/src` before the QCAI stages, plus live timing measurements on testnet, then two more rounds by separate reviewers: one looking for ways to cheat, and one hunting bugs, weak code and speed, whose fixes a third reviewer checked again. Not an external audit.

## Fixed
| Finding | Where | Severity | Fix | Caught by |
|---|---|---|---|---|
| The flat fee (0.05 QOR) did not cover a large callback: 500,000 gas at 112.5 gwei is 0.056 QOR, so spam requests could leave whoever fulfils out of pocket. | `Qtumd._request`, `fulfil` | Medium | `quote(callbackGas)` charges 150 gwei per callback gas on top of the fee, and the fulfiller is paid the whole quote. | `test_fullFlowMatchesIndependentResult`, `test_requestChecksItsInputs`; planted bugs "callback gas not charged", "callback gas not paid to the fulfiller" |
| The default list could be set to a provider with no anchor, which makes every default request revert. | `proposeDefaults` | Low | Each listed provider must have an anchor. | `test_defaultsChangeOnlyWithAdminSignatureAndAfterADay`; planted bug "unregistered provider accepted as a default" |
| `LAG_MARGIN` was set from block lag as seen through the RPC node (3.7 s), which includes our own polling delay. The number that matters is how late a transaction can land in a block: 1.85 s at most over 100. | `LAG_MARGIN` | Speed | 5 s to 4 s, so every result arrives 1 s sooner. | `test_requestTargetsARoundNotYetOut`; planted bug "margin one second too small" |
| Outside reveals landed 1 to 3 s after a request; 3 of 18 landed exactly on the deadline. | bot | Reliability | The chain pushes each request over a WebSocket; reveals now land 1 to 2 s after, with at least 1 s to spare. | `worker/script/reveal-timing.mjs` (live) |
| The bot held its send lock while waiting up to 3 s for drand, so a demo roll could wait behind it. | bot `tick` | Speed | The wait happens outside the lock. | `worker/script/roll-timing.mjs` (live) |
| After moving to a new contract, the bot kept its saved progress from the old one and skipped new requests. | bot state | High (bot) | Progress is saved per contract address. | found live, request 3 |
| While any of its transactions waited for a block, the bot skipped its whole tick, fulfils included, so a result could come a tick (1.5 s) late. | bot `tick` | Speed | It goes by its own nonce and reveal counts in memory; it is the only sender. | live rolls |
| After a restart with a transaction stuck in the mempool, the bot waited for it forever. | bot `tick` | High (bot) | After 30 s it goes by the chain. | reasoning |
| Waiting for a slow drand round could take 40 relay requests in one run, and two rounds in one run more than the free plan's 50 subrequests. | bot `waitForRound` | Medium (bot) | Polling starts 0.25 s after the round's time, with 15 polls per run shared across rounds. | reasoning |
| A WebSocket that went quiet without closing was never replaced, so pushed requests would stop silently. | bot `listen` | Medium (bot) | Pinged every 30 s, replaced after 90 s of silence. | reasoning |
| The http node can be a block behind the WebSocket node, so a pushed request might not be readable yet. | bot `pushed` | Low | Retries up to three times, 0.4 s apart. | reasoning |
| A requester could read a provider's reveal from the mempool, send its own request with a higher gas price, and be tied to that value, which it already knows. After Q-Day it would then know its result early. | `Qtumd._request`, bot `roll` | High | Each request takes a value no other request uses (`bound`, not `revealed`), and bots reveal only once the request is in a block. | `test_everyRequestGetsAFreshValue`; planted bug "requests share a value that may be in a pending reveal" |
| The check page accepted a `Requested` event from any contract, so a fake contract could make any result look checked. | `site/check.js` | High | Only events from the Qtumd address count. | reasoning |
| A giveaway could be rolled again with the same list until the owner liked the result. | `Qtumd`, check page | Medium | `firstWithTag` keeps the first request for each tag; the check page says whether a roll was the first. | `test_firstRequestWithATagIsKept`; planted bug "a later roll replaces the first one with a tag" |
| Once a provider's list had values tied to requests that never got revealed, it could never change its anchor again. | `Qtumd.setAnchor` | Low | After the last waiting request's deadline it can, and the unrevealed values are skipped. | `test_noAnchorChangeWhileRequestsWait`; planted bugs "anchor change allowed at the deadline", "skipped values not skipped on a new anchor" |
| `/status` and `/roll` each cost a Durable Object request, so a flood could use up the daily quota and stop the bot. | bot `fetch` | Medium (bot) | The Worker keeps `/status` for 5 s and turns away most repeat rolls (Cloudflare's rate limit is approximate: a burst of `/status` calls one second apart all passed a limit of one per 10 s, so it is not used there). | live |
| 30 signatures and 40 request decodes in one run could pass the free plan's 10 ms of CPU. | bot | Medium (bot) | At most 10 sends and 25 reads per run; the rest go in the next tick. | reasoning |
| Several requests pushed at once each started their own tick. | bot `pushed` | Low | They share one. | reasoning |
| The window was renewed with 50 txs left, which a busy minute can use up, and the window tx could take a sequence number already used by a waiting EVM tx. | bot upkeep | Low | Renewed with 300 left, and only when none of the bot's txs are waiting. | reasoning |
| One missing list chunk in KV made every tick throw, so fulfils stopped too. | bot `valueOf` | Low | That value is left out; everything else goes on. | reasoning |
| A refused WebSocket subscription went unnoticed. | bot `listen` | Low | The socket is closed and opened again. | reasoning |
| Gas limits for `fulfil` and `deliverRound` had little room over the worst case measured. | bot `GAS` | Low | 160,000 to 200,000 and 260,000 to 300,000. | measured |
| A contract could make 30 requests and then its own in one transaction, so its request took each provider's 31st value. Reveals went one value per transaction, at most 10 a tick, so honest values missed the deadline; after Q-Day the requester could work out the result before sending. | `Qtumd.reveal`, bot | High | `reveal` takes a batch, and the bot reveals up to each provider's `bound` in one transaction a tick. A batched value costs about 48,000 gas, a flood request about 129,000, and blocks allow 500M, so any flood that fits in a block can be caught up in the next. | `test_oneRevealCatchesUpABacklog`; planted bugs "a batch checks every value against the old head", "head not moved after a reveal" |
| Copying the start of a pending batch and getting it in first made the whole batch revert. | `Qtumd.reveal` | Medium | Values already revealed are skipped (`fromSeq`). | `test_oneRevealCatchesUpABacklog`, `test_revealMustBeTheNextValue`; planted bugs "values revealed by someone else not skipped", "a gap before the batch allowed" |
| The bot sent the round and fulfil again on the next tick, before it could see the first ones in a block: 5 of 10 fulfils had a reverted copy (100,000 gas each). | bot `alarm` | Medium | Each is sent once, and only again after 6 s. | chain scan, then reviewer's harness |
| Every value was hashed from its checkpoint (up to 100 hashes), so a long backlog could pass 10 ms of CPU in one tick and fail the same way every time. | bot | High (bot) | One pass down the list: 200 values in about 1 ms. | `a run of values, across checkpoints, matches hashing the whole list` |
| Reveals past the 10-send cap were counted as sent but never sent. | bot `reveals` | Medium | One transaction per provider; the count moves only for values in it. | reviewer's harness |
| A pushed burst of more than five requests was only partly revealed until the next tick. | bot `pushed` | Low | Reveals go by the provider's `bound`, not by the requests read. | reviewer's harness |
| The nonce could drop below transactions sent over the WebSocket that the http node had not seen yet. | bot `tick`, `upkeep` | Low | Never lowered, except after 30 s of no progress. | reviewer's harness |
| The window was renewed below 1 QOR, less than one full reveal batch reserves (1.13 QOR), so it could stop every batch until it expired. | bot upkeep | Medium (bot) | Renewed below 3 QOR; windows hold 10. | reasoning |
| A giveaway host could reorder the names, change case, or add invisible characters to get a new tag for the same list, and pick the winner by order. | site | Medium | Names are cleaned, deduplicated and sorted before hashing; the winner is picked from the sorted list, shown on the check page. | live check of 8 invisible characters |
| Someone else could roll a public list first, so an honest roll looked like a re-roll. | check page | Low | It shows who rolled the list first and when. | reasoning |
| Check links did not name the contract, so after a redeploy an old link checked an unrelated request. | site | Low | Links carry the contract; only our own versions are checked. | reasoning |
| The live drand strip stopped updating after the first poll with no new round. | `site/app.js` | Low | Fixed. | reviewer's script |
| One failed read failed a roll that was fine; a malformed link broke the check page. | site | Low | Retried; caught. | reasoning |

## Accepted, by design
| Finding | Why it stays |
|---|---|
| Anyone can keep a provider from changing its anchor by making a request each block. | Costs the attacker a fee per block; the provider's existing list keeps working. |
| No expiry: if drand stops, requests wait and fees stay locked. | Any past round can be delivered later, so they complete once drand is back. |
| A provider may reveal values no request is tied to yet. | Requests always take the next unrevealed value, so this only uses up the provider's own list. |
| A block producer could delay an honest reveal past its deadline. | The result still comes without that value; listed under known limits in `protocol.md`. |
| Vendor BLS code (`randa-mu`, pinned commit 11af179) is not reviewed here. | Copied unchanged; audited by zkSecurity. |
| The requester can fulfil its own request and get the quote back. | It only gets its fee back; the result is fixed either way. |
| The number the site shows first comes from a drand relay, before the contract writes it. | The site then checks the number the contract wrote and says if it differs. |
| Someone with many IP addresses can use up the 300 free rolls a day. | Only the no-wallet demo stops; requests from wallets and contracts are not affected. |
| A slow block lets a chosen provider that colludes pick between two results. | Accepted for a 3 s margin; same bound as after Q-Day. See `protocol.md`. |
| A host can still swap a letter for a look-alike from another alphabet (Cyrillic а for Latin a). | Cannot be fixed without limiting names to one alphabet; the check page shows the names it hashed. |
| A transaction a node accepts and then drops holds the bot's sends for up to 30 s. | The price of never reusing a nonce, which could drop a reveal. |
| Asking drand for a round before it is out, to get it sooner. | Measured: held requests sometimes answer only at +1 s, slower than polling (+0.27 s). |
