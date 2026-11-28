# Threat model

Goal: a result nobody can choose or know early, that always arrives, and that anyone can check.

"Today" means drand cannot be forged or computed early. "After Q-Day" means a quantum computer breaks drand's BLS keys and classical ECDSA keys. Design: [protocol.md](protocol.md).

## Attacks

| Who | Tries to | Stopped by | Left over | Test |
|---|---|---|---|---|
| Requester | Know the result before sending | A drand round 6 to 8 s ahead, plus provider values it cannot see. Each request takes an unused value, revealed only after the request is in a block. | After Q-Day, one who runs every chosen provider knows early | `test_requestTargetsARoundNotYetOut`, `test_everyRequestGetsAFreshValue` |
| Requester | Flood requests so honest reveals miss the deadline | `reveal` takes a whole batch; a batched value costs about 48,000 gas, a flood request 129,000, so the next block catches up | None known | `test_oneRevealCatchesUpABacklog` |
| Provider | Choose its value | Each value must hash to the one before, back to the anchor | None | `testFuzz_revealAcceptsOnlyTheChain`, `test_revealMustBeTheNextValue` |
| Provider | Block or steer by staying quiet | A missing value is zero and the result still comes. A value must land 3 s before the round, so the provider decides blind. | Two-result choice in a slow block (below) | `test_lateRevealIsLeftOut` |
| Anyone | Copy the start of a pending batch to make it revert | Values already revealed are skipped | None | `test_oneRevealCatchesUpABacklog` |
| Anyone | Deliver a fake drand round | BLS signature checked for that exact round; off-curve points refused before pairing | After Q-Day drand can be forged; providers carry the result | `test_tamperedSignatureFails`, `test_signatureForAnotherRoundFails`, `test_offCurvePointFailsCheaply` |
| Anyone | Fulfil before every value could count | `fulfil` works only after the deadline and once the round is in | None | `test_fulfilWaitsForRoundAndDeadline` |
| App | Block its own result with a failing callback | The result is stored first; the callback gets exactly the gas paid for | None | `test_failingCallbackStillStoresResult`, `test_callbackGetsOnlyItsGasAndCannotBeStarved` |
| Stolen classical key | Swap a provider's chain or the defaults | ML-DSA-87 signature from a proven key, with chain id, contract and nonce. Default changes wait a day. | None in the contract | `test_anchorNeedsTheProvidersSignature`, `test_anchorNeedsProvenKey`, `test_defaultsChangeOnlyWithAdminSignatureAndAfterADay` |
| Admin | Change how results are made | No proxy, no upgrade key. The admin can only propose a default list, a day ahead. | Apps on the defaults trust the admin's picks | same |
| App owner | Point the app at a fake Qtumd | `setQtumd` is owner-only | Owners who gain from results should add a delay or drop the setter | `test_movesToANewQtumdAndOnlyItCanAnswer` |
| Provider | Change its chain to dodge a request | No anchor change while a request waits | Anyone can freeze an anchor by requesting every block, for a fee each time | `test_noAnchorChangeWhileRequestsWait` |
| Block producer | Censor an honest reveal | Nothing in the contract | The result comes without that value | |
| Giveaway host | Re-roll until a friend wins | The list's hash is the tag; `firstWithTag` keeps the first roll. Names are cleaned and sorted first. | Look-alike letters from another alphabet; the check page shows the names it hashed | `test_firstRequestWithATagIsKept` |
| Fake contract or link | Make a fake result look checked | The check page accepts only our Qtumd versions and their own events | None | |
| Anyone | Use up the free demo | Per-IP limits, 15 s cooldown, 300 rolls a day | Many IPs can use up free rolls; wallet requests are not affected | live |

## Residual risks

- **drand is not post-quantum.** After Q-Day the result rests on one honest provider revealing in time.
- **Slow block.** If a block is built more than 3 s after its stamp, a colluding provider can choose between two results. See [protocol.md](protocol.md).
- **Full collusion.** If every chosen provider works with the requester, they know the result after Q-Day.
- **Precompiles.** ML-DSA-87 checks come from QoreChain's `0x0A01` and `0x0A02`. A failed call counts as a refusal.
- **Vendor BLS code.** Copied unchanged from randa-mu at a pinned commit, audited by zkSecurity, checked against `SHA256SUMS` in CI.
- **Bots.** If ours stop, requests wait. Anyone with a PQ key and a window can deliver rounds and fulfil.
- **No external audit.** Our review and QCAI are not a formal audit.
- **Testnet only.**
