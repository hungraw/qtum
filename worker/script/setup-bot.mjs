// Creates the bot's own account, funds it from the test account and registers its ML-DSA-87 key.
// The mnemonic is saved to ../../bot-account.env (outside the repo) before anything is sent.
// Usage: node script/setup-bot.mjs [qor to fund] [wrangler env]. With an env, files are named after it.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { shake256 } from '@noble/hashes/sha3';
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { bytesToHex } from 'viem';
import { generateMnemonic, deriveUnifiedAccount, msg, buildRegisterPqcKeyMsg, signProofOfPossession, fetchPqcStatus } from '@qorechain/sdk';
import { loadAccount, sendCosmos, REST, CHAIN_ID } from '../../contracts/script/account.mjs';

const env = process.argv[3];
const file = new URL(`../../../${env ? `${env}-` : ''}bot-account.env`, import.meta.url);
if (!existsSync(file)) writeFileSync(file, `MNEMONIC="${generateMnemonic()}"\n`, { mode: 0o600 });
const mnemonic = readFileSync(file, 'utf8').match(/MNEMONIC="(.+)"/)[1];
const bot = await deriveUnifiedAccount(mnemonic);

// The SDK derives the ML-DSA key from this seed; the Worker keeps the seed and signs in WebAssembly.
const seed = shake256(new TextEncoder().encode(`qorechain:pqc:v1|${bot.cosmos}|${mnemonic}`), { dkLen: 32 });
if (bytesToHex(ml_dsa87.keygen(seed).publicKey) !== bytesToHex(bot.pqc.publicKey)) throw new Error('seed does not give the SDK key');
console.log('bot', bot.evm, bot.cosmos);

const qor = Number(process.argv[2] ?? 30);
const balance = await (await fetch(`${REST}/cosmos/bank/v1beta1/balances/${bot.cosmos}`)).json();
if (!balance.balances.length) {
  const { account: main } = await loadAccount();
  const amount = [{ denom: 'uqor', amount: String(qor * 1e6) }];
  console.log('fund', await sendCosmos(main, [msg.bank.send({ fromAddress: main.cosmos, toAddress: bot.cosmos, amount })]));
}

if (!(await fetchPqcStatus({ rest: REST, address: bot.cosmos })).registered) {
  const proofOfPossession = signProofOfPossession({ chainId: CHAIN_ID, account: bot.cosmos, keypair: bot.pqc });
  const ecdsaPubkey = Buffer.from(bot.publicKey.replace(/^0x/, ''), 'hex');
  const register = buildRegisterPqcKeyMsg(bot.cosmos, { pqcKeypair: bot.pqc, ecdsaPubkey, proofOfPossession });
  console.log('register', await sendCosmos(bot, [register], { signMode: 'classical', gas: 400000 }));
}

writeFileSync(new URL(`../.dev.vars${env ? `.${env}` : ''}`, import.meta.url), `BOT_PRIVATE_KEY=${bot.privateKey}\nBOT_PQC_SEED=${bytesToHex(seed)}\n`, { mode: 0o600 });
console.log(`wrangler.toml vars: BOT = "${bot.evm}", BOT_COSMOS = "${bot.cosmos}"`);
