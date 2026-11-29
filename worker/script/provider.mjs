// One command to run a Qtum'd provider on your own Cloudflare account.
// Usage, from worker/: node script/provider.mjs [--length N] [--dry-run]
// Keys, the secret list and the Worker config stay in ~/.qtumd-provider (or QTUMD_PROVIDER_DIR), never in the repo.
// Safe to run again: each step is skipped once done.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { shake256 } from '@noble/hashes/sha3';
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { StargateClient } from '@cosmjs/stargate';
import { createPublicClient, createWalletClient, http, bytesToHex, hexToBytes } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import {
  generateMnemonic, deriveUnifiedAccount, EthNativeSigner, buildRegisterPqcKeyMsg, signProofOfPossession,
  fetchPqcStatus, fetchEvmWindow, openEvmWindowMsg,
} from '@qorechain/sdk';
import { abi, testnet, TESTNET_QTUMD } from '../../js/src/index.js';
import { buildCheckpoints, STEP, CHUNK, chunkKey, metaKey } from '../src/chain.js';

const REST = 'https://api-testnet.qore.host';
const CHAIN_ID = 'qorechain-diana';
const MIN_QOR = 20;
const args = process.argv.slice(2);
const length = args.includes('--length') ? Number(args[args.indexOf('--length') + 1]) : 21_000_000;
const dryRun = args.includes('--dry-run');
const dir = process.env.QTUMD_PROVIDER_DIR ?? join(homedir(), '.qtumd-provider');
const file = (name) => join(dir, name);
const step = (text) => console.log(`\n${text}`);
mkdirSync(dir, { recursive: true, mode: 0o700 });

step('1. Account');
if (!existsSync(file('account.env'))) writeFileSync(file('account.env'), `MNEMONIC="${generateMnemonic()}"\n`, { mode: 0o600 });
const mnemonic = readFileSync(file('account.env'), 'utf8').match(/MNEMONIC="(.+)"/)[1];
const me = await deriveUnifiedAccount(mnemonic);
// The SDK derives the ML-DSA key from this seed; the Worker keeps the seed and signs in WebAssembly.
const pqcSeed = shake256(new TextEncoder().encode(`qorechain:pqc:v1|${me.cosmos}|${mnemonic}`), { dkLen: 32 });
if (bytesToHex(ml_dsa87.keygen(pqcSeed).publicKey) !== bytesToHex(me.pqc.publicKey)) throw new Error('seed does not give the SDK key');
console.log(`   ${me.evm}\n   ${me.cosmos}\n   Back up ${file('account.env')}: it is the only copy of the key.`);

step('2. Funds');
const balance = async () => {
  const res = await (await fetch(`${REST}/cosmos/bank/v1beta1/balances/${me.cosmos}`)).json();
  return Number(res.balances.find((b) => b.denom === 'uqor')?.amount ?? 0) / 1e6;
};
if ((await balance()) < MIN_QOR) {
  console.log(`   Send at least ${MIN_QOR} QOR to ${me.cosmos}`);
  console.log('   Paste it into https://dashboard.qorechain.io/faucet (100 QOR a day).');
  console.log('   Leave this running: it carries on by itself once the QOR arrives.');
  while ((await balance()) < MIN_QOR) await new Promise((r) => setTimeout(r, 10_000));
}
console.log(`   ${await balance()} QOR`);

async function sendCosmos(messages, signMode = 'hybrid', gas = 600_000) {
  const info = await (await fetch(`${REST}/cosmos/auth/v1beta1/accounts/${me.cosmos}`)).json();
  const res = await new EthNativeSigner(me, { rest: REST, signMode }).signAndBroadcast(
    await StargateClient.connect('https://rpc-testnet.qore.host'),
    {
      chainId: CHAIN_ID,
      accountNumber: BigInt(info.account.account_number),
      sequence: BigInt(info.account.sequence),
      fee: { amount: [{ denom: 'uqor', amount: String(Math.ceil(gas * 0.13)) }], gas: String(gas) },
      messages,
    },
  );
  if (res.code !== 0) throw new Error(`tx refused: code ${res.code} ${res.rawLog}`);
  return res.transactionHash;
}

step('3. Post-quantum key');
if (!(await fetchPqcStatus({ rest: REST, address: me.cosmos })).registered) {
  const proofOfPossession = signProofOfPossession({ chainId: CHAIN_ID, account: me.cosmos, keypair: me.pqc });
  const ecdsaPubkey = Buffer.from(me.publicKey.replace(/^0x/, ''), 'hex');
  const register = buildRegisterPqcKeyMsg(me.cosmos, { pqcKeypair: me.pqc, ecdsaPubkey, proofOfPossession });
  console.log('   registered', await sendCosmos([register], 'classical', 400_000));
} else console.log('   already registered');

step('4. List of values');
const transport = http(undefined, { fetchOptions: { headers: { 'User-Agent': 'curl/8.0' } } });
const publicClient = createPublicClient({ chain: testnet, transport });
const [, revealed, , nonce] = await publicClient.readContract({ address: TESTNET_QTUMD, abi, functionName: 'providers', args: [me.evm] });
if (!existsSync(file('meta.json'))) {
  if (nonce > 0n) throw new Error(`${me.evm} already has an anchor but ${dir} has no list for it`);
  if (length % STEP) throw new Error(`--length must be a multiple of ${STEP}`);
  const seed = bytesToHex(randomBytes(32));
  writeFileSync(file('seed.txt'), seed + '\n', { mode: 0o600 });
  console.log(`   building ${length.toLocaleString()} values`);
  const points = buildCheckpoints(seed, length);
  const meta = { provider: me.evm, anchor: points[0], length, step: STEP, firstSeq: Number(revealed) + 1 };
  const entries = [{ key: metaKey(me.evm), value: JSON.stringify(meta) }];
  for (let n = 0; n * CHUNK < points.length; n++) {
    const bytes = Buffer.concat(points.slice(n * CHUNK, (n + 1) * CHUNK).map((p) => Buffer.from(hexToBytes(p))));
    entries.push({ key: chunkKey(me.evm, n), value: bytes.toString('base64'), base64: true });
  }
  writeFileSync(file('kv.json'), JSON.stringify(entries), { mode: 0o600 });
  writeFileSync(file('meta.json'), JSON.stringify(meta, null, 2) + '\n');
}
const meta = JSON.parse(readFileSync(file('meta.json'), 'utf8'));
console.log(`   anchor ${meta.anchor}`);

step('5. Anchor on chain');
if (nonce === 0n) {
  // setAnchor is an EVM call, so the account needs a window. The bot renews its own later.
  if (!(await fetchEvmWindow({ rest: REST, address: me.cosmos })).live) {
    const open = openEvmWindowMsg({ sender: me.cosmos, blocks: 2000, maxTxs: 10, maxValue: '1000000', allowedTargets: [TESTNET_QTUMD] });
    console.log('   window', await sendCosmos([open]));
  }
  const message = await publicClient.readContract({ address: TESTNET_QTUMD, abi, functionName: 'anchorMessage', args: [me.evm, meta.anchor, nonce] });
  const signature = bytesToHex(ml_dsa87.sign(hexToBytes(message), me.pqc.secretKey));
  const walletClient = createWalletClient({ chain: testnet, transport, account: privateKeyToAccount(me.privateKey) });
  const hash = await walletClient.writeContract({ address: TESTNET_QTUMD, abi, functionName: 'setAnchor', args: [me.evm, meta.anchor, signature], gas: 400_000n });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`setAnchor reverted: ${hash}`);
  console.log('   setAnchor', hash);
} else console.log('   already anchored');

step('6. Cloudflare Worker');
const wrangler = (cmd, opts = {}) =>
  execFileSync(join(import.meta.dirname, '../node_modules/.bin/wrangler'), [...cmd, '--config', file('wrangler.toml')], { cwd: dir, encoding: 'utf8', ...opts });
const config = (kvId) => `name = "qtumd-provider-${me.evm.slice(2, 8).toLowerCase()}"
main = "${join(import.meta.dirname, '../src/index.js')}"
compatibility_date = "2026-11-01"
workers_dev = false
preview_urls = false

[triggers]
crons = ["* * * * *"]

[vars]
RPC_URL = "https://evm-testnet.qore.host"
WS_URL = "https://evm-ws-testnet.qore.host"
REST_URL = "${REST}"
QTUMD = "${TESTNET_QTUMD}"
PROVIDERS = "${me.evm}"
BOT = "${me.evm}"
BOT_COSMOS = "${me.cosmos}"
REVEAL_ONLY = "true"
DAILY_ROLLS = "0"

[[durable_objects.bindings]]
name = "BOT_DO"
class_name = "BotObject"

[[migrations]]
tag = "v1"
new_sqlite_classes = ["BotObject"]

[version_metadata]
binding = "VERSION"

[[kv_namespaces]]
binding = "CHAINS"
id = "${kvId}"
`;
writeFileSync(file('.dev.vars'), `BOT_PRIVATE_KEY=${me.privateKey}\nBOT_PQC_SEED=${bytesToHex(pqcSeed)}\n`, { mode: 0o600 });
const saved = existsSync(file('wrangler.toml')) && readFileSync(file('wrangler.toml'), 'utf8').match(/id = "([0-9a-f]{32})"/)?.[1];
const kvId = saved && !/^0+$/.test(saved) ? saved : undefined;
writeFileSync(file('wrangler.toml'), config(kvId ?? '0'.repeat(32)));
if (dryRun) {
  wrangler(['deploy', '--dry-run'], { stdio: 'inherit' });
} else {
  if (!wrangler(['whoami'], { stdio: 'pipe' }).includes('You are logged in')) wrangler(['login'], { stdio: 'inherit' });
  const id = kvId ?? wrangler(['kv', 'namespace', 'create', 'CHAINS']).match(/[0-9a-f]{32}/)[0];
  writeFileSync(file('wrangler.toml'), config(id));
  console.log('   uploading the list');
  wrangler(['kv', 'bulk', 'put', '--binding', 'CHAINS', '--remote', file('kv.json')], { stdio: 'inherit' });
  wrangler(['secret', 'bulk', file('.dev.vars')], { stdio: 'inherit' });
  wrangler(['deploy'], { stdio: 'inherit' });
}

step('Done. Your bot reveals for every request that picks you, and renews its own window.');
console.log(`   Apps can use you now: requestWith([..., ${me.evm}], ...)`);
console.log('   To join the default list, apply here:');
console.log(`   https://github.com/hungraw/qtum/issues/new?template=provider.yml&title=${encodeURIComponent(`Provider ${me.evm}`)}&address=${me.evm}`);
