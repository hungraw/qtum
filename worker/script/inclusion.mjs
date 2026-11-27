// How long after a block's timestamp a transaction can still be sent and land in that block. This, not the
// block lag, is what LAG_MARGIN must cover: a reveal sent after a round is out must not get a stamp before the
// deadline. Sends cheap withdraw() calls from the test account at random moments.
// Usage: node script/inclusion.mjs [txs] [clock offset ms from sntp]
import { createPublicClient, createWalletClient, http, encodeFunctionData } from 'viem';
import { mnemonicToAccount } from 'viem/accounts';
import { abi, testnet, TESTNET_QTUMD } from '../../js/src/index.js';
import { loadAccount } from '../../contracts/script/account.mjs';

const n = Number(process.argv[2] ?? 60);
const offset = Number(process.argv[3] ?? 0);
const { mnemonic } = await loadAccount();
const account = mnemonicToAccount(mnemonic);
const transport = http(undefined, { fetchOptions: { headers: { 'User-Agent': 'curl/8.0' } } });
const client = createPublicClient({ chain: testnet, transport });
const wallet = createWalletClient({ chain: testnet, transport, account });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let nonce = await client.getTransactionCount({ address: account.address, blockTag: 'pending' });
const gasPrice = await client.getGasPrice();
const data = encodeFunctionData({ abi, functionName: 'withdraw' });
const sent = [];
for (let i = 0; i < n; i++) {
  await sleep(Math.random() * 3000);
  const raw = await wallet.signTransaction({ type: 'legacy', to: TESTNET_QTUMD, data, gas: 60_000n, gasPrice, nonce: nonce++, chainId: testnet.id });
  const before = Date.now() + offset;
  const hash = await client.request({ method: 'eth_sendRawTransaction', params: [raw] });
  sent.push({ hash, before, after: Date.now() + offset });
}
const rows = [];
for (const s of sent) {
  const r = await client.waitForTransactionReceipt({ hash: s.hash });
  const { timestamp } = await client.getBlock({ blockNumber: r.blockNumber });
  // The node had the tx somewhere between before and after; the midpoint is the estimate.
  rows.push({ late: (s.before + s.after) / 2 - Number(timestamp) * 1000, rtt: s.after - s.before });
}
rows.sort((a, b) => a.late - b.late);
const q = (p) => Math.round(rows[Math.floor(p * (rows.length - 1))].late);
console.log(`txs ${rows.length}: sent after its block's stamp by min ${q(0)} ms, median ${q(0.5)}, p90 ${q(0.9)}, max ${q(1)} ms; max round trip ${Math.max(...rows.map((r) => r.rtt))} ms`);
