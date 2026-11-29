import { publicClient, qtumd as latest, isOurs, abi, checkResult, short, roundTime, DRAND, BOT, COINFLIP, NFT, appAbi, heads, tierOf, digits } from './chain.js';

const params = new URLSearchParams(location.search);
// A giveaway link says how many names were in the draw: check.html?id=31&n=8
let size = Number(params.get('n')) || 0;
const $ = (id) => document.getElementById(id);
// Links name the Qtumd version they were made on. Only our own versions are checked: a look-alike contract could
// report anything.
const qtumd = params.get('q') ?? latest;

// The answer leads: a plain headline, a few short lines under it, and every check below. A line is text, or
// an array of text and elements.
function verdict(text, lines, bad = false) {
  $('headline').replaceChildren(...[text].flat());
  $('local').parentElement.hidden = true;
  $('headline').classList.toggle('bad', bad);
  $('out').hidden = !$('checks').children.length;
  $('out').open = true;
  $('summary').replaceChildren(...lines.map((l) => {
    const li = document.createElement('li');
    const span = document.createElement('span');
    // A line is plain (one of the two checks), or { mark: content } with mark num, app, info, ok or warn.
    const mark = l && !Array.isArray(l) && !(l instanceof Node) && typeof l === 'object' && Object.keys(l)[0];
    if (mark) { li.className = `m-${mark}`; l = l[mark]; }
    span.append(...[l].flat());
    li.append(span);
    return li;
  }));
}

// drand's own copy of a round: the public proof anyone can open.
const proof = (round, text) => Object.assign(document.createElement('a'), { className: 'stroke', href: `${DRAND.url}/rounds/${round}`, target: '_blank', rel: 'noopener', textContent: text });

const ICON = {
  ok: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  bad: '<path d="M6 6l12 12M18 6L6 18"/>',
  out: '<path d="M6 12h12"/>',
  sum: '<path class="fill" d="M12 2.5l2.6 6.9 6.9 2.6-6.9 2.6L12 21.5l-2.6-6.9L2.5 12l6.9-2.6z"/>',
  info: '<path d="M12 11v6M12 7.5v.5"/>',
  pq: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  win: '<path d="M4 18h16M5 18l-1-10 5 4 3-6 3 6 5-4-1 10"/>',
  coin: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/>',
  gem: '<path d="M7 4h10l4 5-9 11L3 9z"/><path d="M3 9h18"/>',
};
let list = null;

// One check: an icon, a title, a sentence (text, or an array of text and elements) and a shortened hash.
// A hash links to `href`, or copies itself when clicked.
function item(icon, label, title, detail, hash = '', href = '') {
  const li = document.createElement('li');
  li.innerHTML = `<span class="ic ${icon}" role="img"><svg viewBox="0 0 24 24">${ICON[icon]}</svg></span><span class="t"></span><span class="d"></span>`;
  li.children[0].setAttribute('aria-label', label);
  li.children[1].append(title);
  li.children[2].append(...[detail].flat());
  // Cards under the sum explain the result rather than check it, so their icon sits large in the background.
  if (list) li.classList.add('bg');
  if (hash) {
    const a = Object.assign(document.createElement(href ? 'a' : 'button'), { className: 'hash', textContent: short(hash), title: hash });
    if (href) Object.assign(a, { href, target: '_blank', rel: 'noopener' });
    else a.onclick = () => navigator.clipboard.writeText(hash).then(() => (a.textContent = 'Copied'), () => {});
    li.append(a);
  }
  (list ?? $('checks')).append(li);
}
// The result as a number, shortened; hover shows all of it.
const num = (result) => Object.assign(document.createElement('code'), { className: 'num-short', textContent: digits(result), title: BigInt(result).toString() });
const pill = (text) => Object.assign(document.createElement('span'), { className: 'pill', textContent: text });

// The request's own event, found without a transaction hash in the link. The node searches at most about 9,000 blocks
// at a time, so start near the block the round's time points to and widen from there.
// A known block: with the head it gives the chain's pace, so the guess needs no extra lookup.
const REF = { number: 10893809n, time: 1795846426 };
async function findRequest(id) {
  const [head, own] = await Promise.all([publicClient.getBlock(), publicClient.readContract({ address: qtumd, abi, functionName: 'getRequest', args: [BigInt(id)] })]);
  const perBlock = (Number(head.timestamp) - REF.time) / Number(head.number - REF.number);
  const guess = head.number - BigInt(Math.round((Number(head.timestamp) - roundTime(own.round)) / perBlock));
  const logs = (name, from) =>
    publicClient.getLogs({ address: qtumd, event: abi.find((x) => x.name === name), args: { id: BigInt(id) }, fromBlock: from, toBlock: from + 7999n > head.number ? head.number : from + 7999n });
  for (let k = 0; k < 8; k++) {
    for (const from of k ? [guess + BigInt(k * 8000 - 4000), guess - BigInt(k * 8000 + 4000)] : [guess - 4000n]) {
      if (from > head.number) continue;
      // The result is written a few blocks after the request, almost always in the same window.
      const [[asked], [done]] = await Promise.all([logs('Requested', from), logs('Fulfilled', from)]);
      if (asked) return { asked, done: done ?? (await logs('Fulfilled', asked.blockNumber))[0] };
    }
  }
  return {};
}

// Explorers list a transaction by its Cosmos hash; the bot looks it up, since the node will not answer a browser.
const txLink = (done) =>
  fetch(`${BOT}/tx?evm=${done.transactionHash}&block=${done.blockNumber}`)
    .then((r) => (r.ok ? r.json() : {}))
    .then(({ hash }) => hash && `https://atomscan.com/testnet/qorechaintestnet/transactions/${hash}`)
    .catch(() => null);
const ordinal = (n) => `${n}${[, 'st', 'nd', 'rd'][(n % 100 >> 3) ^ 1 && n % 10] || 'th'}`;
const ZERO = `0x${'00'.repeat(32)}`;
const op = (sign) => $('checks').append(Object.assign(document.createElement('li'), { className: 'op', textContent: sign, ariaHidden: 'true' }));
const yes = (ok) => (ok ? ['ok', 'Matches'] : ['bad', 'Does not match']);

async function check(id) {
  $('checks').innerHTML = '';
  $('list-checks').innerHTML = '';
  list = null;
  $('out').hidden = true;
  $('headline').textContent = 'Check a result';
  $('headline').classList.remove('bad');
  $('summary').replaceChildren();
  $('local').parentElement.hidden = false;
  $('local').parentElement.firstChild.textContent = 'Recomputing ';
  if (!isOurs(qtumd)) return verdict('Not a Qtum\'d contract.', [{ warn: `This link names ${short(qtumd)}, which is not one of our versions, so nothing on it can be trusted.` }], true);
  // The log search, explorer link and list reads start beside the recompute, not after it.
  const found = findRequest(id).catch(() => ({}));
  const link = found.then(({ done }) => done && txLink(done));
  const firstOf = found.then(({ asked }) => asked && asked.args.tag !== ZERO && size && publicClient.readContract({ address: qtumd, abi, functionName: 'firstWithTag', args: [asked.args.tag] })).catch(() => null);
  const r = await checkResult({ publicClient, qtumd, id: BigInt(id) });
  if (!r.fulfilled) return verdict('Not finished yet.', [{ info: `Request ${id} is still waiting for its drand round or a provider value. Try again in a minute.` }]);
  const [{ asked }, href] = await Promise.all([found, link]);

  const counted = r.values.filter((v) => v !== ZERO).length;
  const n = r.round.toLocaleString('en');
  item(...yes(r.drandMatches), `drand round ${n}`, ['Fetched ', proof(r.round, 'just now'), `. Its hash ${r.drandMatches ? 'matches' : 'does not match'} the stored randomness.`], r.randomness, `${DRAND.url}/rounds/${r.round}`);
  op('+');
  r.picks.forEach((p, i) =>
    r.values[i] === ZERO
      ? item('out', 'Left out', 'Quantum-safe value', 'Came too late, so it counts as zero.')
      : item('pq', 'Counted', 'Quantum-safe value', `Value ${p.seq} of its hash chain. Hashes to the value before it.`, r.values[i]),
  );
  op('=');
  // No link rather than a link to the wrong thing.
  const stored = href ? Object.assign(document.createElement('a'), { href, target: '_blank', rel: 'noopener', textContent: 'stored result' }) : 'stored result';
  item(r.matches ? 'sum' : 'bad', r.matches ? 'Matches' : 'Does not match', 'Result', [`Round, values and request ${id} ${r.matches ? 'give' : 'do not give'} the `, stored, '.'], r.result);
  list = $('list-checks');

  const roll = String((BigInt(r.result) % 100n) + 1n);
  const lines = [['drand round ', proof(r.round, n), ` ${r.drandMatches ? 'matches' : 'does not match'}`], `${counted} of ${r.picks.length} provider values counted`];
  if (!r.drandMatches || !r.matches) return verdict('Result does not match.', lines, true);

  // Requests made by our example apps get the app's own reading of the number.
  const by = asked?.args.requester?.toLowerCase();
  const app = (text, address) => [text, Object.assign(document.createElement('a'), { className: 'stroke', href: `https://github.com/hungraw/qtum/blob/main/contracts/src/examples/${address === COINFLIP ? 'CoinFlip' : 'RarityNFT'}.sol`, target: '_blank', rel: 'noopener', textContent: address === COINFLIP ? 'CoinFlip' : 'RarityNFT' })];
  if (by === COINFLIP.toLowerCase()) {
    const side = heads(r.result) ? 'Heads' : 'Tails';
    const parity = side === 'Heads' ? 'even' : 'odd';
    item('coin', side, 'Coin flip', [...app('Made by the ', COINFLIP), ` contract, which keeps heads if the result is even. Result `, num(r.result), ` is ${parity}, so `, pill(side), '.']);
    return verdict(['Result: ', pill(side)], [...lines, { num: ['Result ', num(r.result), ` is ${parity}`] }, { app: [...app('Flipped by the ', COINFLIP), ' contract'] }]);
  }
  if (by === NFT.toLowerCase()) {
    const t = tierOf(r.result);
    const token = await publicClient.readContract({ address: NFT, abi: appAbi, functionName: 'tokenOfRequest', args: [BigInt(id)] }).catch(() => null);
    const name = token ? `Token #${token}` : 'The token';
    item('gem', t.name, 'NFT rarity', [`${name} of `, ...app('', NFT).slice(1), ` gets its rarity from result mod 100. That is ${t.roll}, and ${t.range} is `, pill(t.name), '.']);
    return verdict(['Result: ', pill(t.name)], [...lines, { num: ['Result ', num(r.result), ` mod 100 is ${t.roll}`] }, { app: [`${name}, minted by `, ...app('', NFT).slice(1)] }]);
  }

  const tag = asked?.args.tag;
  const giveaway = tag && tag !== ZERO;
  const asRoll = { num: ['Result ', num(r.result), ` mod 100 + 1 is ${roll}`] };
  if (!giveaway) return verdict(['Result: ', pill(roll)], [...lines, asRoll]);
  if (!size) return verdict(['Result: ', pill(roll)], [...lines, asRoll, { info: 'A giveaway draw: open it from its own link to see which name won' }]);

  const k = Number(BigInt(r.result) % BigInt(size));
  item('win', 'Winner', 'Giveaway pick', ['The winner is the ', pill(ordinal(k + 1)), ` of ${size} names, sorted A to Z: result mod ${size} is ${k}, counting from 0.`]);
  const first = (await firstOf) ?? (await publicClient.readContract({ address: qtumd, abi, functionName: 'firstWithTag', args: [tag] }));
  let firstLine = { ok: 'First roll of this list' };
  if (first === BigInt(id)) item('ok', 'First roll', 'First roll of this list', 'No earlier request used it, so this is not a re-roll.');
  else {
    // Anyone can roll a public list, so say who did, and when, rather than call it a re-roll.
    const [earlier, own] = await Promise.all([first, BigInt(id)].map((n) => publicClient.readContract({ address: qtumd, abi, functionName: 'getRequest', args: [n] })));
    const when = new Date((roundTime(earlier.round) - 7) * 1000).toUTCString();
    const same = earlier.requester === own.requester ? 'the same requester as this one' : `${short(earlier.requester)}, not this request's ${short(own.requester)}`;
    item('info', 'Not the first roll', 'Not the first roll', `Rolled around ${when}, by ${same}. If that was the host, this may be one of several tries.`);
    firstLine = { warn: [Object.assign(document.createElement('a'), { href: `?id=${first}&n=${size}`, textContent: 'Not the first roll' }), ' of this list'] };
  }
  verdict(['Result: ', pill(ordinal(k + 1)), ` of ${size}`], [...lines, { num: ['Result ', num(r.result), ` mod ${size} is ${k}`] }, firstLine]);
}

const fail = (err) => verdict('Could not check.', [{ warn: err.shortMessage ?? err.message }], true);

// The Check button spins until the check is done.
function run(id) {
  const button = $('form').querySelector('button');
  button.classList.add('loading');
  button.disabled = true;
  check(id).catch(fail).finally(() => {
    button.classList.remove('loading');
    button.disabled = false;
  });
}

$('form').onsubmit = (e) => {
  e.preventDefault();
  const id = $('id').value.trim();
  if (!/^\d+$/.test(id)) return;
  $('local').classList.remove('buzz');
  void $('local').offsetWidth;
  $('local').classList.add('buzz');
  // A typed number is a new request: the list size in the link belonged to the old one.
  if (id !== params.get('id')) size = 0;
  history.replaceState(null, '', `?id=${id}${size ? `&n=${size}` : ''}${qtumd === latest ? '' : `&q=${qtumd}`}`);
  run(id);
};

if (params.get('id')) {
  $('id').value = params.get('id');
  run(params.get('id'));
}
