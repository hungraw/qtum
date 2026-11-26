# Qtum'd

Fair random numbers on QoreChain that nobody controls, and that stay fair after Q-Day.

Work in progress for the QoreChain "Build Before Q-Day" hackathon. Testnet only.

## Layout
- `contracts/`: Solidity contracts and Foundry tests
- `worker/`: Cloudflare Worker that delivers drand rounds and provider reveals
- `js/`: JavaScript library for apps
- `site/`: website and demo

## Licence
MIT. `contracts/src/vendor/randa-mu/` is MIT, Randamu (see its README).
