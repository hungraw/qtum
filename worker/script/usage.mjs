// Prints the bot's Cloudflare usage against the free-plan daily limits, using the wrangler login.
// Usage: node script/usage.mjs [hours back, default 24]
import { execFileSync } from 'node:child_process';

const hours = Number(process.argv[2] ?? 24);
const token = execFileSync('npx', ['wrangler', 'auth', 'token'], { encoding: 'utf8' }).trim().split('\n').pop();
const api = (path, body) =>
  fetch(`https://api.cloudflare.com/client/v4/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  }).then((r) => r.json());

const [account] = (await api('accounts')).result;
const end = new Date();
const start = new Date(end - hours * 3600_000);
const query = `query($a: String!, $s: Time!, $e: Time!) { viewer { accounts(filter: {accountTag: $a}) {
  w: workersInvocationsAdaptive(limit: 100, filter: {datetime_geq: $s, datetime_leq: $e}) { sum { requests errors } dimensions { coloCode eventType } }
  d: durableObjectsInvocationsAdaptiveGroups(limit: 100, filter: {datetime_geq: $s, datetime_leq: $e}) { sum { requests errors } dimensions { coloCode type } }
  p: durableObjectsPeriodicGroups(limit: 100, filter: {datetime_geq: $s, datetime_leq: $e}) { sum { duration rowsWritten exceededCpuErrors } }
} } }`;
const res = await api('graphql', { query, variables: { a: account.id, s: start.toISOString(), e: end.toISOString() } });
if (res.errors) throw new Error(JSON.stringify(res.errors));
const { w, d, p } = res.data.viewer.accounts[0];

const total = (rows, f) => rows.reduce((n, r) => n + r.sum[f], 0);
const perDay = (n) => Math.round((n * 24) / hours);
// Shorter windows are scaled up to a day, to read the current rate.
const line = (name, n, limit) =>
  console.log(`${name.padEnd(20)} ${String(n).padStart(9)}${hours < 24 ? `   about ${perDay(n)} a day` : ''}   free limit ${limit} a day`);

console.log(`${account.name}, last ${hours} h`);
line('Bot requests', total(d, 'requests'), 100_000);
line('Bot duration GB-s', Math.round(total(p, 'duration')), 13_000);
line('Rows written', total(p, 'rowsWritten'), 100_000);
line('Worker requests', total(w, 'requests'), 100_000);
console.log(`Errors: bot ${total(d, 'errors')}, worker ${total(w, 'errors')}; runs cut off for CPU: ${total(p, 'exceededCpuErrors')}`);
console.log('Where it ran:');
for (const r of [...d, ...w]) console.log(`  ${r.dimensions.coloCode}  ${r.dimensions.type ?? r.dimensions.eventType}  ${r.sum.requests}`);
