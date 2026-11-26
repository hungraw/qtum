// One full run on testnet with the test account as provider: set anchor, request via CoinFlip,
// deliver the drand round, reveal, fulfil. Also checks refusals with eth_call. Writes deployments/testnet-run.json.
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { ethers } from 'ethers';
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { existsSync } from 'node:fs';
import { deriveUnifiedAccount } from '@qorechain/sdk';
import { loadAccount, RPC, RPC_HEADERS } from './account.mjs';

const dep = JSON.parse(readFileSync(new URL('../deployments/testnet.json', import.meta.url)));
const abi = (n) => JSON.parse(readFileSync(new URL(`../out/${n}.sol/${n}.json`, import.meta.url))).abi;
const DRAND = 'https://api.drand.sh/v2/beacons/evmnet/rounds';

const { mnemonic } = await loadAccount();
const providerAccount = await deriveUnifiedAccount(mnemonic, Number(process.env.PROVIDER_INDEX ?? 1));
// Saved before anything is sent, so a crash never leaves a request the provider cannot reveal for.
const CHAIN_FILE = new URL('../../../e2e-chain.json', import.meta.url);
const req = new ethers.FetchRequest(RPC);
for (const [k, v] of Object.entries(RPC_HEADERS)) req.setHeader(k, v);
const provider = new ethers.JsonRpcProvider(req, 9800, { staticNetwork: true });
const wallet = ethers.Wallet.fromPhrase(mnemonic, provider);
const q = new ethers.Contract(dep.qtumd.address, abi('Qtumd'), wallet);
const app = new ethers.Contract(dep.coinFlip.address, abi('CoinFlip'), wallet);
const me = providerAccount.evm;
const log = { qtumd: dep.qtumd.address, provider: me, txs: {}, refusals: {} };
const sent = async (name, p) => { const r = await (await p).wait(); log.txs[name] = { hash: r.hash, gas: r.gasUsed.toString() }; console.log(name, r.hash, r.gasUsed.toString()); return r; };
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

const tampered = ethers.getBytes(anchorSig); tampered[100] ^= 1;
await refused('tampered anchor signature', q.setAnchor.staticCall(me, hex(chain[0]), hex(tampered)));
await sent('setAnchor', q.setAnchor(me, hex(chain[0]), anchorSig));
await refused('replayed anchor signature', q.setAnchor.staticCall(me, hex(chain[0]), anchorSig));

const r = await sent('request', app.flip([me], { value: BigInt(dep.fee) }));
const id = q.interface.parseLog(r.logs.find((l) => l.address.toLowerCase() === dep.qtumd.address.toLowerCase())).args.id;
const round = (await q.getRequest(id)).round;
log.id = id.toString(); log.round = round.toString();
await refused('anchor change while request waits', q.setAnchor.staticCall(me, hex(chain[0]), await sign(hex(chain[0]), nonce + 1n)));

let stamp;
for (;;) {
  const res = await fetch(`${DRAND}/${round}`);
  if (res.ok) { stamp = await res.json(); break; }
  await new Promise((s) => setTimeout(s, 1000));
}
const sig = '0x' + stamp.signature;
await refused('stamp for the wrong round', q.deliverRound.staticCall(round + 1n, sig));
await sent('deliverRound', q.deliverRound(round, sig));
await refused('wrong reveal', q.reveal.staticCall(me, hex(chain[2])));
await sent('reveal', q.reveal(me, hex(chain[1])));
await sent('fulfil', q.fulfil(id));

const [status, result] = await q.resultOf(id);
const expected = ethers.keccak256(ethers.AbiCoder.defaultAbiCoder().encode(['bytes32', 'bytes32[]', 'uint256'], [ethers.sha256(sig), [hex(chain[1])], id]));
log.result = result; log.resultMatchesOffChain = result === expected; log.status = Number(status);
log.coinFlip = { settled: await app.settled(id), heads: await app.heads(id) };
console.log('result', result, 'matches off-chain:', log.resultMatchesOffChain, 'coinflip', log.coinFlip);
writeFileSync(new URL('../deployments/testnet-run.json', import.meta.url), JSON.stringify(log, null, 2) + '\n');
unlinkSync(CHAIN_FILE);
