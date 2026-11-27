// Sends outside requests from the test account (not through the bot) and prints how long before each reveal
// deadline the providers' reveals landed, by block time. Usage: node script/reveal-timing.mjs [requests]
// The test account needs a window for Qtumd: node ../contracts/script/window.mjs 3000 50 5 <qtumd>.
import { createPublicClient, createWalletClient, http } from 'viem';
import { mnemonicToAccount } from 'viem/accounts';
import { abi, testnet, TESTNET_QTUMD, Status, request, revealDeadline } from '../../js/src/index.js';
import { loadAccount } from '../../contracts/script/account.mjs';

const n = Number(process.argv[2] ?? 5);
const { mnemonic } = await loadAccount();
const transport = http(undefined, { fetchOptions: { headers: { 'User-Agent': 'curl/8.0' } } });
const publicClient = createPublicClient({ chain: testnet, transport });
const walletClient = createWalletClient({ chain: testnet, transport, account: mnemonicToAccount(mnemonic) });
const read = (functionName, args) => publicClient.readContract({ address: TESTNET_QTUMD, abi, functionName, args });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

for (let i = 0; i < n; i++) {
  if (i) await sleep(4000 + Math.random() * 3000);
  const { id, hash } = await request({ walletClient, publicClient });
  const { blockNumber } = await publicClient.getTransactionReceipt({ hash });
  const { timestamp } = await publicClient.getBlock({ blockNumber });
  let r;
  while ((r = await read('getRequest', [id])).status !== Status.Fulfilled) await sleep(1000);
  const deadline = revealDeadline(r.round);
  const margins = await Promise.all(r.picks.map(async (p) => {
    const at = Number(await read('revealedAt', [p.provider, p.seq]));
    return `${p.provider.slice(0, 6)} ${at ? `${deadline - at} s early` : 'not revealed'}`;
  }));
  console.log(`request ${id}: window ${deadline - Number(timestamp)} s; ${margins.join(', ')}`);
}
