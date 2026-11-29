# AI usage

Qtum'd was built by one person, Tuan Hung Nguyen, with Claude Code (Anthropic, Opus models) as the coding agent.

## Who did what

| Part | AI | Me |
|---|---|---|
| Idea | Researched QoreChain testnet and listed options | Picked a randomness service and set the goal: fair after Q-Day, checkable by anyone |
| Protocol | Drafted the design | Found gaps in drafts and approved each version |
| Contracts | Wrote `Qtumd.sol`, the drand and PQC wrappers, `CoinFlip.sol`, `RarityNFT.sol` | Set the rules: simple code, no layers, never edit `vendor/` |
| Tests | Wrote the Foundry tests, planted-bug script and live scripts | Set the test rule: few tests, expected values from outside our code, each must catch a planted bug |
| Bots | Wrote the Cloudflare Worker and the WebAssembly signer | Did logins, wallet approvals and accounts; keys never leave local files |
| Review | Ran three review rounds with separate agents | Chose what to fix and when to run QCAI |
| Site | Built it from live HTML previews | Chose the direction after rejecting several |
| Video | Wrote it in code (Remotion), with script, music and sound | Gave feedback over 14 rounds, picked the voice, decided every cut |
| Docs | Drafted them | Edited for accuracy and wording |

## How the work was checked

1. **Rules first.** An instructions file in the repo sets the rules every session starts from.
2. **Facts from the chain.** Before designing, the agent probed testnet with real transactions. It found `BLOCKHASH` returns zero and `PREVRANDAO` is constant, so there is no in-contract randomness. The design starts from that.
3. **Small steps, live checks.** Every change ends with `forge test`, the planted-bug script and, for anything on chain, a testnet run.
4. **Planted bugs.** `contracts/test/planted-bugs.sh` puts 41 known bugs in one at a time; the tests catch all 41.
5. **Separate reviewers.** One agent hunted cheats, one hunted bugs, a fresh one checked the fixes. All in [docs/review.md](docs/review.md).
6. **QCAI.** Two runs on the deployed source, 65/100 both times, every finding answered in [docs/audit](docs/audit/README.md).

## What the AI got wrong

- **Mempool front-running.** The first design let a requester copy a pending reveal. Found by the cheat-hunting reviewer; fixed with fresh values per request.
- **Fake contract.** The check page trusted events from any contract. Now only Qtumd's count.
- **Giveaway re-rolls.** A giveaway could be rolled until the owner liked it. Fixed with `firstWithTag`.
- **Stale scripts.** `e2e.mjs` went out of date after the batch-reveal change. Now every live script reruns after a contract change.
- **Timing guess.** The first margin came from RPC lag, which included our own polling. Measuring real inclusion cut it by 1 s.

## What stayed with me

- Every decision on scope, design and what ships.
- Logins, wallet and deploy approvals, the QCAI runs.
- Final say on wording in docs and on screen.

## Tools

Claude Code, QCAI, ElevenLabs (voice), Foundry, viem, noble, Cloudflare Workers, Remotion.
