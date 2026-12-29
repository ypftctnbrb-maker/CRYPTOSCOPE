import assert from 'node:assert/strict';
import { aggregateCvd } from '../assets/numeric-cvd.mjs';
import { snapshot, trade } from '../assets/public-market.mjs';
import { createTradeWindowHistory } from '../assets/instrument-trades.mjs';
import { bybitAdapter } from '../assets/bybit-market.mjs';
import { okxAdapter } from '../assets/okx-market.mjs';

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

const cancellation = [
  trade('buy', 100, '10000000000000000', '1', 'Buy'),
  trade('sell', 101, '9999999999999999', '1', 'Sell'),
];
assert.deepEqual(aggregateCvd([source(spot, cancellation)], 'spot', 100, 200), { value: 1, venues: 1 });

const tiny = [
  trade('tiny-buy', 100, '0.000000010000000000000001', '2', 'Buy'),
  trade('tiny-sell', 101, '1e-8', '2', 'Sell'),
];
assert.equal(aggregateCvd([source(spot, tiny)], 'spot', 100, 200).value, 2e-24);
const mixed = { ...cancellation[1], id: 'buy', time: 100, side: 'Buy' };
assert.equal(snapshot('fixture', 'BTC', [cancellation[0], mixed], 'trades').tradeConflictTimes?.[0], 100);
assert.equal(aggregateCvd([source(spot, [cancellation[0], mixed])], 'spot', 100, 200).value, null);
assert.equal(snapshot('fixture', 'BTC', [cancellation[0], trade('buy', 100, '1.000e16', '1.0', 'Buy')], 'trades').tradeConflictTimes, undefined);
assert.equal(trade('invalid', 100, '0x10', '1', 'Buy'), null);
assert.equal(trade('invalid', 100, '1e9999999999', '1', 'Buy'), null);

const window = createTradeWindowHistory('fixture', 'BTC');
window.append(snapshot('fixture', 'BTC', cancellation, 'trades'), 200);
const restored = createTradeWindowHistory('fixture', 'BTC');
restored.restore(JSON.parse(JSON.stringify(window.checkpoint())), 200);
assert.equal(aggregateCvd([{ market: spot, snapshot: restored.read(100, 200) }], 'spot', 100, 200).value, 1);
restored.append(snapshot('fixture', 'BTC', [mixed], 'trades'), 200);
assert.deepEqual(restored.read(100, 200).tradeConflictTimes, [100]);

const bybitMarket = { ...spot, venue: 'bybit' };
const bybit = bybitAdapter(bybitMarket, async () => ({ retCode: 0, result: { list: [
  { execId: 'buy', symbol: spot.id, time: '100', price: '10000000000000000', size: '1', side: 'Buy' },
  { execId: 'sell', symbol: spot.id, time: '101', price: '9999999999999999', size: '1', side: 'Sell' },
] } }));
assert.equal(aggregateCvd([{ market: bybitMarket, snapshot: await bybit.getTrades() }], 'spot', 100, 200).value, 1);

const swap = { ...spot, venue: 'okx', type: 'perp', id: 'BTC-USD-SWAP', contractSize: '0.1', contractSizeUnit: 'USD' };
const okx = okxAdapter(swap, async () => ({ code: '0', data: [
  { tradeId: 'buy', instId: swap.id, ts: '100', px: '50000', sz: '10000000000000000', side: 'buy' },
  { tradeId: 'sell', instId: swap.id, ts: '101', px: '50000', sz: '9999999999999999', side: 'sell' },
] }));
assert.equal(aggregateCvd([{ market: swap, snapshot: await okx.getTrades() }], 'perp', 100, 200).value, 0.1);
console.log('Adapter decimal precision, contract conversion and checkpoint round trip PASS');
