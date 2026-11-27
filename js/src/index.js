import { parseAbi, defineChain, encodeAbiParameters, keccak256, sha256, parseEventLogs } from 'viem';

export const abi = parseAbi([
  'struct Pick { address provider; uint64 seq; }',
  'struct Request { address requester; uint64 round; uint32 callbackGas; uint8 status; bytes32 result; Pick[] picks; }',
  'function fee() view returns (uint256)',
  'function requestCount() view returns (uint256)',
  'function currentRound() view returns (uint64)',
  'function providers(address) view returns (bytes32 head, uint64 revealed, uint64 bound, uint64 nonce, bool dead)',
  'function revealedValue(address, uint64) view returns (bytes32)',
  'function drandRandomness(uint64) view returns (bytes32)',
  'function owed(address) view returns (uint256)',
  'function EXPIRY() view returns (uint64)',
  'function anchorMessage(address provider, bytes32 anchor, uint64 nonce) view returns (bytes)',
  'function resultOf(uint256 id) view returns (uint8 status, bytes32 result)',
  'function getRequest(uint256 id) view returns (Request)',
  'function request(address[] chosen, uint32 callbackGas, bytes32 tag) payable returns (uint256 id)',
  'function setAnchor(address provider, bytes32 anchor, bytes signature)',
  'function reveal(address provider, bytes32 value)',
  'function deliverRound(uint64 round, bytes signature)',
  'function fulfil(uint256 id)',
  'function expire(uint256 id)',
  'function withdraw()',
  'event Requested(uint256 indexed id, address indexed requester, uint64 round, bytes32 tag)',
  'event Fulfilled(uint256 indexed id, bytes32 result, bool callbackOk)',
]);

export const Status = { None: 0, Pending: 1, Fulfilled: 2, Expired: 3 };

export const testnet = defineChain({
  id: 9800,
  name: 'QoreChain Diana',
  nativeCurrency: { name: 'QOR', symbol: 'QOR', decimals: 18 },
  rpcUrls: { default: { http: ['https://evm-testnet.qore.host'] } },
});

export const TESTNET_QTUMD = '0x092f9764244b70231f78F1daDE1bbfF81b2EDd8C';

export const DRAND = {
  url: 'https://api.drand.sh/v2/beacons/evmnet',
  // Same beacon, other relays; api3 often serves a new round half a second sooner.
  mirrors: ['https://api.drand.sh/v2/beacons/evmnet', 'https://api3.drand.sh/v2/beacons/evmnet'],
  genesis: 1727521075,
  period: 3,
};

export const roundAt = (unixSeconds) => Math.floor((unixSeconds - DRAND.genesis) / DRAND.period) + 1;
export const roundTime = (round) => DRAND.genesis + (Number(round) - 1) * DRAND.period;

/** drand's stamp for `round` from the first relay that has it, or null if none has it yet. */
export async function fetchRound(round, urls = DRAND.mirrors) {
  const one = async (url) => {
    const res = await fetch(`${url}/rounds/${round}`);
    if (!res.ok) throw new Error(`${res.status}`);
    return `0x${(await res.json()).signature}`;
  };
  return Promise.any(urls.map(one)).catch(() => null);
}

/** Sends a request and returns its id and target round. Providers are sorted as the contract requires. */
export async function request({ walletClient, publicClient, qtumd = TESTNET_QTUMD, providers, callbackGas = 0, tag }) {
  const chosen = [...providers].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1));
  const fee = await publicClient.readContract({ address: qtumd, abi, functionName: 'fee' });
  const hash = await walletClient.writeContract({
    address: qtumd,
    abi,
    functionName: 'request',
    args: [chosen, callbackGas, tag ?? `0x${'00'.repeat(32)}`],
    value: fee,
  });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  const [event] = parseEventLogs({ abi, logs: receipt.logs, eventName: 'Requested' });
  return { id: event.args.id, round: event.args.round, hash };
}

export async function waitForResult({ publicClient, qtumd = TESTNET_QTUMD, id, timeoutMs = 120_000 }) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const [status, result] = await publicClient.readContract({ address: qtumd, abi, functionName: 'resultOf', args: [id] });
    if (status === Status.Fulfilled) return result;
    if (status === Status.Expired) throw new Error(`request ${id} expired`);
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`request ${id} not fulfilled in time`);
}

/**
 * Recomputes a result from what the contract stored: the drand randomness for the round and each provider's
 * revealed value. Returns the inputs so a page can show them.
 */
export async function checkResult({ publicClient, qtumd = TESTNET_QTUMD, id }) {
  const read = (functionName, args) => publicClient.readContract({ address: qtumd, abi, functionName, args });
  const r = await read('getRequest', [id]);
  if (r.status !== Status.Fulfilled) return { fulfilled: false };
  const randomness = await read('drandRandomness', [r.round]);
  const values = await Promise.all(r.picks.map((p) => read('revealedValue', [p.provider, p.seq])));
  const expected = keccak256(
    encodeAbiParameters([{ type: 'bytes32' }, { type: 'bytes32[]' }, { type: 'uint256' }], [randomness, values, id]),
  );
  const signature = await fetchRound(r.round);
  const drandMatches = signature !== null && sha256(signature) === randomness;
  return { fulfilled: true, matches: expected === r.result && drandMatches, drandMatches, result: r.result, round: r.round, randomness, picks: r.picks, values };
}
