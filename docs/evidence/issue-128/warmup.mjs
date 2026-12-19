import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { bitfinexAdapter } from '../../../assets/bitfinex-market.mjs';
import { mexcAdapter } from '../../../assets/mexc-market.mjs';
import { candleDistance, candlePlan, mergeCandleHistory, priceHistory } from '../../../assets/candle-history.mjs';
import { indicatorDefinitions, indicatorHistory, validateIndicator } from '../../../assets/technical-indicators.mjs';

const [path] = process.argv.slice(2);
if (!path) throw Error('Usage: node --use-env-proxy warmup.mjs <built Worker.mjs>');
const { default: worker } = await import(pathToFileURL(path).href);
const origin = 'https://preview.local.test/';
const sha = (await (await worker.fetch(new Request(origin + 'preview-sha.txt'))).text()).trim();
const adapters = { bitfinex: bitfinexAdapter, mexc: mexcAdapter };
const requirements = Object.fromEntries(Object.entries(indicatorDefinitions).map(([id, { parameters }]) =>
  [id, indicatorHistory(id, validateIndicator(id, parameters.map(parameter => parameter.initial)))]));

for (const [venue, id, requested, quote] of [
  ['bitfinex', 'BTCUSD', 5, 'USD'], ['mexc', 'BTCUSDT', 5, 'USDT'], ['bitfinex', 'BTCUSD', 43200, 'USD'],
]) {
  const requests = [];
  const load = async address => {
    if (requests.length) await sleep(venue === 'bitfinex' ? 2400 : 400);
    const route = new URL(address, origin);
    const start = Date.now();
    const response = await worker.fetch(new Request(route));
    requests.push({ path: route.pathname + route.search, status: response.status, latencyMs: Date.now() - start,
      source: response.headers.get('x-market-source'), retryAfter: response.headers.get('retry-after') });
    if (!response.ok) throw Error('HTTP ' + response.status);
    return response.json();
  };
  const adapter = adapters[venue]({ venue, id, base: 'BTC', quote, type: 'spot' }, load, { candleRelay: true });
  const plan = candlePlan(venue, 'spot', requested);
  function contiguous(rows) {
    const completed = priceHistory(rows, plan).filter(row => !row.partial);
    let length = completed.length ? 1 : 0;
    for (let i = completed.length - 1; i > 0; i--) {
      if (candleDistance(completed[i - 1].time, completed[i].time, requested) !== 1) break;
      length++;
    }
    return length;
  }
  let initial = 0, final = 0, error;
  try {
    let rows = (await adapter.getCandles(undefined, plan.minutes)).candles;
    initial = contiguous(rows);
    final = initial;
    for (let page = 0; page < 8 && rows.length && final < requirements.ema; page++) {
      const first = rows[0].time;
      const older = (await adapter.getOlderCandles(first, undefined, plan.minutes)).filter(row => row.time < first);
      if (!older.length) break;
      rows = mergeCandleHistory(older, rows, plan.minutes);
      final = contiguous(rows);
    }
  } catch (caught) { error = caught.message; }
  const readiness = Object.fromEntries(Object.entries(requirements).map(([id, required]) =>
    [id, { required, status: final >= required ? 'PASS' : 'UNAVAILABLE' }]));
  console.log(JSON.stringify({ sha, venue, id, requested, initial, final, readiness, requests, error }));
}
