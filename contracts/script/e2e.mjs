// Two full runs on testnet with a spare provider on a short list of its own: one reveal in time (it counts), one
// reveal after the deadline (left out). Also checks refusals with eth_call. Writes deployments/testnet-run.json.
// Needs a testnet account with about 3 QOR (ACCOUNT_ENV, see account.mjs). It registers the post-quantum keys and
// opens an EVM window if they are missing, and uses provider E2E_PROVIDER (default 3) of the same mnemonic.
import { readFileSync, writeFileSync, unlinkSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { ethers } from 'ethers';
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { deriveUnifiedAccount, fetchEvmWindow } from '@qorechain/sdk';
import { loadAccount, RPC, RPC_HEADERS, REST } from './account.mjs';
import { ensureKey } from './provider-account.mjs';
import { openWindow } from './window.mjs';

const dep = JSON.parse(readFileSync(new URL('../deployments/testnet.json', import.meta.url)));
const abi = (n) => JSON.parse(readFileSync(new URL(`../out/${n}.sol/${n}.json`, import.meta.url))).abi;
const DRAND = 'https://api.drand.sh/v2/beacons/evmnet/rounds';
const GENESIS = 1727521075;
const deadline = (round) => GENESIS + (Number(round) - 1) * 3 - 3;
const sleep = (ms) => new Promise((s) => setTimeout(s, ms));

const { account, mnemonic } = await loadAccount();
const providerAccount = await deriveUnifiedAccount(mnemonic, Number(process.env.E2E_PROVIDER ?? 3));
// Setting an anchor replaces the provider's list, so a default provider's bot could no longer reveal.
if (dep.defaults.some((d) => d.toLowerCase() === providerAccount.evm.toLowerCase())) throw new Error('E2E_PROVIDER is a default provider');
for (const a of [account, providerAccount]) {
  const tx = await ensureKey(a, account);
  if (tx) console.log('registered key', a.cosmos, tx);
}
const win = await fetchEvmWindow({ rest: REST, address: account.cosmos });
if (!win.live || Number(win.remainingTxs) < 12 || Number(win.remainingValue) < 1_000_000) {
  console.log('window', (await openWindow(account, { blocks: 2500, maxTxs: 30, maxQor: 2, targets: [dep.qtumd.address] })).hash);
}
// Saved before anything is sent, so a crash never leaves a request the provider cannot reveal for.
const CHAIN_FILE = new URL('../.e2e-chain.json', import.meta.url);
const req = new ethers.FetchRequest(RPC);
for (const [k, v] of Object.entries(RPC_HEADERS)) req.setHeader(k, v);
const provider = new ethers.JsonRpcProvider(req, 9800, { staticNetwork: true });
const wallet = ethers.Wallet.fromPhrase(mnemonic, provider);
const q = new ethers.Contract(dep.qtumd.address, abi('Qtumd'), wallet);
const me = providerAccount.evm;
const log = { qtumd: dep.qtumd.address, provider: me, txs: {}, refusals: {}, runs: {} };
const record = (name, r) => { log.txs[name] = { hash: r.hash, gas: r.gasUsed.toString(), block: r.blockNumber }; console.log(name, r.hash, r.gasUsed.toString()); return r; };
const sent = async (name, p) => record(name, await (await p).wait());
const refused = async (name, p) => { try { await p; log.refusals[name] = 'NOT REFUSED'; } catch (e) { log.refusals[name] = e.revert?.name ?? e.shortMessage; } console.log('refusal', name, log.refusals[name]); };

const hex = (b) => ethers.hexlify(b);
let chain;
if (existsSync(CHAIN_FILE)) chain = JSON.parse(readFileSync(CHAIN_FILE)).map((v) => ethers.getBytes(v));
else {
  chain = [randomBytes(32)];
  for (let i = 0; i < 4; i++) chain.unshift(ethers.getBytes(ethers.keccak256(chain[0])));
  writeFileSync(CHAIN_FILE, JSON.stringify(chain.map(hex)));
}

const nonce = (await q.providers(me)).nonce;
const sign = async (anchor, n) => hex(ml_dsa87.sign(ethers.getBytes(await q.anchorMessage(me, anchor, n)), providerAccount.pqc.secretKey));
const anchorSig = await sign(hex(chain[0]), nonce);
const tampered = ethers.getBytes(anchorSig);
tampered[100] ^= 1;
await refused('tampered anchor signature', q.setAnchor.staticCall(me, hex(chain[0]), hex(tampered)));
await sent('setAnchor', q.setAnchor(me, hex(chain[0]), anchorSig, { gasLimit: 400_000 }));
await refused('replayed anchor signature', q.setAnchor.staticCall(me, hex(chain[0]), anchorSig));

const idOf = (r) => q.interface.parseLog(r.logs.find((l) => l.address.toLowerCase() === dep.qtumd.address.toLowerCase())).args;

async function finish(name, id, round) {
  let stamp;
  while (!(stamp = await fetch(`${DRAND}/${round}`).then((r) => (r.ok ? r.json() : null)))) await sleep(300);
  const sig = '0x' + stamp.signature;
  await refused(`${name}: stamp for the wrong round`, q.deliverRound.staticCall(round + 1n, sig));
  await sent(`${name}: deliverRound`, q.deliverRound(round, sig, { gasLimit: 260_000 }));
  // The live bot fulfils pending requests too and may get there first.
  try { await sent(`${name}: fulfil`, q.fulfil(id, { gasLimit: 200_000 })); } catch (e) { if ((await q.getRequest(id)).status !== 2n) throw e; console.log(name, 'fulfilled by the bot'); }
  const counted = (await q.valuesOf(id))[1];
  return { sig, counted };
}

// Value numbers carry on across anchors, so the new list starts after the last one.
const base = (await q.providers(me)).revealed;

// 1. In time: the reveal is sent right behind the request, so it lands in the same block or the next.
let n = await provider.getTransactionCount(wallet.address, 'pending');
const [reqTx, revTx] = await Promise.all([
  q.requestWith([me], 0, ethers.ZeroHash, { value: BigInt(dep.fee), nonce: n, gasLimit: 200_000 }),
  q.reveal(me, base + 1n, [hex(chain[1])], { nonce: n + 1, gasLimit: 150_000 }),
]);
const r1 = record('in time: request', await reqTx.wait());
const v1 = record('in time: reveal', await revTx.wait());
const a = idOf(r1);
const stampOf = async (block) => (await provider.getBlock(block)).timestamp;
const one = await finish('in time', a.id, a.round);
const expect = (sig, values, id) =>
  ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(['bytes32', 'bytes32[]', 'uint256'], [ethers.sha256(sig), values, id]));
log.runs.inTime = {
  id: a.id.toString(), round: a.round.toString(), requestStamp: await stampOf(r1.blockNumber), revealStamp: await stampOf(v1.blockNumber), deadline: deadline(a.round),
  counted: Number(one.counted), result: (await q.resultOf(a.id))[1],
};
log.runs.inTime.matchesOffChain = log.runs.inTime.result === expect(one.sig, [hex(chain[1])], a.id);

// 2. Late: the provider waits until a block is stamped after the deadline, then reveals.
const r2 = await sent('late: request', q.requestWith([me], 0, ethers.ZeroHash, { value: BigInt(dep.fee), gasLimit: 200_000 }));
const b = idOf(r2);
await refused('anchor change while a request waits', q.setAnchor.staticCall(me, hex(chain[0]), await sign(hex(chain[0]), nonce + 1n)));
while ((await provider.getBlock('latest')).timestamp <= deadline(b.round)) await sleep(500);
const v2 = await sent('late: reveal', q.reveal(me, base + 2n, [hex(chain[2])], { gasLimit: 150_000 }));
const two = await finish('late', b.id, b.round);
log.runs.late = {
  id: b.id.toString(), round: b.round.toString(), requestStamp: await stampOf(r2.blockNumber), revealStamp: await stampOf(v2.blockNumber), deadline: deadline(b.round),
  counted: Number(two.counted), result: (await q.resultOf(b.id))[1],
};
log.runs.late.matchesOffChain = log.runs.late.result === expect(two.sig, [ethers.ZeroHash], b.id);

console.log(JSON.stringify(log.runs, null, 2));
writeFileSync(new URL('../deployments/testnet-run.json', import.meta.url), JSON.stringify(log, null, 2) + '\n');
unlinkSync(CHAIN_FILE);
