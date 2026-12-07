import assert from 'node:assert/strict';
import { aggregateCvd } from '../assets/numeric-cvd.mjs';
import { snapshot } from '../assets/public-market.mjs';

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

const exactCancellation = source(spot, [
  row('large-buy', 100, 'Buy', 1e15),
  row('small-buy', 101, 'Buy', 0.1),
  row('large-sell', 102, 'Sell', 1e15),
]);
assert.deepEqual(aggregateCvd([exactCancellation], 'spot', 100, 200), { value: 1, venues: 1 });
assert.deepEqual(aggregateCvd([source(spot, [row('same-id', 150), {
  ...row('same-id', 150), price: 20, quantity: 1,
}])], 'spot', 100, 200), { value: null, venues: 0 });
assert.deepEqual(aggregateCvd([source(spot, [row('btc', 150)]),
  source({ ...spot, venue: 'okx', id: 'ETH-USD', base: 'ETH' }, [row('eth', 150)], 'ETH'),
], 'spot', 100, 200), { value: null, venues: 0 });
assert.deepEqual(aggregateCvd([sources[0]], 'spot', NaN, 200), { value: null, venues: 0 });
const adapterResponse = snapshot('fixture', 'BTC', [row('dup', 150), row('dup', 150, 'Sell')], 'trades');
assert.deepEqual(aggregateCvd([{ market: spot, snapshot: adapterResponse }], 'spot', 100, 200),
  { value: null, venues: 0 });

const fiveVenues = ['bybit', 'okx', 'bitfinex', 'hyperliquid', 'mexc'];
const eventAt = 150;
for (const type of ['spot', 'perp']) {
  const singleType = fiveVenues.map((venue, index) => source({ ...spot, venue, type }, [
    row('same-trade-id-on-different-venues', eventAt, index % 2 ? 'Sell' : 'Buy'),
  ]));
  assert.deepEqual(aggregateCvd(singleType, type, 100, 200), { value: 20, venues: 5 });
  assert.deepEqual(aggregateCvd(singleType.reverse(), type, 100, 200), { value: 20, venues: 5 });
  assert.deepEqual(aggregateCvd(singleType, type, 100, eventAt), { value: null, venues: 0 });
}
