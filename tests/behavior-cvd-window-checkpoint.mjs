import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTradeWindowHistory, keepTradeCheckpoint } from '../assets/instrument-trades.mjs';
import { windowCvd } from '../assets/numeric-cvd.mjs';

const now = Date.UTC(2026, 11, 8, 12, 0, 0, 250);
const minutes = [5, 15, 30, 60, 240, 360, 1440, 10080];
const week = 7 * 86400000;
const market = { venue: 'bitfinex', type: 'spot', id: 'BTCUSD', base: 'BTC', quote: 'USD' };
const source = 'Bitfinex spot · tBTCUSD', unit = 'BTC';
const trade = (id, time, quantity, side = 'Buy') => ({ id, time, quantity, side, price: 1 });
const cvd = (history, start, end = now) => windowCvd([{ market, snapshot: history.read(start, end) }],
  'spot', start, end, { details: true });

test('flushing at selection stop drains the checkpoint timer and saves once', async () => {
  const timers = new Map(), writes = [];
  const clock = { Date: { now: () => now }, setTimeout(run) { timers.set(1, run); return 1; },
    clearTimeout(id) { timers.delete(id); } };
  const history = createTradeWindowHistory(source, unit);
  const checkpoint = keepTradeCheckpoint({ read: async () => undefined,
    write: async (key, token, snapshot) => { writes.push({ key, token, snapshot }); return 'token'; },
  }, 'fixture', history, clock);
  await checkpoint.ready;
  history.append({ source, unit, trades: [trade('pending', now - 1, 2)] }, now);
  checkpoint.save();
  assert.equal(timers.size, 1);
  await Promise.all([checkpoint.flush(), checkpoint.flush()]);
  assert.equal(timers.size, 0);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].snapshot.trades.map(row => row.id), ['pending']);
});

test('distinct executions at each edge survive REST latency and exact minute rollup', () => {
  const history = createTradeWindowHistory(source, unit);
  const trades = minutes.flatMap(minutes => {
    const start = now - minutes * 60000;
    return [trade('in-' + minutes, start, 2), trade('out-' + minutes, start - 1, 1)];
  });
  history.append({ source, unit, trades: [...trades, trade('end', now, 1234)],
    coverage: { start: now - week, end: now } }, now + 2500);
  for (const [i, minutes] of [5, 15, 30, 60, 240, 360, 1440, 10080].entries()) {
    const result = cvd(history, now - minutes * 60000);
    assert.equal(result.value, 2 + 3 * i, minutes + 'm');
    assert.equal(result.status, 'complete');
    assert.equal(result.trades, 1 + 2 * i);
  }
});

test('same partial trades legitimately produce equal values in overlapping windows', () => {
  const history = createTradeWindowHistory(source, unit);
  history.append({ source, unit, trades: [trade('recent', now - 1, 3)] }, now);
  const a = cvd(history, now - 300000);
  const b = cvd(history, now - week);
  assert.deepEqual(a, b);
  assert.equal(a.status, 'partial');
  assert.equal(a.trades, 1);
});

test('a checkpoint restores coverage, duplicates and gaps without trusting expired data', () => {
  const history = createTradeWindowHistory(source, unit);
  const observation = { source, unit, trades: [trade('repeat', now - 1, 5)],
    coverage: { start: now - 300000, end: now } };
  history.append(observation, now);
  const saved = structuredClone(history.checkpoint());
  const resumed = createTradeWindowHistory(source, unit);
  resumed.restore(saved, now + 1000);
  resumed.append(observation, now + 1000);
  assert.equal(cvd(resumed, now - 300000).value, 5);
  assert.equal(cvd(resumed, now - 300000, now + 1000).status, 'partial');
  const expired = createTradeWindowHistory(source, unit);
  expired.restore(saved, now + week + 61000);
  assert.equal(cvd(expired, now - 300000).value, null);

  const legacy = createTradeWindowHistory(source, unit);
  const { evictedThrough, evictedTrades, ...oldCheckpoint } = saved;
  legacy.restore(oldCheckpoint, now + 1000);
  assert.equal(cvd(legacy, now - 300000).value, 5);
  assert.equal(cvd(legacy, now - 300000).status, 'partial');
});
