import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createTradeWindowHistory } from '../../../assets/instrument-trades.mjs';
import { windowCvd } from '../../../assets/numeric-cvd.mjs';

const end = Date.UTC(2026, 11, 8, 12, 0, 0, 250);
const start = end - 7 * 86400000;
const market = { venue: 'bitfinex', type: 'spot', id: 'BTCUSD', base: 'BTC', quote: 'USD' };
const source = 'Bitfinex spot · tBTCUSD', unit = 'BTC';
const history = createTradeWindowHistory(source, unit);
history.append({ source, unit, trades: Array.from({ length: 4096 }, (_, i) => ({
  id: 'fixture-' + i, time: start + i * 144000, quantity: 0.001, price: 123.4, side: 'Buy',
})), coverage: { start, end } }, end);
const bytes = Buffer.byteLength(JSON.stringify(history.checkpoint()));
const samples = [];
for (let i = 0; i < 60; i++) {
  const before = performance.now();
  const result = windowCvd([{ market, snapshot: history.read(start, end) }], 'spot', start, end, { details: true });
  samples.push(performance.now() - before);
  assert.equal(result.value, 505.4464);
  assert.equal(result.trades, 4096);
  assert.equal(result.status, 'complete');
}
const p95 = samples.sort((a, b) => a - b)[Math.ceil(0.95 * samples.length) - 1];
console.log(JSON.stringify({ source: 'synthetic', node: process.version, rows: 4096, repeats: samples.length,
  singleCheckpointJsonBytes: bytes, twelveCheckpointsJsonBytes: bytes * 12, windowP95Ms: Number(p95.toFixed(3)) }));
