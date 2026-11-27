import { DurableObject } from 'cloudflare:workers';
import { bytesToHex, createPublicClient, encodeFunctionData, hexToBytes, http, keccak256, parseEther, toEventSelector } from 'viem';
import { abi, testnet, fetchRound, roundAt, roundTime, Status } from '../../js/src/index.js';
import { valueAt, kvCheckpoints, metaKey } from './chain.js';
import { loadSigner, signTransaction } from './signer.js';
import { openWindow, windowStatus } from './window.js';
import { nextTick } from './timing.js';
import signerWasm from './signer.wasm';

// Worst cases measured: fulfil with four providers and a 500,000 gas callback 617,483; deliverRound 216,958.
const GAS = { deliverRound: 300_000n, reveal: 100_000n, fulfil: 200_000n, request: 200_000n, withdraw: 60_000n };
// Requests read per tick. Each one costs CPU to decode, and the free plan allows 10 ms.
const MAX_READS = 25;
// New requests looked for past the last known count; a bigger burst is picked up a tick later.
const LOOKAHEAD = 5;
// Each signature costs about 0.25 ms of CPU.
const MAX_SENDS = 10;
const ROLL_COOLDOWN_MS = 60_000;
// Two ticks per round, so this is about once a minute. Storage is written at most this often:
// the free plan allows 100,000 rows written a day and each alarm already costs one.
const SLOW_EVERY_TICKS = 40;
// A request still open this many rounds after its round is stuck for some other reason: check it only on slow ticks.
const PARK_AFTER_ROUNDS = 20;
const WINDOW = { blocks: 17_280, maxTxs: 1000, maxValue: '5000000' };
const ZERO = `0x${'00'.repeat(32)}`;
const REQUESTED = toEventSelector('Requested(uint256,address,uint64,bytes32)');
// drand polls per alarm, each asking two relays: the free plan allows 50 subrequests per invocation.
const DRAND_POLLS = 15;
// Our own transactions still unmined after this long: stop trusting memory and go by the chain.
const STUCK_MS = 30_000;
const WS_PING_MS = 30_000;
// With nothing open and the WebSocket up, a request wakes the bot by itself, so ticks only back that up.
const IDLE_MS = 6_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** The one bot instance. It ticks twice per drand round and is the only sender, so nonces never clash. */
export class Bot extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.signer = loadSigner(signerWasm);
    this.key = hexToBytes(env.BOT_PRIVATE_KEY);
    const transport = http(env.RPC_URL, { batch: true, fetchOptions: { headers: { 'User-Agent': 'qtumd-bot' } } });
    this.client = createPublicClient({ chain: testnet, transport });
    this.ours = env.PROVIDERS.split(',').map((a) => a.trim().toLowerCase());
    this.lists = new Map();
    this.cooldown = new Map();
    this.queue = Promise.resolve();
    this.ticks = 0;
    this.count = 0;
    // Kept in memory and saved on slow ticks. If the object restarts, a few requests are read again, which is harmless.
    this.state = null;
    this.dirty = false;
    this.lag = { maxMs: 0, blocks: 0, since: new Date().toISOString() };
    // Known from the last tick, so a roll can send without first asking the chain.
    this.nonce = null;
    this.gasPrice = null;
    this.fee = null;
    this.revealed = null;
    this.stuckSince = null;
    this.ws = null;
    this.wsCalls = new Map();
    this.wsId = 1;
    this.wsSeen = 0;
    this.wsPinged = 0;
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

  /**
   * The chain pushes each new request, so reveals go out about a block after it instead of at the next tick.
   * Ticks still run as before and cover anything missed while the connection is down.
   */
  async listen() {
    if (!this.env.WS_URL) return;
    const now = Date.now();
    if (this.ws && now - this.wsSeen > 3 * WS_PING_MS) {
      console.log('websocket silent, reconnecting');
      this.ws.close();
      this.ws = null;
    }
    if (this.ws) {
      if (now - this.wsPinged > WS_PING_MS) {
        this.wsPinged = now;
        this.ws.send(JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'eth_chainId', params: [] }));
      }
      return;
    }
    const res = await fetch(this.env.WS_URL, { headers: { Upgrade: 'websocket' } });
    const ws = res.webSocket;
    if (!ws) return;
    ws.accept();
    [this.ws, this.wsSeen, this.wsPinged] = [ws, now, now];
    const drop = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      for (const done of this.wsCalls.values()) done(null);
    };
    ws.addEventListener('close', drop);
    ws.addEventListener('error', drop);
    ws.addEventListener('message', (e) => {
      this.wsSeen = Date.now();
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch {
        return;
      }
      const key = Array.isArray(msg) ? Math.min(...msg.map((m) => m.id)) : msg.id;
      if (this.wsCalls.has(key)) return this.wsCalls.get(key)(msg);
      if (msg.id === 1 && msg.error) {
        console.log('subscribe refused:', msg.error.message);
        return ws.close();
      }
      if (msg.params?.result?.topics) this.pushed(BigInt(msg.params.result.topics[1]));
    });
    ws.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_subscribe', params: ['logs', { address: this.env.QTUMD, topics: [REQUESTED] }] }));
  }

  /**
   * A pushed request. Several at once share one tick. The http node may be a block behind the WebSocket one, so
   * try again briefly if it has not seen the request yet.
   */
  async pushed(id) {
    this.pushedUpTo = max(this.pushedUpTo ?? 0n, id);
    if (this.pushing) return;
    this.pushing = true;
    try {
      for (let i = 0; i < 4; i++) {
        if (i) await sleep(400);
        await this.exclusive(() => this.tick(true));
        if (BigInt(this.count) >= this.pushedUpTo) break;
      }
      await this.wake();
    } catch (err) {
      console.log('pushed tick failed:', err.shortMessage ?? err.message);
    } finally {
      this.pushing = false;
    }
  }

  /** Back to two ticks per round, for a request that is now open. */
  async wake() {
    const next = nextTick(Date.now());
    const at = await this.ctx.storage.getAlarm();
    if (!at || at > next) await this.ctx.storage.setAlarm(next);
  }

  /** One JSON-RPC message (or batch) over the open WebSocket; null if it is closed or does not answer in time. */
  wsCall(body, ms = 2000) {
    if (!this.ws) return null;
    const calls = [body].flat();
    for (const c of calls) c.id = ++this.wsId;
    const key = calls[0].id;
    return new Promise((resolve) => {
      const done = (msg) => {
        clearTimeout(timer);
        this.wsCalls.delete(key);
        resolve(msg);
      };
      const timer = setTimeout(() => done(null), ms);
      this.wsCalls.set(key, done);
      this.ws.send(JSON.stringify(body));
    });
  }

  /** Also restarts the schedule if it ever stopped, like the cron trigger. */
  async status() {
    await this.start();
    return { lag: this.lag, requests: this.count, open: this.state?.open.length ?? null };
  }

  async alarm() {
    try {
      await this.listen().catch((e) => console.log('listen failed:', e.message));
      const ready = await this.exclusive(() => this.tick());
      // Waiting for drand happens outside the lock, so a roll is never held up behind it.
      const budget = { polls: DRAND_POLLS };
      for (const [round, ids] of ready) {
        const signature = await waitForRound(round, budget);
        if (!signature) continue;
        // A no-op if someone already delivered it.
        const txs = [['deliverRound', [round, signature]], ...ids.map(([id, gas]) => ['fulfil', [id], GAS.fulfil + gas])];
        await this.exclusive(async () => {
          await this.ensureNonce();
          await this.sendAll(txs.slice(0, MAX_SENDS));
        });
      }
    } catch (e) {
      this.nonce = null;
      this.revealed = null;
      console.log('tick failed:', e.shortMessage ?? e.message);
    }
    const idle = this.ws && this.state && !this.state.open.length;
    await this.ctx.storage.setAlarm(idle ? Date.now() + IDLE_MS : nextTick(Date.now()));
  }

  /** Nonce, gas price, fee and reveal counts, if a failed send left them unknown. */
  async ensureNonce() {
    if (this.nonce !== null && this.fee !== null && this.revealed !== null) return;
    const address = this.env.BOT;
    const [nonce, gasPrice, fee, states] = await Promise.all([
      this.client.getTransactionCount({ address, blockTag: 'pending' }),
      this.client.getGasPrice(),
      this.read('fee'),
      Promise.all(this.ours.map((p) => this.read('providers', [p]))),
    ]);
    [this.nonce, this.gasPrice, this.fee] = [nonce, gasPrice, fee];
    this.revealed = new Map(this.ours.map((p, i) => [p, states[i][1]]));
  }

  /**
   * Runs twice per drand round, and whenever the chain pushes a request. Reveals our providers' values for new
   * requests at once, and returns the requests whose round is out or about to be, grouped by round.
   */
  async tick(pushed = false) {
    const slow = !pushed && this.ticks++ % SLOW_EVERY_TICKS === 0;
    if (slow && (await this.upkeep())) return [];
    this.state ??= (await this.ctx.storage.get(`state:${this.env.QTUMD}`)) ?? { seen: 0, open: [] };

    const upcoming = roundAt(Date.now() / 1000 + 1);
    const { seen, open } = this.state;
    const ids = [];
    for (let id = seen + 1; id <= this.count + LOOKAHEAD; id++) ids.push(id);
    for (const [id, round] of open) if (slow || round + PARK_AFTER_ROUNDS > upcoming) ids.push(id);
    ids.splice(MAX_READS);

    // One batched call: every RPC round trip costs most of a second.
    const address = this.env.BOT;
    const [block, count, mined, nonce, gasPrice, states, requests] = await Promise.all([
      this.client.getBlock(),
      this.read('requestCount'),
      this.client.getTransactionCount({ address, blockTag: 'latest' }),
      this.client.getTransactionCount({ address, blockTag: 'pending' }),
      this.client.getGasPrice(),
      Promise.all(this.ours.map((p) => this.read('providers', [p]))),
      Promise.all(ids.map((id) => this.read('getRequest', [BigInt(id)]))),
    ]);
    this.noteLag(block);
    this.count = Number(count);
    this.gasPrice = gasPrice;
    // While our own transactions wait for a block, the chain does not show their reveals yet. We are the only
    // sender, so memory is right; after a restart it is empty, so wait, unless they have waited too long.
    const waiting = nonce > mined;
    this.stuckSince = waiting ? (this.stuckSince ?? Date.now()) : null;
    if (waiting && Date.now() - this.stuckSince > STUCK_MS) {
      console.log('transactions unmined for', STUCK_MS, 'ms from nonce', mined.toString());
      [this.nonce, this.revealed, this.stuckSince] = [null, null, null];
    } else if (waiting && (this.nonce === null || this.revealed === null)) return [];
    if (!waiting || this.nonce === null || this.nonce < nonce) this.nonce = nonce;
    const memory = waiting ? this.revealed : null;
    this.revealed = new Map(this.ours.map((p, i) => [p, max(states[i][1], memory?.get(p) ?? 0n)]));

    const read = requests.map((r, i) => ({ ...r, id: ids[i] })).filter((r) => r.id <= this.count);
    const pending = read.filter((r) => r.status === Status.Pending);
    const next = {
      seen: Math.max(seen, ...read.map((r) => r.id)),
      open: [...open.filter(([id]) => !ids.includes(id)), ...pending.map((r) => [r.id, Number(r.round)])],
    };
    if (JSON.stringify(next) !== JSON.stringify(this.state)) [this.state, this.dirty] = [next, true];
    if (slow && this.dirty) {
      await this.ctx.storage.put(`state:${this.env.QTUMD}`, this.state);
      this.dirty = false;
    }
    if (!pending.length) return [];

    // Reveal on sight: a value only counts if it lands well before the round.
    const txs = [];
    for (const p of this.ours) {
      const want = pending.flatMap((r) => r.picks).filter((pick) => pick.provider.toLowerCase() === p).reduce((m, pick) => (pick.seq > m ? pick.seq : m), 0n);
      txs.push(...(await this.reveals(p, want)));
    }

    if (txs.length) await this.sendAll(txs.slice(0, MAX_SENDS));

    // A reveal-only bot runs a provider somewhere else and leaves rounds and fulfils to anyone.
    if (pushed || this.env.REVEAL_ONLY) return [];
    const ready = new Map();
    for (const r of pending.filter((r) => Number(r.round) <= upcoming)) {
      ready.set(r.round, [...(ready.get(r.round) ?? []), [BigInt(r.id), BigInt(r.callbackGas)]]);
    }
    return ready;
  }

  /** Reveal transactions taking provider `p` up to value `want`, counting ones already sent as done. */
  async reveals(p, want) {
    const txs = [];
    for (let seq = this.revealed.get(p) + 1n; seq <= want; seq++) {
      const value = await this.valueOf(p, Number(seq));
      if (!value) break;
      txs.push(['reveal', [p, value]]);
      this.revealed.set(p, seq);
    }
    return txs;
  }

  /** Biggest gap seen between a block's timestamp and now, the number the contract's LAG_MARGIN must stay above. */
  noteLag(block) {
    const ms = Date.now() - Number(block.timestamp) * 1000;
    this.lag.blocks++;
    if (ms > this.lag.maxMs) {
      this.lag.maxMs = ms;
      console.log('new max lag', ms, 'ms at block', block.number.toString());
    }
  }

  /** One batch in nonce order: reveals and the round execute before the fulfils that need them, usually in one block. */
  async sendAll(txs) {
    const raws = txs.map(([functionName, args, gas = GAS[functionName], value = 0n], i) =>
      signTransaction(this.signer, this.key, {
        type: 'legacy', chainId: testnet.id, nonce: this.nonce + i, gasPrice: this.gasPrice, gas, to: this.env.QTUMD, value, data: encodeFunctionData({ abi, functionName, args }),
      }),
    );
    const sent = await this.sendRaw(raws);
    sent.forEach((s, i) => s.status === 'rejected' && console.log(txs[i][0], 'failed:', s.reason));
    if (sent.every((s) => s.status === 'fulfilled')) this.nonce += txs.length;
    else [this.nonce, this.revealed] = [null, null];
    return sent;
  }

  /**
   * Sends signed transactions as one ordered batch, over the open WebSocket if there is one (no new connection to
   * set up), else over http. A transaction the node already has counts as sent; its hash is known locally.
   */
  async sendRaw(raws) {
    const batch = raws.map((raw) => ({ jsonrpc: '2.0', method: 'eth_sendRawTransaction', params: [raw] }));
    let answers = await this.wsCall(batch);
    if (!Array.isArray(answers)) {
      answers = await Promise.all(
        raws.map((raw) => this.client.request({ method: 'eth_sendRawTransaction', params: [raw] }).then((result) => ({ result }), (e) => ({ error: { message: e.details ?? e.message } }))),
      );
    } else answers = batch.map((b) => answers.find((a) => a.id === b.id) ?? { error: { message: 'no answer' } });
    return answers.map((a, i) =>
      !a.error || /already known|known transaction|already in mempool/i.test(a.error.message)
        ? { status: 'fulfilled', value: keccak256(raws[i]) }
        : { status: 'rejected', reason: a.error.message },
    );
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
    // A missing chunk leaves this value out, never the other providers or the fulfils.
    return valueAt(index, list.at, (v, times) => bytesToHex(this.signer.keccakTimes(hexToBytes(v), times))).catch((e) => {
      console.log('value', seq, 'of', provider, 'unavailable:', e.message);
      return null;
    });
  }

  /**
   * About once a minute: opens a fresh window before the current one runs low, and takes back the fees the bot
   * earned by fulfilling. True if it sent something, so this tick does nothing else.
   */
  async upkeep() {
    const [w, fee, owed] = await Promise.all([windowStatus(this.env), this.read('fee'), this.read('owed', [this.env.BOT])]);
    this.fee = fee;
    const scoped = w.allowed_targets?.includes(this.env.QTUMD.toLowerCase());
    const low = !w.live || !scoped || Number(w.remaining_blocks) < 900 || Number(w.remaining_txs) < 300 || BigInt(w.remaining_value) * 10n ** 12n < 20n * fee;
    if (low) {
      // The window tx uses the same account sequence as our EVM transactions, so only open it with none waiting.
      const [mined, pending] = await Promise.all(['latest', 'pending'].map((blockTag) => this.client.getTransactionCount({ address: this.env.BOT, blockTag })));
      if (pending > mined) return false;
      console.log('window opened', await openWindow(this.env, this.signer, { ...WINDOW, targets: [this.env.QTUMD] }));
      this.nonce = null;
      return true;
    }
    if (owed < parseEther('1')) return false;
    const [nonce, gasPrice] = await Promise.all([this.client.getTransactionCount({ address: this.env.BOT, blockTag: 'pending' }), this.client.getGasPrice()]);
    this.nonce = nonce;
    this.gasPrice = gasPrice;
    await this.sendAll([['withdraw', []]]);
    return true;
  }

  /**
   * No-wallet demo: the bot requests on a visitor's behalf, within a per-visitor and a daily limit. Returns the tx
   * hash; the site reads the receipt itself.
   */
  async roll(visitor, tag) {
    const now = Date.now();
    if (now - (this.cooldown.get(visitor) ?? 0) < ROLL_COOLDOWN_MS) return { status: 429, error: 'one free roll per minute; try again shortly' };
    const day = `day:${new Date(now).toISOString().slice(0, 10)}`;
    const used = (await this.ctx.storage.get(day)) ?? 0;
    if (used >= Number(this.env.DAILY_ROLLS)) return { status: 429, error: 'free rolls are used up for today; connect a wallet' };
    this.cooldown.set(visitor, now);
    await this.ctx.storage.put(day, used + 1);

    // The reveals are not sent with the request: until the request is in a block, anyone who read a reveal from
    // the mempool could place their own request first and be tied to a value they already know. The pushed
    // request brings them about a block later.
    return this.exclusive(async () => {
      await this.ensureNonce();
      const [request] = await this.sendAll([['request', [0, tag], GAS.request, this.fee]]);
      if (request.status === 'rejected') return { status: 502, error: request.reason };
      await this.wake();
      return { hash: request.value };
    });
  }
}

const max = (a, b) => (a > b ? a : b);

/** drand's stamp for a round due about now. Relays have it 0.27 to 0.85 s after its time, so polling starts then. */
async function waitForRound(round, budget) {
  const due = roundTime(round) * 1000 + 250;
  if (Date.now() < due) await sleep(due - Date.now());
  while (budget.polls-- > 0) {
    const signature = await fetchRound(round);
    if (signature) return signature;
    await sleep(100);
  }
  return null;
}

const bot = (env) => env.BOT_DO.get(env.BOT_DO.idFromName('bot'));

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } });

let lastStatus;

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' } });
    // The Durable Object's requests share a daily quota with the bot's own ticks, so floods stop here where possible.
    // This limit is approximate (per location, synced in the background); the object still enforces the exact one.
    if (pathname === '/roll' && request.method === 'POST' && !env.REVEAL_ONLY) {
      const visitor = request.headers.get('CF-Connecting-IP') ?? 'local';
      if (!(await env.ROLLS.limit({ key: visitor })).success) return json({ error: 'one free roll per minute; try again shortly' }, 429);
      const body = await request.json().catch(() => ({}));
      const tag = /^0x[0-9a-fA-F]{64}$/.test(body.tag ?? '') ? body.tag : ZERO;
      const { status = 200, ...out } = await bot(env).roll(visitor, tag).catch((e) => ({ status: 502, error: e.shortMessage ?? e.message }));
      return json(out, status);
    }
    if (pathname === '/status') {
      if (!lastStatus || Date.now() - lastStatus.at > 5000) lastStatus = { at: Date.now(), body: bot(env).status() };
      return json(await lastStatus.body);
    }
    return json({ error: 'not found' }, 404);
  },
  // A safety net: the bot keeps its own schedule, this only restarts it if it ever stopped.
  async scheduled(_event, env) {
    await bot(env).start();
  },
};
