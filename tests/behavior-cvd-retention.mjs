import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as historyModule from '../assets/instrument-trades.mjs';
import { windowCvd } from '../assets/numeric-cvd.mjs';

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

test('a reconnect starts a new socket generation and requests repair; stop suppresses old frames', () => {
  let timer, now = at, connect = 0, closes = 0, repairs = 0;
  const subscribers = [];
  const clock = { setTimeout(run) { timer = run; return ++now; }, clearTimeout() { timer = null; } };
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
