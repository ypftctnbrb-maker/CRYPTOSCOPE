import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMarketSourceController } from '../assets/market-source-controller.mjs';
import { marketFlowSpec, marketPriceObservation, recentTradeObservation } from '../assets/market-flow-normalization.mjs';

const now = 1796889600000;
const bybit = { venue: 'bybit', id: 'BTCUSDT', type: 'spot', base: 'BTC', quote: 'USDT' };
const hl = { venue: 'hyperliquid', id: 'BTC', type: 'perp', base: 'BTC', quote: null };
const trade = (id, time, extra = {}) => ({ id, time, side: 'Buy', price: 3, quantity: 0.5, ...extra });

test('native recent samples keep spot/perp and units separate without claiming contiguous history', async () => {
  const controller = createMarketSourceController({ now: () => now });
  for (const [market, name] of [[bybit, 'Bybit spot'], [hl, 'Hyperliquid perp']]) {
    const spec = marketFlowSpec(market, 'recent_trades', now, market.base);
    const snapshot = { source: name, unit: 'BTC', trades: [trade('a', now - 2000), trade('a', now - 2000),
      trade('b', now - 1000, { side: 'Sell' }), trade('outside', now)] };
    const result = await controller.fetch({ spec, load: async () => recentTradeObservation(spec, snapshot, name) });
    assert.equal(result.status, 'partial');
    assert.deepEqual(result.coverageIntervals, []);
    assert.equal(result.market, market.type);
    assert.deepEqual(result.value, { count: 2, observedStart: now - 2000, observedEnd: now - 1000, lastPrice: 3 });
  }
});

test('simultaneous trades with different prices cannot supply an arbitrary last price', () => {
  const spec = marketFlowSpec(bybit, 'recent_trades', now, 'BTC');
  const at = now - 1000;
  const observe = trades => recentTradeObservation(spec, { source: 'Bybit', unit: 'BTC', trades }, 'Bybit');
  const tied = [trade('a', at), trade('b', at, { price: 4 })];
  for (const trades of [tied, [...tied].reverse()]) {
    assert.deepEqual(observe(trades).value, { count: 2, observedStart: at, observedEnd: at, lastPrice: null });
  }
  assert.equal(observe([...tied, trade('c', at + 1, { price: 5 })]).value.lastPrice, 5);
  assert.equal(observe([trade('a', at), trade('b', at)]).value.lastPrice, 3);
});

test('trade conflicts, unverified units and future data cannot produce an observation', () => {
  const spec = marketFlowSpec(bybit, 'recent_trades', now, 'BTC');
  const snapshot = { source: 'Bybit', unit: 'BTC', trades: [trade('a', now - 1000), trade('a', now - 1000, { quantity: 2 })] };
  assert.throws(() => recentTradeObservation(spec, snapshot, 'Bybit'));
  assert.throws(() => recentTradeObservation(spec, { ...snapshot, unit: 'USDT' }, 'Bybit'));
  assert.throws(() => recentTradeObservation(spec, { ...snapshot, trades: [trade('future', now + 2000)] }, 'Bybit'));
});

test('price is a point observation in its native currency and never certifies a trade interval', async () => {
  const controller = createMarketSourceController({ now: () => now });
  const spec = marketFlowSpec(bybit, 'price', now, bybit.quote);
  const quote = { source: 'Bybit spot', price: '0.01', timestamp: now - 2000 };
  const reply = await controller.fetch({ spec, load: async () => marketPriceObservation(spec, quote) });
  assert.deepEqual([reply.status, reply.unit, reply.value], ['healthy', 'USDT', 0.01]);
  assert.deepEqual(reply.coverageIntervals, []);
  const stale = await controller.fetch({ spec, load: async () => marketPriceObservation(spec,
    { ...quote, timestamp: now - 120_000 }) });
  assert.deepEqual([stale.status, stale.value], ['stale', null]);
});

test('validate point prices against the response receipt clock, independently of freshness', async () => {
  const spec = marketFlowSpec(bybit, 'price', now - 5000, bybit.quote);
  const quote = { source: 'Bybit spot', price: '0.01' };
  const read = (timestamp, price = quote.price) => createMarketSourceController({ now: () => now }).fetch({ spec,
    load: async () => marketPriceObservation(spec, { ...quote, timestamp, price }, quote.source, now),
  });
  for (const offset of [0, 900, 1000]) {
    const result = await read(now + offset);
    assert.deepEqual([result.status, result.value, result.asOf], ['healthy', 0.01, now + offset]);
  }
  for (const offset of [1001, 1500]) {
    assert.throws(() => marketPriceObservation(spec, { ...quote, timestamp: now + offset }, quote.source, now),
      { code: 'invalid_observation' });
    const result = await read(now + offset);
    assert.deepEqual([result.status, result.value, result.asOf], ['unavailable', null, null]);
  }
  for (const price of [null, 0]) {
    const result = await read(now, price);
    assert.deepEqual([result.status, result.value], ['unavailable', null]);
  }
  const old = await read(now - 60_001);
  assert.deepEqual([old.status, old.value, old.asOf], ['stale', null, now - 60_001]);
});
