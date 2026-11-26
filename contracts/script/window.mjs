// Opens an EVM window for the test account. Usage: node script/window.mjs <blocks> <maxTxs> <maxQor> [target...]
import { StargateClient } from '@cosmjs/stargate';
import { EthNativeSigner, openEvmWindowMsg, fetchEvmWindow } from '@qorechain/sdk';
import { loadAccount, REST, CHAIN_ID } from './account.mjs';

export async function openWindow(account, { blocks, maxTxs, maxQor, targets = [] }) {
  const info = await (await fetch(`${REST}/cosmos/auth/v1beta1/accounts/${account.cosmos}`)).json();
  const signer = new EthNativeSigner(account, { rest: REST });
  const transport = await StargateClient.connect('https://rpc-testnet.qore.host');
  const res = await signer.signAndBroadcast(transport, {
    chainId: CHAIN_ID,
    accountNumber: BigInt(info.account.account_number),
    sequence: BigInt(info.account.sequence),
    fee: { amount: [{ denom: 'uqor', amount: '80000' }], gas: '600000' },
    messages: [
      openEvmWindowMsg({
        sender: account.cosmos,
        blocks,
        maxTxs,
        maxValue: String(Math.round(maxQor * 1e6)),
        ...(targets.length ? { allowedTargets: targets } : {}),
      }),
    ],
  });
  if (res.code !== 0) throw new Error(`window refused: code ${res.code} ${res.rawLog}`);
  return { hash: res.transactionHash, window: await fetchEvmWindow({ rest: REST, address: account.cosmos }) };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const [blocks, maxTxs, maxQor, ...targets] = process.argv.slice(2);
  const { account } = await loadAccount();
  const r = await openWindow(account, { blocks: Number(blocks), maxTxs: Number(maxTxs), maxQor: Number(maxQor), targets });
  console.log('window tx', r.hash, JSON.stringify(r.window, (_, v) => (typeof v === 'bigint' ? v.toString() : v)));
}
