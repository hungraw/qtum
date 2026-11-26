// Loads the testnet account from an env file (ACCOUNT_ENV, default ../../test-account.env). Never prints secrets.
import { readFileSync } from 'node:fs';
import { deriveUnifiedAccount, derivePqcCanonical } from '@qorechain/sdk';

export const RPC = 'https://evm-testnet.qore.host';
export const RPC_HEADERS = { 'User-Agent': 'curl/8.0' };
export const REST = 'https://api-testnet.qore.host';
export const CHAIN_ID = 'qorechain-diana';

export async function loadAccount() {
  const path = process.env.ACCOUNT_ENV ?? new URL('../../../test-account.env', import.meta.url).pathname;
  const env = Object.fromEntries(
    readFileSync(path, 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => {
      const i = l.indexOf('=');
      return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^"|"$/g, '')];
    }),
  );
  const account = await deriveUnifiedAccount(env.MNEMONIC);
  if (account.evm.toLowerCase() !== env.EVM_ADDRESS.toLowerCase()) throw new Error('mnemonic does not match EVM_ADDRESS');
  return { account, mnemonic: env.MNEMONIC };
}

export async function sendCosmos(account, messages, { signMode = 'hybrid', gas = 600000 } = {}) {
  const { StargateClient } = await import('@cosmjs/stargate');
  const { EthNativeSigner } = await import('@qorechain/sdk');
  const info = await (await fetch(`${REST}/cosmos/auth/v1beta1/accounts/${account.cosmos}`)).json();
  const signer = new EthNativeSigner(account, { rest: REST, signMode });
  const transport = await StargateClient.connect('https://rpc-testnet.qore.host');
  const res = await signer.signAndBroadcast(transport, {
    chainId: CHAIN_ID,
    accountNumber: BigInt(info.account.account_number),
    sequence: BigInt(info.account.sequence),
    fee: { amount: [{ denom: 'uqor', amount: String(Math.ceil(gas * 0.13)) }], gas: String(gas) },
    messages,
  });
  if (res.code !== 0) throw new Error(`tx refused: code ${res.code} ${res.rawLog}`);
  return res.transactionHash;
}
