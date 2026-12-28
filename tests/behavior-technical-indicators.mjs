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

test('SAR, MAVOL and KDJ restart at a gap without looking ahead', () => {
  const rows = Array.from({ length: 16 }, (_, i) => ({
    ...atMonth(i, 20 + i), high: 23 + i, low: 17 + i, volume: 10 + i,
  }));
  const args = { sar: [0.02, 0.2], mavol: [5, 10], kdj: [9, 3, 3] };
  for (const [id, params] of Object.entries(args)) {
    const one = indicatorSeries(rows.slice(0, 12), monthFrame, id, params);
    const two = indicatorSeries(rows, monthFrame, id, params);
    assert.deepEqual(two.map(line => line.points.slice(0, 12)), one.map(line => line.points));
    const split = indicatorSeries(rows.filter((_, index) => index !== 7), monthFrame, id, params);
    const restart = indicatorSeries(rows.slice(8), monthFrame, id, params);
    assert.deepEqual(split.map(line => line.points.slice(7)), restart.map(line => line.points));
    assert.ok(restart.every(line => !Object.hasOwn(line.points[0], 'value')));
  }
  assert.equal(points(rows, 'mavol', [5, 10])[4].value, 12);
  const flat = Array.from({ length: 10 }, (_, i) => atMonth(i));
  assert.deepEqual(indicatorSeries(flat, monthFrame, 'kdj', [9, 3, 3]).map(line => line.points[8].value), [50, 50, 50]);
  assert.equal(validateIndicator('sar', [0.05, 0.02]), null);
  assert.equal(validateIndicator('mavol', [10, 5]), null);
});

test('MA and EMA request different depths, and a large expired volume leaves the small window intact', async () => {
  const { indicatorHistory } = await import('../assets/technical-indicators.mjs');
  assert.equal(indicatorHistory('sma', [[50, 100, 200]]), 200);
  assert.equal(indicatorHistory('ema', [[50, 100, 200]]), 891);
  assert.equal(indicatorHistory('adx', [14]), 216);
  const rows = [1e16, 1, 1, 1].map((volume, index) => ({ ...atMonth(index), volume }));
  assert.equal(points(rows, 'mavol', [2, 3]).at(-1).value, 1);
  for (const [id, valid, invalid] of [
    ['bollinger', [500, 10], [501, 10]], ['sar', [1, 1], [1, 0.01]],
    ['mavol', [499, 500], [500, 499]], ['macd', [499, 500, 500], [500, 499, 500]],
    ['kdj', [500, 500, 500], [500, 500, 1]], ['rsi', [500], [501]],
    ['atr', [500], [Infinity]], ['adx', [500], [NaN]],
  ]) {
    assert.ok(validateIndicator(id, valid), id);
    assert.equal(validateIndicator(id, invalid), null, id);
  }
});

test('a late duplicate or out-of-order candle cannot replay indicator history', () => {
  const rows = [atMonth(0, 10), atMonth(1, 20), atMonth(2, 30)];
  assert.deepEqual(points([rows[0], rows[1], atMonth(0, 99), atMonth(1, 99), rows[2]], 'sma', [[2]]),
    points(rows, 'sma', [[2]]));
});

test('indicator choices and parameters carry to a new interval and coin even without localStorage', async () => {
  const { prepareChartTools } = await import('../assets/chart-tools.mjs');
  const host = { style: { setProperty() {} } };
  const data = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storage = { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
  try {
    const prefix = 'indicator-persistence-test:';
    const initial = prepareChartTools({ host, assetKey: 'BTC', timeframe: 5, storagePrefix: prefix });
    assert.equal(initial.settings.rsi.enabled, false);
    initial.settings.rsi.enabled = true;
    initial.settings.rsi.values = [8];
    initial.settings.volume.enabled = false;
    initial.settings.sma.lines = initial.settings.sma.lines.map(line => line.period === 50 ? { ...line, period: 33, color: '#abcdef', width: 3 } : line);
    initial.persist();
    const next = prepareChartTools({ host, assetKey: 'BTC', timeframe: 60, storagePrefix: prefix });
    assert.equal(next.settings.rsi.enabled, true, 'timeframe must retain enabled indicator');
    assert.deepEqual(next.settings.rsi.values, [8]);
    assert.equal(next.settings.volume.enabled, false);
    assert.deepEqual(next.settings.sma.lines.find(line => line.period === 33), { period: 33, color: '#abcdef', width: 3, enabled: true });
    const { prepareChartTools: afterReload } = await import('../assets/chart-tools.mjs?reload-indicator-test');
    assert.equal(afterReload({ host, assetKey: 'ETH', timeframe: 15, storagePrefix: prefix }).settings.rsi.enabled, true);
    next.settings.macd.enabled = true;
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw Error('storage blocked'); } });
    next.persist();
    const coin = prepareChartTools({ host, assetKey: 'ETH', timeframe: 15, storagePrefix: prefix });
    assert.equal(coin.settings.macd.enabled, true);
    assert.equal(coin.settings.rsi.enabled, true);
    assert.equal(coin.settings.volume.enabled, false);
    assert.equal(prepareChartTools({ host, assetKey: 'ETH', timeframe: 15, storagePrefix: 'another-profile:' }).settings.rsi.enabled, false);
  } finally {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  }
});
