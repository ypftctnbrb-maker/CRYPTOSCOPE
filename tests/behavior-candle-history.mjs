import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as candleHistory from '../assets/candle-history.mjs';
import { candleBucket, candlePlan, chartTimeframes, freshCandleEvent, mergeCandleHistory, normalizeHistory, priceHistory } from '../assets/candle-history.mjs';
import { candle, snapshot } from '../assets/public-market.mjs';
import { indicatorHistory, indicatorInput } from '../assets/technical-indicators.mjs';
import { bybitAdapter } from '../assets/bybit-market.mjs';
import { okxAdapter } from '../assets/okx-market.mjs';
import { bitfinexAdapter } from '../assets/bitfinex-market.mjs';
import { hyperliquidAdapter } from '../assets/hyperliquid-market.mjs';
import { mexcAdapter } from '../assets/mexc-market.mjs';
import { chartPriceFormat, formatUtc } from '../assets/instrument-charts.mjs';

const monday = Date.parse('2026-11-30T00:00:00Z') / 1000;
const row = (time, volume = 10) => ({ time, open: 10, high: 13, low: 9, close: 12, volume });

test('validation, timestamp deduplication, coverage gaps, and sorting', () => {
  const gap = monday + 600;
  const now = gap + 10;
  assert.deepEqual(normalizeHistory([
    row(gap), row(monday, 20), row(monday, 20), row(monday + 1), row(gap + 300),
    { ...row(monday + 300), high: 11 }, { ...row(gap), volume: null }, { ...row(gap), low: 20 },
  ], 5, now), [row(monday, 20), row(gap)]);
  assert.deepEqual(mergeCandleHistory([row(monday), row(gap)], [row(gap, 9)], 5, now),
    [row(monday), row(gap, 9)]);
  assert.deepEqual(mergeCandleHistory([row(monday)], [row(gap)], 5, now, 1), [row(gap)]);
});

test('derived history accepts complete candles and labels current partial candles', () => {
  const plan = candlePlan('mexc', 'spot', 360);
  const first = Array.from({ length: 6 }, (_, i) => ({ ...row(monday + i * 3600, i), close: i + 10, high: i + 10 }));
  const incomplete = [6, 7, 9, 10, 11].map(i => row(monday + i * 3600));
  const current = [12, 13].map(i => row(monday + i * 3600));
  const now = monday + 13 * 3600 + 60;
  assert.deepEqual(priceHistory([...first, ...incomplete, ...current], plan, now), [
    { ...row(monday, 15), high: 15, close: 15, partial: false },
    { ...row(monday + 12 * 3600, 20), partial: true },
  ]);
  assert.equal(priceHistory(current.slice(1), plan, now).length, 0);
});

test('weekly UTC anchor and the Hyperliquid daily route', () => {
  const start = monday - 7 * 86400;
  assert.equal(candleBucket(monday - 1, 10080), start);
  assert.equal(candleBucket(monday, 10080), monday);
  const plan = candlePlan('hyperliquid', 'spot', 10080);
  assert.equal(plan.minutes, 1440);
  const samples = Array.from({ length: 7 }, (_, i) => row(start + i * 86400));
  assert.deepEqual(priceHistory(samples, plan, monday), [{ ...row(start, 70), partial: false }]);
  assert.deepEqual(priceHistory(samples.slice(1), plan, monday), []);
});

test('initial and paginated history pass the selected interval and ordered cursor to each adapter', async () => {
  const examples = [
    ['bybit', 'BTCUSDT', bybitAdapter, ['5', '15', '30', '60', '240', '360', 'D', 'W', 'M'], { retCode: 0, result: { list: [] } }],
    ['okx', 'BTC-USDT', okxAdapter, ['5m', '15m', '30m', '1H', '4H', '6Hutc', '1Dutc', '1Wutc', '1Mutc'], { code: '0', data: [] }],
    ['bitfinex', 'BTCUSD', bitfinexAdapter, ['5m', '15m', '30m', '1h', '4h', '6h', '1D', '1W', '1M'], []],
    ['hyperliquid', 'PURR/USDC', hyperliquidAdapter, ['5m', '15m', '30m', '1h', '4h', '1h', '1d', '1d', '1d'], []],
    ['mexc', 'BTCUSDT', mexcAdapter, ['5m', '15m', '30m', '60m', '4h', '60m', '1d', '1W', '1M'], []],
  ];
  for (const [venue, id, adapter, intervals, response] of examples) {
    const calls = [];
    const signal = new AbortController().signal;
    const market = adapter({ venue, type: 'spot', id, base: 'BTC', quote: 'USD' }, async (url, passed, body) => {
      assert.equal(passed, signal);
      calls.push({ url: new URL(url), body });
      return response;
    });
    for (const [i, minutes] of chartTimeframes.entries()) {
      await market.getCandles(signal, minutes);
      await market.getOlderCandles(monday, signal, minutes);
      for (const { url, body } of calls) {
        const actual = url.searchParams.get('bar') ?? url.searchParams.get('interval') ??
          body?.req.interval ?? url.pathname.split(':')[1];
        assert.equal(actual, intervals[i], venue + ' / ' + minutes);
      }
      const { url, body } = calls[1];
      const end = url.searchParams.get('after') ?? url.searchParams.get('end') ??
        url.searchParams.get('endTime') ?? body?.req.endTime;
      assert.equal(Number(end), monday * 1000 - (venue === 'okx' ? 0 : 1));
      assert.equal(market.source.includes(id), true);
      calls.length = 0;
    }
  }
});

test('calendar months use their real UTC boundaries for aggregation and pagination', async () => {
  const { monthFrame, shiftCandle, candleDistance } = await import('../assets/candle-history.mjs');
  const utc = value => Date.parse(value) / 1000;
  const february = utc('2024-02-01T00:00:00Z');
  const march = utc('2024-03-01T00:00:00Z');
  const april = utc('2024-04-01T00:00:00Z');
  assert.equal(shiftCandle(february, monthFrame), march);
  assert.equal(shiftCandle(utc('2023-02-01T00:00:00Z'), monthFrame), utc('2023-03-01T00:00:00Z'));
  assert.equal(shiftCandle(utc('2024-12-01T00:00:00Z'), monthFrame), utc('2025-01-01T00:00:00Z'));
  assert.equal(candleBucket(march - 1, monthFrame), february);
  assert.equal(candleDistance(february, april, monthFrame), 2);
  const days = Array.from({ length: 31 }, (_, i) => row(february + i * 86400, i));
  const now = march + 86400;
  const plan = candlePlan('hyperliquid', 'spot', monthFrame);
  assert.equal(plan.minutes, 1440);
  const monthly = priceHistory([...days, { ...days[1], volume: 10, closed: true }], plan, now);
  assert.deepEqual(monthly, [
    { ...row(february, 415), partial: false },
    { ...row(march, 59), partial: true },
  ]);
  assert.deepEqual(priceHistory(days.filter((_, i) => i !== 4), plan, now),
    [{ ...row(march, 59), partial: true }]);
  const native = candlePlan('bybit', 'spot', monthFrame);
  assert.deepEqual(priceHistory([row(february), row(march), row(march, 5), row(april)], native, now),
    [{ ...row(february), partial: false }, { ...row(march, 5), partial: true }]);
});

test('native and derived bars preserve explicit finalization and reject invalid revisions', () => {
  const active = monday + 300;
  const now = active + 5;
  const snapshot = [
    { ...row(active, 5), closed: false }, { ...row(monday, 3), closed: true },
    { ...row(active, 6), closed: false }, { ...row(active), close: NaN },
    { ...row(active + 300, 9), closed: false },
  ];
  const plan = { requested: 5, minutes: 5 };
  assert.deepEqual(priceHistory(snapshot, plan, now), [
    { ...row(monday, 3), closed: true, partial: false },
    { ...row(active, 6), closed: false, partial: true },
  ]);
  assert.equal(priceHistory([row(monday), { ...row(active), closed: true }], plan, now).at(-1).partial, false);
  const hours = Array.from({ length: 6 }, (_, i) => ({ ...row(monday + i * 3600), closed: i < 5 }));
  const rollup = candlePlan('mexc', 'spot', 360);
  const after = monday + 6 * 3600;
  assert.deepEqual(priceHistory(hours, rollup, after), [{ ...row(monday, 60), partial: true }]);
  hours[5].closed = true;
  assert.deepEqual(priceHistory(hours, rollup, after), [{ ...row(monday, 60), partial: false }]);
});

test('only recent nonfuture candle observations can renew the live watchdog', () => {
  const now = 1796478000000;
  for (const value of [null, 0, NaN, now - 120001, now + 30001]) {
    assert.equal(freshCandleEvent(value, now), false);
  }
  for (const value of [now - 120000, now, now + 30000]) {
    assert.equal(freshCandleEvent(value, now), true);
  }
});

test('a provisional reconnect overlap cannot overwrite a finalized bar', () => {
  const first = { ...row(monday, 1), closed: true };
  const current = { ...row(monday + 300), closed: false };
  assert.deepEqual(mergeCandleHistory([first], [
    { ...row(monday, 99), closed: false }, current,
  ], 5, monday + 301), [first, current]);
  const corrected = { ...first, volume: 2 };
  assert.deepEqual(mergeCandleHistory([first], [corrected], 5, monday + 301), [corrected]);
});

test('closed conflicts in one response leave the same gap in either order', () => {
  const left = { ...row(monday), closed: true };
  const right = { ...left, high: 20, close: 20 };
  const before = row(monday - 300), after = row(monday + 300);
  for (const batch of [[before, left, right, after], [after, right, left, before]]) {
    const disputes = [];
    assert.deepEqual(normalizeHistory(batch, 5, monday + 600, time => disputes.push(time)), [before, after]);
    assert.deepEqual(disputes, [monday]);
    assert.deepEqual(mergeCandleHistory([left], batch, 5, monday + 600), [before, left, after]);
    assert.deepEqual(normalizeHistory(snapshot('fixture', 'BTC', batch, 'candles').candles, 5, monday + 600), [before, after]);
    const series = indicatorInput(priceHistory(batch, { minutes: 5, requested: 5 }, monday + 600), 5)('sma', [[2]]);
    assert.deepEqual(series[0].points, [{ time: before.time }, { time: after.time }]);
  }
  assert.equal(candle(monday * 1000, 10, 11, 9, 12, 0), null);
});

test('authoritative REST revises a closed bar and late WS cannot roll it back', () => {
  const known = { ...row(monday), closed: true };
  const revised = { ...known, volume: 44 };
  const now = monday + 600;
  const ws = candleHistory.acceptCandleUpdate;
  assert.deepEqual(mergeCandleHistory([known], [revised], 5, now), [revised]);
  assert.deepEqual(mergeCandleHistory([known], [revised], 5, now, 3000, false), [known]);
  assert.equal(ws(revised, known, 100, 90), false);
  assert.equal(ws({ ...known, closed: false }, revised, 100, 100), true);
  assert.equal(ws({ ...known, closed: false }, revised, 99, 100), false);
  assert.equal(ws({ ...known, closed: false }, { ...revised, closed: false }, 100, 100), false);
  assert.equal(ws(row(monday), revised, 100, undefined, now), false);
});

test('indicator warm-up reports the maximum native and aggregate history budget', () => {
  const cap = candleHistory.candleHistoryCapacity;
  assert.equal(cap(candlePlan('okx', 'spot', 360)), 3000);
  assert.equal(cap(candlePlan('mexc', 'spot', 360)), 501);
  assert.equal(cap(candlePlan('hyperliquid', 'spot', 10080)), 429);
  assert.equal(cap(candlePlan('hyperliquid', 'spot', 43200)), 108);
  assert.equal(indicatorHistory('adx', [500]), 7902);
  assert.equal(indicatorHistory('rsi', [500]), 3952);
  assert.equal(indicatorHistory('macd', [499, 500, 500]), 4453);
});


test('chart labels retain native precision and render signed prices, zero and missing distinctly', () => {
  const tiny = chartPriceFormat(1e-8);
  assert.equal(tiny.minMove, 1e-8);
  assert.equal(tiny.formatter(0.00000301), '0,00000301');
  assert.equal(tiny.formatter(0.00000302), '0,00000302');
  assert.equal(tiny.formatter(-0), '0,00000000');
  assert.equal(tiny.formatter(null), '—');
  assert.equal(chartPriceFormat(0.25).formatter(-12345.25).replace(/\s/g, ' '), '-12 345,25');
  assert.equal(chartPriceFormat(null).formatter(0.00000301), '0,00000301');
});

test('one UTC formatter handles exchange timestamps, midnight, epoch and invalid values', () => {
  assert.equal(formatUtc('2026-12-11T02:00:00+02:00'), '11.12.2026, 00:00:00 UTC');
  assert.equal(formatUtc(0), '01.01.1970, 00:00:00 UTC');
  assert.equal(formatUtc(null), 'время неизвестно');
  assert.equal(formatUtc(8.64e15 + 1), 'время неизвестно');
});

test('mobile axis uses compact labels without changing tick size or losing distinct tick marks', () => {
  const mobile = chartPriceFormat(0.01, { compact: true });
  assert.equal(mobile.minMove, 0.01);
  assert.equal(mobile.formatter(48015.44), '48,015K');
  assert.equal(mobile.formatter(80000), '80K');
  assert.equal(mobile.formatter(0), '0');
  assert.equal(mobile.formatter(0.00000301), '3,01e-6');
  assert.equal(new Set(mobile.tickmarksFormatter([48015.11, 48015.12, 48015.13])).size, 3);
  assert.equal(chartPriceFormat(0.01).formatter(48015.44).replace(/\s/g, ' '), '48 015,44');
});
