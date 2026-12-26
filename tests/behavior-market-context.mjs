import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bybitAdapter } from '../assets/bybit-market.mjs';
import * as context from '../assets/market-flow-normalization.mjs';
import { createMarketSourceController } from '../assets/market-source-controller.mjs';

const now = Date.UTC(2026, 11, 10, 12, 5);
const market = { venue: 'bybit', type: 'perp', id: 'BTCUSDT', base: 'BTC', quote: 'USDT' };
const source = 'Bybit linear · BTCUSDT';
const account = (timestamp, buyRatio = '0.664', sellRatio = '0.336', symbol = 'BTCUSDT') =>
  ({ timestamp: String(timestamp), buyRatio, sellRatio, symbol });
const liq = (time, side = 'Buy', quantity = '0.002', price = '47982.295', s = 'BTCUSDT') =>
  ({ T: time, S: side, v: quantity, p: price, s });

test('Bybit selects the latest native account snapshot and keeps exact shares', async () => {
  let url;
  const adapter = bybitAdapter(market, async address => {
    url = new URL(address);
    return { retCode: 0, result: { list: [account(now - 300000, '0', '1'), account(now - 600000),
      account(now - 300000), account(now - 300000, '0', '1', 'ETHUSDT')] } };
  });
  const spec = context.contextSpec(market, 'long_short', '%', now);
  const data = createMarketSourceController({ now: () => now });
  const result = await data.fetch({ spec, load: async signal => context.longShortObservation(spec,
    await adapter.getLongShort(signal), source) });
  assert.equal(url.pathname, '/v5/market/account-ratio');
  assert.equal(url.searchParams.get('period'), '5min');
  assert.equal(url.searchParams.get('category'), 'linear');
  assert.equal(result.status, 'unavailable', 'conflicting rows at the newest timestamp cannot be arbitrated');
  const valid = { source, rows: [account(now - 600000), account(now - 300000, '0', '1')] };
  assert.deepEqual(context.longShortObservation(spec, valid, source).value, { long: 0, short: 100 });
  assert.throws(() => context.longShortObservation(spec, { source, rows: [account(now, '0.8', '0.3')] }, source));
  assert.throws(() => context.longShortObservation(spec, { source, rows: [account(now + 1)] }, source));
  assert.equal(bybitAdapter({ ...market, type: 'spot' }).getLongShort, undefined);
});

test('one liquidation sample keeps original units and ignores cross-symbol, duplicates and late packets', () => {
  const spec = context.contextSpec(market, 'liquidation', 'BTC', now);
  const first = context.liquidationObservation(spec, [liq(now - 10, 'Sell'), liq(now - 9, 'Buy', '2', '3', 'ETHUSDT'),
    liq(now - 8, 'Buy', '0'), liq(now + 1)], market.quote);
  assert.equal(first.asOf, now - 10);
  assert.deepEqual(first.value, { position: 'short', quantity: '0.002', bankruptcyPrice: '47982.295', quote: 'USDT' });
  assert.deepEqual(first.coverageIntervals, []);
  assert.equal(context.liquidationObservation(spec, [liq(now - 10, 'Sell'), liq(now - 12)], market.quote, first.asOf), null);
  assert.equal(context.liquidationObservation(spec, [liq(now - 9)], market.quote, first.asOf).value.position, 'long');
});

test('F&G validates daily BTC score, rejects incorrect classification and distinguishes true zero delta', () => {
  const daily = Date.UTC(2026, 11, 10);
  const row = (value, time, classification) => ({ value: String(value), timestamp: String(time / 1000), value_classification: classification });
  const spec = context.contextSpec({ venue: 'alternative.me', type: 'index', id: 'BTC' }, 'fear_greed', 'points', now);
  const current = row(5, daily, 'Extreme Fear');
  const previous = row(5, daily - 86400000, 'Extreme Fear');
  assert.deepEqual(context.sentimentObservation(spec, { data: [previous, current] }).value,
    { score: 5, classification: 'Extreme Fear', delta: 0 });
  assert.deepEqual(context.sentimentObservation(spec, { data: [{ ...previous, timestamp: 'unknown' }, current] }).value,
    { score: 5, classification: 'Extreme Fear', delta: null });
  assert.equal(context.sentimentObservation(spec, { data: [current, row(4, daily - 172800000, 'Extreme Fear')] }).value.delta, null);
  assert.throws(() => context.sentimentObservation(spec, { data: [previous, row(76, daily, 'Greed')] }));
  assert.throws(() => context.sentimentObservation(spec, { data: [row(5, daily + 86400000, 'Extreme Fear')] }));
});
