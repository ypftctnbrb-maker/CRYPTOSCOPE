import assert from 'node:assert/strict';
import { test } from 'node:test';
import { monthFrame, shiftCandle } from '../assets/candle-history.mjs';
import { indicatorSeries, validateIndicator } from '../assets/technical-indicators.mjs';

const feb = Date.parse('2024-02-01T00:00:00Z') / 1000;
const candle = (time, close = 10, volume = 0) => ({ time, open: close, high: close, low: close, close, volume });
const atMonth = (i, value) => candle(shiftCandle(feb, monthFrame, i), value);
const points = (rows, id, params, frame = monthFrame) => indicatorSeries(rows, frame, id, params)[0].points;

test('default validation, bounded periods, MACD ordering and presets', () => {
  assert.deepEqual(validateIndicator('sma', ['20,50,200']), [[20, 50, 200]]);
  for (const invalid of [['2,2'], ['1,25'], ['20,50,200,300'], ['501'], ['1e2'], ['']]) {
    assert.equal(validateIndicator('ema', invalid), null);
  }
  assert.equal(validateIndicator('macd', [26, 12, 9]), null);
  assert.equal(validateIndicator('bollinger', [20, 'abc']), null);
  assert.equal(validateIndicator('bollinger', [20, 0]), null);
});

test('monthly missing periods reset warm-up independently, including across leap February', () => {
  const rows = [atMonth(0, 10), atMonth(1, 20), atMonth(3, 40), atMonth(4, 50)];
  assert.deepEqual(points(rows, 'sma', [[2]]).map(row => row.value),
    [undefined, 15, undefined, 45]);
  assert.deepEqual(points(rows, 'volume', []).map(row => row.value), [0, 0, 0, 0]);
  assert.deepEqual(points([atMonth(0), { ...atMonth(1), volume: null }, atMonth(2)], 'sma', [[2]]).map(row => row.value),
    [undefined, undefined]);
});

test('flat RSI and ATR warm-up and mutable last candle without look-ahead', () => {
  const rows = Array.from({ length: 30 }, (_, i) => atMonth(i));
  assert.deepEqual(points(rows, 'rsi', [14]).map(row => row.value).slice(12, 16), [undefined, undefined, 0, 0]);
  assert.deepEqual(points(rows, 'atr', [14]).map(row => row.value).slice(12, 16), [undefined, undefined, 0, 0]);
  const subset = rows.slice(0, -1);
  const before = points(subset, 'ema', [[3]]);
  assert.deepEqual(points([...subset, atMonth(29, 18)], 'ema', [[3]]).slice(0, -1), before);
  assert.equal(points([...subset, atMonth(29, 18)], 'ema', [[3]]).at(-1).value, 14);
});
