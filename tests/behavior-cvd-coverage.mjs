import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as cvd from '../assets/numeric-cvd.mjs';
import { bitfinexAdapter } from '../assets/bitfinex-market.mjs';

const market = { venue: 'bitfinex', type: 'spot', id: 'BTCUSD', base: 'BTC', quote: 'USD' };
const T = Date.UTC(2026, 11, 7);
const trade = (id, time, side, quantity, price) => ({ id, time, side, quantity, price });
const input = (trades, start, end, unit = 'BTC') => ({ market, snapshot: {
  trades, unit, ...(start != null && { coverage: { start, end } }),
} });

test('eight UTC windows use half-open edges, scoped replay, exact cancellation and verified zero', () => {
  for (const minutes of [5, 15, 30, 60, 240, 360, 1440, 10080]) {
    const start = T - minutes * 60000;
    const late = trade('late', start + 1, 'Buy', 0.1, 10);
    const rows = [trade('sell', T - 1, 'Sell', 1e15, 10), trade('buy', start, 'Buy', 1e15, 10),
      late, late, trade('outside', T, 'Buy', 10, 10)];
    assert.deepEqual(cvd.windowCvd([input(rows, start, T)], 'spot', start, T),
      { value: 1, venues: 1, complete: 1, status: 'complete' });
    assert.equal(cvd.windowCvd([input([], start, T)], 'spot', start, T).value, 0);
    assert.equal(cvd.windowCvd([input([rows[0], rows[1]])], 'spot', start, T).value, null);
    assert.equal(cvd.windowCvd([input([late])], 'spot', start, T).status, 'partial');
    assert.equal(cvd.windowCvd([input(rows, start, T, 'контрактов')], 'spot', start, T).status, 'unavailable');
    assert.equal(cvd.windowCvd([input([...rows, { ...late, side: 'Sell' }], start, T)],
      'spot', start, T).status, 'unavailable');
  }
  const rows = [trade('sale', T - 1, 'Sell', 0.3, 0.1),
    trade('buy1', T - 2, 'Buy', 0.1, 0.1), trade('buy2', T - 3, 'Buy', 0.2, 0.1)];
  assert.equal(cvd.windowCvd([input(rows, T - 100, T)], 'spot', T - 100, T).value, 0);
});

test('bounded history certifies a short response, including an empty window', async () => {
  const requests = [];
  const adapter = bitfinexAdapter(market, async url => {
    requests.push(new URL(url).searchParams);
    return [[42, T - 2, -0.3, 0.1]];
  });
  const result = await adapter.getTradeHistory(T - 30, T, new AbortController().signal);
  assert.equal(requests[0].get('start'), String(T - 30));
  assert.equal(requests[0].get('end'), String(T - 1));
  assert.deepEqual(result.coverage, { start: T - 30, end: T });
  assert.equal(cvd.windowCvd([{ market, snapshot: result }], 'spot', T - 30, T).value, -0.03);
  const empty = await bitfinexAdapter(market, async () => []).getTradeHistory(T - 30, T);
  assert.deepEqual(empty.coverage, { start: T - 30, end: T });
});

test('pagination replays overlapping timestamps and stops at an unprovable gap', async () => {
  const start = T - 2000;
  const initial = Array.from({ length: 500 }, (_, i) => [i, T - i - 1, 1, 10]);
  const urls = [];
  let restored = false;
  const adapter = bitfinexAdapter(market, async url => {
    const params = new URL(url).searchParams;
    urls.push(params);
    if (params.get('end') === String(T - 1)) return initial;
    if (!restored) throw new TypeError('transport interrupted');
    return [initial.at(-1), [600, T - 500, -1, 10], [601, start + 1, -1, 10]];
  });
  const partial = await adapter.getTradeHistory(start, T);
  assert.equal(partial.coverage.start, T - 499);
  assert.equal(cvd.windowCvd([{ market, snapshot: partial }], 'spot', start, T).status, 'partial');
  restored = true;
  const repaired = await adapter.getTradeHistory(start, T);
  assert.equal(urls[3].get('end'), String(T - 500));
  assert.deepEqual(cvd.windowCvd([{ market, snapshot: repaired }], 'spot', start, T),
    { value: 4980, venues: 1, complete: 1, status: 'complete' });

  const burst = Array.from({ length: 500 }, (_, i) => [i, T - 1, 1, 10]);
  let attempts = 0;
  const crowded = await bitfinexAdapter(market, async () => {
    attempts++;
    return burst;
  }).getTradeHistory(start, T);
  assert.equal(attempts, 1);
  assert.equal(crowded.coverage, undefined);
  assert.equal(cvd.windowCvd([{ market, snapshot: crowded }], 'spot', start, T).status, 'partial');
});

test('native quote is kept separate from USD, even for a stablecoin', () => {
  const start = T - 300000;
  const sources = [input([trade('trade', start, 'Buy', 2, 3)], start, T), {
    market: { ...market, venue: 'okx', quote: 'USDT' },
    snapshot: { unit: 'BTC', trades: [trade('trade', start, 'Buy', 5, 10)] },
  }];
  assert.equal(cvd.windowCvd(sources, 'spot', start, T, { quote: 'USDT', candidates: 1 }).value, 50);
  assert.equal(cvd.windowCvd(sources, 'spot', start, T, { quote: 'USD', candidates: 1 }).value, 6);
});
