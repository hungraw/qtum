import { DurableObject } from 'cloudflare:workers';
import { bytesToHex, createPublicClient, encodeFunctionData, hexToBytes, http, keccak256, parseAbi, parseEther, toEventSelector } from 'viem';
import { abi, testnet, fetchRound, roundAt, roundTime, Status } from '../../js/src/index.js';
import { valuesAt, kvCheckpoints, metaKey } from './chain.js';
import { loadSigner, signTransaction } from './signer.js';
import { openWindow, windowStatus } from './window.js';
import { nextTick } from './timing.js';
import signerWasm from './signer.wasm';

// Worst cases measured: fulfil with four providers and a 500,000 gas callback 617,483; deliverRound 216,958.
const GAS = { deliverRound: 300_000n, fulfil: 200_000n, request: 200_000n, withdraw: 60_000n, flip: 250_000n, mint: 300_000n };
// The example apps the demo can call for a visitor, and the callback gas both use.
const APPS = { flip: 'COINFLIP', mint: 'NFT' };
const APP_ABI = parseAbi(['function flip() payable returns (uint256)', 'function mint() payable returns (uint256)']);
const APP_CALLBACK_GAS = 60_000;
// Requests read per tick. Each one costs CPU to decode, and the free plan allows 10 ms.
const MAX_READS = 25;
// New requests looked for past the last known count; a bigger burst is picked up a tick later.
const LOOKAHEAD = 5;
// Each signature costs about 0.25 ms of CPU.
const MAX_SENDS = 10;
// Values per reveal transaction: about 50,000 gas each. Computing them costs about 2 ms of CPU per 500.
const MAX_REVEAL = 200;
// A round and fulfil sent this recently are not sent again; the next tick may not see their block yet.
const RESEND_MS = 6_000;
// Short enough that people sharing one network, such as a room at a demo, can each roll.
const ROLL_COOLDOWN_MS = 15_000;
// Two ticks per round, so this is about once a minute. Storage is written at most this often:
// the free plan allows 100,000 rows written a day and each alarm already costs one.
const SLOW_EVERY_TICKS = 40;
// A request still open this many rounds after its round is stuck for some other reason: check it only on slow ticks.
const PARK_AFTER_ROUNDS = 20;
const WINDOW = { blocks: 17_280, maxTxs: 1000, maxValue: '10000000' };
// The window counts each transaction's gas limit at full price, so it is renewed while it still covers a full
// reveal batch (about 1.1 QOR) and a round of fulfils.
const WINDOW_LOW = parseEther('3');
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
export class BotObject extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.signer = loadSigner(signerWasm);
    this.key = hexToBytes(env.BOT_PRIVATE_KEY);
    const transport = http(env.RPC_URL, { batch: true, fetchOptions: { headers: { 'User-Agent': 'qtumd-bot' } } });
    this.client = createPublicClient({ chain: testnet, transport });
    this.ours = env.PROVIDERS.split(',').map((a) => a.trim().toLowerCase());
    this.lists = new Map();
    this.sentAt = new Map();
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

  async start(version) {
    // Called each minute with the Worker's version: an object still on older code restarts into the new one.
    if (version && version !== this.env.VERSION?.id) this.ctx.abort('new version');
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
      const now = Date.now();
      for (const [id, at] of this.sentAt) if (now - at > RESEND_MS) this.sentAt.delete(id);
      for (const [round, all] of ready) {
        const ids = all.filter(([id]) => !this.sentAt.has(id)).slice(0, MAX_SENDS - 1);
        if (!ids.length) continue;
        const signature = await waitForRound(round, budget);
        if (!signature) continue;
        // A no-op if someone already delivered it.
        const txs = [['deliverRound', [round, signature]], ...ids.map(([id, gas]) => ['fulfil', [id], GAS.fulfil + gas])];
        await this.exclusive(async () => {
          await this.ensureNonce();
          const sent = await this.sendAll(txs);
          ids.forEach(([id], i) => sent[i + 1].status === 'fulfilled' && this.sentAt.set(id, Date.now()));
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

    // One batched call, so one round trip.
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
    // Transactions sent over the WebSocket may not have reached the http node yet, so ours count too.
    const waiting = nonce > mined || (this.nonce !== null && this.nonce > mined);
    this.stuckSince = waiting ? (this.stuckSince ?? Date.now()) : null;
    if (waiting && Date.now() - this.stuckSince > STUCK_MS) {
      console.log('transactions unmined for', STUCK_MS, 'ms from nonce', mined.toString());
      [this.nonce, this.revealed, this.stuckSince] = [null, null, null];
    } else if (waiting && (this.nonce === null || this.revealed === null)) return [];
    if (this.nonce === null || this.nonce < nonce) this.nonce = nonce;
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
    // Reveal on sight: a value only counts if it lands well before the round. Every value up to `bound` is tied
    // to a request already in a block, so a flood of requests is caught up in one go, however many were read.
    const txs = [];
    for (const [i, p] of this.ours.entries()) txs.push(...(await this.reveals(p, states[i][2])));
    if (txs.length) await this.sendAll(txs);
    if (!pending.length) return [];

    // A reveal-only bot runs a provider somewhere else and leaves rounds and fulfils to anyone.
    if (pushed || this.env.REVEAL_ONLY) return [];
    const ready = new Map();
    for (const r of pending.filter((r) => Number(r.round) <= upcoming)) {
      ready.set(r.round, [...(ready.get(r.round) ?? []), [BigInt(r.id), BigInt(r.callbackGas)]]);
    }
    return ready;
  }

  /** One transaction revealing provider `p`'s values up to `want`, counting ones already sent as done. */
  async reveals(p, want) {
    const from = this.revealed.get(p) + 1n;
    if (want < from) return [];
    const to = want - from < MAX_REVEAL ? want : from + BigInt(MAX_REVEAL) - 1n;
    const values = await this.valuesOf(p, Number(from), Number(to));
    if (!values?.length) return [];
    this.revealed.set(p, from + BigInt(values.length) - 1n);
    // About 48,000 gas per value, measured.
    return [['reveal', [p, from, values], 40_000n + 50_000n * BigInt(values.length)]];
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
    const raws = txs.map(([functionName, args, gas = GAS[functionName], value = 0n, to = this.env.QTUMD], i) =>
      signTransaction(this.signer, this.key, {
        type: 'legacy', chainId: testnet.id, nonce: this.nonce + i, gasPrice: this.gasPrice, gas, to, value,
        data: encodeFunctionData({ abi: to === this.env.QTUMD ? abi : APP_ABI, functionName, args }),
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

  /** Values `from` to `to` of one of our providers' lists, in order, stopping at its end; null if unavailable. */
  async valuesOf(provider, from, to) {
    try {
      if (!this.lists.has(provider)) {
        const meta = await this.env.CHAINS.get(metaKey(provider), 'json');
        if (!meta) throw new Error('no list stored');
        this.lists.set(provider, { meta, at: kvCheckpoints(this.env.CHAINS, provider) });
      }
      const { meta, at } = this.lists.get(provider);
      const first = from - meta.firstSeq + 1;
      const last = Math.min(to - meta.firstSeq + 1, meta.length);
      if (first < 1 || first > last) return null;
      return await valuesAt(first, last, at, (v, times) => bytesToHex(this.signer.keccakTimes(hexToBytes(v), times)));
    } catch (e) {
      // A missing chunk leaves these values out, never the other providers or the fulfils.
      console.log('values', from, 'to', to, 'of', provider, 'unavailable:', e.message);
      return null;
    }
  }

  /**
   * About once a minute: opens a fresh window before the current one runs low, and takes back the fees the bot
   * earned by fulfilling. True if it sent something, so this tick does nothing else.
   */
  async upkeep() {
    const [w, fee, owed] = await Promise.all([windowStatus(this.env), this.read('fee'), this.read('owed', [this.env.BOT])]);
    this.fee = fee;
    const targets = [this.env.QTUMD, this.env.COINFLIP, this.env.NFT].filter(Boolean);
    const scoped = targets.every((t) => w.allowed_targets?.includes(t.toLowerCase()));
    const low = !w.live || !scoped || Number(w.remaining_blocks) < 900 || Number(w.remaining_txs) < 300 || BigInt(w.remaining_value) * 10n ** 12n < WINDOW_LOW;
    if (low) {
      // The window tx uses the same account sequence as our EVM transactions, so only open it with none waiting.
      const [mined, pending] = await Promise.all(['latest', 'pending'].map((blockTag) => this.client.getTransactionCount({ address: this.env.BOT, blockTag })));
      if (pending > mined) return false;
      console.log('window opened', await openWindow(this.env, this.signer, { ...WINDOW, targets }));
      this.nonce = null;
      return true;
    }
    if (owed < parseEther('1')) return false;
    const [nonce, gasPrice] = await Promise.all([this.client.getTransactionCount({ address: this.env.BOT, blockTag: 'pending' }), this.client.getGasPrice()]);
    // Never below our own count: txs sent over the WebSocket may not have reached the http node yet.
    if (this.nonce === null || this.nonce < nonce) this.nonce = nonce;
    this.gasPrice = gasPrice;
    await this.sendAll([['withdraw', []]]);
    return true;
  }

  /**
   * No-wallet demo: the bot requests on a visitor's behalf, within a per-visitor and a daily limit. Returns the tx
   * hash; the site reads the receipt itself.
   */
  async roll(visitor, tag, app) {
    const now = Date.now();
    if (now - (this.cooldown.get(visitor) ?? 0) < ROLL_COOLDOWN_MS) return { status: 429, error: 'one free roll every 15 s; try again shortly' };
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
      const tx = app ? [app, [], GAS[app], await this.read('quote', [APP_CALLBACK_GAS]), this.env[APPS[app]]] : ['request', [0, tag], GAS.request, this.fee];
      const [request] = await this.sendAll([tx]);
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

// Explorers list a transaction by its Cosmos hash, which the EVM side never shows, and the node's CometBFT RPC sends
// no CORS header. So the checker asks here: the block's results name both hashes for every EVM transaction.
async function cosmosHash(env, evm, height) {
  const res = await fetch(`${env.COMET_URL}/block_results?height=${height}`, { headers: { 'user-agent': 'qtumd-bot' } });
  const txs = (await res.json()).result?.txs_results ?? [];
  for (const tx of txs)
    for (const e of tx.events) {
      const get = (key) => e.attributes.find((a) => a.key === key)?.value;
      if (e.type === 'ethereum_tx' && get('ethereumTxHash')?.toLowerCase() === evm && get('txHash')) return get('txHash').toUpperCase();
    }
  return null;
}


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
      if (!(await env.ROLLS.limit({ key: visitor })).success) return json({ error: 'too many free rolls from here; try again in a minute' }, 429);
      const body = await request.json().catch(() => ({}));
      const tag = /^0x[0-9a-fA-F]{64}$/.test(body.tag ?? '') ? body.tag : ZERO;
      const app = Object.hasOwn(APPS, body.app) ? body.app : null;
      const { status = 200, ...out } = await bot(env).roll(visitor, tag, app).catch((e) => ({ status: 502, error: e.shortMessage ?? e.message }));
      return json(out, status);
    }
    if (pathname === '/tx') {
      const q = new URL(request.url).searchParams;
      const evm = q.get('evm')?.toLowerCase() ?? '';
      const block = q.get('block') ?? '';
      if (!/^0x[0-9a-f]{64}$/.test(evm) || !/^\d{1,12}$/.test(block)) return json({ error: 'bad query' }, 400);
      const hash = await cosmosHash(env, evm, block).catch(() => null);
      if (!hash) return json({ error: 'not found' }, 404);
      // A mined transaction never changes, so browsers and Cloudflare may keep the answer.
      const out = json({ hash });
      out.headers.set('cache-control', 'public, max-age=86400');
      return out;
    }
    if (pathname === '/status') {
      if (!lastStatus || Date.now() - lastStatus.at > 5000) lastStatus = { at: Date.now(), body: bot(env).status() };
      return json(await lastStatus.body);
    }
    return json({ error: 'not found' }, 404);
  },
  // A safety net: the bot keeps its own schedule, this only restarts it if it ever stopped.
  async scheduled(_event, env) {
    await bot(env).start(env.VERSION?.id);
  },
};
