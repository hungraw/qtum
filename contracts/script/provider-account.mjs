// Registers an account's ML-DSA-87 key, funding it first from `funder` if it is empty. Every account that sends EVM
// transactions, or signs a provider anchor, needs one. Usage: node script/provider-account.mjs <index>
// The provider never sends EVM transactions: anyone can submit its signed anchor and its reveals.
import { msg, buildRegisterPqcKeyMsg, signProofOfPossession, deriveUnifiedAccount, fetchPqcStatus } from '@qorechain/sdk';
import { loadAccount, sendCosmos, REST, CHAIN_ID } from './account.mjs';

export async function ensureKey(account, funder) {
  if ((await fetchPqcStatus({ rest: REST, address: account.cosmos })).registered) return null;
  const balance = await (await fetch(`${REST}/cosmos/bank/v1beta1/balances/${account.cosmos}`)).json();
  if (!balance.balances.length) {
    if (!funder) throw new Error(`${account.cosmos} has no QOR to register its key`);
    await sendCosmos(funder, [msg.bank.send({ fromAddress: funder.cosmos, toAddress: account.cosmos, amount: [{ denom: 'uqor', amount: '500000' }] })]);
  }
  const proofOfPossession = signProofOfPossession({ chainId: CHAIN_ID, account: account.cosmos, keypair: account.pqc });
  const register = buildRegisterPqcKeyMsg(account.cosmos, { pqcKeypair: account.pqc, ecdsaPubkey: Buffer.from(account.publicKey.replace(/^0x/, ''), 'hex'), proofOfPossession });
  return sendCosmos(account, [register], { signMode: 'classical', gas: 400000 });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const index = Number(process.argv[2] ?? 1);
  const { account: main, mnemonic } = await loadAccount();
  const p = await deriveUnifiedAccount(mnemonic, index);
  console.log('provider', index, p.evm, p.cosmos);
  console.log((await ensureKey(p, main)) ?? 'already registered');
}
