import { DurableObject } from 'cloudflare:workers';
import { bytesToHex, createPublicClient, encodeFunctionData, hexToBytes, http, parseEventLogs } from 'viem';
import { abi, testnet, fetchRound, roundAt, Status } from '../../js/src/index.js';
import { valueAt, kvCheckpoints, metaKey } from './chain.js';
import { loadSigner, signTransaction } from './signer.js';
import { openWindow, windowStatus } from './window.js';
import { nextTick } from './timing.js';
import signerWasm from './signer.wasm';

const GAS = { deliverRound: 260_000n, reveal: 90_000n, fulfil: 160_000n, request: 200_000n };
const SCAN_LIMIT = 25;
// Requests made since the last tick; a burst larger than this is picked up a tick later.
const LOOKAHEAD = 5;
const MAX_SENDS = 30;
const ROLL_COOLDOWN_MS = 60_000;
const RENEW_EVERY_TICKS = 20;
const WINDOW = { blocks: 17_280, maxTxs: 1000, maxValue: '5000000' };
const ZERO = `0x${'00'.repeat(32)}`;

/** The one bot instance. It ticks just after every drand round and is the only sender, so nonces never clash. */
export class Bot extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.signer = loadSigner(signerWasm);
    this.key = hexToBytes(env.BOT_PRIVATE_KEY);
    const transport = http(env.RPC_URL, { batch: true, fetchOptions: { headers: { 'User-Agent': 'qtumd-bot' } } });
    this.client = createPublicClient({ chain: testnet, transport });
    this.ours = env.PROVIDERS.split(',').map((a) => a.trim()).sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1));
    this.lists = new Map();
    this.cooldown = new Map();
    this.queue = Promise.resolve();
    this.ticks = 0;
    this.count = 0;
  }

  /** Runs one sender at a time. */
  exclusive(fn) {
    const run = this.queue.then(fn);
    this.queue = run.catch(() => {});
    return run;
  }

  read(functionName, args = []) {
    return this.client.readContract({ address: this.env.QTUMD, abi, functionName, args });
  }

  async start() {
    if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now());
  }

  async alarm() {
    try {
      await this.exclusive(() => this.tick());
    } catch (e) {
      console.log('tick failed:', e.shortMessage ?? e.message);
    }
    await this.ctx.storage.setAlarm(nextTick(Date.now()));
  }

  /**
   * Runs just before each drand round. Reveals for new requests at once; for requests whose round is the one
   * about to appear (or older), waits for drand and sends the round and the fulfils in the same batch.
   */
  async tick() {
    if (this.ticks++ % RENEW_EVERY_TICKS === 0 && (await this.renewWindow())) return;

    // One batched call: every RPC round trip costs most of a second.
    const address = this.env.BOT;
    let next = (await this.ctx.storage.get('next')) ?? 1;
    const ids = [];
    for (let id = next; id <= this.count + LOOKAHEAD && ids.length < SCAN_LIMIT; id++) ids.push(id);
    const [count, mined, nonce, gasPrice, states, requests] = await Promise.all([
      this.read('requestCount'),
      this.client.getTransactionCount({ address, blockTag: 'latest' }),
      this.client.getTransactionCount({ address, blockTag: 'pending' }),
      this.client.getGasPrice(),
      Promise.all(this.ours.map((p) => this.read('providers', [p]))),
      Promise.all(ids.map((id) => this.read('getRequest', [BigInt(id)]))),
    ]);
    this.count = Number(count);
    // Last tick's transactions are still waiting; acting on old state would send them twice.
    if (nonce > mined) return;

    const known = requests.map((r, i) => ({ ...r, id: ids[i] })).filter((r) => r.id <= this.count);
    const settled = known.findIndex((r) => r.status === Status.Pending);
    const moved = settled === -1 ? known.length : settled;
    if (moved) await this.ctx.storage.put('next', (next += moved));
    const pending = known.filter((r) => r.status === Status.Pending);
    if (!pending.length) return;

    const revealed = new Map(this.ours.map((p, i) => [p.toLowerCase(), states[i][1]]));
    const others = [...new Set(pending.flatMap((r) => r.picks.map((p) => p.provider.toLowerCase())))].filter((p) => !revealed.has(p));
    (await Promise.all(others.map((p) => this.read('providers', [p])))).forEach((s, i) => revealed.set(others[i], s[1]));

    const txs = [];
    for (const provider of this.ours) {
      const p = provider.toLowerCase();
      const want = pending.flatMap((r) => r.picks).filter((pick) => pick.provider.toLowerCase() === p).reduce((m, pick) => (pick.seq > m ? pick.seq : m), 0n);
      for (let seq = revealed.get(p) + 1n; seq <= want; seq++) {
        const value = await this.valueOf(provider, Number(seq));
        if (!value) break;
        txs.push(['reveal', [provider, value]]);
        revealed.set(p, seq);
      }
    }

    const upcoming = roundAt(Date.now() / 1000 + 1);
    const ready = pending.filter((r) => Number(r.round) <= upcoming && r.picks.every((p) => revealed.get(p.provider.toLowerCase()) >= p.seq));
    for (const round of new Set(ready.map((r) => r.round))) {
      const signature = await waitForRound(round);
      if (!signature) continue;
      // A no-op if someone already delivered it.
      txs.push(['deliverRound', [round, signature]]);
      for (const r of ready.filter((r) => r.round === round)) txs.push(['fulfil', [BigInt(r.id)], GAS.fulfil + BigInt(r.callbackGas)]);
    }

    // One batch in nonce order: reveals and the round execute before the fulfils that need them, usually in one block.
    const sent = await Promise.allSettled(txs.slice(0, MAX_SENDS).map(([fn, args, gas], i) => this.send(fn, args, { nonce: nonce + i, gasPrice, gas })));
    sent.forEach((s, i) => s.status === 'rejected' && console.log(txs[i][0], 'failed:', s.reason.shortMessage ?? s.reason.message));
  }

  async send(functionName, args, { nonce, gasPrice, gas = GAS[functionName], value = 0n }) {
    const tx = { type: 'legacy', chainId: testnet.id, nonce, gasPrice, gas, to: this.env.QTUMD, value, data: encodeFunctionData({ abi, functionName, args }) };
    return this.client.request({ method: 'eth_sendRawTransaction', params: [signTransaction(this.signer, this.key, tx)] });
  }

  /** Value `seq` of one of our providers' lists, or null if it is outside the stored list. */
  async valueOf(provider, seq) {
    if (!this.lists.has(provider)) {
      const meta = await this.env.CHAINS.get(metaKey(provider), 'json');
      this.lists.set(provider, meta && { meta, at: kvCheckpoints(this.env.CHAINS, provider) });
    }
    const list = this.lists.get(provider);
    const index = list && seq - list.meta.firstSeq + 1;
    if (!list || index < 1 || index > list.meta.length) return null;
    return valueAt(index, list.at, (v, times) => bytesToHex(this.signer.keccakTimes(hexToBytes(v), times)));
  }

  /** Opens a fresh window when the current one is close to running out. True if it did. */
  async renewWindow() {
    const w = await windowStatus(this.env);
    const fee = await this.read('fee');
    const low = !w.live || Number(w.remaining_blocks) < 900 || Number(w.remaining_txs) < 50 || BigInt(w.remaining_value) * 10n ** 12n < 20n * fee;
    if (!low) return false;
    console.log('window opened', await openWindow(this.env, this.signer, { ...WINDOW, targets: [this.env.QTUMD] }));
    return true;
  }

  /** No-wallet demo: the bot requests on a visitor's behalf, within a per-visitor and a daily limit. */
  async roll(visitor, tag) {
    const now = Date.now();
    if (now - (this.cooldown.get(visitor) ?? 0) < ROLL_COOLDOWN_MS) return { status: 429, error: 'one free roll per minute; try again shortly' };
    const day = `day:${new Date(now).toISOString().slice(0, 10)}`;
    const used = (await this.ctx.storage.get(day)) ?? 0;
    if (used >= Number(this.env.DAILY_ROLLS)) return { status: 429, error: 'free rolls are used up for today; connect a wallet' };
    this.cooldown.set(visitor, now);
    await this.ctx.storage.put(day, used + 1);

    const hash = await this.exclusive(async () => {
      const [fee, nonce, gasPrice] = await Promise.all([
        this.read('fee'),
        this.client.getTransactionCount({ address: this.env.BOT, blockTag: 'pending' }),
        this.client.getGasPrice(),
      ]);
      return this.send('request', [this.ours, 0, tag], { nonce, gasPrice, value: fee });
    });
    const receipt = await this.client.waitForTransactionReceipt({ hash, pollingInterval: 300 });
    if (receipt.status !== 'success') return { status: 502, error: 'request failed' };
    const [event] = parseEventLogs({ abi, logs: receipt.logs, eventName: 'Requested' });
    return { id: event.args.id.toString(), round: event.args.round.toString(), hash };
  }
}

/** drand's stamp for a round that is due about now: it appears up to a second or so after its time. */
async function waitForRound(round) {
  for (const end = Date.now() + 3000; ; await new Promise((r) => setTimeout(r, 150))) {
    const signature = await fetchRound(round);
    if (signature || Date.now() > end) return signature;
  }
}

const bot = (env) => env.BOT_DO.get(env.BOT_DO.idFromName('bot'));

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } });

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' } });
    if (pathname === '/roll' && request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const tag = /^0x[0-9a-fA-F]{64}$/.test(body.tag ?? '') ? body.tag : ZERO;
      const visitor = request.headers.get('CF-Connecting-IP') ?? 'local';
      const { status = 200, ...out } = await bot(env).roll(visitor, tag).catch((e) => ({ status: 502, error: e.shortMessage ?? e.message }));
      return json(out, status);
    }
    return json({ error: 'not found' }, 404);
  },
  // A safety net: the bot keeps its own schedule, this only restarts it if it ever stopped.
  async scheduled(_event, env) {
    await bot(env).start();
  },
};
