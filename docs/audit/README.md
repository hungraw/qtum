# QCAI audit

QoreChain's AI auditor (QCAI) run on the flattened Qtumd source.

## Run

- Audit ID: QCAIA-1795795976578-AF3CFC03
- Date: 2026-11-27 16:12 UTC
- Setting: Ethereum (EVM/Solidity). Quantum readiness is "not scored" under this setting.
- File: [Qtumd.flat.sol](Qtumd.flat.sol), from `forge flatten src/Qtumd.sol` at commit f111cd4
- SHA-256: a132d047b2a79a32c3dba8672938ff9e5a61a9d7a9b2879fdaf15462b7158e19
- Score: 65/100, risk MEDIUM
- Report: [qcai-stage1-report.html](qcai-stage1-report.html)

| ID | Severity | Finding | Resolution | Tests |
|---|---|---|---|---|
| ETH-001 | High | `proposeDefaults` and `applyDefaults` have no `onlyAdmin` modifier | No change. The ML-DSA-87 signature from the admin's registered key is the access control, so anyone can relay a signed proposal. The message has the chain id, contract and a nonce, so it cannot be replayed. `applyDefaults` only applies a list the admin already signed, after a day. | `test_defaultsChangeOnlyWithAdminSignatureAndAfterADay` |
| ETH-002 | Medium | `quote(callbackGas)` could overflow | No change. `callbackGas` is a `uint32` capped at 500,000, `callbackGasPrice` is set once at deploy, and Solidity 0.8 reverts on overflow. | WrongFee and CallbackGasTooHigh checks in `Qtumd.t.sol` |
| ETH-003 | Medium | Static call results to the PQC and BLS precompiles not checked | No change. `QorePQC.verify` returns `ok && out.length == 32 && result`. `BLS.verifySingle` returns the call result, and `DrandEvmnet.verify` returns `pairingOk && callOk`. | `test_tamperedSignatureFails`, `test_signatureForAnotherRoundFails`, `test_offCurvePointFailsCheaply`, `test_anchorNeedsTheProvidersSignature` |
| ETH-004 | Low | Race on `bound` and `boundUntil` when requests run concurrently | No change. EVM transactions run one after another and each one is atomic, so there is no concurrent update. | `test_everyRequestGetsAFreshValue` |
| ETH-005 | Info | No ERC interface | No change. No ERC covers randomness requests; consumers implement `IQtumdConsumer`. | None needed |

The general tips (use `require` over `if`, add reentrancy guards) do not apply: custom errors are cheaper than `require` strings, and the one external call that sends value (`withdraw`) zeroes the balance before the call.

## Second run

- Audit ID: QCAIA-1795885901301-10E1F7B9
- Date: 2026-11-28 17:11 UTC
- Same setting and the same file (SHA-256 a132d047…7158e19), so this is a rerun on the deployed source, not on new code.
- Score: 65/100, risk MEDIUM
- Report: [report.html](https://qorechain-audit-reports-362958365954.s3.amazonaws.com/audits/QCAIA-1795885901301-10E1F7B9/report.html)

ETH-001, ETH-002, ETH-003 and the ERC note are the same as the first run and have the same answers. Two findings are new:

| ID | Severity | Finding | Resolution | Tests |
|---|---|---|---|---|
| ETH-004 | Low | The reveal deadline uses `block.timestamp`, which a block producer might shift | No change. A shift can only decide whether a value revealed right at the deadline counts; a value left out does not stop the result. The deadline is 3 s before the drand round, so no shift lets anyone see the round early. Our bots reveal with 1 to 3 s to spare (12 of 12 counted, see the README). | `test_lateRevealIsLeftOut`, `test_fulfilWaitsForRoundAndDeadline`, `worker/script/reveal-timing.mjs` (live) |
| ETH-005 | Medium | `reveal` loops over `values`, which could be long enough to run out of gas | No change, on purpose. Each value must hash to the one before, so only the provider's real values pass, and a batch that is too long only fails for the caller who sent it. An unbounded batch is the fix for a flood attack found in our review: a cap would let someone push an honest provider's value past its deadline with many requests in one transaction. | `test_oneRevealCatchesUpABacklog`; planted bugs "a batch checks every value against the old head", "head not moved after a reveal" |

The contract has not changed since these runs: commit f111cd4 is still the last change to `contracts/src`, and the deployed Qtumd is built from it.
