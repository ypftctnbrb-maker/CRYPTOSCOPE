import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as numeric from '../assets/numeric-cvd.mjs';

const min = 60_000;
const end = Date.UTC(2026, 11, 8, 12);
const quote = 'USDT';
const spot = { base: 'BTC', type: 'spot', quote };
const windows = [5, 15, 30, 60, 240, 360, 1440, 10080];
const row = (time, buy, sell) => ({ time, buy, sell, count: 2 });

test('eight comparable windows carry buy, sell, delta, total, shares and source coverage', () => {
  const rows = Array.from({ length: 10080 }, (_, i) => row(end - (i + 1) * min, '4.25', '3'));
  const sources = [
    { market: { ...spot, venue: 'binance' }, snapshot: { unit: quote, minutes: rows } },
    { market: { ...spot, venue: 'okx' }, snapshot: { unit: quote, trades: [
      { id: '1', time: end - 2000, side: 'Buy', quantity: 3 },
      { id: '1', time: end - 2000, side: 'Buy', quantity: 3 },
    ], coverage: { start: end - 10080 * min, end } } },
    { market: { ...spot, venue: 'bybit', type: 'perp' }, snapshot: { unit: quote, minutes: rows } },
    { market: { ...spot, venue: 'bitfinex', quote: 'USD' }, snapshot: { unit: 'USD', minutes: rows } },
  ];
  for (const duration of windows) {
    const result = numeric.windowCvd(sources, 'spot', end - duration * min, end,
      { candidates: 2, quote, flows: true });
    const buy = 4.25 * duration + 3;
    const sell = 3 * duration;
    assert.equal(result.status, 'complete');
    assert.deepEqual([result.buy, result.sell, result.value, result.total], [buy, sell, buy - sell, buy + sell]);
    assert.ok(Math.abs(result.buyShare + result.sellShare - 1) < 1e-14);
  }
});

const { binanceMinute, binanceCvdAdapter, binanceCvdMarket } = await import('../assets/binance-cvd.mjs');
const btc = { ...spot, id: 'BTCUSDT', venue: 'binance' };
const candle = (time, count = 2, total = '4.00', buy = '1.75') =>
  [time, 9, 10, 8, 10, '1', time + min - 1, total, count, '0.5', buy, '0'];

test('minute normalization uses quote turnover fields, verifies closure and accepts midnight archive microseconds', () => {
  assert.deepEqual(binanceMinute(candle(end)), row(end, '1.75', '2.25'));
  const raw = candle(end);
  raw[0] *= 1_000;
  raw[6] = (raw[6] + 1) * 1_000 - 1;
  assert.deepEqual(binanceMinute(raw, { archive: true }), row(end, '1.75', '2.25'));
  assert.equal(binanceMinute(raw), null);
  assert.equal(binanceMinute(candle(end), { archive: true }), null);
  assert.equal(binanceMinute(candle(end, 2, '2', '3')), null);
  assert.equal(binanceMinute(candle(end + 5)), null);
  assert.equal(binanceMinute(candle(end, 0)), null);
  assert.equal(binanceMinute(candle(end, 0, '0', '0')).sell, '0');
  assert.equal(binanceCvdMarket({ canonicalId: 'rival-coin', ticker: 'BTC', verified: true }, 'spot'), null);
  assert.equal(binanceCvdMarket({ canonicalId: 'bitcoin', verified: true }, 'perp'), null);
});

test('REST pages respect limits, reuse closed minutes, leave gaps partial and use maker flag correctly', async () => {
  const requests = [];
  const adapter = binanceCvdAdapter(btc, async (url, signal) => {
    signal?.throwIfAborted();
    const parsed = new URL(url);
    const start = Number(parsed.searchParams.get('startTime'));
    const until = Number(parsed.searchParams.get('endTime'));
    const limit = Number(parsed.searchParams.get('limit'));
    requests.push([start, until, limit]);
    if (parsed.pathname.endsWith('aggTrades')) return [
      { a: 4, T: start, p: '2', q: '3', m: true },
      { a: 5, T: start + 1, p: '2', q: '3', m: false },
      { a: 6, T: until + 1, p: '2', q: '3', m: false },
    ];
    assert.equal(limit, (until + 1 - start) / min);
    assert.ok(limit <= 1000);
    return Array.from({ length: limit }, (_, i) => candle(start + i * min)).filter(row => row[0] !== end - min);
  });
  const start = end - 1440 * min;
  const sample = await adapter.getMinutes(start, end);
  assert.equal(requests.length, 2);
  assert.equal(sample.minutes.length, 1439);
  assert.equal(numeric.windowCvd([{ market: btc, snapshot: sample }], 'spot', start, end, { quote }).status, 'partial');
  await adapter.getMinutes(end - 5 * min, end);
  assert.equal(requests.length, 3);
  assert.deepEqual(requests.at(-1), [end - min, end - 1, 1]);
  const trades = (await adapter.getAggTrades(end - min, end)).trades;
  assert.deepEqual(trades.map(t => t.side), ['Sell', 'Buy']);
  const cancelled = new AbortController();
  cancelled.abort();
  await assert.rejects(adapter.getMinutes(end - min, end, cancelled.signal), { name: 'AbortError' });
});

test('weekly review uses non-overlapping hourly interior and minute edges', async () => {
  const endTime = end + 5 * min;
  const start = endTime - 10080 * min;
  const requests = [];
  const adapter = binanceCvdAdapter(btc, async url => {
    const params = new URL(url).searchParams;
    const interval = params.get('interval');
    const scale = interval === '1h' ? 60 : 1;
    const resolution = scale * min;
    const first = Number(params.get('startTime'));
    const count = Number(params.get('limit'));
    requests.push(interval);
    assert.equal(first % resolution, 0);
    return Array.from({ length: count }, (_, i) => {
      const row = candle(first + i * resolution, scale, String(4 * scale), String(scale));
      row[6] = row[0] + resolution - 1;
      return row;
    });
  });
  const result = await adapter.getMinutes(start, endTime);
  assert.deepEqual(requests, ['1m', '1h', '1m']);
  assert.equal(result.minutes.length, 227);
  const proof = numeric.windowCvd([{ market: btc, snapshot: result }], 'spot', start, endTime,
    { quote, flows: true, details: true });
  assert.deepEqual([proof.status, proof.trades, proof.value], ['complete', 10080, -20160]);
  result.minutes.push({ time: start + 60 * min, buy: '1', sell: '3', count: 1 });
  assert.equal(numeric.windowCvd([{ market: btc, snapshot: result }], 'spot', start, endTime, { quote }).status, 'unavailable');
});

test('429/451 stop the adapter without a fallback host or a second network request during cooldown', async () => {
  const original = globalThis.fetch;
  const { rest } = await import('../assets/public-market.mjs');
  try {
    for (const status of [429, 451]) {
      let calls = 0;
      globalThis.fetch = async url => {
        assert.equal(new URL(url).origin, 'https://data-api.binance.vision');
        calls++;
        return new Response('', { status, headers: { 'Retry-After': '120' } });
      };
      const adapter = binanceCvdAdapter(btc, rest());
      for (let i = 0; i < 2; i++) {
        await assert.rejects(adapter.getMinutes(end - min, end), error => error.status === status && Number.isFinite(error.retryAt));
      }
      assert.equal(calls, 1);
    }
  } finally {
    globalThis.fetch = original;
  }
});

test('a confirmed quiet minute has zero flow, missing data and conflicting duplicates have none', () => {
  const options = { quote, flows: true };
  const check = minutes => numeric.windowCvd([{ market: btc, snapshot: { unit: quote, minutes } }],
    'spot', end - min, end, options);
  assert.deepEqual([check([row(end - min, '0', '0')]).value, check([row(end - min, '0', '0')]).buyShare],
    [0, null]);
  assert.equal(check([]).buy, null);
  assert.equal(check([row(end - min, '1', '0'), row(end - min, '1', '1')]).status, 'unavailable');
});

test('optional verified daily archive overlaps REST without duplication and rejects malformed days', async () => {
  const day = Date.UTC(2026, 11, 7);
  const archived = Array.from({ length: 1440 }, (_, i) => {
    const result = candle(day + i * min);
    result[0] *= 1000;
    result[6] = (result[6] + 1) * 1000 - 1;
    return result;
  });
  const hits = [];
  const get = async url => {
    const params = new URL(url).searchParams;
    const start = Number(params.get('startTime'));
    const count = Number(params.get('limit'));
    hits.push(count);
    return Array.from({ length: count }, (_, i) => candle(start + i * min, 2, '4.00', '2.00'));
  };
  const adapter = binanceCvdAdapter(btc, get, async date => date === '2026-12-07' ? archived : null);
  const start = day + 100 * min;
  const end = day + 1441 * min;
  const sample = await adapter.getMinutes(start, end);
  assert.deepEqual(hits, [2]);
  assert.equal(sample.minutes.length, 1341);
  assert.equal(sample.minutes.find(row => row.time === end - 2 * min).buy, '2.00');
  assert.equal(numeric.windowCvd([{ market: btc, snapshot: sample }], 'spot', start, end,
    { quote, flows: true }).sell, 1339 * 2.25 + 4);
  await adapter.getMinutes(day, end);
  assert.deepEqual(hits, [2]);
  const broken = binanceCvdAdapter(btc, get, async () => archived.slice(1));
  assert.equal((await broken.getMinutes(day, end)).minutes.length, 1441);
  assert.deepEqual(hits, [2, 1000, 441]);
});

test('revalidation replaces a revised closed bucket once per minute and cannot certify a conflict', async () => {
  let now = end, buy = '1.75', conflict = false;
  const hits = [];
  const adapter = binanceCvdAdapter(btc, async url => {
    const query = new URL(url).searchParams;
    const start = Number(query.get('startTime'));
    const count = Number(query.get('limit'));
    hits.push([start, count]);
    const response = Array.from({ length: count }, (_, i) => candle(start + i * min, 2, '4.00', buy));
    if (conflict) response.splice(0, 1, candle(start), candle(start, 2, '4.00', '3.00'));
    return response;
  }, undefined, { now: () => now });
  const start = end - 2 * min;
  assert.equal((await adapter.getMinutes(start, end)).minutes.at(-1).buy, '1.75');
  buy = '3.00';
  now += min - 1;
  assert.equal((await adapter.getMinutes(start, end)).minutes.at(-1).buy, '1.75');
  now++;
  const [a, b] = await Promise.all([adapter.getMinutes(start, end), adapter.getMinutes(start, end)]);
  assert.deepEqual(a, b);
  assert.equal(a.minutes.at(-1).buy, '3.00');
  assert.deepEqual(hits, [[start, 2], [end - min, 1]]);
  now += min;
  conflict = true;
  const stale = await adapter.getMinutes(start, end);
  assert.equal(stale.revisionStatus, 'stale');
  assert.deepEqual(stale.minutes.map(r => r.time), [start]);
  assert.equal(numeric.windowCvd([{ market: btc, snapshot: stale }], 'spot', start, end, { quote }).status, 'partial');
  await adapter.getMinutes(start, end);
  assert.equal(hits.length, 3);
  now += min;
  conflict = false;
  const restored = await adapter.getMinutes(start, end);
  assert.equal(restored.revisionStatus, undefined);
  assert.equal(restored.minutes.at(-1).buy, '3.00');
  assert.equal(hits.length, 4);
});
