# AI usage

Qtum'd was built by one person (Tuan Hung Nguyen) working with an AI coding agent, Claude Code (Anthropic, Opus models). This file explains how the work was split, how the AI output was checked, and where it went wrong.

## Who did what

| Part | AI | Me |
|---|---|---|
| Idea | Researched QoreChain testnet (precompiles, EVM window, block hash), listed options and their problems | Picked a randomness service over earlier ideas (pet game, dice, coin flip) and set the goal: fair after Q-Day, checkable by anyone |
| Protocol | Drafted the design: drand round plus provider values fixed by hash chains, late values left out | Found the gaps in drafts (for example after-Q-Day safety for solo use was lost once and had to be restored) and approved each version |
| Contracts | Wrote `Qtumd.sol`, the drand and PQC wrappers, `CoinFlip.sol` | Set the rules in the repo instructions: simple code, no layers, never edit `vendor/` |
| Tests | Wrote the Foundry tests, the planted-bug script and the live testnet scripts | Set the test rule: few tests, expected values from outside our code (real drand rounds, official ML-DSA-87 vectors), and each test must catch a planted bug |
| Worker bots | Wrote the Cloudflare Worker that delivers drand rounds and provider reveals, and the WebAssembly ML-DSA signer | Did the logins, wallet approvals and Cloudflare accounts; keys stay in local files that are never printed or committed |
| Review | Three review rounds by separate agents (see below) | Decided what to fix and when to run the QCAI audit |
| Website | Built the site from live HTML previews | Chose the direction (ivory and orange, big type, at most three orange pills) after rejecting several previews and image comps |
| Video | Wrote the whole video in code (Remotion), the voice script, the synthesised music and sound effects | Gave feedback over 14 rounds, picked the voice from samples, and decided every cut |
| Docs | Drafted the README, protocol, threat model and review | Edited for accuracy and plain wording |

## Workflow

1. **Rules first.** The repo has an instructions file for the agent: simple readable code, British spelling, never commit keys, testnet only, never touch vendored code, and the test rule above. Every session starts from it.
2. **Facts from the chain, not from memory.** Before the design, the agent probed the testnet with real transactions. This found that `BLOCKHASH` returns zero and `PREVRANDAO` is constant on QoreChain EVM, so there is no in-contract randomness. The design is built around that finding. All findings are in a notes file that later sessions read.
3. **Build in small steps with live checks.** Each change ends with `forge test`, the planted-bug script, and for anything on chain a live testnet run (`contracts/script/e2e.mjs`, `worker/script/*.mjs`). Results are in the README table, each with its rerun script.
4. **Planted bugs check the tests.** `contracts/test/planted-bugs.sh` puts 37 known bugs into the contracts one at a time. The tests catch 37 of 37. A test that cannot catch a bug does not count.
5. **Separate reviewers.** After the first version, one agent looked for ways to cheat the protocol, another hunted bugs, weak code and slow paths, and a third, fresh agent checked the fixes before deploy. Every finding, its fix and the test or run that proves it is in [docs/review.md](docs/review.md).
6. **QCAI.** QoreChain's own AI auditor ran twice on the deployed source (65/100 both times). Each finding is answered in [docs/audit](docs/audit/README.md).

## What the AI got wrong, and how it was caught

- **Mempool front-running.** The first design let a requester copy a pending provider reveal and tie its own request to that value. The cheat-hunting reviewer found it; every request now takes a fresh value (`test_everyRequestGetsAFreshValue`).
- **Fake contract on the check page.** The check page accepted events from any contract, so a fake contract could make any result look checked. Found in review; only events from the Qtumd address count now.
- **Re-rolling a giveaway.** A giveaway could be rolled again until the owner liked the result. Fixed with `firstWithTag`; the check page says whether a roll was the first.
- **Stale scripts.** After the batch-reveal change, `e2e.mjs` went out of date and this was only noticed later. Now every live script is rerun after each contract change.
- **Timing guess.** A safety margin was first set from lag seen through the RPC node (3.7 s), which included our own polling. Measuring real inclusion delay (1.85 s at most over 100 transactions) let it drop by 1 s.

## What stayed with me

- Every decision on scope, design and what ships.
- Logins, wallet approvals, deploy approvals and the QCAI run.
- Final say on wording in the docs and on screen.

## Tools

- Claude Code (Anthropic) for code, tests, reviews, docs, site and video code.
- QCAI (QoreChain) for the audit.
- ElevenLabs for the voice in the video.
- Foundry, viem, noble, Cloudflare Workers, Remotion.
