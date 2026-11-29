import { sha256, parseEventLogs, createWalletClient, custom } from 'viem';
import { BOT, publicClient, qtumd, abi, Status, roundTime, roundAt, readInputs, computeResult, DRAND, short, listTag, cleanNames, testnet, COINFLIP, NFT, APP_CALLBACK_GAS, appAbi, heads, tierOf, TIERS, digits } from './chain.js';

const $ = (id) => document.getElementById(id);
const read = (functionName, args) => publicClient.readContract({ address: qtumd, abi, functionName, args });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
$('contract').textContent = qtumd;

const sha = async (sig) => sha256(`0x${sig}`).slice(2);
const getRound = async (n) => (await fetch(`${DRAND.url}/rounds/${n}`)).json();

// Top bar turns solid a little past half the first screen.
const hero = $('hero');
const solid = () => $('nav').classList.toggle('solid', scrollY > innerHeight * 0.55);
addEventListener('scroll', solid, { passive: true });
solid();

// Menu links centre their section in the space under the top bar; a section taller than that starts just under it.
document.querySelectorAll('a[href^="#"]').forEach((a) => {
  a.onclick = (e) => {
    const el = document.querySelector(a.getAttribute('href'));
    if (!el) return;
    e.preventDefault();
    const bar = $('nav').offsetHeight;
    const box = el.getBoundingClientRect();
    const room = innerHeight - bar;
    // Centre the content, but never so far that the section above (like the rounds belt) comes into view.
    const pad = parseFloat(getComputedStyle(el).paddingTop);
    const h = box.height - pad;
    const top = scrollY + box.top + pad - bar - Math.min(pad, Math.max(24, (room - h) / 2));
    scrollTo({ top, behavior: calm ? 'auto' : 'smooth' });
    history.replaceState(null, '', a.getAttribute('href'));
  };
});
// Arriving from another page with a section in the link lands the same way.
if (location.hash) addEventListener('load', () => document.querySelector(`.links a[href="${location.hash}"]`)?.click());

// Hero background: real formulas from the contract, ML-DSA-87, drand's BLS check and the hash lists.
const F = [
  'result = keccak256(abi.encode(randomness, values, id))', 'randomness = sha256(σ)', 'e(σ, g₂) = e(H(round), pk)',
  'keccak256(vₖ₊₁) = vₖ', 't = A·s₁ + s₂ mod q', 'q = 8380417', '‖z‖∞ < γ₁ − β', 'y² = x³ + 3', 'roll = result mod 100 + 1',
  'winner = names[result mod n]', 'deadline = time(round) − 3 s', 'round = ⌊(now − genesis) / 3⌋ + 1', 'w₁ = HighBits(A·z − c·t₁·2ᵈ)',
  'c̃ = H(μ ‖ w₁)', 'pqcVerify(pk, msg, sig) → 0x0A01', 'Rq = Zq[X] / (X²⁵⁶ + 1)',
];
$('maths').innerHTML = Array.from({ length: 40 }, (_, r) => `<div>${Array.from({ length: 14 }, (_, i) => F[(r * 5 + i * 3) % F.length]).join('\u2003\u2003\u2003')}</div>`).join('');

// Belt: the 12 rounds before page load, fetched in full, then looped forever as two copies of one track.
(async () => {
  const latest = await getRound('latest');
  const rounds = Array.from({ length: 12 }, (_, i) => latest.round - 11 + i);
  const sigs = await Promise.all(rounds.map(async (r) => (r === latest.round ? latest : await getRound(r)).signature));
  const html = rounds.map((r, i) => `<div class="chip"><b>Round ${r.toLocaleString('en')}</b>${short(sha256(`0x${sigs[i]}`))}</div>`).join('');
  $('track').innerHTML = html + html;
  $('track').classList.add('ready');
})().catch(() => {});

// How it works shows the latest drand round that is already out, never one still to come.
const showRound = (n) => ($('mix-round').textContent = `round ${n.toLocaleString('en')}`);
showRound(roundAt(Date.now() / 1000) - 1);
async function pollRound() {
  try {
    showRound((await getRound('latest')).round);
  } catch {}
}
pollRound();
setInterval(pollRound, 3000);

// Letters and digits that fit the u's slot in the display face, measured once the font is in, so none spill into the m.
let pool = [...'abcdeghknopqrsvxyz023456789'];
document.fonts.ready.then(() => {
  const c = document.createElement('canvas').getContext('2d');
  c.font = '800 100px "Bricolage Grotesque"';
  const fits = [...'abcdeghknopqrsvxyz0123456789'].filter((ch) => {
    const w = c.measureText(ch).width;
    return w <= 62 && w >= 40;
  });
  if (fits.length > 10) pool = fits.filter((ch) => ch !== 'u');
});
const pickChar = (not) => {
  let ch;
  do ch = pool[Math.floor(Math.random() * pool.length)];
  while (ch === not);
  return ch;
};

// Logo: the u rolls three times, black while rolling and orange once it lands, never landing on the same character twice.
const u = $('u');
async function scramble(end) {
  u.classList.remove('landed');
  for (let i = 0; i < 12; i++) {
    u.textContent = pickChar(u.textContent);
    await sleep(40 + i * 6);
  }
  u.textContent = end;
}
async function logo() {
  let last = 'u';
  for (;;) {
    await sleep(1800);
    if (document.hidden) continue;
    for (let k = 0; k < 3; k++) {
      last = pickChar(last);
      await scramble(last);
      u.classList.add('landed');
      await sleep(1800);
    }
    await scramble('u');
  }
}
if (!calm) logo();

// How it works: the result token rolls now and then, so the sum reads as live.
async function mixNum() {
  const el = $('mix-num');
  for (;;) {
    await sleep(3000);
    if (document.hidden) continue;
    for (let i = 0; i < 10; i++) {
      el.textContent = String(1 + Math.floor(Math.random() * 100));
      await sleep(45 + i * 8);
    }
  }
}
if (!calm) mixNum();

const buzz = (el) => {
  el.classList.remove('buzz');
  void el.offsetWidth;
  el.classList.add('buzz');
};

// One request through the bot, with the steps shown as it goes. The number is worked out here from public data as
// soon as the round is out (`shown`), then checked against what the contract writes.
const STEPS = ['Requested', 'Round out', 'On chain'];

// With QoreX connected the visitor sends the request and pays the fee; otherwise our bot sends it for free.
// QoreX opens the post-quantum window QoreChain needs for each EVM transaction itself.
let wallet = null;
let freeAt = 0;
// `app` is 'flip' or 'mint' for the example contracts, which make the request themselves.
async function send(tag, app) {
  if (wallet && app) {
    const fee = await read('quote', [APP_CALLBACK_GAS]);
    return wallet.writeContract({ address: app === 'flip' ? COINFLIP : NFT, abi: appAbi, functionName: app, value: fee });
  }
  if (wallet) {
    const fee = await read('quote', [0]);
    return wallet.writeContract({ address: qtumd, abi, functionName: 'request', args: [0, tag ?? `0x${'00'.repeat(32)}`], value: fee });
  }
  // A plain-text body makes this a simple request, so the browser sends no preflight first.
  const wait = Math.ceil((freeAt - Date.now()) / 1000);
  if (wait > 0) throw new Error(`one free roll every 15 s; try again in ${wait} s, or connect QoreX`);
  const res = await fetch(`${BOT}/roll`, { method: 'POST', body: JSON.stringify({ tag, app }) });
  if (res.ok) freeAt = Date.now() + 15_000;
  const body = await res.json().catch(() => ({ error: 'the bot did not answer' }));
  if (!res.ok) throw new Error(body.error);
  return body.hash;
}

let qorex = null;
addEventListener('eip6963:announceProvider', (e) => {
  if (e.detail?.info?.rdns === 'network.qore.qorex' && !qorex) watch((qorex = e.detail.provider));
});
dispatchEvent(new Event('eip6963:requestProvider'));

// No QoreX: the button opens its store page. With QoreX on testnet it connects; once in, rolls come from the wallet
// and the line offers a log out instead.
const STORE = 'https://chromewebstore.google.com/detail/qorex/cflpnggbnnifibblifgbeobogdpfjpcg';
let asked = null;
function signIn(account) {
  asked = null;
  wallet = createWalletClient({ account, chain: testnet, transport: custom(qorex) });
  $('account').textContent = short(account);
  $('guest').hidden = true;
  $('wrongnet').hidden = true;
  $('signed').hidden = false;
}
function signOut() {
  wallet = null;
  $('connect').textContent = 'Connect QoreX';
  $('guest').hidden = false;
  $('wrongnet').hidden = true;
  $('signed').hidden = true;
}
$('connect').onclick = async () => {
  const button = $('connect');
  if (!qorex) return open(STORE, '_blank', 'noopener');
  try {
    const [account] = await qorex.request({ method: 'eth_requestAccounts' });
    if (Number(await qorex.request({ method: 'eth_chainId' })) !== testnet.id) {
      // A site cannot switch QoreX's network; the visitor does it in the wallet, and coming back finishes the connect.
      asked = account;
      $('guest').hidden = true;
      $('wrongnet').hidden = false;
      return;
    }
    signIn(account);
  } catch (e) {
    button.textContent = e.code === 4001 ? 'Connect QoreX' : 'Try QoreX again';
  }
};
$('logout').onclick = () => {
  signOut();
  qorex?.request({ method: 'wallet_revokePermissions', params: [{ eth_accounts: {} }] }).catch(() => {});
};
// Changes made inside QoreX: another network signs out, another account switches to it. QoreX may not announce a
// network change, so coming back to the tab checks again.
addEventListener('focus', async () => {
  if (asked && Number(await qorex.request({ method: 'eth_chainId' }).catch(() => 0)) === testnet.id) signIn(asked);
});
function watch(provider) {
  provider.on?.('chainChanged', (id) => {
    if (Number(id) !== testnet.id) return wallet && signOut();
    if (asked) signIn(asked);
  });
  provider.on?.('accountsChanged', ([account]) => wallet && (account ? signIn(account) : signOut()));
}

async function run(tag, strip, status, shown, started, names = '', app, onReceipt) {
  strip.hidden = false;
  strip.innerHTML = STEPS.map((s) => `<li>${s}</li>`).join('');
  const show = (n) => [...strip.children].forEach((li, i) => (li.className = i < n ? 'done' : i === n ? 'now' : ''));
  status.className = 'status';
  status.textContent = 'Sending the request…';
  show(0);

  const hash = await send(tag, app).catch((e) => {
    strip.hidden = true;
    throw e;
  });
  started();
  const receipt = await publicClient.waitForTransactionReceipt({ hash, pollingInterval: 200 });
  const [event] = parseEventLogs({ abi, logs: receipt.logs, eventName: 'Requested' });
  if (!event || receipt.status !== 'success') throw new Error('the request failed');
  onReceipt?.(receipt);
  const { id, round } = event.args;
  const link = `${typeof CHECK_PAGE === "string" ? CHECK_PAGE : "check.html"}?id=${id}${names}`;
  const done = `Request ${id} done. <a class="stroke" href="${link}">Check it yourself</a>`;

  // The countdown runs on its own timer: a chain read can take a second, and must not freeze or skip it.
  let inputs = null;
  let own = null;
  const n = round.toLocaleString('en');
  const tick = () => {
    if (own) return clearInterval(timer);
    const wait = Math.ceil(roundTime(round) - Date.now() / 1000);
    show(wait > 0 ? 1 : 2);
    status.innerHTML = wait > 0 ? `Waiting for drand round ${n} in <b class="soon">${wait} s</b>` : `Almost there…`;
  };
  const timer = setInterval(tick, 100);
  tick();
  try {
    for (const started = Date.now(); Date.now() - started < 180_000; await sleep(own ? 200 : 150)) {
      // A failed read is tried again on the next pass; one slow node should not fail a roll that is fine.
      try {
        // The chain part is read while waiting, so only drand is left once the round is out.
        if (roundTime(round) > Date.now() / 1000) {
          inputs ??= await readInputs({ publicClient, qtumd, id });
          continue;
        }
        if (!own) {
          own = await computeResult({ publicClient, qtumd, id, inputs: inputs ?? undefined });
          if (own) {
            // The giveaway waits here until its roulette has landed, so "done" shows with the winner.
            await shown(own.result);
            show(2);
            status.innerHTML = done;
          }
          continue;
        }
        const [state, result] = await read('resultOf', [id]);
        if (state === Status.Fulfilled) {
          show(2);
          if (result !== own.result) shown(result);
          status.innerHTML = result === own.result ? done : `Request ${id}: the contract wrote a different number. <a class="stroke" href="${link}">See why</a>`;
          return { id, hash, result, link };
        }
      } catch (e) {
        console.log('retrying after', e.shortMessage ?? e.message);
      }
    }
  } finally {
    clearInterval(timer);
  }
  status.innerHTML = `Still waiting. The bot tries again every round. <a class="stroke" href="${link}">Follow request ${id}</a>`;
  return null;
}

// A busy button keeps its size and shows a spinner in place of its label.
function loading(button, on) {
  button.disabled = on;
  button.classList.toggle('loading', on);
}

function fail(status, e) {
  status.className = 'status bad';
  status.textContent = `Failed: ${e.message}`;
}

$('roll').onclick = async () => {
  const button = $('roll');
  loading(button, true);
  const before = $('number').innerHTML;
  try {
    const out = await run(
      undefined, $('strip'), $('roll-status'),
      (result) => {
        $('number').textContent = String((BigInt(result) % 100n) + 1n);
        buzz($('number'));
        // The number is final once recomputed; the contract's copy lands a moment later.
        loading(button, false);
      },
      () => ($('number').innerHTML = '<span class="dots"><i>·</i><i>·</i><i>·</i></span>'),
    );
    if (!out && $('number').textContent === '···') $('number').textContent = '?';
  } catch (e) {
    $('number').innerHTML = $('number').textContent === '···' ? '?' : before;
    fail($('roll-status'), e);
  }
  loading(button, false);
};

// Pick a winner: eight example names, tap one to leave it out. While the request runs an orange marker
// circles the names; once the result is in it slows down and stops on the winner, which links to its check page.
const NAMES = ['Anna', 'Ben', 'Chi', 'Dara', 'Emeka', 'Farah', 'Gus', 'Hana'];
const box = $('names');
box.innerHTML = NAMES.map((n) => `<button class="name" aria-pressed="true">${n}</button>`).join('');
let picking = false;
let winLink = null;
box.onclick = (e) => {
  const b = e.target.closest('.name');
  if (!b || picking) return;
  if (b.classList.contains('won') && winLink) return (location.href = winLink);
  b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true');
  clearWin();
};
const chips = () => [...box.querySelectorAll('[aria-pressed="true"]')];
function clearWin() {
  winLink = null;
  box.querySelectorAll('.name').forEach((b) => b.classList.remove('at', 'won'));
}

$('pick').onclick = async () => {
  const live = chips();
  const list = cleanNames(live.map((b) => b.textContent).join('\n'));
  if (list.length < 2) return fail($('pick-status'), new Error('keep at least two names'));
  const button = $('pick');
  loading(button, true);
  picking = true;
  clearWin();
  let pos = 0;
  let target = null;
  let spin = null;
  const spinner = async () => {
    const n = live.length;
    let left = null;
    for (let delay = 90; ; pos++) {
      live.forEach((b, i) => b.classList.toggle('at', i === pos % n));
      if (target !== null) {
        // Slow down over a few steps that end exactly on the winner.
        left ??= 3 + (((target - pos - 3) % n) + n) % n;
        if (left-- === 0) return;
        delay = Math.min(delay * 1.18, 320);
      }
      await sleep(delay);
    }
  };
  try {
    const nameOf = (result) => list[Number(BigInt(result) % BigInt(list.length))];
    const out = await run(
      listTag(list), $('pick-strip'), $('pick-status'),
      (result) => {
        target = live.findIndex((b) => cleanNames(b.textContent)[0] === nameOf(result));
        return spin.then(() => {
          live[target].classList.add('won');
          buzz(live[target]);
        });
      },
      () => (spin = spinner()),
      `&n=${list.length}`,
    );
    if (target === null) target = 0;
    await spin;
    if (out) winLink = out.link;
    else clearWin();
  } catch (e) {
    target = target ?? 0;
    if (spin) await spin;
    clearWin();
    fail($('pick-status'), e);
  }
  picking = false;
  loading(button, false);
};

// Flip a coin through the CoinFlip contract. The coin spins while the request runs, then jumps and tumbles onto the
// side the contract keeps: heads if the result is even. The number is shown so anyone can see why.
const coin = $('coin');
for (let z = -4; z <= 4; z++) coin.insertAdjacentHTML('afterbegin', `<i class="edge" style="transform: translateZ(${z}px)"></i>`);
let spinning = null;
const angleNow = () => (spinning ? ((spinning.currentTime % 700) / 700) * 360 : 0);
$('flip').onclick = async () => {
  const button = $('flip');
  const note = $('coin-note');
  const ground = $('ground');
  loading(button, true);
  let landed = false;
  try {
    await run(
      undefined, $('flip-strip'), $('flip-status'),
      async (result) => {
        landed = true;
        const side = heads(result) ? 'Heads' : 'Tails';
        const from = angleNow();
        spinning?.cancel();
        spinning = null;
        // Two more full turns at least, ending face up for heads and face down (the T side) for tails.
        const to = Math.ceil((from + 720) / 360) * 360 + (side === 'Heads' ? 0 : 180);
        const ease = 'cubic-bezier(0.2, 0.7, 0.3, 1)';
        if (!calm) {
          coin.animate([{ transform: `rotateX(${from}deg)` }, { transform: `rotateX(${to}deg)` }], { duration: 1100, easing: ease, fill: 'forwards' });
          coin.parentElement.animate(
            [{ transform: 'none' }, { transform: 'translateY(-64px)', offset: 0.4 }, { transform: 'none', offset: 0.8 }, { transform: 'translateY(-7px)', offset: 0.9 }, { transform: 'none' }],
            { duration: 1100, easing: 'ease-in-out' },
          );
          ground.animate([{ transform: 'scale(1)', opacity: 1 }, { transform: 'scale(0.55)', opacity: 0.5, offset: 0.4 }, { transform: 'scale(1)', opacity: 1, offset: 0.8 }, { transform: 'scale(1)' }], { duration: 1100, easing: 'ease-in-out' });
          await sleep(1100);
        } else coin.style.transform = `rotateX(${side === 'Heads' ? 0 : 180}deg)`;
        note.innerHTML = `<b>${side}</b>: result <code title="${BigInt(result)}">${digits(result)}</code> is ${side === 'Heads' ? 'even' : 'odd'}.`;
        loading(button, false);
      },
      () => {
        $('coin-front').textContent = 'H';
        note.textContent = 'A game contract: heads if the result is even.';
        coin.getAnimations().forEach((a) => a.cancel());
        if (!calm) spinning = coin.animate([{ transform: 'rotateX(0deg)' }, { transform: 'rotateX(360deg)' }], { duration: 700, iterations: Infinity });
      },
      '', 'flip',
    );
  } catch (e) {
    fail($('flip-status'), e);
  }
  if (!landed) {
    spinning?.cancel();
    spinning = null;
    $('coin-front').textContent = '?';
  }
  loading(button, false);
};

// Mint an NFT whose one trait, its rarity, comes from the number. The tiers flick past while the request runs.
$('mint').onclick = async () => {
  const button = $('mint');
  const nft = $('nft');
  const odds = [...$('odds').children];
  const mark = (i) => {
    nft.className = i < 0 ? 'nft' : `nft t${i + 1}`;
    $('tier').textContent = i < 0 ? '?' : TIERS[i][1];
    odds.forEach((o, k) => o.classList.toggle('at', k === i));
  };
  loading(button, true);
  let cycle = null;
  let landed = false;
  try {
    await run(
      undefined, $('mint-strip'), $('mint-status'),
      (result) => {
        clearInterval(cycle);
        landed = true;
        mark(tierOf(result).i);
        buzz(nft);
        loading(button, false);
      },
      () => {
        mark(-1);
        $('nft-id').textContent = "Qtum'd Rarity";
        let k = 0;
        if (!calm) cycle = setInterval(() => mark(k++ % 4), 140);
      },
      '', 'mint',
      (receipt) => {
        const [t] = parseEventLogs({ abi: appAbi, logs: receipt.logs.filter((l) => l.address.toLowerCase() === NFT.toLowerCase()), eventName: 'Transfer' });
        if (t) $('nft-id').textContent = `Token #${t.args.tokenId}`;
      },
    );
  } catch (e) {
    fail($('mint-status'), e);
  }
  clearInterval(cycle);
  if (!landed) mark(-1);
  loading(button, false);
};

// Carousel: two cards in view (one on a phone), looping both ways. A turn slides the track by one card, then moves
// the card that left to the other end, so it never runs out.
const track = $('demos');
const cards = [...track.children];
let first = 0;
let turning = false;
const inView = () => (matchMedia('(max-width: 760px)').matches ? 1 : 2);
function place() {
  [...track.children].forEach((c, i) => (c.inert = i >= inView()));
  const n = inView();
  const shown = Array.from({ length: n }, (_, k) => (first + k) % cards.length);
  $('where').innerHTML = cards.map((_, i) => `<i class="${shown.includes(i) ? 'on' : ''}"></i>`).join('');
  $('where').setAttribute('aria-label', `Showing ${shown.map((i) => cards[i].querySelector('h3').textContent).join(' and ')}`);
}
function turn(dir) {
  if (turning) return;
  turning = true;
  const step = track.children[0].offsetWidth + parseFloat(getComputedStyle(track).columnGap || 24);
  const ease = calm ? 'none' : 'transform 0.45s cubic-bezier(0.3, 0.7, 0.2, 1)';
  // Cards have their own transitions, so wait for the track's, with a timer in case it never fires.
  const after = (fn) => {
    if (calm) return fn();
    let t = null;
    const go = (e) => {
      if (e && e.target !== track) return;
      track.removeEventListener('transitionend', go);
      clearTimeout(t);
      fn();
    };
    track.addEventListener('transitionend', go);
    t = setTimeout(go, 600);
  };
  const done = () => {
    turning = false;
    first = (first + dir + cards.length) % cards.length;
    place();
  };
  if (dir > 0) {
    track.style.transition = ease;
    track.style.transform = `translateX(${-step}px)`;
    const end = () => {
      track.style.transition = 'none';
      track.append(track.children[0]);
      track.style.transform = 'none';
      done();
    };
    after(end);
  } else {
    track.style.transition = 'none';
    track.prepend(track.lastElementChild);
    track.style.transform = `translateX(${-step}px)`;
    void track.offsetWidth;
    track.style.transition = ease;
    track.style.transform = 'none';
    after(done);
  }
}
$('next').onclick = () => turn(1);
$('prev').onclick = () => turn(-1);
addEventListener('resize', place);
place();
