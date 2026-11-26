// Live: reads the recorded testnet run back from the chain and drand. Run with: node --test test/live.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPublicClient, http } from 'viem';
import { checkResult, testnet } from '../src/index.js';

const run = JSON.parse(readFileSync(new URL('../../contracts/deployments/testnet-run.json', import.meta.url)));
const publicClient = createPublicClient({ chain: testnet, transport: http(undefined, { fetchOptions: { headers: { 'User-Agent': 'curl/8.0' } } }) });

test('recorded testnet result checks out against chain and drand', async () => {
  const c = await checkResult({ publicClient, qtumd: run.qtumd, id: BigInt(run.id) });
  assert.equal(c.result, run.result);
  assert.ok(c.drandMatches);
  assert.ok(c.matches);
});
