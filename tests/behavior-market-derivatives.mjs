import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as normalize from '../assets/market-flow-normalization.mjs';
import { bybitAdapter } from '../assets/bybit-market.mjs';
import { hyperliquidAdapter } from '../assets/hyperliquid-market.mjs';
import { okxAdapter } from '../assets/okx-market.mjs';
import { createMarketSourceController } from '../assets/market-source-controller.mjs';

const now = Date.UTC(2026, 11, 10, 10);
const hour = 3_600_000;
const linear = { venue: 'bybit', type: 'perp', id: 'BTCUSDT', base: 'BTC', quote: 'USDT' };
const inverse = { ...linear, id: 'BTCUSD', quote: 'USD', inverse: true };

test('linear and inverse Bybit OI retain native units and settled funding carries its interval', async () => {
  const request = async raw => {
    const url = new URL(raw);
    const symbol = url.searchParams.get('symbol');
    return { retCode: 0, result: { list: url.pathname.endsWith('open-interest') ?
      [{ symbol, openInterest: '0', timestamp: String(now - 300_000) }] :
      [{ symbol, fundingRate: '-0.0001', fundingRateTimestamp: String(now - hour) },
        { symbol, fundingRate: '0.0001', fundingRateTimestamp: String(now - 9 * hour) }] } };
  };
  assert.equal((await bybitAdapter(linear, request).getOI()).unit, 'BTC');
  assert.equal((await bybitAdapter(inverse, request).getOI()).unit, 'USD');
  const adapter = bybitAdapter(linear, request);
  const actual = await adapter.getFunding();
  assert.deepEqual([actual.fundingKind, actual.intervalMs], ['settled', 8 * hour]);
  const spec = normalize.derivativeSpec(linear, 'funding', now);
  const result = normalize.marketDerivativeObservation(spec, actual, adapter.source, now);
  assert.deepEqual([result.value, result.unit, result.asOf, result.derivative.intervalMs],
    [-0.01, '%', now - hour, 8 * hour]);
});

test('malformed settlement times do not hide a valid zero funding rate', async () => {
  const timestamp = now - hour;
  const okx = { ...linear, venue: 'okx', id: 'BTC-USDT-SWAP' };
  const cases = [
    [linear, bybitAdapter, async () => ({ retCode: 0, result: { list: [
      { symbol: linear.id, fundingRate: '0.1' },
      { symbol: linear.id, fundingRate: '0', fundingRateTimestamp: String(timestamp) },
    ] } })],
    [okx, okxAdapter, async () => ({ code: '0', data: [
      { instId: okx.id, realizedRate: '0.1', fundingTime: 'unavailable' },
      { instId: okx.id, realizedRate: '0', fundingTime: String(timestamp) },
    ] })],
  ];
  for (const [market, makeAdapter, load] of cases) {
    const adapter = makeAdapter(market, load);
    const native = await adapter.getFunding();
    const result = normalize.marketDerivativeObservation(normalize.derivativeSpec(market, 'funding', now), native, adapter.source, now);
    assert.deepEqual([result.value, result.asOf, result.derivative.intervalMs], [0, timestamp, null], market.venue);
  }
});

test('Hyperliquid retries failed shared context and labels its hourly estimate as received', async () => {
  let calls = 0;
  const adapter = hyperliquidAdapter({ ...linear, venue: 'hyperliquid', id: 'BTC' }, async () => {
    if (++calls === 1) throw Error('network');
    return [{ universe: [{ name: 'BTC' }] }, [{ openInterest: '1.25', funding: '0' }]];
  });
  await assert.rejects(adapter.getOI());
  const [oi, funding] = await Promise.all([adapter.getOI(), adapter.getFunding()]);
  assert.equal(calls, 2);
  assert.deepEqual([oi.unit, oi.value, funding.value, funding.timestampKind, funding.fundingKind, funding.intervalMs],
    ['BTC', 1.25, 0, 'received', 'indicative', hour]);
});

test('missing, stale, wrong units and source mismatch stay distinct from zero', async () => {
  const controller = createMarketSourceController({ now: () => now });
  const spec = normalize.derivativeSpec(linear, 'oi', now);
  const base = { source: 'Bybit', timestamp: now - 1, unit: 'BTC', value: 0 };
  const load = update => async () => normalize.marketDerivativeObservation(spec, { ...base, ...update }, 'Bybit', now);
  assert.equal((await controller.fetch({ spec, load: load({}) })).value, 0);
  const stale = await controller.fetch({ spec, load: load({ timestamp: now - 16 * 60_000 }) });
  assert.equal(stale.status, 'stale');
  assert.equal(stale.value, null);
  assert.throws(() => normalize.marketDerivativeObservation(spec, { ...base, unit: 'USDT' }, 'Bybit', now));
  assert.throws(() => normalize.marketDerivativeObservation(spec, { ...base, source: 'Other' }, 'Bybit', now));
  assert.throws(() => normalize.marketDerivativeObservation(spec, { ...base, value: null }, 'Bybit', now));
});

test('a settled funding period sets a bounded freshness deadline', async () => {
  const controller = createMarketSourceController({ now: () => now });
  const spec = normalize.derivativeSpec(linear, 'funding', now);
  const native = { source: 'Bybit', value: 0.0001, unit: 'ratio', timestamp: now - 9 * hour,
    fundingKind: 'settled', intervalMs: 8 * hour };
  const result = await controller.fetch({ spec, load: async () =>
    normalize.marketDerivativeObservation(spec, native, 'Bybit', now) });
  assert.equal(result.status, 'stale');
  assert.equal(result.value, null);
  assert.equal(result.freshFor, 8 * hour + 600000);
});

for (const [metric, unit] of [['oi', 'BTC'], ['funding', 'ratio']]) {
  test(metric + ' shares the point-observation clock boundary and preserves zero', async () => {
    const spec = normalize.derivativeSpec(linear, metric, now);
    const snapshot = { source: 'Bybit', value: 0, unit };
    const read = (timestamp, value = 0) => createMarketSourceController({ now: () => now }).fetch({ spec,
      load: async () => normalize.marketDerivativeObservation(spec, { ...snapshot, timestamp, value }, 'Bybit', now),
    });
    for (const offset of [0, 900, 1000]) {
      const result = await read(now + offset);
      assert.deepEqual([result.status, result.value, result.asOf], ['healthy', 0, now + offset], String(offset));
    }
    for (const timestamp of [now + 1001, now + 1500, now + 0.5, null, 0]) {
      const result = await read(timestamp);
      assert.deepEqual([result.status, result.value, result.asOf], ['unavailable', null, null], String(timestamp));
    }
    const stale = await read(now - spec.maxAge - 1);
    assert.deepEqual([stale.status, stale.value, stale.asOf], ['stale', null, now - spec.maxAge - 1]);
    const missing = await read(now, null);
    assert.deepEqual([missing.status, missing.value, missing.asOf], ['unavailable', null, null]);
  });
}
