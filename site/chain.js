import { createPublicClient, http, keccak256, parseAbi, toBytes } from 'viem';
import { testnet, TESTNET_QTUMD, TESTNET_VERSIONS } from '../js/src/index.js';

export * from '../js/src/index.js';

export const BOT = location.hostname === 'localhost' ? 'http://localhost:8787' : 'https://qtumd-bot.linkdrop-raw.workers.dev';
export const publicClient = createPublicClient({ chain: testnet, transport: http(undefined, { batch: true }) });
export const qtumd = TESTNET_QTUMD;
export const isOurs = (address) => TESTNET_VERSIONS.some((v) => v.toLowerCase() === address?.toLowerCase());

// The two example apps on testnet. Both ask Qtumd for a number with 60,000 gas for their callback.
export const COINFLIP = '0x08bFE69d2E630930847754B819B4Ca0008640908';
export const NFT = '0x6fA45DB87D72fCc35195EB113bEa9A8bfF6752E8';
export const APP_CALLBACK_GAS = 60_000;
export const appAbi = parseAbi([
  'function flip() payable returns (uint256)',
  'function mint() payable returns (uint256)',
  'function tokenOfRequest(uint256) view returns (uint256)',
  'event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)',
]);
export const heads = (result) => BigInt(result) % 2n === 0n;
// A result is a 78-digit number; the first and last digits are enough to see it, and the last shows even or odd.
export const digits = (result) => {
  const d = BigInt(result).toString();
  return d.length > 12 ? `${d.slice(0, 5)}…${d.slice(-5)}` : d;
};
// Same tiers as RarityNFT.onRandom: result mod 100.
export const TIERS = [[60, 'Common', '0 to 59'], [90, 'Rare', '60 to 89'], [99, 'Epic', '90 to 98'], [100, 'Legendary', '99']];
export const tierOf = (result) => {
  const roll = Number(BigInt(result) % 100n);
  const i = TIERS.findIndex(([below]) => roll < below);
  return { roll, i, name: TIERS[i][1], range: TIERS[i][2] };
};

export const short = (hex) => `${hex.slice(0, 8)}…${hex.slice(-4)}`;
// Invisible characters, spacing, case and order never change a list, so a host cannot make a new tag for the
// same names, or pick the winner by reordering them.
export const listTag = (names) => keccak256(toBytes(names.map((s) => s.toLowerCase()).join('\n')));
export function cleanNames(text) {
  const seen = new Set();
  return text
    .normalize('NFKC')
    .replace(/[\p{Default_Ignorable_Code_Point}\u2800]/gu, '')
    .split('\n')
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s && !seen.has(s.toLowerCase()) && seen.add(s.toLowerCase()))
    .sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1));
}
