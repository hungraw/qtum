import { sha256, parseEventLogs } from 'viem';
import { BOT, publicClient, qtumd, abi, Status, roundTime, readInputs, computeResult, DRAND, short, listTag, cleanNames } from './chain.js';

const $ = (id) => document.getElementById(id);
const read = (functionName, args) => publicClient.readContract({ address: qtumd, abi, functionName, args });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
$('contract').textContent = qtumd;

// Hero background: real formulas from ML-DSA, drand and hash lists, at a few blur depths.
const MATHS = [
  't = A·s₁ + s₂', 'q = 8380417', 'ζ = 1753', 'Rq = Zq[X]/(X²⁵⁶ + 1)', '‖z‖∞ < γ₁ − β', 'c ∈ B₆₀',
  'e(σ, g₂) = e(H(m), pk)', 'H(vₖ₊₁) = vₖ', 'sha256(σ)', 'keccak256', 'r mod q', 'y² = x³ + 3', 'w₁ = HighBits(Az − ct₁·2ᵈ)',
];
const maths = document.querySelector('.maths');
for (let i = 0; i < 26; i++) {
  const s = document.createElement('span');
  const depth = i % 3;
  s.textContent = MATHS[i % MATHS.length];
  s.style.left = `${Math.random() * 90}%`;
  s.style.top = `${Math.random() * 92}%`;
  s.style.fontSize = `${[44, 26, 16][depth] + Math.random() * 10}px`;
  s.style.filter = `blur(${[6, 2.5, 0.6][depth]}px)`;
  s.style.opacity = [0.16, 0.2, 0.26][depth];
  maths.append(s);
}

// Logo: the u scrambles, lands on a character of the newest round, then settles back.
const GLYPHS = '∑∫λζ⊕≡∂√πΩ#%&@0123456789abcdef';
async function flash(ch) {
  if (calm || document.hidden) return;
  const u = $('u');
  for (let t = 0; t < 16; t++) {
    u.textContent = GLYPHS[Math.floor(Math.random() * GLYPHS.length)];
    await sleep(50);
  }
  u.textContent = ch;
  await sleep(1000);
  u.textContent = 'u';
}

// Live rounds, newest first. drand's "latest" can skip a round, so gaps are filled.
let lastRound = 0;
let polling = false;
function addTile(round, signature) {
  const randomness = sha256(`0x${signature}`);
  const tile = document.createElement('div');
  tile.className = 'round';
  tile.innerHTML = `<p class="label">Round</p><div class="n"></div><code></code>`;
  tile.querySelector('.n').textContent = round.toLocaleString('en');
  tile.querySelector('code').textContent = short(randomness);
  const row = $('rounds');
  row.prepend(tile);
  while (row.children.length > 12) row.lastChild.remove();
  return randomness;
}
async function pollRounds() {
  if (polling) return;
  polling = true;
  try {
    const latest = await (await fetch(`${DRAND.url}/rounds/latest`)).json();
    if (latest.round <= lastRound) return;
    for (let n = Math.max(lastRound + 1, latest.round - 3); lastRound && n < latest.round; n++) {
      addTile(n, (await (await fetch(`${DRAND.url}/rounds/${n}`)).json()).signature);
    }
    lastRound = latest.round;
    flash(addTile(latest.round, latest.signature)[2]);
  } catch {
  } finally {
    polling = false;
  }
}
pollRounds();
setInterval(pollRounds, 1000);

// One request through the bot, with the steps shown as it goes. The number is worked out here from public data as
// soon as the round is out (`shown`), then checked against what the contract writes.
const STEPS = ['Requested', 'Round out', 'Number worked out', 'On chain'];

async function run(tag, strip, status, shown) {
  strip.hidden = false;
  strip.innerHTML = STEPS.map((s) => `<li>${s}</li>`).join('');
  const show = (n) => [...strip.children].forEach((li, i) => (li.className = i < n ? 'done' : i === n ? 'now' : ''));
  status.className = 'status small';
  status.textContent = 'Sending the request…';
  show(0);

  // A plain-text body makes this a simple request, so the browser sends no preflight first.
  const res = await fetch(`${BOT}/roll`, { method: 'POST', body: JSON.stringify({ tag }) });
  const body = await res.json().catch(() => ({ error: 'the bot did not answer' }));
  if (!res.ok) throw new Error(body.error);
  const receipt = await publicClient.waitForTransactionReceipt({ hash: body.hash, pollingInterval: 200 });
  const [event] = parseEventLogs({ abi, logs: receipt.logs, eventName: 'Requested' });
  if (!event) throw new Error('the request failed');
  const { id, round } = event.args;
  const link = `check.html?id=${id}&tx=${body.hash}&q=${qtumd}`;

  // The chain part is read while waiting, so only drand is left once the round is out.
  let inputs = null;
  let own = null;
  for (const started = Date.now(); Date.now() - started < 180_000; await sleep(own ? 200 : 150)) {
    // A failed read is tried again on the next pass; one slow node should not fail a roll that is fine.
    try {
      const wait = Math.ceil(roundTime(round) - Date.now() / 1000);
      if (wait > 0) {
        show(1);
        status.textContent = `Waiting for drand round ${round.toLocaleString('en')}, out in ${wait} s.`;
        inputs ??= await readInputs({ publicClient, qtumd, id });
        continue;
      }
      if (!own) {
        own = await computeResult({ publicClient, qtumd, id, inputs: inputs ?? undefined });
        if (own) {
          shown(own.result);
          show(3);
          status.textContent = 'Worked out from drand and the providers. Waiting for the contract to write it.';
        }
        continue;
      }
      const [state, result] = await read('resultOf', [id]);
      if (state === Status.Fulfilled) {
        show(4);
        if (result !== own.result) shown(result);
        status.innerHTML = result === own.result ? `Request ${id}, confirmed on chain. <a href="${link}">Check it yourself</a>` : `Request ${id}: the contract wrote a different number. <a href="${link}">See why</a>`;
        return { id, hash: body.hash, result, link };
      }
    } catch (e) {
      console.log('retrying after', e.shortMessage ?? e.message);
    }
  }
  status.innerHTML = `Still waiting. The bot tries again every round. <a href="${link}">Follow request ${id}</a>`;
  return null;
}

function fail(status, e) {
  status.className = 'status small bad';
  status.textContent = `Failed: ${e.message}`;
}

$('roll').onclick = async () => {
  const button = $('roll');
  button.disabled = true;
  $('number').textContent = '…';
  try {
    const out = await run(undefined, $('strip'), $('roll-status'), (result) => ($('number').textContent = String((BigInt(result) % 100n) + 1n)));
    if (!out && $('number').textContent === '…') $('number').textContent = '–';
  } catch (e) {
    $('number').textContent = '–';
    fail($('roll-status'), e);
  }
  button.disabled = false;
};

const names = $('names');
names.oninput = () => {
  const n = cleanNames(names.value).length;
  $('pick-count').textContent = `${n} name${n === 1 ? '' : 's'}`;
};

$('pick').onclick = async () => {
  const list = cleanNames(names.value);
  if (list.length < 2) return fail($('pick-status'), new Error('add at least two names'));
  const button = $('pick');
  button.disabled = true;
  $('pick-result').hidden = true;
  try {
    const out = await run(listTag(list), $('pick-strip'), $('pick-status'), (result) => {
      $('winner').textContent = list[Number(BigInt(result) % BigInt(list.length))];
      $('pick-result').hidden = false;
    });
    if (out) $('pick-link').href = `${out.link}#${encodeURIComponent(list.join('\n'))}`;
  } catch (e) {
    fail($('pick-status'), e);
  }
  button.disabled = false;
};
