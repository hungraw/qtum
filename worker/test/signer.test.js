import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { secp256k1 } from '@noble/curves/secp256k1';
import { keccak_256 } from '@noble/hashes/sha3';
import { loadSigner } from '../src/signer.js';

const signer = loadSigner(new WebAssembly.Module(readFileSync(new URL('../src/signer.wasm', import.meta.url))));
const bytes = (n, fill) => new Uint8Array(n).fill(fill);

test('ML-DSA-87 signature verifies under the key noble derives from the same seed', () => {
  const seed = bytes(32, 7);
  const message = new TextEncoder().encode('qtumd window');
  const sig = signer.mldsaSign(seed, message);
  assert.equal(sig.length, 4627);
  assert.ok(ml_dsa87.verify(sig, message, ml_dsa87.keygen(seed).publicKey));
  assert.ok(!ml_dsa87.verify(sig, new TextEncoder().encode('qtumd windox'), ml_dsa87.keygen(seed).publicKey));
});

test('secp256k1 signature matches noble, with low s and the right recovery id', () => {
  const key = bytes(32, 9);
  const digest = keccak_256(new TextEncoder().encode('tx'));
  const out = signer.ecdsaSign(key, digest);
  const expected = secp256k1.sign(digest, key, { lowS: true });
  assert.deepEqual(out.slice(0, 64), expected.toCompactRawBytes());
  assert.equal(out[64], expected.recovery);
  assert.deepEqual(signer.publicKey(key), secp256k1.getPublicKey(key, true));
});

test('keccakTimes equals hashing in a loop', () => {
  let v = bytes(32, 1);
  for (let i = 0; i < 100; i++) v = keccak_256(v);
  assert.deepEqual(signer.keccakTimes(bytes(32, 1), 100), v);
  assert.deepEqual(signer.keccakTimes(bytes(32, 1), 0), bytes(32, 1));
});
