// Creates a provider list and registers its anchor on testnet.
// Usage: node script/setup-provider.mjs <provider index> [length]
// Writes the secret seed and the bot's checkpoint file to ../../providers/<address>/ (outside the repo).
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createPublicClient, createWalletClient, http, bytesToHex, hexToBytes } from 'viem';
import { mnemonicToAccount } from 'viem/accounts';
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { deriveUnifiedAccount } from '@qorechain/sdk';
import { abi, testnet, TESTNET_QTUMD } from '../../js/src/index.js';
import { buildCheckpoints, STEP, CHUNK, chunkKey, metaKey } from '../src/chain.js';
import { loadAccount } from '../../contracts/script/account.mjs';

const index = Number(process.argv[2]);
const length = Number(process.argv[3] ?? 21_000_000);
const { mnemonic } = await loadAccount();
const provider = await deriveUnifiedAccount(mnemonic, index);
const dir = new URL(`../../../providers/${provider.evm}/`, import.meta.url);
if (existsSync(new URL('seed.txt', dir))) throw new Error(`a list already exists in ${dir.pathname}`);
mkdirSync(dir, { recursive: true });

const seed = bytesToHex(randomBytes(32));
writeFileSync(new URL('seed.txt', dir), seed + '\n', { mode: 0o600 });
console.log(`building ${length} values for ${provider.evm}`);
const points = buildCheckpoints(seed, length);
const anchor = points[0];

const transport = http(undefined, { fetchOptions: { headers: { 'User-Agent': 'curl/8.0' } } });
const publicClient = createPublicClient({ chain: testnet, transport });
const walletClient = createWalletClient({ chain: testnet, transport, account: mnemonicToAccount(mnemonic) });
const [, revealed, , nonce] = await publicClient.readContract({ address: TESTNET_QTUMD, abi, functionName: 'providers', args: [provider.evm] });
const message = await publicClient.readContract({ address: TESTNET_QTUMD, abi, functionName: 'anchorMessage', args: [provider.evm, anchor, nonce] });
const signature = bytesToHex(ml_dsa87.sign(hexToBytes(message), provider.pqc.secretKey));

const meta = { provider: provider.evm, anchor, length, step: STEP, firstSeq: Number(revealed) + 1 };
const entries = [{ key: metaKey(provider.evm), value: JSON.stringify(meta) }];
for (let n = 0; n * CHUNK < points.length; n++) {
  const bytes = Buffer.concat(points.slice(n * CHUNK, (n + 1) * CHUNK).map((p) => Buffer.from(hexToBytes(p))));
  entries.push({ key: chunkKey(provider.evm, n), value: bytes.toString('base64'), base64: true });
}
writeFileSync(new URL('kv.json', dir), JSON.stringify(entries), { mode: 0o600 });
writeFileSync(new URL('meta.json', dir), JSON.stringify(meta, null, 2) + '\n');

const hash = await walletClient.writeContract({ address: TESTNET_QTUMD, abi, functionName: 'setAnchor', args: [provider.evm, anchor, signature], gas: 400_000n });
const receipt = await publicClient.waitForTransactionReceipt({ hash });
console.log('setAnchor', hash, receipt.status, 'files in', dir.pathname);
