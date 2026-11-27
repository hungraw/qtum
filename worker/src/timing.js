import { DRAND } from '../../js/src/index.js';

// A tick reads the chain first (about 0.3 s), so it starts early enough to be done when a round appears.
export const BEFORE_ROUND_MS = 600;
// Twice per round: reveals must land within a few seconds of a request, and a block comes about every 1.4 s.
export const TICK_MS = (DRAND.period * 1000) / 2;

/** When the bot should next wake: 0.6 s before the next round, or half a round after that. */
export function nextTick(nowMs) {
  const since = nowMs - DRAND.genesis * 1000 + BEFORE_ROUND_MS;
  return nowMs + TICK_MS - (((since % TICK_MS) + TICK_MS) % TICK_MS);
}
