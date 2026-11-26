// Derives provider account <index> from the test mnemonic, funds it and registers its ML-DSA-87 key.
// The provider never sends EVM transactions: anyone can submit its signed anchor and its reveals.
import { msg, buildRegisterPqcKeyMsg, signProofOfPossession, deriveUnifiedAccount, fetchPqcStatus } from '@qorechain/sdk';
import { loadAccount, sendCosmos, REST, CHAIN_ID } from './account.mjs';

export async function providerAccount(mnemonic, index) {
  return deriveUnifiedAccount(mnemonic, index);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const index = Number(process.argv[2] ?? 1);
  const { account: main, mnemonic } = await loadAccount();
  const p = await providerAccount(mnemonic, index);
  console.log('provider', index, p.evm, p.cosmos);
  const status = await fetchPqcStatus({ rest: REST, address: p.cosmos });
  if (status.registered) { console.log('already registered'); process.exit(0); }
  const balance = await (await fetch(`${REST}/cosmos/bank/v1beta1/balances/${p.cosmos}`)).json();
  if (!balance.balances.length) console.log('fund', await sendCosmos(main, [msg.bank.send({ fromAddress: main.cosmos, toAddress: p.cosmos, amount: [{ denom: 'uqor', amount: '500000' }] })]));
  const proofOfPossession = signProofOfPossession({ chainId: CHAIN_ID, account: p.cosmos, keypair: p.pqc });
  const register = buildRegisterPqcKeyMsg(p.cosmos, { pqcKeypair: p.pqc, ecdsaPubkey: Buffer.from(p.publicKey.replace(/^0x/, ''), 'hex'), proofOfPossession });
  console.log('register', await sendCosmos(p, [register], { signMode: 'classical', gas: 400000 }));
}
