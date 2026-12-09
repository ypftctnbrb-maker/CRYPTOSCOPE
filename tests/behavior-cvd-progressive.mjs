import assert from 'node:assert/strict';
import { test } from 'node:test';
import { windowCvd } from '../assets/numeric-cvd.mjs';

const minute = 60_000;
const end = Date.UTC(2026, 11, 9);
const windows = [5, 15, 30, 60, 240, 360, 1440, 10080];
const source = (venue, trades, covered = 0, quote = 'USD') => ({
  market: { venue, base: 'BTC', type: 'spot', quote },
  snapshot: { unit: quote, trades, coverageRanges: covered ? [{ start: end - covered * minute, end }] : [] },
});
const trade = (id, time, quantity, side = 'Buy') => ({ id, time, quantity, side });
const window = (sources, minutes, candidates = 3) => windowCvd(sources, 'spot', end - minutes * minute, end,
  { candidates, flows: true, details: true, progressive: true });

test('confirmed short windows open on one source and exclude incomplete and missing feeds', () => {
  const sources = [
    source('bitfinex', [trade('a', end - 15 * minute, 2), trade('b', end - 1, 7)], 30),
    source('okx', [trade('a', end - 1, 500, 'Sell')], 2),
    source('binance', [trade('a', end - 1, 53)], 30, 'USDT'),
  ];
  for (const [minutes, expected] of [[5, 7], [15, 9], [30, 9]]) {
    const result = window(sources, minutes);
    assert.deepEqual([result.status, result.buy, result.sell, result.value, result.trades],
      ['confirmed', expected, 0, expected, minutes === 5 ? 1 : 2]);
    assert.equal(result.complete, 1);
    assert.equal(result.venues, 2);
    assert.equal(result.sourceCoverage.find(item => item.venue === 'okx').coveredMs, 2 * minute);
  }
});

test('each duration opens independently on recovered continued coverage', () => {
  for (const minutes of windows) {
    const real = source('bitfinex', [trade('t', end - 1, 1)], Math.max(1, minutes - 1));
    const before = window([real], minutes);
    assert.equal(before.status, 'partial');
    const after = window([source('bitfinex', real.snapshot.trades, minutes)], minutes);
    assert.deepEqual([after.status, after.value], ['confirmed', 1]);
  }
});

test('an exact zero, a gap, a conflicting trade and a missing feed remain distinguishable', () => {
  assert.deepEqual([window([source('okx', [], 5)], 5).status, window([source('okx', [], 5)], 5).value], ['confirmed', 0]);
  const gap = source('bitfinex', [], 5);
  gap.snapshot.coverageRanges = [{ start: end - 5 * minute, end: end - 1 }];
  assert.equal(window([gap], 5).status, 'partial');
  const conflict = source('bitfinex', [trade('x', end - 1, 1), trade('x', end - 1, 2)], 5);
  assert.equal(window([conflict], 5).status, 'unavailable');
  assert.equal(window([], 5).status, 'unavailable');
});

test('a second confirmed native source joins the exact sum while a missing source stays explicit', () => {
  const result = window([source('bitfinex', [trade('x', end - 1, 1)], 5),
    source('okx', [trade('x', end - 1, 2, 'Sell')], 5)], 5);
  assert.deepEqual([result.status, result.buy, result.sell, result.value], ['confirmed', 1, 2, -1]);
  assert.equal(window([source('okx', [], 5)], 5, 1).status, 'complete');
});
