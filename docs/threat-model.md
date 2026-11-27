# Threat model

What Qtum'd protects: a result nobody can choose or know before it is written, that always arrives, and that anyone can check.

How a result is made is in [protocol.md](protocol.md). Below, "today" means before Q-Day: drand's signatures cannot be forged and drand rounds cannot be computed early. "After Q-Day" means a quantum computer breaks drand's BLS keys and classical ECDSA keys.

## Attacks

| Attacker | Goal | What stops them | Left over | Tested by |
|---|---|---|---|---|
| Requester | Know or pick the result before sending | The request is tied to a drand round 6 to 8 s in the future and to provider values it cannot see. Each request gets a value no other request uses, and bots reveal only once the request is in a block, so nothing can be read from the mempool first. | After Q-Day, a requester who runs every chosen provider knows the result early. Use providers run by different operators. | `test_requestTargetsARoundNotYetOut`, `test_everyRequestGetsAFreshValue` |
| Requester | Flood requests so honest reveals miss the deadline | One `reveal` takes a batch. A batched value costs about 48,000 gas and a flood request about 129,000, so any flood that fits in a block is caught up in the next one. | None known. | `test_oneRevealCatchesUpABacklog` |
| Provider | Choose its value | Each value must hash to the one before it, back to the anchor registered in advance. | None. | `testFuzz_revealAcceptsOnlyTheChain`, `test_revealMustBeTheNextValue` |
| Provider | Hold up or steer a result by not revealing | A late or missing value counts as zero and the result still comes on time. To count, a value must land at least 3 s before the round, so the provider decides without knowing the result. | A provider working with whoever gains can choose between two results (reveal or not) if a block is built more than 3 s after its timestamp. Not timeable; never more than two results. See below. | `test_lateRevealIsLeftOut`, e2e run (late reveal left out) |
| Anyone | Copy the start of a pending batch to make it revert | Values already revealed are skipped. | None. | `test_oneRevealCatchesUpABacklog` |
| Anyone | Deliver a fake drand round | The contract checks drand's BLS signature for that exact round. Off-curve points are refused before pairing. | After Q-Day drand's key could be forged; providers then carry the unpredictability. | `test_tamperedSignatureFails`, `test_signatureForAnotherRoundFails`, `test_offCurvePointFailsCheaply`, `test_deliverRejectsAWrongStamp` |
| Anyone | Fulfil too early, before every value could count | `fulfil` works only in a block stamped after the deadline and once the round is delivered. | None. | `test_fulfilWaitsForRoundAndDeadline` |
| Requester's app | Block its own result with a failing callback | The result is stored first; the callback gets exactly the gas paid for, and a fulfiller cannot starve it. | None. | `test_failingCallbackStillStoresResult`, `test_callbackGetsOnlyItsGasAndCannotBeStarved` |
| Holder of a stolen classical key (after Q-Day) | Swap a provider's hash list, or the default providers | Anchor and default-list changes need an ML-DSA-87 signature from a key registered and proven on QoreChain. Signatures carry chain id, contract and a nonce, so they cannot be replayed. Default-list changes take effect a day later. QoreChain also refuses EVM transactions without a PQ key and a window. | None in the contract. | `test_anchorNeedsTheProvidersSignature`, `test_anchorNeedsProvenKey`, `test_oldAnchorCannotBeSetAgain`, `test_defaultsChangeOnlyWithAdminSignatureAndAfterADay`; live refusals in `testnet-run.json` |
| Admin | Change how results are made | The contract has no proxy and no upgrade key. The admin can only propose a new default list, a day ahead, and apps can pass their own list instead. | Apps that use the defaults trust the admin to pick honest providers. | `test_defaultsChangeOnlyWithAdminSignatureAndAfterADay` |
| App owner | Point its app at a fake Qtumd | `setQtumd` is owner-only in the example. | An owner who gains from results should add a delay or no setter. See Upgrades in [protocol.md](protocol.md). | `test_movesToANewQtumdAndOnlyItCanAnswer` |
| Provider | Change its list to dodge a request | No anchor change while a request waits on it. | Anyone can stop a provider changing its anchor by requesting every block, at a fee per block. Its current list keeps working. | `test_noAnchorChangeWhileRequestsWait` |
| Block producer | Censor an honest reveal | Nothing in the contract. | The result still comes, without that value. | |
| Giveaway host | Re-roll until a friend wins, or edit the list after | The list's hash is sent with the request; `firstWithTag` keeps the first request per list. The check page compares the list and says whether the roll was first, and who rolled first. Names are cleaned and sorted, so case, spacing, order and invisible characters do not make a new list. | Look-alike letters from another alphabet make a new list. The check page shows the names it hashed. | `test_firstRequestWithATagIsKept` |
| Fake contract or link | Make a fake result look checked | The check page accepts only our Qtumd versions and only their own events. | None. | |
| Anyone | Stop the free demo by using up the Worker's quota | Roll limits per IP, a 15 s cooldown, 300 rolls a day, `/status` cached. | Someone with many IPs can use up the free rolls. Requests from wallets and contracts are not affected, and anyone can run a bot. | live |

## Residual risks
- **drand is not post-quantum.** After Q-Day drand rounds can be computed early, so the result depends on at least one honest provider revealing in time.
- **Slow block.** If a block is built more than 3 s after its timestamp, a chosen provider working with whoever gains can choose between two results. A 4 s margin would close this for 1 s on every result. Details in [protocol.md](protocol.md).
- **Everyone colluding.** If every chosen provider works with the requester, after Q-Day the result is known to them. Use providers run by different operators.
- **Trusts QoreChain's precompiles.** ML-DSA-87 verification and key status come from `0x0A01` and `0x0A02`. A failed or malformed call is treated as a refusal.
- **Vendor BLS code is not reviewed here.** It is copied unchanged from randa-mu at a pinned commit, audited by zkSecurity, and checked against `SHA256SUMS` in CI.
- **Bots.** Our two bots run on Cloudflare's free plan. If they stop, requests wait; anyone with a PQ key and a window can deliver rounds and fulfil.
- **No external audit.** Our own review rounds and the QCAI audit are not a formal audit.
- **Testnet only.**
