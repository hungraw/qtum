import { parseEventLogs } from 'viem';
import { publicClient, qtumd, abi, checkResult, short, listTag, cleanNames } from './chain.js';

const params = new URLSearchParams(location.search);
const names = cleanNames(decodeURIComponent(location.hash.slice(1)));
const $ = (id) => document.getElementById(id);

function item(title, verdict, detail, hash = '') {
  const li = document.createElement('li');
  li.innerHTML = `<p class="label"></p><p class="verdict"></p><p class="small"></p><code class="break"></code>`;
  li.children[0].textContent = title;
  li.children[1].textContent = verdict === true ? 'Matches' : verdict === false ? 'Does not match' : verdict;
  li.children[1].classList.add(verdict === true ? 'ok' : verdict === false ? 'bad' : 'plain');
  li.children[2].textContent = detail;
  li.children[3].textContent = hash;
  $('checks').append(li);
}

async function check(id) {
  $('out').hidden = false;
  $('checks').innerHTML = '';
  const r = await checkResult({ publicClient, qtumd, id: BigInt(id) });
  if (!r.fulfilled) return item(`Request ${id}`, 'Not finished yet', 'The drand round or a provider value is not on chain yet. Try again in a minute.');

  item('drand round', r.drandMatches, `Compares sha256 of drand's signature for round ${r.round}, fetched from drand just now, with the randomness the contract stored.`, r.randomness);
  r.picks.forEach((p, i) =>
    r.values[i] === `0x${'00'.repeat(32)}`
      ? item('Provider', 'Left out', `${short(p.provider)} did not reveal value ${p.seq} at least 3 s before the round, so it counts as zero. A late value can never change a result.`)
      : item('Provider', `Value ${p.seq} of its list`, `From ${short(p.provider)}, revealed in time. The contract only accepted it because its hash equals the provider's previous value.`, r.values[i]),
  );
  item('Result', r.matches, 'Recomputes keccak256 of the round\'s randomness, the provider values and the request id, and compares it with the stored result.', r.result);

  const tx = params.get('tx');
  if (!names.length) return;
  if (!tx) return item('Giveaway list', 'Not checked', 'The link has no request transaction, so the list cannot be tied to this request.');
  const receipt = await publicClient.getTransactionReceipt({ hash: tx });
  // Only Qtumd's own event counts: any contract can emit one that looks the same.
  const [event] = parseEventLogs({ abi, logs: receipt.logs, eventName: 'Requested' }).filter((e) => e.address.toLowerCase() === qtumd.toLowerCase() && e.args.id === BigInt(id));
  const tag = listTag(names);
  const sameList = event?.args.tag === tag;
  item('Giveaway list', sameList, `Compares the hash of these ${names.length} names with the one sent in the request, before the round existed. A match means the list was not changed after.`);
  if (!sameList) return;
  const first = await publicClient.readContract({ address: qtumd, abi, functionName: 'firstWithTag', args: [tag] });
  item('First roll of this list', first === BigInt(id), first === BigInt(id) ? 'No earlier request used this list, so this is not a re-roll.' : `Request ${first} used this list first. A later roll of the same list may be one of several tries.`);
  item('Winner', names[Number(BigInt(r.result) % BigInt(names.length))], `Result mod ${names.length}, counting from the first name.`);
}

$('form').onsubmit = (e) => {
  e.preventDefault();
  const id = $('id').value.trim();
  if (!/^\d+$/.test(id)) return;
  history.replaceState(null, '', `?id=${id}${params.get('tx') ? `&tx=${params.get('tx')}` : ''}${location.hash}`);
  check(id).catch((err) => item('Error', err.shortMessage ?? err.message, ''));
};

if (params.get('id')) {
  $('id').value = params.get('id');
  check(params.get('id')).catch((err) => item('Error', err.shortMessage ?? err.message, ''));
}
