import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keccak256 } from 'viem';
import { buildCheckpoints, valueAt, valuesAt, STEP } from '../src/chain.js';

const seed = `0x${'ab'.repeat(32)}`;
const length = 3 * STEP;

test('checkpoint lookup returns the same values as hashing the whole list', async () => {
  const full = [seed];
  for (let i = 0; i < length; i++) full.unshift(keccak256(full[0]));
  const points = buildCheckpoints(seed, length);
  for (let k = 0; k <= length; k++) assert.equal(await valueAt(k, async (i) => points[i]), full[k]);
});

test('each value hashes to the one before it, as the contract checks', async () => {
  const points = buildCheckpoints(seed, length);
  for (let k = 1; k <= length; k++) assert.equal(keccak256(await valueAt(k, async (i) => points[i])), await valueAt(k - 1, async (i) => points[i]));
});

test('a run of values, across checkpoints, matches hashing the whole list', async () => {
  const full = [seed];
  for (let i = 0; i < length; i++) full.unshift(keccak256(full[0]));
  const points = buildCheckpoints(seed, length);
  assert.deepEqual(await valuesAt(95, 205, async (i) => points[i]), full.slice(95, 206));
  assert.deepEqual(await valuesAt(7, 7, async (i) => points[i]), [full[7]]);
});
