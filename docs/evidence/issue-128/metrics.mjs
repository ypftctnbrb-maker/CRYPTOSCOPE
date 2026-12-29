import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { createWriteStream, readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { rankAssetSources, searchAssets } from '../../../assets/venue-catalogue.mjs';
import { spotChartExclusions } from '../../../assets/spot-chart-exclusions.mjs';
import { bybitAdapter } from '../../../assets/bybit-market.mjs';
import { okxAdapter, resolveOkxContract } from '../../../assets/okx-market.mjs';
import { bitfinexAdapter } from '../../../assets/bitfinex-market.mjs';
import { hyperliquidAdapter } from '../../../assets/hyperliquid-market.mjs';
import { mexcAdapter } from '../../../assets/mexc-market.mjs';
import { aggregateCvd } from '../../../assets/numeric-cvd.mjs';
import { valuationId } from '../../../assets/asset-valuation-ids.mjs';

const [destination, mode = 'all'] = process.argv.slice(2);
if (!destination || !['all', 'cvd', 'cap-retry'].includes(mode)) {
  throw Error('Usage: node --use-env-proxy metrics.mjs <output.jsonl> [all|cvd|cap-retry]');
}
const out = createWriteStream(destination, { flags: 'wx' });
const origin = 'https://cryptoscope-preview-99.wr76j56yrh.chatgpt.site';
const read = file => JSON.parse(readFileSync(new URL('../../../assets/' + file, import.meta.url), 'utf8'));
const assets = searchAssets(read('venue-catalogue.json').catalogue, '', { limit: Infinity, minCapUsd: 1_000_000,
  caps: read('market-cap-snapshot.json').assets, excluded: new Set(Object.keys(spotChartExclusions)) }).assets;
if (assets.length !== 994) throw Error('Expected 994 public catalogue assets');
const adapters = { bybit: bybitAdapter, okx: okxAdapter, bitfinex: bitfinexAdapter,
  hyperliquid: hyperliquidAdapter, mexc: mexcAdapter };
const gap = { bybit: 700, okx: 650, bitfinex: 3300, hyperliquid: 900, mexc: 850, cap: mode === 'cap-retry' ? 22000 : 6500 };
const ready = {};
const pause = {};
const iso = () => new Date().toISOString();
async function emit(row) { if (!out.write(JSON.stringify(row) + '\n')) await once(out, 'drain'); }

async function get(venue, url, body, requests, signal) {
  while (true) {
    const now = Date.now();
    const wait = Math.max(ready[venue] ?? 0, pause[venue] ?? 0) - now;
    if (wait <= 0) { ready[venue] = now + gap[venue]; break; }
    await sleep(wait, undefined, { signal });
  }
  const start = Date.now();
  const record = { url, at: new Date(start).toISOString(), ...(body && { body }) };
  requests.push(record);
  const timeout = AbortSignal.timeout(10000);
  try {
    const response = await fetch(url, { redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      method: body ? 'POST' : 'GET', ...(body && { body: JSON.stringify(body) }),
      headers: { origin, accept: 'application/json', ...(body && { 'content-type': 'application/json' }) } });
    record.http = response.status;
    record.cors = response.headers.get('access-control-allow-origin');
    record.serverDate = response.headers.get('date');
    const after = response.headers.get('retry-after');
    if (response.status === 429) {
      const wait = /^\d+$/.test(after ?? '') ? Number(after) * 1000 : Date.parse(after) - Date.now();
      pause[venue] = Date.now() + Math.max(30000, Number.isFinite(wait) ? wait : 0);
      record.retryAfter = after;
    }
    const text = await response.text();
    record.sha256 = createHash('sha256').update(text).digest('hex');
    if (!response.ok) throw Error('HTTP ' + response.status);
    const data = JSON.parse(text);
    if (data.retCode === 10006) pause[venue] = Date.now() + 30000;
    return data;
  } catch (err) { record.error = (err.cause?.code || err.message).slice(0, 180); throw err; }
  finally { record.latencyMs = Date.now() - start; }
}

const tickers = {
  bybit: ['https://api.bybit.com/v5/market/tickers?category=spot', null,
    data => new Map(data.result.list.map(row => [row.symbol, [Number(row.lastPrice), Number(data.time)]]))],
  okx: ['https://www.okx.com/api/v5/market/tickers?instType=SPOT', null,
    data => new Map(data.data.map(row => [row.instId, [Number(row.last), Number(row.ts)]]))],
  bitfinex: ['https://api-pub.bitfinex.com/v2/tickers?symbols=ALL', null,
    data => new Map(data.map(row => [row[0].slice(1), [Number(row[7]), null]]))],
  hyperliquid: ['https://api.hyperliquid.xyz/info', { type: 'allMids' },
    data => new Map(Object.entries(data).map(([symbol, price]) => [symbol, [Number(price), null]]))],
  mexc: ['https://api.mexc.com/api/v3/ticker/24hr', null,
    data => new Map(data.map(row => [row.symbol, [Number(row.lastPrice), Number(row.closeTime)]]))],
};

async function prices() {
  const inventories = await Promise.all(Object.entries(tickers).map(async ([venue, [url, body, normalize]]) => {
    const requests = [];
    try {
      const rows = normalize(await get(venue, url, body, requests));
      await emit({ inventory: 'spot_price', venue, rows: rows.size, requests });
      return [venue, rows];
    } catch (error) {
      await emit({ inventory: 'spot_price', venue, error: error.message, requests });
      return [venue, new Map()];
    }
  }));
  const marketRows = Object.fromEntries(inventories);
  for (const asset of assets) {
    const results = rankAssetSources(asset, 'spot').flatMap(market => {
      const item = marketRows[market.venue]?.get(market.id);
      return item?.[0] > 0 && Number.isFinite(item[0]) ? [{ venue: market.venue, symbol: market.id,
        unit: market.quote, value: item[0], observedMs: item[1] }] : [];
    });
    await emit({ asset: asset.canonicalId, metric: 'spot_price', status: results.length ? 'PASS' : 'UNAVAILABLE',
      values: results, observedAt: iso() });
  }
}

async function capitalization(source = assets) {
  const width = 35;
  for (let i = 0; i < source.length; i += width) {
    const batch = source.slice(i, i + width);
    const requests = [];
    const url = new URL('https://api.coingecko.com/api/v3/simple/price');
    url.search = new URLSearchParams({ ids: batch.map(asset => valuationId(asset.canonicalId)).join(','), vs_currencies: 'usd',
      include_market_cap: 'true', include_last_updated_at: 'true' });
    let values, error;
    try { values = await get('cap', url.href, null, requests); } catch (err) { error = err.message; }
    await emit({ inventory: 'capitalization', ids: batch.length, requests });
    const observed = Date.now();
    for (const asset of batch) {
      const record = values?.[valuationId(asset.canonicalId)];
      const cap = record?.usd_market_cap;
      const timestamp = Number(record?.last_updated_at) * 1000;
      const fresh = Number.isFinite(cap) && cap > 0 && timestamp - observed <= 30000 && observed - timestamp <= 300000;
      await emit({ asset: asset.canonicalId, metric: 'capitalization', status: fresh ? 'PASS' : 'UNAVAILABLE',
        value: Number.isFinite(cap) && cap > 0 ? cap : null, timestamp: Number.isFinite(timestamp) ? timestamp : null,
        observed, reason: fresh ? null : error ?? (record ? 'stale, invalid, or missing quote' : 'no matching canonical asset') });
    }
  }
}

async function selectedMetric(metric, marketType) {
  const jobs = new Map(Object.keys(adapters).map(venue => [venue, []]));
  for (const asset of assets) {
    const ranked = rankAssetSources(asset, marketType).filter(market => jobs.has(market.venue));
    const sources = metric === 'cvd' ? ranked.filter(market => market.quote === 'USD') : ranked;
    const [market] = sources;
    if (market) jobs.get(market.venue).push({ asset: asset.canonicalId, market, sources });
    else await emit({ asset: asset.canonicalId, metric, type: marketType, status: 'UNAVAILABLE',
      reason: metric === 'cvd' ? 'no verified native USD market of this type' : 'no verified active perpetual contract' });
  }
  await Promise.all([...jobs].map(async ([venue, markets]) => {
    for (const { asset, market, sources } of markets) {
      const requests = [];
      const signal = new AbortController().signal;
      let contributingVenues;
      let value, error;
      const adapterFor = async market => {
        const read = (url, signal, body) => get(market.venue, url, body, requests, signal);
        const instrument = market.venue === 'okx' && marketType === 'perp'
          ? await resolveOkxContract(market, signal, read) : market;
        return adapters[market.venue](instrument, read);
      };
      try {
        if (metric === 'cvd') {
          const end = Date.now();
          const unique = new Map();
          for (const source of sources) if (!unique.has(source.venue)) unique.set(source.venue, source);
          const settlements = await Promise.allSettled([...unique.values()].map(async market => ({
            market, snapshot: await (await adapterFor(market)).getTrades(signal),
          })));
          const samples = settlements.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
          const { value: cvd, venues } = aggregateCvd(samples, marketType, end - 300000, end);
          contributingVenues = venues;
          value = { value: cvd, unit: 'USD', timestamp: end,
            sampledTrades: samples.reduce((total, { snapshot }) => total + snapshot.trades.length, 0) };
        } else {
          const adapter = await adapterFor(market);
          value = await (metric === 'oi' ? adapter.getOI(signal) : adapter.getFunding(signal));
        }
      } catch (err) { error = err.message.slice(0, 180); }
      await emit({ asset, venue, symbol: market.id, type: marketType, metric,
        status: Number.isFinite(value?.value) ? 'PASS' : 'UNAVAILABLE',
        observedAt: iso(), value: value?.value ?? null, unit: value?.unit, timestamp: value?.timestamp,
        sampledTrades: value?.sampledTrades, contributingVenues, requests,
        reason: error ?? (Number.isFinite(value?.value) ? null : 'no validated value in observation window') });
    }
  }));
}

console.error(JSON.stringify({ started: iso(), assets: assets.length, mode }));
const cvd = () => Promise.all([selectedMetric('cvd', 'spot'), selectedMetric('cvd', 'perp')]);
if (mode === 'cvd') await cvd();
else if (mode === 'cap-retry') {
  const ids = new Set(readFileSync(process.env.BASELINE_METRICS ?? '', 'utf8').trim().split('\n')
    .map(line => JSON.parse(line)).filter(row => row.metric === 'capitalization' && row.status !== 'PASS')
    .map(row => row.asset));
  await capitalization(assets.filter(asset => ids.has(asset.canonicalId)));
}
else await Promise.all([prices(), capitalization(), cvd(), (async () => {
  await selectedMetric('oi', 'perp');
  await selectedMetric('funding', 'perp');
})()]);
out.end(JSON.stringify({ summary: { finished: iso(), assets: assets.length } }) + '\n');
await once(out, 'finish');
