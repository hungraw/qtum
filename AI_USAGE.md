# AI usage

I built Qtum'd alone, with Claude Code (Anthropic, Opus models) as the coding agent. I used it like a fast engineer on my team: it wrote most of the code, and I set the direction, the rules and the bar, then checked what came back.

## How I worked with it

- **Rules before code.** I wrote the repo's instructions file first: simple code over clever, no layers the task does not need, never edit `vendor/`, testnet only, never commit keys, classic things,... Every session read and starts from this ruleset, so I did not have to repeat myself.
- **Chain facts before design.** I had the agent probe testnet extensively with real transactions before designing anything, basically exploring the chain by doing all sort of things possible. That is how we found `BLOCKHASH` returns zero and `PREVRANDAO` is constant, so the design starts from "no randomness inside the contract".
- **Cheap models for mechanical work.** Research and repetitive jobs went to a smaller, less capable model, so the main agent stayed on orchestration mode.
- **Separate agents to check.** One agent hunted cheats, one hunted bugs, and a fresh one checked the fixes, so they can cross-check and verify their own work ([docs/review.md](docs/review.md)).

## Where I steered it

Some decisions that changed during the project, mostly for the better:

| What the AI did first | What I said | What changed |
|---|---|---|
| Wrote a lot of tests, mostly useless, as it saw most top entry have hundreds of tests and audits and tried to copy | A high test count proves nothing now that AI can write thousands. Keep only tests that catch a real bug | Few tests, expected values from outside our code (real drand rounds, noble ML-DSA vectors). `planted-bugs.sh` plants 46 bugs one at a time; every one is caught. [ca41cdb](https://github.com/hungraw/qtum/commit/ca41cdb) |
| Built a separate web page for provider sign-ups | No extra site to maintain | A GitHub issue form, and setup prints a link with your address filled in. [67b09ec](https://github.com/hungraw/qtum/commit/67b09ec) |
| Wrote the provider guide as a to-do list | The steps should describe what the one command does; the actions belong in the terminal | Rewritten as plain description. [fbfc4e9](https://github.com/hungraw/qtum/commit/fbfc4e9) |
| Suggested raising the cap of four default providers | Asked what it costs first: a redeploy, which breaks every app using the address | Cap kept; `requestWith` already takes any provider |
| Looked for somewhere to run providers so no one has to trust the operator | Asked for free, simple and permissionless, then compared the options with it | Nothing meets all three yet. The fix is more independent operators, so the README and guide now ask for them. [9c02077](https://github.com/hungraw/qtum/commit/9c02077) |
| Proposed a "see more" hint pointing at the carousel | Looked bad and pushed the layout down | Removed; the arrows became small orange buttons instead. [64edde8](https://github.com/hungraw/qtum/commit/64edde8) to [1235701](https://github.com/hungraw/qtum/commit/1235701) |
| Gave the wallet's testnet switch as "switch in the wallet" | Too vague, since I could not find it myself | The site now gives the exact steps from QoreX's docs. [5534764](https://github.com/hungraw/qtum/commit/5534764) |

## How the work was checked

1. **Small steps.** Every change ends with `forge test`, the planted-bug script and, for anything on chain, a testnet run.
2. **Measured, not guessed.** Timing margins come from 100 measured transactions and 6,624 blocks, not from the AI's estimate.
3. **Live testnet checks.** Forged signatures, wrong drand rounds and late reveals were all tried on testnet ([README](README.md#tested-on-testnet)).
4. **QCAI.** Two runs, every finding answered in [docs/audit](docs/audit/README.md).

## What the AI got wrong, and how it was caught

- **Mempool front-running.** The first design let a requester copy a pending reveal. Caught by the cheat-hunting agent; fixed with a fresh value per request ([2b2cbf9](https://github.com/hungraw/qtum/commit/2b2cbf9)).
- **Fake contract.** The check page trusted events from any contract. Now only Qtumd's count.
- **Giveaway re-rolls.** A giveaway could be rolled until the owner liked the winner. Fixed with `firstWithTag`, and the check page says if a roll was not the first ([2b2cbf9](https://github.com/hungraw/qtum/commit/2b2cbf9)).
- **Timing guess.** Its first margin came from RPC lag, which included our own polling. Measuring real inclusion cut the margin by 1 s ([99c175c](https://github.com/hungraw/qtum/commit/99c175c), [2b2cbf9](https://github.com/hungraw/qtum/commit/2b2cbf9)).
- **A setup bug.** The provider script read "no EVM window" as a window, because the SDK returns an object either way. Found when I ran setup on testnet; fixed by checking `.live`.

## What stayed with me

- What to build, every design decision and what ships.
- All logins, wallet approvals, deploys and QCAI runs. Keys stay in local files the AI never commits.
- The final wording in docs and on screen.
- The video: the AI wrote it in code, and I picked the voice and decided every cut and the sound mix, over many rounds of feedback.

## Tools

Claude Code, QCAI, ElevenLabs (voice), Foundry, viem, noble, Cloudflare Workers, Remotion.
