import { DRAND } from '../../js/src/index.js';

// Reading the chain takes most of a second, so the bot starts that long before the round appears.
export const BEFORE_ROUND_MS = 600;

/** When the bot should next wake: a little before the next drand round. */
export function nextTick(nowMs) {
  const period = DRAND.period * 1000;
  const since = nowMs - DRAND.genesis * 1000 + BEFORE_ROUND_MS;
  return nowMs + period - (((since % period) + period) % period);
}
