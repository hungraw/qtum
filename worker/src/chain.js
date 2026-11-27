import { keccak256 } from 'viem';

// A provider's list: v[length] is the secret seed, v[k] = keccak(v[k + 1]), v[0] is the public anchor.
// The bot keeps every STEP-th value, grouped CHUNK to a stored blob, so any value costs at most STEP hashes.
export const STEP = 100;
export const CHUNK = 1000;

export const hashOnce = (v) => keccak256(v);

/** Every STEP-th value from v[0] to v[length]. Built once, offline. */
export function buildCheckpoints(seed, length) {
  if (length % STEP !== 0) throw new Error('length must be a multiple of STEP');
  const points = new Array(length / STEP + 1);
  let v = seed;
  for (let k = length; k >= 0; k--) {
    if (k % STEP === 0) points[k / STEP] = v;
    if (k > 0) v = hashOnce(v);
  }
  return points;
}

const hashLoop = (v, times) => {
  for (let i = 0; i < times; i++) v = hashOnce(v);
  return v;
};

/** v[k], from the checkpoint at or above k. `checkpointAt(i)` returns v[i * STEP]. */
export async function valueAt(k, checkpointAt, hashTimes = hashLoop) {
  const i = Math.ceil(k / STEP);
  return hashTimes(await checkpointAt(i), i * STEP - k);
}

/** v[first] to v[last], in order. Later values hash to earlier ones, so one pass down from v[last] gives them all. */
export async function valuesAt(first, last, checkpointAt, hashTimes = hashLoop) {
  const values = [await valueAt(last, checkpointAt, hashTimes)];
  for (let k = last - 1; k >= first; k--) values.push(hashTimes(values.at(-1), 1));
  return values.reverse();
}

export const chunkKey = (provider, n) => `chain:${provider.toLowerCase()}:${n}`;
export const metaKey = (provider) => `meta:${provider.toLowerCase()}`;

/** Reads v[i * STEP] from 32-byte checkpoints stored CHUNK to a KV value. */
export function kvCheckpoints(kv, provider) {
  const cache = new Map();
  return async (i) => {
    const n = Math.floor(i / CHUNK);
    if (!cache.has(n)) {
      const buf = await kv.get(chunkKey(provider, n), 'arrayBuffer');
      if (!buf) throw new Error(`missing chunk ${n} for ${provider}`);
      cache.set(n, new Uint8Array(buf));
    }
    const at = (i % CHUNK) * 32;
    const bytes = cache.get(n).subarray(at, at + 32);
    return `0x${[...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}`;
  };
}
