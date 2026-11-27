// Live: reads the recorded testnet run back from the chain and drand. Run with: node --test test/live.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createPublicClient, http } from 'viem';
import { checkResult, testnet } from '../src/index.js';

const run = JSON.parse(readFileSync(new URL('../../contracts/deployments/testnet-run.json', import.meta.url)));
const publicClient = createPublicClient({ chain: testnet, transport: http(undefined, { fetchOptions: { headers: { 'User-Agent': 'curl/8.0' } } }) });

for (const [name, r] of Object.entries(run.runs)) {
  test(`recorded testnet run "${name}" checks out against chain and drand`, async () => {
    const c = await checkResult({ publicClient, qtumd: run.qtumd, id: BigInt(r.id) });
    assert.equal(c.result, r.result);
    assert.equal(c.values.filter((v) => !/^0x0+$/.test(v)).length, r.counted);
    assert.ok(c.drandMatches);
    assert.ok(c.matches);
  });
}
