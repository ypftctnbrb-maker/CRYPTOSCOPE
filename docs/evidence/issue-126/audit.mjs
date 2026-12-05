import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createWriteStream, mkdirSync, readFileSync } from 'node:fs';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as sleep } from 'node:timers/promises';
import { candleBucket, candlePlan, chartTimeframes, priceHistory } from '../../../assets/candle-history.mjs';
import { rankAssetSources, searchAssets } from '../../../assets/venue-catalogue.mjs';
import { bybitAdapter } from '../../../assets/bybit-market.mjs';
import { okxAdapter } from '../../../assets/okx-market.mjs';
import { bitfinexAdapter } from '../../../assets/bitfinex-market.mjs';
import { hyperliquidAdapter } from '../../../assets/hyperliquid-market.mjs';
import { mexcAdapter } from '../../../assets/mexc-market.mjs';

const run = promisify(execFile);
const origin = 'https://cryptoscope-preview-99.wr76j56yrh.chatgpt.site';
const adapters = { bybit: bybitAdapter, okx: okxAdapter, bitfinex: bitfinexAdapter,
  hyperliquid: hyperliquidAdapter, mexc: mexcAdapter };
const gaps = { bybit: 200, okx: 200, bitfinex: 2200, hyperliquid: 400, mexc: 180 };
const source = name => JSON.parse(readFileSync(new URL('../../../assets/' + name, import.meta.url)));
const seed = source('venue-catalogue.json').catalogue;
const caps = source('market-cap-snapshot.json').assets;
const assets = searchAssets(seed, '', { caps, minCapUsd: 1_000_000, limit: Infinity }).assets;
const destination = resolve(process.argv[2] ?? '');
const scope = process.argv[3] ?? 'preferred';
if (!process.argv[2] || !['preferred', 'each-venue', 'bitfinex-4h'].includes(scope)) {
  throw new Error('Usage: audit.mjs <directory> [preferred|each-venue|bitfinex-4h]');
}
if (assets.length !== 1000) throw new Error('Expected the initial 1000-asset seed');
mkdirSync(destination, { recursive: true });
const output = createWriteStream(resolve(destination, scope + '.jsonl'), { flags: 'wx' });
const attempted = Object.fromEntries(Object.keys(adapters).map(venue => [venue, 0]));
const gate = Object.fromEntries(Object.keys(adapters).map(venue => [venue, { next: 0, blockedUntil: 0 }]));
const corsReady = new Set(['bybit', 'okx', 'hyperliquid']);
const evidence = [];

async function emit(record) {
  if (!output.write(JSON.stringify(record) + '\n')) await once(output, 'drain');
}

async function enter(venue) {
  const state = gate[venue];
  while (true) {
    const wait = Math.max(state.next, state.blockedUntil) - Date.now();
    if (wait <= 0) {
      state.next = Date.now() + gaps[venue];
      return;
    }
    await sleep(wait);
  }
}

async function query(venue, url, body, info) {
  await enter(venue);
  const started = Date.now();
  attempted[venue]++;
  const request = { url, ...(body && { body }), at: new Date(started).toISOString() };
  info.push(request);
  const args = ['-4', '--proto', '=https', '-sS', '-i', '--connect-timeout', '6', '--max-time', '12',
    '-H', 'Origin: ' + origin, ...(body ? ['-H', 'Content-Type: application/json', '--data-binary', JSON.stringify(body)] : []), url];
  try {
    const { stdout } = await run('curl', args, { maxBuffer: 1024 * 1024 });
    const lastHeader = [...stdout.matchAll(/^HTTP\/\S+ (\d{3})[^\r\n]*\r?$/gm)].at(-1);
    if (!lastHeader) throw new Error('Missing HTTP response');
    const message = stdout.slice(lastHeader.index);
    const header = message.split(/\r?\n\r?\n/, 1)[0];
    const payload = message.slice(header.length).trim();
    request.http = Number(lastHeader[1]);
    request.cors = header.match(/^access-control-allow-origin:\s*(.+)$/im)?.[1].trim() ?? null;
    request.sha256 = createHash('sha256').update(payload).digest('hex');
    if (request.http === 429) {
      const retryAfter = header.match(/^retry-after:\s*(.+)$/im)?.[1].trim();
      const retry = /^\d+$/.test(retryAfter ?? '') ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now();
      gate[venue].blockedUntil = Date.now() + Math.max(30000, Number.isFinite(retry) ? retry : 0);
      request.retryAfter = retryAfter ?? null;
    }
    const parsed = JSON.parse(payload);
    request.api = parsed.retCode ?? parsed.code ?? null;
    if (venue === 'bybit' && request.api === 10006) gate[venue].blockedUntil = Date.now() + 30000;
    if (request.http !== 200) throw new Error('HTTP ' + request.http + ' ' + String(parsed.msg ?? parsed.message ?? '').slice(0, 100));
    return parsed;
  } catch (error) {
    request.error = error.message.slice(0, 200);
    throw error;
  } finally {
    request.ms = Date.now() - started;
  }
}

const jobs = [];
const allBindings = new Map();
const selected = new Map();
for (const asset of assets) {
  const ranked = rankAssetSources(asset, 'spot');
  const byVenue = new Map();
  for (const market of ranked) {
    if (!byVenue.has(market.venue)) byVenue.set(market.venue, []);
    byVenue.get(market.venue).push(market);
  }
  allBindings.set(asset.canonicalId, byVenue);
  const preferred = ranked.find(market => corsReady.has(market.venue)) ??
    ranked.find(market => market.venue === 'bitfinex') ?? ranked[0];
  selected.set(asset.canonicalId, preferred?.venue);
  for (const [venue, markets] of byVenue) {
    if (scope === 'preferred' && venue !== preferred?.venue) continue;
    if (scope === 'bitfinex-4h' && (venue !== 'bitfinex' || venue !== preferred?.venue)) continue;
    const market = markets[0];
    // Derived intervals that use the same native request share that response.
    const groups = new Map();
    for (const frame of chartTimeframes) {
      if (scope === 'bitfinex-4h' && frame !== 240) continue;
      const plan = candlePlan(venue, 'spot', frame);
      if (!groups.has(plan.minutes)) groups.set(plan.minutes, []);
      groups.get(plan.minutes).push(plan);
    }
    for (const [native, plans] of groups) jobs.push({ asset: asset.canonicalId, venue, market, plans, native });
  }
}
for (const [asset, venues] of allBindings) {
  await emit({ binding: asset, preferred: selected.get(asset), venues: Object.fromEntries([...venues].map(([venue, markets]) =>
    [venue, markets.map(({ id, base, quote, observedAt, stale }) => ({ id, base, quote, observedAt, stale }))])) });
}
console.error(JSON.stringify({ scope, assets: assets.length, jobs: jobs.length, observedAt: new Date().toISOString(),
  byVenue: Object.fromEntries(Object.keys(adapters).map(venue => [venue, jobs.filter(j => j.venue === venue).length])) }));

async function inspect(job) {
  const { asset, venue, market, plans, native } = job;
  const requests = [];
  const adapter = adapters[venue](market, (url, signal, body) => query(venue, url, body, requests));
  let snapshot, error;
  try {
    snapshot = await adapter.getCandles(undefined, native);
  } catch (failure) {
    error = failure.message.slice(0, 180);
  }
  const now = Math.floor(Date.now() / 1000);
  const cors = requests[0]?.cors;
  const metadata = { asset, venue, symbol: market.id, base: market.base, quote: market.quote, native, requests };
  const outcomes = plans.map(plan => {
    const rows = snapshot ? priceHistory(snapshot.candles, plan, now) : [];
    return { minutes: plan.requested, rows: rows.length, closed: rows.filter(row => !row.partial).length,
      first: rows[0]?.time, latest: rows.at(-1)?.time, current: rows.at(-1)?.time === candleBucket(now, plan.requested),
      status: error ? 'request_failed' : rows.length ? (cors === '*' || cors === origin ? 'history_cors' : 'history_needs_transport') : 'empty_or_incomplete',
      ...(error && { error }) };
  });
  await emit({ ...metadata, outcomes });
  for (const item of outcomes) evidence.push(item.status);
}

await Promise.all(Object.keys(adapters).map(async venue => {
  const queue = jobs.filter(job => job.venue === venue);
  let cursor = 0;
  await Promise.all(Array.from({ length: venue === 'bitfinex' ? 1 : 3 }, async () => {
    while (cursor < queue.length) await inspect(queue[cursor++]);
  }));
}));
await emit({ summary: { scope, assets: assets.length, requestCounts: attempted, status: Object.fromEntries(
  [...new Set(evidence)].map(status => [status, evidence.filter(item => item === status).length])) } });
output.end();
await once(output, 'finish');
