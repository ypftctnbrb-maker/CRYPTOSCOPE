import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { aggregateCvd } from '../../../assets/numeric-cvd.mjs';
import { tradeHistory } from '../../../assets/instrument-trades.mjs';
import { bybitAdapter } from '../../../assets/bybit-market.mjs';
import { okxAdapter } from '../../../assets/okx-market.mjs';

const require = createRequire(import.meta.url);
const fc = require('fast-check');
const Decimal = require('decimal.js');
Decimal.set({ precision: 60 });
const seed = 1172026;
const count = 180;
const start = 1800000000000;
const bybit = { venue: 'bybit', id: 'BTCUSD', type: 'spot', base: 'BTC', quote: 'USD' };
const sequence = fc.array(fc.record({
  side: fc.constantFrom('Buy', 'Sell'),
  priceMicros: fc.integer({ min: 1, max: 12000000 }),
  quantityUnits: fc.integer({ min: 1, max: 900000 }),
}), { minLength: 1, maxLength: 36 });
const input = fc.sample(sequence, { seed, numRuns: count }).map(rows => rows.map((row, index) => ({
  id: String(index), side: row.side, time: start + 50 * index,
  price: new Decimal(row.priceMicros).div(1e6).toFixed(6),
  quantity: new Decimal(row.quantityUnits).div(1e8).toFixed(8),
})));
const edge = [
  { id: 'a', side: 'Buy', time: start, price: '0.1', quantity: '0.3' },
  { id: 'b', side: 'Sell', time: start + 50, price: '0.3', quantity: '0.1' },
];
const vectors = [[], edge, [...edge, { ...edge[0], quantity: '0.7' }], ...input];
if (process.argv[2] === '--prepare') {
  writeFileSync(process.argv[3], JSON.stringify(vectors) + '\n');
  process.exit(0);
}
const expected = JSON.parse(readFileSync(process.argv[2], 'utf8'));
assert.equal(expected.length, vectors.length);
function observed(rows) {
  const trades = rows.map(row => ({ ...row, quantity: Number(row.quantity), price: Number(row.price) }));
  const snapshot = { unit: 'BTC', trades };
  return aggregateCvd([{ market: bybit, snapshot }], 'spot', start, start + 360000);
}
function exact(rows) {
  const unique = new Map(rows.map(trade => [trade.id, trade]));
  return [...unique.values()].reduce((sum, trade) => sum.plus(
    new Decimal(trade.quantity).times(trade.price).times(trade.side === 'Buy' ? 1 : -1)), new Decimal(0));
}

if (process.argv.includes('--negative-control')) {
  const mutated = edge.map(row => ({ ...row, side: 'Buy' }));
  assert.equal(String(exact(mutated)), new Decimal(expected[1]).toString(),
    'independent oracle rejects the unsigned CVD control');
  process.exit(1);
}
for (const [index, rows] of vectors.entries()) {
  const proven = expected[index];
  if (proven === null) {
    assert.deepEqual(observed(rows), { value: null, venues: 0 });
    continue;
  }
  assert.ok(exact(rows).equals(proven), 'decimal arithmetic matches the independent Python sum');
  const normal = observed(rows);
  const replay = observed([...rows].reverse().concat(rows[0]));
  assert.equal(normal.venues, 1);
  assert.equal(replay.venues, 1);
  for (const result of [normal, replay]) {
    assert.ok(Math.abs(result.value - Number(proven)) <= 1e-12, 'documented floating-point tolerance');
  }
}
assert.equal(observed(edge).value, 0);
fc.assert(fc.property(sequence, rows => {
  const trades = rows.map((row, index) => ({ id: String(index), side: row.side,
    price: row.priceMicros / 1e6, quantity: row.quantityUnits / 1e8, time: start + 100 * index }));
  assert.deepEqual(tradeHistory(trades), tradeHistory([trades.at(-1), ...trades.slice().reverse()]));
}), { seed, numRuns: count });
const gap = tradeHistory([
  { id: 'g', time: start + 600000, price: 2, quantity: 1, side: 'Sell' },
  { id: 'a', time: start + 1, price: 2, quantity: 1, side: 'Buy' },
  { id: 'a', time: start + 1, price: 2, quantity: 1, side: 'Buy' },
]);
assert.equal(gap.length, 2);
assert.notEqual(gap[0].segment, gap[1].segment);
assert.deepEqual(gap.map(row => [row.open, row.close]), [[0, 1], [0, -1]]);
const tie = tradeHistory([
  { id: 't1', time: start + 20, price: 2, quantity: 2, side: 'Sell' },
  { id: 't2', time: start + 20, price: 2, quantity: 3, side: 'Buy' },
]);
assert.deepEqual(tie.map(row => [row.low, row.high, row.close]), [[-2, 1, 1]]);


const calls = [];
function mockedBybit(isSpot, inverse, openInterest, fundingRate) {
  return bybitAdapter({ ...bybit, type: isSpot ? 'spot' : 'perp', inverse }, async raw => {
    const url = new URL(raw);
    calls.push(url.searchParams.get('category'));
    return { retCode: 0, result: { list: [url.pathname.endsWith('/open-interest')
      ? { openInterest, timestamp: String(start) } : { fundingRate, fundingRateTimestamp: String(start) }] } };
  });
}
const bybitSpot = mockedBybit(true, false, '9', '0.5');
assert.equal((await bybitSpot.getOI()).value, null);
assert.equal((await bybitSpot.getFunding()).value, null);
assert.equal(calls.length, 0);
const bybitInverse = mockedBybit(false, true, '0', '-0.000123456789');
const oi = await bybitInverse.getOI();
assert.deepEqual([oi.unit, oi.value, oi.timestamp], ['USD', 0, start]);
const funding = await bybitInverse.getFunding();
assert.equal(funding.unit, 'ratio');
assert.equal(funding.timestamp, start);
assert.ok(new Decimal(String(funding.value)).equals('-0.000123456789'));
assert.deepEqual(calls, ['inverse', 'inverse']);
const unknown = mockedBybit(false, false, undefined, undefined);
assert.equal((await unknown.getOI()).value, null);
assert.equal((await unknown.getFunding()).value, null);

const okxMarket = { venue: 'okx', id: 'BTC-USDT-SWAP', type: 'perp', base: 'BTC', quote: 'USDT',
  contractSize: '0.01', contractSizeUnit: 'BTC' };
const okx = okxAdapter(okxMarket, async raw => ({
  code: '0', data: [raw.includes('open-interest') ? { oiCcy: '1.250', ts: String(start) }
    : { realizedRate: '0.00004', fundingTime: String(start) }],
}));
assert.equal((await okx.getOI()).unit, 'BTC');
assert.equal((await okx.getOI()).value, 1.25);
assert.equal((await okx.getFunding()).value, 0.00004);
const okxMissing = okxAdapter(okxMarket, async () => ({ code: '0', data: [] }));
assert.equal((await okxMissing.getOI()).value, null);
assert.equal((await okxMissing.getFunding()).value, null);
console.log(JSON.stringify({ seed, generated: count, replayProperties: count, fixtureCases: vectors.length,
  oracle: 'Python decimal, 60 digits', decimal: require('decimal.js/package.json').version,
  fastCheck: fc.__version, absoluteTolerance: 1e-12, exactZero: true,
  cases: ['CVD', 'duplicate', 'shuffled', 'gap', 'OI USD/BTC', 'funding sign', 'missing versus zero'],
  apiCalls: 0 }));
