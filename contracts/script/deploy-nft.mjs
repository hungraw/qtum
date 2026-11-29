// Deploys the RarityNFT example against the current Qtumd and adds it to deployments/testnet.json.
// Needs an open window that allows contract creation.
import { readFileSync, writeFileSync } from 'node:fs';
import { ethers } from 'ethers';
import { loadAccount, RPC, RPC_HEADERS } from './account.mjs';

const file = new URL('../deployments/testnet.json', import.meta.url);
const deployments = JSON.parse(readFileSync(file));
const a = JSON.parse(readFileSync(new URL('../out/RarityNFT.sol/RarityNFT.json', import.meta.url)));
const { mnemonic } = await loadAccount();
const req = new ethers.FetchRequest(RPC);
for (const [k, v] of Object.entries(RPC_HEADERS)) req.setHeader(k, v);
const wallet = ethers.Wallet.fromPhrase(mnemonic, new ethers.JsonRpcProvider(req, 9800, { staticNetwork: true }));

const c = await new ethers.ContractFactory(a.abi, a.bytecode.object, wallet).deploy(deployments.qtumd.address);
const receipt = await c.deploymentTransaction().wait();
deployments.rarityNFT = { address: await c.getAddress(), tx: receipt.hash, block: receipt.blockNumber };
writeFileSync(file, JSON.stringify(deployments, null, 2) + '\n');
console.log('RarityNFT', deployments.rarityNFT);
