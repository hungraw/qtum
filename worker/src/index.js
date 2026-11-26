import { createPublicClient, createWalletClient, http, parseEventLogs } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { abi, testnet, fetchRound, roundAt, Status } from '../../js/src/index.js';
import { valueAt, kvCheckpoints, metaKey } from './chain.js';

const GAS = { deliverRound: 260_000n, reveal: 90_000n, fulfil: 160_000n, request: 200_000n };
const SCAN_LIMIT = 25;
// KV expiry is at least 60 s, so that is the per-visitor cooldown.
const ROLL_COOLDOWN_SECONDS = 60;

function clients(env) {
  const transport = http(env.RPC_URL, { fetchOptions: { headers: { 'User-Agent': 'qtumd-bot' } } });
  const account = privateKeyToAccount(env.BOT_PRIVATE_KEY);
  return {
    account,
    publicClient: createPublicClient({ chain: testnet, transport }),
    walletClient: createWalletClient({ chain: testnet, transport, account }),
  };
}

/** Sends a contract call only if a simulation says it will succeed, so overlapping runs waste no gas. Null on any failure. */
async function send(c, env, functionName, args, extra = {}) {
  try {
    await c.publicClient.simulateContract({ address: env.QTUMD, abi, functionName, args, account: c.account, ...extra });
    const hash = await c.walletClient.writeContract({ address: env.QTUMD, abi, functionName, args, gas: GAS[functionName], ...extra });
    const receipt = await c.publicClient.waitForTransactionReceipt({ hash });
    return receipt.status === 'success' ? receipt : null;
  } catch (e) {
    console.log(functionName, 'failed:', e.shortMessage ?? e.message);
    return null;
  }
}

const read = (c, env, functionName, args = []) => c.publicClient.readContract({ address: env.QTUMD, abi, functionName, args });

async function revealUpTo(c, env, provider, seq) {
  const meta = await env.CHAINS.get(metaKey(provider), 'json');
  if (!meta) return false;
  const checkpointAt = kvCheckpoints(env.CHAINS, provider);
  for (let revealed = Number((await read(c, env, 'providers', [provider]))[1]); revealed < seq; revealed++) {
    const index = revealed + 1 - meta.firstSeq + 1;
    if (index < 1 || index > meta.length) return false;
    if (!(await send(c, env, 'reveal', [provider, await valueAt(index, checkpointAt)]))) return false;
  }
  return true;
}

/** Delivers drand rounds, reveals for our providers and fulfils every request that is ready. */
export async function work(env) {
  const c = clients(env);
  const ours = new Set(env.PROVIDERS.split(',').map((a) => a.trim().toLowerCase()));
  const count = Number(await read(c, env, 'requestCount'));
  let next = Number((await env.STATE.get('next')) ?? 1);
  const now = Math.floor(Date.now() / 1000);
  const done = [];

  for (let id = next; id <= count && id < next + SCAN_LIMIT; id++) {
    const r = await read(c, env, 'getRequest', [BigInt(id)]);
    if (r.status !== Status.Pending) {
      if (id === next) next++;
      continue;
    }
    if (Number(r.round) > roundAt(now)) continue;

    if ((await read(c, env, 'drandRandomness', [r.round])) === `0x${'00'.repeat(32)}`) {
      const signature = await fetchRound(r.round);
      if (!signature) continue;
      await send(c, env, 'deliverRound', [r.round, signature]);
    }
    let ready = true;
    for (const pick of r.picks) {
      const revealed = (await read(c, env, 'providers', [pick.provider]))[1];
      if (revealed >= pick.seq) continue;
      if (!ours.has(pick.provider.toLowerCase()) || !(await revealUpTo(c, env, pick.provider, Number(pick.seq)))) ready = false;
    }
    if (ready && (await send(c, env, 'fulfil', [BigInt(id)], { gas: GAS.fulfil + BigInt(r.callbackGas) }))) done.push(id);
  }
  await env.STATE.put('next', String(next));
  return done;
}

/** No-wallet demo: the bot requests on a visitor's behalf, within a per-visitor and a daily limit. */
async function roll(request, env, ctx) {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'local';
  if (await env.STATE.get(`ip:${ip}`)) return json({ error: 'one free roll per minute; try again shortly' }, 429);
  const day = new Date().toISOString().slice(0, 10);
  const used = Number((await env.STATE.get(`day:${day}`)) ?? 0);
  if (used >= Number(env.DAILY_ROLLS)) return json({ error: 'free rolls are used up for today; connect a wallet' }, 429);
  await env.STATE.put(`ip:${ip}`, '1', { expirationTtl: ROLL_COOLDOWN_SECONDS });
  await env.STATE.put(`day:${day}`, String(used + 1), { expirationTtl: 2 * 86400 });

  const body = await request.json().catch(() => ({}));
  const tag = /^0x[0-9a-fA-F]{64}$/.test(body.tag ?? '') ? body.tag : `0x${'00'.repeat(32)}`;
  const c = clients(env);
  const providers = env.PROVIDERS.split(',').map((a) => a.trim()).sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1));
  const fee = await read(c, env, 'fee');
  const receipt = await send(c, env, 'request', [providers, 0, tag], { value: fee });
  if (!receipt) return json({ error: 'request failed' }, 502);
  const [event] = parseEventLogs({ abi, logs: receipt.logs, eventName: 'Requested' });
  // The target round is about 9 s away; deliver once it is out.
  ctx.waitUntil(new Promise((r) => setTimeout(r, 12_000)).then(() => work(env)));
  return json({ id: event.args.id.toString(), round: event.args.round.toString(), hash: receipt.transactionHash });
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
  });

export default {
  async fetch(request, env, ctx) {
    const { pathname } = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' } });
    if (pathname === '/wake' && request.method === 'POST') {
      ctx.waitUntil(work(env));
      return json({ ok: true });
    }
    if (pathname === '/roll' && request.method === 'POST') return roll(request, env, ctx);
    return json({ error: 'not found' }, 404);
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(work(env));
  },
};
