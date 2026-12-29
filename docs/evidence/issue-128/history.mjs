import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { createWriteStream, readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { gunzipSync } from 'node:zlib';
import { candleBucket, candlePlan, priceHistory } from '../../../assets/candle-history.mjs';
import { bybitAdapter } from '../../../assets/bybit-market.mjs';
import { okxAdapter } from '../../../assets/okx-market.mjs';
import { bitfinexAdapter } from '../../../assets/bitfinex-market.mjs';
import { hyperliquidAdapter } from '../../../assets/hyperliquid-market.mjs';
import { mexcAdapter } from '../../../assets/mexc-market.mjs';

const curl = promisify(execFile);
const adapters = { bybit: bybitAdapter, okx: okxAdapter, bitfinex: bitfinexAdapter,
  hyperliquid: hyperliquidAdapter, mexc: mexcAdapter };
const [path, runMode = 'baseline'] = process.argv.slice(2);
if (!path || !['baseline', 'recheck', 'published-full'].includes(runMode)) {
  throw Error('Usage: history.mjs <output.jsonl> [baseline|recheck|published-full]');
}
const origin = 'https://cryptoscope-preview-99.wr76j56yrh.chatgpt.site';
const budgetMs = {
  bybit: 260, okx: 240, bitfinex: 2300, hyperliquid: 410, mexc: 350,
  'worker-mexc': 230, 'worker-bitfinex': 2400,
};
const ledger = gunzipSync(readFileSync(new URL('../issue-126/venue-coverage.tsv.gz', import.meta.url)))
  .toString('utf8').trim().split('\n').slice(1);
const verified = new Map();
const census = gunzipSync(readFileSync(new URL('../issue-126/spot-census.jsonl.gz', import.meta.url)))
  .toString('utf8').trim().split('\n').map(row => JSON.parse(row));
for (const asset of census) for (const [venue, record] of Object.entries(asset.venues)) {
  for (const market of record.active) verified.set([asset.asset, venue, market.id].join('|'), market);
}
const work = new Map();
const parseKey = (asset, venue, frame, transport) => [asset, venue, frame, transport].join('|');
const retryRows = runMode === 'recheck'
  ? new Set(readFileSync(process.env.BASELINE ?? '', 'utf8').trim().split('\n').map(line => JSON.parse(line))
    .flatMap(row => (row.outcomes ?? []).filter(x => x.status !== 'PASS').map(x =>
      parseKey(row.asset, row.venue, x.minutes, row.transport))))
  : null;

for (const line of ledger) {
  const [asset, ticker, frameText, venue, visibility, binding, status, symbols] = line.split('\t');
  if (visibility !== 'visible' || !['history_cors', 'history_needs_transport', 'alternative_not_probed'].includes(status)) continue;
  const symbol = symbols.split(',')[0];
  const market = verified.get([asset, venue, symbol].join('|'));
  if (!market) throw Error('Missing verified spot binding for ' + JSON.stringify({ asset, venue, symbol }));
  const plan = candlePlan(venue, 'spot', Number(frameText));
  const needsRelay = ['mexc', 'bitfinex'].includes(venue);
  const transports = runMode === 'baseline'
    ? needsRelay ? ['direct', 'worker'] : ['direct']
    : [needsRelay ? 'worker' : 'direct'];
  for (const transport of transports) {
    if (retryRows && !retryRows.has(parseKey(asset, venue, plan.requested, transport))) continue;
    const key = [asset, venue, symbol, plan.minutes, transport].join('|');
    if (!work.has(key)) work.set(key, { asset, ticker, market: { ...market, venue, type: 'spot' },
      native: plan.minutes, transport, plans: [] });
    work.get(key).plans.push({ ...plan, role: status === 'alternative_not_probed' ? 'reserve' : 'preferred', binding });
  }
}
const tasks = [...work.values()];
const queueName = task => (task.transport === 'worker' ? 'worker-' : '') + task.market.venue;
const state = Object.fromEntries(Object.keys(budgetMs).map(venue => [venue, { next: 0, retry: 0 }]));
const out = createWriteStream(path, { flags: 'wx' });
const started = new Date().toISOString();
const attempted = {};
console.error(JSON.stringify({ started, runMode, requests: tasks.length, byQueue: Object.fromEntries(
  Object.keys(budgetMs).map(key => [key, tasks.filter(task => queueName(task) === key).length])) }));

async function gate(name) {
  const slot = state[name];
  while (true) {
    const now = Date.now();
    const wait = Math.max(slot.next, slot.retry) - now;
    if (wait <= 0) { slot.next = now + budgetMs[name]; return; }
    await sleep(wait);
  }
}
function backoff(name, value) {
  const now = Date.now();
  const wait = /^\d+$/.test(value ?? '') ? Number(value) * 1000 : Date.parse(value) - now;
  state[name].retry = Math.max(state[name].retry, now + Math.max(30000, Number.isFinite(wait) ? wait : 0));
}
async function observe(job) {
  const { asset, ticker, market, native, transport, plans } = job;
  const name = queueName(job);
  const requests = [];
  async function read(address, signal, body) {
    await gate(name);
    attempted[name] = (attempted[name] ?? 0) + 1;
    const url = new URL(address, origin + '/');
    const at = Date.now();
    const record = { at: new Date(at).toISOString(), url: url.href, ...(body && { body }) };
    requests.push(record);
    const args = ['-4', '--proto', '=https', '-sS', '-i', '--connect-timeout', '6', '--max-time', '11',
      '-H', 'Origin: ' + origin, ...(body ? ['-H', 'Content-Type: application/json', '--data-binary', JSON.stringify(body)] : []), url.href];
    try {
      const { stdout } = await curl('curl', args, { maxBuffer: 1024 * 1024, signal });
      const status = [...stdout.matchAll(/^HTTP\/\S+ (\d{3})[^\r\n]*\r?$/gm)].at(-1);
      if (!status) throw Error('missing HTTP response');
      const response = stdout.slice(status.index);
      const header = response.split(/\r?\n\r?\n/, 1)[0];
      const payload = response.slice(header.length).trim();
      function headerValue(field) {
        return header.match(new RegExp('^' + field + ':\\s*(.+)$', 'im'))?.[1].trim() ?? null;
      }
      record.http = Number(status[1]);
      record.cors = headerValue('access-control-allow-origin');
      record.retryAfter = headerValue('retry-after');
      record.reportedSource = headerValue('x-market-source');
      record.sha256 = createHash('sha256').update(payload).digest('hex');
      if (record.http === 429) backoff(name, record.retryAfter);
      if (record.http !== 200) throw Error('HTTP ' + record.http + ' ' + payload.slice(0, 100));
      if (transport === 'worker' && record.reportedSource !== market.venue) throw Error('missing authenticated route provenance');
      const value = JSON.parse(payload);
      record.api = value.retCode ?? value.code ?? null;
      if (record.api === 10006) backoff(name, null);
      return value;
    } catch (err) {
      record.error = err.message.slice(0, 180);
      throw err;
    } finally { record.latencyMs = Date.now() - at; }
  }
  const adapter = adapters[market.venue](market, read, { candleRelay: transport === 'worker' });
  let snapshot, error;
  try { snapshot = await adapter.getCandles(undefined, native); } catch (err) { error = err.message.slice(0, 180); }
  const now = Math.floor(Date.now() / 1000);
  const last = requests.at(-1);
  const outcomes = plans.map(plan => {
    const rows = snapshot ? priceHistory(snapshot.candles, plan, now) : [];
    const status = rows.length ? 'PASS' : last?.http >= 400 && last.http < 500 ? 'UNAVAILABLE' : error ? 'FAIL' : 'UNAVAILABLE';
    return { minutes: plan.requested, role: plan.role, status,
      reason: error ?? (rows.length ? undefined : 'no validated complete or current candles'),
      rows: rows.length, closed: rows.filter(row => !row.partial).length, latest: rows.at(-1)?.time,
      current: rows.at(-1)?.time === candleBucket(now, plan.requested) };
  });
  const line = { asset, ticker, venue: market.venue, symbol: market.id, quote: market.quote, native, transport, requests, outcomes };
  if (!out.write(JSON.stringify(line) + '\n')) await once(out, 'drain');
}
await Promise.all(Object.keys(budgetMs).map(async queue => {
  const list = tasks.filter(task => queueName(task) === queue);
  let index = 0;
  await Promise.all(Array.from({ length: queue.includes('bitfinex') ? 1 : 3 }, async () => {
    while (index < list.length) await observe(list[index++]);
  }));
}));
out.end(JSON.stringify({ summary: { runMode, started, ended: new Date().toISOString(), attempted } }) + '\n');
await once(out, 'finish');
