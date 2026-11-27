// Deploys Qtumd and the CoinFlip example to testnet. Needs an open, unscoped window.
import { readFileSync, writeFileSync } from 'node:fs';
import { ethers } from 'ethers';
import { loadAccount, RPC, RPC_HEADERS } from './account.mjs';

const FEE = ethers.parseEther('0.05');
// Charged per unit of callback gas; above the testnet gas price (112.5 gwei on 2026-11-27).
const CALLBACK_GAS_PRICE = ethers.parseUnits('150', 'gwei');
// The bot's two providers, sorted as the contract requires. The deployer is the admin who can propose new ones.
const DEFAULTS = ['0x066501a147bF2C161B2B957d1201BAFf8e34caF9', '0x3384dEb6de3F86eAE7da63fab5C2F712051882A3'];
const artifact = (name) => JSON.parse(readFileSync(new URL(`../out/${name}.sol/${name}.json`, import.meta.url)));

const { mnemonic } = await loadAccount();
const req = new ethers.FetchRequest(RPC);
for (const [k, v] of Object.entries(RPC_HEADERS)) req.setHeader(k, v);
const provider = new ethers.JsonRpcProvider(req, 9800, { staticNetwork: true });
const wallet = ethers.Wallet.fromPhrase(mnemonic, provider);

async function deploy(name, args) {
  const a = artifact(name);
  const c = await new ethers.ContractFactory(a.abi, a.bytecode.object, wallet).deploy(...args);
  const receipt = await c.deploymentTransaction().wait();
  console.log(name, await c.getAddress(), 'tx', receipt.hash, 'gas', receipt.gasUsed.toString());
  return { address: await c.getAddress(), tx: receipt.hash, block: receipt.blockNumber };
}

const qtumd = await deploy('Qtumd', [FEE, CALLBACK_GAS_PRICE, wallet.address, DEFAULTS]);
const coinFlip = await deploy('CoinFlip', [qtumd.address]);
writeFileSync(
  new URL('../deployments/testnet.json', import.meta.url),
  JSON.stringify({ chainId: 9800, fee: FEE.toString(), callbackGasPrice: CALLBACK_GAS_PRICE.toString(), admin: wallet.address, defaults: DEFAULTS, qtumd, coinFlip }, null, 2) + '\n',
);
