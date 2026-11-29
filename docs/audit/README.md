# QCAI audit

QoreChain's AI auditor, run twice on the flattened Qtumd source. The contract has not changed since: commit f111cd4 is the last change to `contracts/src`, and the deployed Qtumd is built from it.

| | Run 1 | Run 2 |
|---|---|---|
| Audit ID | QCAIA-1795795976578-AF3CFC03 | QCAIA-1795885901301-10E1F7B9 |
| Date (UTC) | 2026-11-27 16:12 | 2026-11-28 17:11 |
| Score | 65/100, medium risk | 65/100, medium risk |
| Report | [qcai-stage1-report.html](qcai-stage1-report.html) ([original](https://qorechain-audit-reports-362958365954.s3.amazonaws.com/audits/QCAIA-1795795976578-AF3CFC03/report.html)) | [qcai-stage2-report.html](qcai-stage2-report.html) ([original](https://qorechain-audit-reports-362958365954.s3.amazonaws.com/audits/QCAIA-1795885901301-10E1F7B9/report.html)) |

- File: [Qtumd.flat.sol](Qtumd.flat.sol), from `forge flatten src/Qtumd.sol` at f111cd4
- SHA-256: `a132d047b2a79a32c3dba8672938ff9e5a61a9d7a9b2879fdaf15462b7158e19`
- Setting: Ethereum (EVM/Solidity), where quantum readiness is not scored

## Findings

No finding needed a code change, so run 2 used the same code. That also shows how much the AI varies: on identical code it repeated three findings and added two.

| Run | Severity | Finding | Answer | Test |
|---|---|---|---|---|
| 1, 2 | High | `proposeDefaults` and `applyDefaults` have no `onlyAdmin` | The admin's ML-DSA-87 signature is the access control, so anyone can relay it. It covers chain id, contract and nonce, so it cannot be replayed. `applyDefaults` only applies a signed list after a day. | `test_defaultsChangeOnlyWithAdminSignatureAndAfterADay` |
| 1, 2 | Medium | `quote` could overflow | `callbackGas` is a `uint32` capped at 500,000, the price is fixed at deploy, and Solidity 0.8 reverts on overflow | `Qtumd.t.sol` input checks |
| 1, 2 | Medium | Precompile call results not checked | `QorePQC.verify` returns `ok && out.length == 32 && result`; `DrandEvmnet.verify` returns `pairingOk && callOk` | `test_tamperedSignatureFails`, `test_anchorNeedsTheProvidersSignature` |
| 1 | Low | Race on `bound` with concurrent requests | EVM transactions run one at a time and are atomic | `test_everyRequestGetsAFreshValue` |
| 2 | Low | Deadline uses `block.timestamp` | A shift only decides whether a value right at the deadline counts; the result still comes. The deadline is 3 s before the round, so nobody sees it early. Live reveals had 1 to 3 s to spare. | `test_lateRevealIsLeftOut`, `worker/script/reveal-timing.mjs` |
| 2 | Medium | `reveal` loops over an unbounded batch | On purpose: only real chain values pass, and a too-long batch only fails for its sender. A cap would bring back the flood attack in [our review](../review.md). | `test_oneRevealCatchesUpABacklog` |
| 1, 2 | Info | No ERC interface | No ERC covers randomness; apps implement `IQtumdConsumer` | |

General tips (`require` over `if`, reentrancy guards) do not apply: custom errors are cheaper, and `withdraw`, the one call that sends value, zeroes the balance first.
