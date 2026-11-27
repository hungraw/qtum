import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { recoverTransactionAddress } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { loadSigner, signTransaction } from '../src/signer.js';
import { nextTick } from '../src/timing.js';

// drand evmnet round 1 was at 1727521075 s; rounds are 3 s apart.
const round1 = 1727521075_000;

test('the bot wakes 0.6 s before each round and half a round later, never skipping one', () => {
  assert.equal(nextTick(round1 + 100), round1 + 900);
  assert.equal(nextTick(round1 + 899), round1 + 900);
  assert.equal(nextTick(round1 + 900), round1 + 2400);
  assert.equal(nextTick(round1 + 2400), round1 + 3900);
  assert.equal(nextTick(round1 + 3000 * 1_000_000 + 2500), round1 + 3000 * 1_000_000 + 3900);
});

test('a WASM-signed transaction recovers to the key\'s address', async () => {
  const signer = loadSigner(new WebAssembly.Module(readFileSync(new URL('../src/signer.wasm', import.meta.url))));
  const key = `0x${'5a'.repeat(32)}`;
  for (let nonce = 0; nonce < 8; nonce++) {
    const raw = signTransaction(signer, Buffer.from(key.slice(2), 'hex'), {
      type: 'legacy', chainId: 9800, nonce, gasPrice: 10n ** 9n, gas: 100_000n, to: '0x092f9764244b70231f78F1daDE1bbfF81b2EDd8C', value: 0n, data: '0x12',
    });
    assert.equal(await recoverTransactionAddress({ serializedTransaction: raw }), privateKeyToAccount(key).address);
  }
});
