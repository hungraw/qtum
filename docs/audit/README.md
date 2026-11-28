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

The contract has not changed since this run: commit f111cd4 is still the last change to `contracts/src`, and the deployed Qtumd is built from it.
