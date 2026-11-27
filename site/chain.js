import { createPublicClient, http, keccak256, toBytes } from 'viem';
import { testnet, TESTNET_QTUMD } from '../js/src/index.js';

export * from '../js/src/index.js';

export const BOT = location.hostname === 'localhost' ? 'http://localhost:8787' : 'https://qtumd-bot.linkdrop-raw.workers.dev';
export const publicClient = createPublicClient({ chain: testnet, transport: http(undefined, { batch: true }) });
export const qtumd = TESTNET_QTUMD;

export const short = (hex) => `${hex.slice(0, 8)}…${hex.slice(-4)}`;
export const listTag = (names) => keccak256(toBytes(names.join('\n')));
export const cleanNames = (text) => text.split('\n').map((s) => s.trim()).filter(Boolean);
