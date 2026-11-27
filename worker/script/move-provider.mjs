// Moves a provider's existing list to a new Qtumd contract: the new anchor is the last value it revealed on the
// old one, so later values stay secret. Updates meta.json and kv.json in ../../providers/<address>/.
// Usage: node script/move-provider.mjs <provider index> <old qtumd address>
import { readFileSync, writeFileSync } from 'node:fs';
import { createPublicClient, createWalletClient, http, bytesToHex, hexToBytes } from 'viem';
import { mnemonicToAccount } from 'viem/accounts';
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { deriveUnifiedAccount } from '@qorechain/sdk';
import { abi, testnet, TESTNET_QTUMD } from '../../js/src/index.js';
import { valueAt, CHUNK, metaKey } from '../src/chain.js';
import { loadAccount } from '../../contracts/script/account.mjs';

const [index, oldQtumd] = process.argv.slice(2);
const { mnemonic } = await loadAccount();
const provider = await deriveUnifiedAccount(mnemonic, Number(index));
const dir = new URL(`../../../providers/${provider.evm}/`, import.meta.url);
const meta = JSON.parse(readFileSync(new URL('meta.json', dir)));
const kv = JSON.parse(readFileSync(new URL('kv.json', dir)));

const transport = http(undefined, { fetchOptions: { headers: { 'User-Agent': 'curl/8.0' } } });
const publicClient = createPublicClient({ chain: testnet, transport });
const walletClient = createWalletClient({ chain: testnet, transport, account: mnemonicToAccount(mnemonic) });
const read = (address, functionName, args) => publicClient.readContract({ address, abi, functionName, args });

const [head, oldRevealed] = await read(oldQtumd, 'providers', [provider.evm]);
const k = Number(oldRevealed) - meta.firstSeq + 1;
const chunks = new Map(kv.filter((e) => e.base64).map((e) => [Number(e.key.split(':')[2]), Buffer.from(e.value, 'base64')]));
const checkpointAt = (i) => bytesToHex(chunks.get(Math.floor(i / CHUNK)).subarray((i % CHUNK) * 32, (i % CHUNK) * 32 + 32));
const value = k === 0 ? meta.anchor : await valueAt(k, checkpointAt);
if (value !== head) throw new Error(`list value ${k} does not match the old head`);

const [, revealed, bound, nonce] = await read(TESTNET_QTUMD, 'providers', [provider.evm]);
if (bound > revealed) throw new Error('requests are waiting on this provider in the new contract');
const message = await read(TESTNET_QTUMD, 'anchorMessage', [provider.evm, head, nonce]);
const signature = bytesToHex(ml_dsa87.sign(hexToBytes(message), provider.pqc.secretKey));
const hash = await walletClient.writeContract({ address: TESTNET_QTUMD, abi, functionName: 'setAnchor', args: [provider.evm, head, signature], gas: 400_000n });
const receipt = await publicClient.waitForTransactionReceipt({ hash });
if (receipt.status !== 'success') throw new Error(`setAnchor failed: ${hash}`);

// Value seq on the new contract is list value k + (seq - revealed).
const moved = { ...meta, qtumd: TESTNET_QTUMD, firstSeq: Number(revealed) + 1 - k };
writeFileSync(new URL('meta.json', dir), JSON.stringify(moved, null, 2) + '\n');
writeFileSync(new URL('kv.json', dir), JSON.stringify(kv.map((e) => (e.key === metaKey(provider.evm) ? { ...e, value: JSON.stringify(moved) } : e))), { mode: 0o600 });
console.log('setAnchor', hash, 'firstSeq', moved.firstSeq, 'list value', k);
