// Times demo rolls the way the site does them: request through the bot, work the number out as soon as the
// round is out, then wait for the contract's result. Usage: node script/roll-timing.mjs [rolls] [bot url]
// The bot allows one roll per visitor every 15 s, so rolls are 16 s apart.
import { createPublicClient, http, parseEventLogs } from 'viem';
import { abi, testnet, TESTNET_QTUMD, Status, roundTime, readInputs, computeResult } from '../../js/src/index.js';

const rolls = Number(process.argv[2] ?? 3);
const bot = process.argv[3] ?? 'http://localhost:8787';
const client = createPublicClient({ chain: testnet, transport: http(undefined, { batch: true, fetchOptions: { headers: { 'User-Agent': 'curl/8.0' } } }) });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const s = (ms) => (ms / 1000).toFixed(1);

for (let i = 0; i < rolls; i++) {
  if (i) await sleep(16_000);
  const t0 = Date.now();
  const body = await (await fetch(`${bot}/roll`, { method: 'POST', body: '{}' })).json();
  if (!body.hash) throw new Error(body.error);
  const receipt = await client.waitForTransactionReceipt({ hash: body.hash, pollingInterval: 300 });
  const tRequest = Date.now();
  const [{ args }] = parseEventLogs({ abi, logs: receipt.logs, eventName: 'Requested' });
  // The chain part is read before the round is out, so only drand is left once it is.
  let inputs, own;
  while (!(inputs = await readInputs({ publicClient: client, id: args.id }))) await sleep(300);
  while (Date.now() / 1000 < roundTime(args.round)) await sleep(50);
  while (!(own = await computeResult({ publicClient: client, id: args.id, inputs }))) await sleep(150);
  const tShown = Date.now();
  let status, result;
  while (([status, result] = await client.readContract({ address: TESTNET_QTUMD, abi, functionName: 'resultOf', args: [args.id] }))[0] !== Status.Fulfilled) await sleep(300);
  const tChain = Date.now();
  const counted = own.values.filter((v) => !/^0x0+$/.test(v)).length;
  console.log(
    `request ${args.id}: in a block ${s(tRequest - t0)} s, number ${s(tShown - t0)} s, on chain ${s(tChain - t0)} s,`,
    `providers counted ${counted}/${own.values.length}, matches ${own.result === result}`,
  );
}
