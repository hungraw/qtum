# Our own review (2026-11-27)

A line-by-line pass over `contracts/src`, `worker/src` and `js/src` before the QCAI stages, plus live timing measurements on testnet. Not an external audit.

## Fixed
| Finding | Where | Severity | Fix | Caught by |
|---|---|---|---|---|
| The flat fee (0.05 QOR) did not cover a large callback: 500,000 gas at 112.5 gwei is 0.056 QOR, so spam requests could leave whoever fulfils out of pocket. | `Qtumd._request`, `fulfil` | Medium | `quote(callbackGas)` charges 150 gwei per callback gas on top of the fee, and the fulfiller is paid the whole quote. | `test_fullFlowMatchesIndependentResult`, `test_requestChecksItsInputs`; planted bugs "callback gas not charged", "callback gas not paid to the fulfiller" |
| The default list could be set to a provider with no anchor, which makes every default request revert. | `proposeDefaults` | Low | Each listed provider must have an anchor. | `test_defaultsChangeOnlyWithAdminSignatureAndAfterADay`; planted bug "unregistered provider accepted as a default" |
| `LAG_MARGIN` was set from block lag as seen through the RPC node (3.7 s), which includes our own polling delay. The number that matters is how late a transaction can land in a block: 1.85 s at most over 100. | `LAG_MARGIN` | Speed | 5 s to 4 s, so every result arrives 1 s sooner. | `test_requestTargetsARoundNotYetOut`; planted bug "margin one second too small" |
| Outside reveals landed 1 to 3 s after a request; 3 of 18 landed exactly on the deadline. | bot | Reliability | The chain pushes each request over a WebSocket; reveals now land 1 to 2 s after, with at least 1 s to spare. | `worker/script/reveal-timing.mjs` (live) |
| The bot held its send lock while waiting up to 3 s for drand, so a demo roll could wait behind it. | bot `tick` | Speed | The wait happens outside the lock. | `worker/script/roll-timing.mjs` (live) |
| After moving to a new contract, the bot kept its saved progress from the old one and skipped new requests. | bot state | High (bot) | Progress is saved per contract address. | found live, request 3 |

## Accepted, by design
| Finding | Why it stays |
|---|---|
| Anyone can keep a provider from changing its anchor by making a request each block. | Costs the attacker a fee per block; the provider's existing list keeps working. |
| No expiry: if drand stops, requests wait and fees stay locked. | Any past round can be delivered later, so they complete once drand is back. |
| A provider may reveal values no request is tied to yet. | Requests always take the next unrevealed value, so this only uses up the provider's own list. |
| A block producer could delay an honest reveal past its deadline. | The result still comes without that value; listed under known limits in `protocol.md`. |
| Vendor BLS code (`randa-mu`, pinned commit 11af179) is not reviewed here. | Copied unchanged; audited by zkSecurity. |
