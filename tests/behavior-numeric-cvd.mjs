import assert from 'node:assert/strict';
import { aggregateCvd } from '../assets/numeric-cvd.mjs';

const row = (id, time, side = 'Buy', quantity = 2) => ({ id, time, side, quantity, price: 10 });
const spot = { venue: 'bitfinex', type: 'spot', id: 'BTCUSD', base: 'BTC', quote: 'USD' };
const source = (market, rows, unit = 'BTC') => ({ market, snapshot: { trades: rows, unit } });
const sources = [
  source(spot, [row('a', 100), row('b', 101), row('b', 101), row('c', 200, 'Sell'), row('d', 201)]),
  source({ ...spot, venue: 'bybit', type: 'perp' }, [row('p', 150)]),
  source({ ...spot, venue: 'mexc', quote: 'USDT' }, [row('x', 150)]),
  source({ ...spot, venue: 'okx' }, [row('b', 150, 'Buy', 4)], 'USD'),
];
assert.deepEqual(aggregateCvd(sources, 'spot', 100, 200), { value: 44, venues: 2 });
assert.deepEqual(aggregateCvd(sources, 'spot', 200, 201), { value: -20, venues: 1 });
assert.deepEqual(aggregateCvd(sources, 'spot', 202, 203), { value: null, venues: 0 });
assert.deepEqual(aggregateCvd([...sources, sources[0]], 'spot', 100, 200), { value: 44, venues: 2 });
const conflicting = source(spot, [row('dup', 150), row('dup', 150, 'Sell')]);
assert.deepEqual(aggregateCvd([conflicting], 'spot', 100, 200), { value: null, venues: 0 });
console.log('Numeric CVD boundaries, USD units, market separation and deduplication PASS');
