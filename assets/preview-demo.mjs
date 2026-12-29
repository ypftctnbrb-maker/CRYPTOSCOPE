import { candleBucket, shiftCandle } from './candle-history.mjs';
import { snapshot } from './public-market.mjs';

export const source = 'Синтетические данные';
const assets = [
  { base: 'BTC', canonicalId: 'bitcoin', price: 1000, cap: 20_000_000, oi: 120, funding: 0.0001 },
  { base: 'ETH', canonicalId: 'ethereum', price: 200, cap: 8_000_000, oi: 0, funding: 0 },
];
const types = ['spot', 'perp'];
const tradeStep = 300_000;
const sessionTime = Date.now();
const at = new Date(sessionTime).toISOString();

export const catalogue = { demo: types.map(scope => ({
  scope, status: 'complete', retrievedAt: at, count: assets.length,
  markets: assets.map(({ base }) => ({
    venue: 'demo', type: scope, id: base + 'USD', base, quote: 'USD', active: true, observedAt: at,
  })),
})) };

export const valuations = Object.fromEntries(assets.map(({ canonicalId, price, cap }) =>
  [canonicalId, { usd: cap, priceUsd: price, at }]));

export function demoValues(asset) {
  const { usd, priceUsd } = valuations[asset.canonicalId];
  return {
    key: asset.key,
    quote: { value: priceUsd, unit: 'USD', source, at: sessionTime, transport: 'synthetic' },
    cap: { value: usd, unit: 'USD', source, at: sessionTime, transport: 'synthetic' },
  };
}

export function demoAdapter(market) {
  const { price, oi, funding } = assets.find(asset => asset.base === market.base);
  const priceAt = time => price + (Math.floor(time / 300) % 29) - 14;
  const candles = (before, minutes) => Array.from({ length: 120 }, (_, index) => {
    const time = shiftCandle(before, minutes, index - 120);
    const open = priceAt(shiftCandle(time, minutes, -1));
    const close = priceAt(time);
    return { time, open, close, high: Math.max(open, close) + 2, low: Math.min(open, close) - 2,
      volume: 12 + index % 7, closed: true };
  });
  const trades = (start, end) => {
    const rows = [];
    const side = market.base === 'BTC' ? 'Buy' : 'Sell';
    const quantity = market.type === 'perp' ? 2 : 1;
    for (let time = Math.ceil((start - 1000) / tradeStep) * tradeStep + 1000; time < end; time += tradeStep) {
      rows.push({ id: String(time), time, price, quantity, side });
    }
    return { ...snapshot(source, market.base, rows, 'trades'),
      coverage: { start, end }, authoritativeCoverage: true };
  };

  return {
    source,
    volumeUnit: market.base,
    priceStep: 1,
    async getCandles(signal, minutes) {
      signal.throwIfAborted();
      const before = candleBucket(Math.floor(sessionTime / 1000), minutes);
      return snapshot(source, market.base, candles(before, minutes), 'candles');
    },
    async getOlderCandles(before, signal, minutes) {
      signal.throwIfAborted();
      return candles(before, minutes);
    },
    async getTradeHistory(start, end, signal) {
      signal.throwIfAborted();
      return trades(start, end);
    },
    async getTrades(signal) {
      signal.throwIfAborted();
      const now = Date.now();
      return trades(now - tradeStep, now);
    },
    async getOI(signal) {
      signal.throwIfAborted();
      return { source, value: oi, timestamp: Date.now(), unit: market.base };
    },
    async getFunding(signal) {
      signal.throwIfAborted();
      return { source, value: funding, timestamp: Date.now(), unit: 'ratio', fundingKind: 'indicative', intervalMs: 28_800_000 };
    },
  };
}
