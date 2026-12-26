import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as historyModule from '../assets/instrument-trades.mjs';
import { windowCvd } from '../assets/numeric-cvd.mjs';
import { bitfinexAdapter } from '../assets/bitfinex-market.mjs';

const market = { venue: 'bitfinex', type: 'spot', id: 'BTCUSD', base: 'BTC', quote: 'USD' };
const source = 'Bitfinex spot · tBTCUSD';
const trade = (id, time, side = 'Buy') => ({ id, time, quantity: 1, price: 5, side });
const at = Date.UTC(2026, 11, 8);
const range = (start, end) => ({ start: at + start, end: at + end });

test('merge REST and live rows, repair a gap, and never certify a socket-only period', () => {
  const history = historyModule.createTradeWindowHistory(source, 'BTC');
  const append = (trades, coverage, metadata) =>
    history.append({ source, unit: 'BTC', trades, coverage, ...metadata }, at + 60000);
  const a = trade('a', at + 100);
  const b = trade('b', at + 10000, 'Sell');
  append([a], range(0, 5000));
  append([b, a]);
  append([], range(14000, 15000));
  const calculate = () => windowCvd([{ market, snapshot: history.read(at, at + 15000) }], 'spot', at, at + 15000);
  assert.deepEqual(calculate(), { value: null, venues: 1, complete: 0, status: 'unavailable' });
  assert.equal(history.backfillStart(at, at + 15000), at);
  append([b], range(4000, 14000));
  assert.deepEqual(calculate(), { value: 0, venues: 1, complete: 1, status: 'complete' });
  assert.equal(history.backfillStart(at, at + 15000), at + 5000);
  append([trade('b', b.time, 'Buy')]);
  assert.equal(calculate().status, 'unavailable');
  assert.equal(history.read(at, at + 15000).trades.length, 2);
});

test('retention drops proof where trades were evicted and refuses incompatible snapshots', () => {
  const history = historyModule.createTradeWindowHistory(source, 'BTC', 2);
  history.append({ source, unit: 'BTC', coverage: range(0, 1000),
    trades: [trade('a', at + 1), trade('b', at + 2), trade('c', at + 2)] }, at + 1000);
  history.append({ source, unit: 'USD', trades: [trade('foreign', at + 5)], coverage: range(0, 1000) }, at + 1000);
  assert.deepEqual(history.read(at, at + 1000).trades.map(row => row.id), ['b', 'c']);
  assert.equal(history.read(at, at + 1000).coverage, undefined);
  assert.deepEqual(history.read(at + 2, at + 1000).coverage, range(2, 1000));
});

test('only a verified backfill with the evicted trades can restore coverage', async () => {
  const end = at + 1000;
  const rows = Array.from({ length: 9 }, (_, i) => trade(String(i), at + i * 100));
  rows[2].time = rows[1].time; // One execution at the boundary remains in memory.
  rows[2].side = 'Sell';
  const history = historyModule.createTradeWindowHistory(source, 'BTC', 8);
  history.append({ source, unit: 'BTC', trades: rows, coverage: range(0, 1000) }, end);
  assert.equal(history.checkpoint().trades.length, 7);
  assert.deepEqual(history.read(at, end).coverageRanges, [range(101, 1000)]);
  const overlap = { source, unit: 'BTC', trades: [], coverage: range(0, 1000) };
  history.append(overlap, end + 1);
  assert.equal(history.read(at, end).coverage, undefined);

  const restored = historyModule.createTradeWindowHistory(source, 'BTC', 8);
  restored.restore(structuredClone(history.checkpoint()), end + 1);
  restored.append(overlap, end + 2);
  assert.equal(restored.read(at, end).coverage, undefined);
  const start = at + 100;
  assert.equal(restored.backfillStart(start, end), start);

  let page = rows.slice(2);
  const adapter = bitfinexAdapter(market, async url => {
    const bounds = new URL(url).searchParams;
    assert.equal(Number(bounds.get('start')), start);
    assert.equal(Number(bounds.get('end')), end - 1);
    return [...page].reverse().map(({ id, time, quantity, side, price }) =>
      [id, time, side === 'Buy' ? quantity : -quantity, price]);
  });
  restored.append(await adapter.getTradeHistory(start, end), end + 2);
  assert.equal(restored.read(start, end).coverage, undefined);
  page = rows.slice(1);
  restored.append(await adapter.getTradeHistory(start, end), end + 3);
  const proven = restored.read(start, end);
  assert.deepEqual(proven.coverage, range(100, 1000));
  assert.equal(proven.trades.length, 8);
  const second = historyModule.createTradeWindowHistory('second', 'BTC');
  second.append({ source: 'second', unit: 'BTC', trades: [], coverage: range(100, 1000) }, end);
  assert.deepEqual(windowCvd([{ market, snapshot: proven }, { market: { ...market, venue: 'second' },
    snapshot: second.read(start, end) }], 'spot', start, end),
  { value: 30, venues: 2, complete: 2, status: 'complete' });

  const reopened = historyModule.createTradeWindowHistory(source, 'BTC', 8);
  reopened.restore(structuredClone(restored.checkpoint()), end + 3);
  reopened.append(overlap, end + 4);
  assert.deepEqual(reopened.read(start, end).coverage, proven.coverage);
  assert.equal(reopened.read(at, end).coverage, undefined);

  const many = Array.from({ length: 70 }, (_, i) => trade('extra-' + i, at + i));
  reopened.append({ ...overlap, trades: many }, end + 5);
  const compact = reopened.checkpoint();
  assert.ok(compact.trades.length <= 8 && compact.evictedTrades.length <= 8);
  assert.equal(reopened.read(at, end).coverage, undefined);
});

test('a capped eviction ledger never recertifies the forgotten prefix, even across checkpoints', () => {
  const now = at + 10000;
  const rows = Array.from({ length: 30 }, (_, i) => trade(String(i), at + i * 100));
  rows[15].time = rows[14].time;
  const history = historyModule.createTradeWindowHistory(source, 'BTC', 8);
  history.append({ source, unit: 'BTC', trades: rows, coverage: range(0, 10000) }, now);
  assert.deepEqual(history.checkpoint().evictedTrades.map(([id]) => id), ['15', '16', '17', '18', '19', '20', '21', '22']);
  const empty = { source, unit: 'BTC', trades: [], coverage: range(0, 100), authoritativeCoverage: true };
  history.append(empty, now + 1);
  assert.equal(history.read(at, at + 100).coverage, undefined);
  const resumed = historyModule.createTradeWindowHistory(source, 'BTC', 8);
  resumed.restore(structuredClone(history.checkpoint()), now + 1);
  resumed.append(empty, now + 2);
  assert.equal(history.read(at, at + 100).coverage, undefined);
  assert.equal(resumed.read(at, at + 100).coverage, undefined);

  resumed.append({ ...empty, trades: rows.slice(22), coverage: range(2200, 10000) }, now + 3);
  assert.deepEqual(resumed.read(at + 2200, now).coverage, range(2200, 10000));
  resumed.append({ ...empty, trades: [rows[15]], coverage: range(1400, 1500) }, now + 4);
  assert.equal(resumed.read(at + 1400, at + 1500).coverage, undefined);
  assert.ok(resumed.checkpoint().trades.length <= 8 && resumed.checkpoint().evictedTrades.length <= 8);
});

test('a reused evicted ID with a different timestamp cannot certify a CVD window', () => {
  const history = historyModule.createTradeWindowHistory(source, 'BTC', 2);
  history.append({ source, unit: 'BTC', coverage: range(0, 1000),
    trades: [trade('evicted', at + 100), trade('b', at + 200), trade('c', at + 300)] }, at + 1000);
  const restored = historyModule.createTradeWindowHistory(source, 'BTC', 2);
  restored.restore(structuredClone(history.checkpoint()), at + 1000);
  for (const cache of [history, restored]) {
    cache.append({ source, unit: 'BTC', trades: [trade('evicted', at + 400)] }, at + 1001);
    const start = at + 350, end = at + 500;
    const snapshot = cache.read(start, end);
    assert.deepEqual(snapshot.tradeConflictTimes, [at + 400]);
    assert.deepEqual(snapshot.trades, []);
    assert.equal(windowCvd([{ market, snapshot }], 'spot', start, end).status, 'unavailable');
  }
});

test('a revised quantity for an evicted execution cannot restore coverage', () => {
  const end = at + 1000;
  const rows = Array.from({ length: 9 }, (_, i) => trade(String(i), at + 100 + i * 100));
  const history = historyModule.createTradeWindowHistory(source, 'BTC', 8);
  history.append({ source, unit: 'BTC', trades: rows, coverage: range(0, 1000) }, end);
  const saved = structuredClone(history.checkpoint());
  const restored = historyModule.createTradeWindowHistory(source, 'BTC', 8);
  restored.restore(saved, end);
  const changed = { ...rows[0], quantity: 2 };
  for (const cache of [history, restored]) {
    cache.append({ source, unit: 'BTC', trades: [changed, ...rows.slice(1)],
      coverage: range(100, 1000), authoritativeCoverage: true }, end);
    const result = cache.read(at + 100, end);
    assert.deepEqual(result.tradeConflictTimes, [at + 100]);
    assert.equal(result.coverage, undefined);
    assert.equal(windowCvd([{ market, snapshot: result }], 'spot', at + 100, end).value, null);
  }
  const legacy = historyModule.createTradeWindowHistory(source, 'BTC', 8);
  saved.evictedTrades = saved.evictedTrades.map(([id, row]) => [id, row.time]);
  legacy.restore(saved, end);
  legacy.append({ source, unit: 'BTC', trades: rows, coverage: range(100, 1000), authoritativeCoverage: true }, end);
  assert.equal(legacy.read(at + 100, end).coverage, undefined);
  assert.deepEqual(legacy.read(at + 300, end).trades, rows.slice(2));
  assert.deepEqual(legacy.read(at + 300, end).coverage, range(201, 1000));
});

test('overflowing conflict evidence leaves previously observed ranges unverified', () => {
  const now = at + 1000;
  const history = historyModule.createTradeWindowHistory(source, 'BTC', 2);
  history.append({ source, unit: 'BTC', trades: [trade('a', at + 100)], coverage: range(0, 1000) }, now);
  history.append({ source, unit: 'BTC', trades: [], tradeConflictTimes: [1, 2, 3, 4, 5].map(i => at + i) }, now);
  const restored = historyModule.createTradeWindowHistory(source, 'BTC', 2);
  restored.restore(structuredClone(history.checkpoint()), now + 1);
  for (const cache of [history, restored]) {
    cache.append({ source, unit: 'BTC', trades: [], coverage: range(0, 1000), authoritativeCoverage: true }, now + 1);
    assert.equal(cache.read(at, now).coverage, undefined);
    assert.equal(windowCvd([{ market, snapshot: cache.read(at, now) }], 'spot', at, now).value, null);
    cache.append({ source, unit: 'BTC', trades: [], coverage: range(1001, 1002), authoritativeCoverage: true }, now + 2);
    assert.equal(windowCvd([{ market, snapshot: cache.read(now + 1, now + 2) }], 'spot', now + 1, now + 2).value, 0);
  }
});

test('a reconnect starts a new socket generation and requests repair; stop suppresses old frames', () => {
  let timer, now = at, connect = 0, closes = 0, repairs = 0;
  const subscribers = [];
  const clock = { Date: { now: () => now }, setTimeout(run) { timer = run; return ++now; }, clearTimeout() { timer = null; } };
  const received = [];
  const stop = historyModule.followTradeStream({
    streamTrades(rows, gap) {
      connect++;
      subscribers.push({ rows, gap });
      return () => { closes++; };
    },
  }, rows => received.push(...rows), () => repairs++, clock);
  subscribers[0].rows(['a']);
  subscribers[0].gap();
  subscribers[0].rows(['old']);
  timer();
  subscribers[1].rows(['b']);
  stop();
  subscribers[1].rows(['after-stop']);
  assert.deepEqual(received, ['a', 'b']);
  assert.equal(connect, 2);
  assert.equal(closes, 2);
  assert.equal(repairs, 1);
  assert.equal(timer, null);
});

test('silent trade streams reconnect after 15 seconds despite empty heartbeat callbacks', () => {
  let now = at, number = 0, opens = 0, closes = 0, stale = 0;
  const pending = new Map(), callbacks = [];
  const clock = { Date: { now: () => now }, setTimeout(fn, ms) { pending.set(++number, [now + ms, fn]); return number; },
    clearTimeout(id) { pending.delete(id); } };
  function advance(ms) {
    const end = now + ms;
    while (true) {
      const next = [...pending].sort((a, b) => a[1][0] - b[1][0])[0];
      if (!next || next[1][0] > end) break;
      pending.delete(next[0]);
      now = next[1][0];
      next[1][1]();
    }
    now = end;
  }
  let repairs = 0, received = 0;
  const stop = historyModule.followTradeStream({ streamTrades(onRows) {
    opens++;
    callbacks.push(onRows);
    return () => closes++;
  } }, () => received++, () => repairs++, clock, () => stale++);
  for (let i = 0; i < 100; i++) {
    advance(14999);
    callbacks.at(-1)([]);
    assert.equal(stale, i);
    advance(1);
    assert.equal(stale, i + 1);
    const old = callbacks.at(-1);
    advance(1000);
    old([trade('late', now)]);
    assert.equal(received, i);
    callbacks.at(-1)([trade('current', now)]);
    assert.equal(pending.size, 1);
  }
  stop();
  assert.deepEqual([opens, closes, repairs, received, pending.size], [101, 101, 100, 100, 0]);
});
