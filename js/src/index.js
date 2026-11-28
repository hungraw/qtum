import { parseAbi, defineChain, encodeAbiParameters, keccak256, sha256, parseEventLogs } from 'viem';

export const abi = parseAbi([
  'struct Pick { address provider; uint64 seq; }',
  'struct Request { address requester; uint64 round; uint32 callbackGas; uint8 status; bytes32 result; Pick[] picks; }',
  'function fee() view returns (uint256)',
  'function quote(uint32 callbackGas) view returns (uint256)',
  'function firstWithTag(bytes32 tag) view returns (uint256)',
  'function requestCount() view returns (uint256)',
  'function currentRound() view returns (uint64)',
  'function providers(address) view returns (bytes32 head, uint64 revealed, uint64 bound, uint64 nonce, uint64 boundUntil)',
  'function revealedValue(address, uint64) view returns (bytes32)',
  'function revealedAt(address, uint64) view returns (uint64)',
  'function getDefaults() view returns (address[])',
  'function drandRandomness(uint64) view returns (bytes32)',
  'function owed(address) view returns (uint256)',
  'function anchorMessage(address provider, bytes32 anchor, uint64 nonce) view returns (bytes)',
  'function resultOf(uint256 id) view returns (uint8 status, bytes32 result)',
  'function getRequest(uint256 id) view returns (Request)',
  'function request(uint32 callbackGas, bytes32 tag) payable returns (uint256 id)',
  'function requestWith(address[] chosen, uint32 callbackGas, bytes32 tag) payable returns (uint256 id)',
  'function setAnchor(address provider, bytes32 anchor, bytes signature)',
  'function reveal(address provider, uint64 fromSeq, bytes32[] values)',
  'function deliverRound(uint64 round, bytes signature)',
  'function fulfil(uint256 id)',
  'function withdraw()',
  'event Requested(uint256 indexed id, address indexed requester, uint64 round, bytes32 indexed tag)',
  'event Fulfilled(uint256 indexed id, bytes32 result, uint256 counted, bool callbackOk)',
]);

export const Status = { None: 0, Pending: 1, Fulfilled: 2 };
const ZERO = `0x${'00'.repeat(32)}`;

export const testnet = defineChain({
  id: 9800,
  name: 'QoreChain Diana',
  nativeCurrency: { name: 'QOR', symbol: 'QOR', decimals: 18 },
  rpcUrls: { default: { http: ['https://evm-testnet.qore.host'] } },
});

export const TESTNET_QTUMD = '0xb6EAFf4a525E711Cb90bf9DD57c389390a748386';
// Every Qtumd version still checkable with this library, newest first. A check page should refuse any other address.
export const TESTNET_VERSIONS = [TESTNET_QTUMD, '0x5Fa6b75192294aceA55baAF128A9Dae43FE49984'];

export const DRAND = {
  url: 'https://api.drand.sh/v2/beacons/evmnet',
  // Same beacon, other relays; api3 often serves a new round half a second sooner.
  mirrors: ['https://api.drand.sh/v2/beacons/evmnet', 'https://api3.drand.sh/v2/beacons/evmnet'],
  genesis: 1727521075,
  period: 3,
};

export const roundAt = (unixSeconds) => Math.floor((unixSeconds - DRAND.genesis) / DRAND.period) + 1;
export const roundTime = (round) => DRAND.genesis + (Number(round) - 1) * DRAND.period;
// Same rule as the contract: a reveal counts if its block is stamped at least LAG_MARGIN seconds before the round.
export const LAG_MARGIN = 3;
export const revealDeadline = (round) => roundTime(round) - LAG_MARGIN;

/** drand's stamp for `round` from the first relay that has it, or null if none has it yet. */
export async function fetchRound(round, urls = DRAND.mirrors) {
  const one = async (url) => {
    const res = await fetch(`${url}/rounds/${round}`, { signal: AbortSignal.timeout(1000) });
    if (!res.ok) throw new Error(`${res.status}`);
    return `0x${(await res.json()).signature}`;
  };
  return Promise.any(urls.map(one)).catch(() => null);
}

/** Sends a request and returns its id and target round. Without `providers` it uses the contract's defaults. */
export async function request({ walletClient, publicClient, qtumd = TESTNET_QTUMD, providers, callbackGas = 0, tag = ZERO }) {
  const fee = await publicClient.readContract({ address: qtumd, abi, functionName: 'quote', args: [callbackGas] });
  const sorted = providers && [...providers].sort((a, b) => (BigInt(a) < BigInt(b) ? -1 : 1));
  const hash = await walletClient.writeContract({
    address: qtumd,
    abi,
    ...(sorted ? { functionName: 'requestWith', args: [sorted, callbackGas, tag] } : { functionName: 'request', args: [callbackGas, tag] }),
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
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`request ${id} not fulfilled in time`);
}

/**
 * The chain part of a request's inputs: its round and each provider's value if its reveal counted (zero if not).
 * Null until a block is stamped after the reveal deadline, since until then a later block could still add a value.
 * That happens a couple of seconds before the round itself is out.
 */
export async function readInputs({ publicClient, qtumd = TESTNET_QTUMD, id }) {
  const block = await publicClient.getBlock();
  const read = (functionName, args) => publicClient.readContract({ address: qtumd, abi, functionName, args, blockNumber: block.number });
  const r = await read('getRequest', [id]);
  const deadline = BigInt(revealDeadline(r.round));
  if (r.status === Status.None || block.timestamp <= deadline) return null;
  const values = await Promise.all(
    r.picks.map(async (p) => {
      const [value, at] = await Promise.all([read('revealedValue', [p.provider, p.seq]), read('revealedAt', [p.provider, p.seq])]);
      return at !== 0n && at <= deadline ? value : ZERO;
    }),
  );
  return { round: r.round, picks: r.picks, values };
}

/**
 * Works out a request's result from public data, without waiting for the contract to write it: drand's signature
 * for the round and the inputs from `readInputs` (read here if not given). Null until both exist.
 */
export async function computeResult({ publicClient, qtumd = TESTNET_QTUMD, id, inputs }) {
  inputs ??= await readInputs({ publicClient, qtumd, id });
  if (!inputs) return null;
  const signature = await fetchRound(inputs.round);
  if (!signature) return null;
  const randomness = sha256(signature);
  const result = keccak256(encodeAbiParameters([{ type: 'bytes32' }, { type: 'bytes32[]' }, { type: 'uint256' }], [randomness, inputs.values, id]));
  return { ...inputs, result, randomness };
}

/** Recomputes a fulfilled request's result from public data and compares it, and the drand randomness, with what the contract stored. */
export async function checkResult({ publicClient, qtumd = TESTNET_QTUMD, id }) {
  // Independent reads run side by side: each is a round trip to the node.
  const [[status, stored], inputs] = await Promise.all([
    publicClient.readContract({ address: qtumd, abi, functionName: 'resultOf', args: [id] }),
    readInputs({ publicClient, qtumd, id }),
  ]);
  if (status !== Status.Fulfilled || !inputs) return { fulfilled: false };
  const [own, storedRandomness] = await Promise.all([
    computeResult({ publicClient, qtumd, id, inputs }),
    publicClient.readContract({ address: qtumd, abi, functionName: 'drandRandomness', args: [inputs.round] }),
  ]);
  if (!own) throw new Error('drand did not answer; try again');
  const drandMatches = storedRandomness === own.randomness;
  return { fulfilled: true, ...own, drandMatches, matches: drandMatches && own.result === stored, result: stored };
}
