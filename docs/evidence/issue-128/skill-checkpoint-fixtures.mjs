import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { windowCvd } from '../../../assets/numeric-cvd.mjs';
import { createMarketSourceController } from '../../../assets/market-source-controller.mjs';
import { marketFlowSpec, recentTradeObservation } from '../../../assets/market-flow-normalization.mjs';

const mode = process.argv[2];
const topic = process.argv[3];
const now = Date.UTC(2026, 11, 10, 9);
const root = new URL('../../../', import.meta.url);
const skill = {
  recovery: ['cryptoscope-debugging', 'smallest safe local observation'],
  decimal: ['cryptoscope-math', 'Python Decimal'],
  replay: ['market-replay-testing', 'rapid selection changes'],
}[topic];
assert.ok(skill && ['control', 'guided'].includes(mode));
let skillBytes = 0;
if (mode === 'guided') {
  const content = readFileSync(new URL('.agents/skills/' + skill[0] + '/SKILL.md', root), 'utf8');
  assert.ok(content.includes(skill[1]));
  skillBytes = Buffer.byteLength(content);
}

function spec(source, instrument, time = now) {
  return { source, instrument, market: 'spot', metric: 'cvd', unit: 'USD',
    window: 300000, windowStart: time - 300000, windowEnd: time };
}

const exact = spec => ({ asOf: spec.windowEnd, resolution: 1, value: 0,
  coverageIntervals: [[spec.windowStart, spec.windowEnd]] });

async function recovery() {
  let reads = 0, clock = now;
  const fetch = async spec => {
    reads++;
    if (clock === now) throw Object.assign(new Error('rate limited'), { status: 429, retryAt: now + 60_000 });
    return exact(spec);
  };
  const limited = spec('bybit', 'BTCUSDT');
  const other = spec('bitfinex', 'BTCUSD');
  if (mode === 'control') {
    for (let i = 0; i < 2; i++) await fetch(limited).catch(() => {});
    clock += 60_001;
    await fetch(spec('bybit', 'BTCUSDT', clock));
    return { suppressedAttempts: reads === 2, otherHealthy: null, recovered: true, sourceRequests: reads };
  }
  const controller = createMarketSourceController({ now: () => clock });
  const failed = await controller.fetch({ spec: limited, load: () => fetch(limited) });
  const skipped = await controller.fetch({ spec: limited, load: () => fetch(limited) });
  const healthy = await controller.fetch({ spec: other, load: async () => exact(other) });
  clock += 60_001;
  const later = spec('bybit', 'BTCUSDT', clock);
  const recovered = await controller.fetch({ spec: later, load: () => fetch(later) });
  return { suppressedAttempts: failed.status === 'rate_limited' && skipped.status === 'rate_limited' && reads === 2,
    otherHealthy: healthy.status === 'healthy', recovered: recovered.status === 'healthy', sourceRequests: reads };
}

function decimal() {
  const rows = JSON.parse(readFileSync(0, 'utf8'));
  const trades = rows.map(([id, quantity, side]) => ({ id, quantity: Number(quantity), side, time: now - 1 }));
  const snapshot = { unit: 'USD', trades, coverage: { start: now - 300000, end: now } };
  const market = { venue: 'bitfinex', base: 'BTC', quote: 'USD', type: 'spot' };
  const value = mode === 'control' ? trades.reduce((sum, trade) => sum + (trade.side === 'Buy' ? trade.quantity :
    -trade.quantity), 0) : windowCvd([{ market, snapshot }], 'spot', now - 300000, now).value;
  return { value };
}

async function replay() {
  let current, release;
  const old = new Promise(resolve => { release = resolve; });
  const btc = spec('bybit', 'BTCUSDT');
  const eth = spec('bybit', 'ETHUSDT');
  const market = { venue: 'bybit', id: 'ETHUSDT', type: 'spot', base: 'ETH' };
  const row = { id: '99', time: now - 1000, side: 'Buy', quantity: 1, price: 2 };
  const trades = [row, row];
  const latest = { source: 'Bybit', unit: 'ETH', trades };
  if (mode === 'control') {
    const pending = old.then(instrument => { current = instrument; });
    current = eth.instrument;
    release(btc.instrument);
    await pending;
    return { current, uniqueTrades: trades.length, attestedIntervals: 0 };
  }
  const controller = createMarketSourceController({ now: () => now });
  const selection = new AbortController();
  const pending = controller.fetch({ spec: btc, signal: selection.signal, load: () => old.then(() => exact(btc)) })
    .then(record => { current = record.instrument; }, error => assert.equal(error.name, 'AbortError'));
  selection.abort();
  const sample = marketFlowSpec(market, 'recent_trades', now, market.base);
  const selected = await controller.fetch({ spec: sample, load: async () => recentTradeObservation(sample, latest, 'Bybit') });
  current = selected.instrument;
  release(btc.instrument);
  await pending;
  return { current, uniqueTrades: selected.value.count, attestedIntervals: selected.coverageIntervals.length };
}

const result = await { recovery, decimal, replay }[topic]();
console.log(JSON.stringify({ mode, topic, skill: mode === 'guided' ? skill[0] : null, skillBytes, ...result }));
