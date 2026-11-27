// Records how far each block's timestamp is behind the time we first see the block.
// Usage: node script/lag.mjs <csv file>. Appends "seen ms,block,timestamp,lag ms,round trip ms" per block.
// A slow answer or skipped block numbers mean the RPC node was behind, not the chain: leave those rows out.
import { appendFileSync } from 'node:fs';

const RPC = 'https://evm-testnet.qore.host';
const file = process.argv[2];
let last = 0;

async function latest() {
  const res = await fetch(RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'User-Agent': 'qtumd-bot' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_getBlockByNumber', params: ['latest', false] }),
  });
  return (await res.json()).result;
}

for (;;) {
  const sent = Date.now();
  try {
    const b = await latest();
    const n = Number(b.number);
    // Half the round trip is the best guess for when the node answered.
    const seen = Math.round((sent + Date.now()) / 2);
    if (n > last) {
      if (last) appendFileSync(file, `${seen},${n},${Number(b.timestamp)},${seen - Number(b.timestamp) * 1000},${Date.now() - sent}\n`);
      last = n;
    }
  } catch {}
  await new Promise((r) => setTimeout(r, Math.max(0, 250 - (Date.now() - sent))));
}
