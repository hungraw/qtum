// Builds test/fixtures/fixtures.json from sources outside our contracts:
// drand rounds from api.drand.sh, ML-DSA-87 signatures from @noble/post-quantum (the library QoreChain uses).
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, hexToBytes, concatBytes } from '@noble/hashes/utils.js';
import { writeFileSync } from 'node:fs';

const CHAIN = '04f1e9062b8a81f848fded9c12306733282b2727ecced50032187751166ec8c3';
const ROUNDS = [1, 9337227, 22700000, 22731359];
const CHAIN_ID = 9800n;
const QTUMD = '0x1111111111111111111111111111111111111111';
const PROVIDERS = ['0x2222222222222222222222222222222222222222', '0x3333333333333333333333333333333333333333'];
const CHAIN_LENGTH = 6;

const hex = (b) => '0x' + bytesToHex(b);
const word = (n) => hexToBytes(BigInt(n).toString(16).padStart(64, '0'));
const u64 = (n) => hexToBytes(BigInt(n).toString(16).padStart(16, '0'));
const addr = (a) => hexToBytes(a.slice(2));

async function round(n) {
  const r = await (await fetch(`https://api.drand.sh/${CHAIN}/public/${n}`)).json();
  return { round: n, signature: '0x' + r.signature, randomness: '0x' + r.randomness };
}

// v[last] is the secret seed; v[k] = keccak(v[k+1]); v[0] is the published anchor.
function hashChain(seed) {
  const v = [seed];
  for (let i = 0; i < CHAIN_LENGTH; i++) v.unshift(keccak_256(v[0]));
  return v.map(hex);
}

const anchorMessage = (provider, anchor, nonce) =>
  concatBytes(new TextEncoder().encode('qtumd/anchor/v1'), word(CHAIN_ID), addr(QTUMD), addr(provider), hexToBytes(anchor.slice(2)), u64(nonce));

// abi.encodePacked pads each address in an array to 32 bytes.
const defaultsMessage = (list, nonce) =>
  concatBytes(new TextEncoder().encode('qtumd/defaults/v1'), word(CHAIN_ID), addr(QTUMD), ...list.map((a) => word(BigInt(a))), u64(nonce));

const rounds = await Promise.all(ROUNDS.map(round));

const providers = PROVIDERS.map((address, i) => {
  const { publicKey, secretKey } = ml_dsa87.keygen(new Uint8Array(32).fill(i + 1));
  const first = hashChain(new Uint8Array(32).fill(0x10 + i));
  const second = hashChain(new Uint8Array(32).fill(0x20 + i));
  const sign = (anchor, nonce) => {
    const message = anchorMessage(address, anchor, nonce);
    const signature = ml_dsa87.sign(message, secretKey);
    if (!ml_dsa87.verify(signature, message, publicKey)) throw new Error('self-check failed');
    return { anchor, nonce, message: hex(message), signature: hex(signature) };
  };
  return {
    address,
    publicKey: hex(publicKey),
    first,
    second,
    setFirst: sign(first[0], 0),
    setSecond: sign(second[0], 1),
  };
});

const adminKeys = ml_dsa87.keygen(new Uint8Array(32).fill(9));
const adminMessage = defaultsMessage([PROVIDERS[0]], 0);
if (!ml_dsa87.verify(ml_dsa87.sign(adminMessage, adminKeys.secretKey), adminMessage, adminKeys.publicKey)) throw new Error("self-check failed");
const admin = { publicKey: hex(adminKeys.publicKey), message: hex(adminMessage), signature: hex(ml_dsa87.sign(adminMessage, adminKeys.secretKey)) };

// Result of request 1 on the newest round, using each provider's first reveal.
// keccak256(abi.encode(bytes32 randomness, bytes32[] values, uint256 id))
const target = rounds[rounds.length - 1];
const resultFor = (values) =>
  hex(keccak_256(concatBytes(hexToBytes(target.randomness.slice(2)), word(0x60), word(1), word(values.length), ...values)));
const values = providers.map((p) => hexToBytes(p.first[1].slice(2)));
// The same request when the second provider reveals too late: its value counts as zero.
const secondLate = [values[0], new Uint8Array(32)];

writeFileSync(
  new URL('./fixtures.json', import.meta.url),
  JSON.stringify({ chainId: Number(CHAIN_ID), qtumd: QTUMD, rounds, providers, admin, expected: { id: 1, round: target.round, result: resultFor(values), resultSecondLate: resultFor(secondLate) } }, null, 2) + '\n',
);
console.log('fixtures.json written');
