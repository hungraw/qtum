import { createPublicClient, http, keccak256, toBytes } from 'viem';
import { testnet, TESTNET_QTUMD, TESTNET_VERSIONS } from '../js/src/index.js';

export * from '../js/src/index.js';

export const BOT = location.hostname === 'localhost' ? 'http://localhost:8787' : 'https://qtumd-bot.linkdrop-raw.workers.dev';
export const publicClient = createPublicClient({ chain: testnet, transport: http(undefined, { batch: true }) });
export const qtumd = TESTNET_QTUMD;
export const isOurs = (address) => TESTNET_VERSIONS.some((v) => v.toLowerCase() === address?.toLowerCase());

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
