import { candlePlan } from './candle-history.mjs';
import { candle, finite, rest, sharedSnapshot, snapshot, subscribe, trade } from './public-market.mjs?v=85792f4ba299';

const host = 'https://api.hyperliquid.xyz/info';
const ws = 'wss://api.hyperliquid.xyz/ws';
const publicJson = rest();

export function hyperliquidAdapter(instrument, getJson = publicJson) {
  const coin = instrument.id;
  const spot = instrument.type === 'spot';
  const source = 'Hyperliquid ' + instrument.type + ' · ' + coin;
  const unit = instrument.base;
  const dex = coin.includes(':') ? coin.split(':')[0] : '';
  const sizeDecimals = finite(instrument.precision?.amount);
  const priceStep = Number.isInteger(sizeDecimals) && sizeDecimals >= 0
    ? 10 ** -Math.max(0, (spot ? 8 : 6) - sizeDecimals) : null;
  const marketCandle = (row, interval) => row?.s === coin && row.i === interval ? candle(row.t, row.o, row.h, row.l, row.c, row.v) : null;
  const marketTrade = row => row?.coin === coin
    ? trade(row.tid, row.time, row.px, row.sz, { B: 'Buy', A: 'Sell' }[row.side]) : null;
  const query = (body, signal) => getJson(host, signal, body);

  function stream(type, receive, disconnect, interval) {
    const subscription = { type, coin, ...(type === 'candle' && { interval }) };
    return subscribe(ws, { method: 'subscribe', subscription },
      frame => {
        if (frame?.channel === 'error') return disconnect();
        if (frame?.channel === type) receive(frame.data);
      }, disconnect, { method: 'ping' }, { method: 'unsubscribe', subscription });
  }

  async function history(endTime, signal, minutes) {
    const { interval } = candlePlan('hyperliquid', instrument.type, minutes);
    const rows = await query({ type: 'candleSnapshot',
      req: { coin, interval, startTime: Math.max(0, endTime - 120 * minutes * 60000), endTime } }, signal);
    return snapshot(source, unit, rows.map(row => marketCandle(row, interval)), 'candles');
  }

  const context = sharedSnapshot(async signal => {
    const [meta, contexts] = await query({ type: 'metaAndAssetCtxs', ...(dex && { dex }) }, signal);
    const index = meta.universe.findIndex(row => row.name === coin);
    return { row: contexts[index], timestamp: Date.now() };
  }, 15000);

  return {
    source, volumeUnit: unit, priceStep,
    getCandles(signal, minutes = 5) {
      return history(Date.now(), signal, minutes);
    },
    async getOlderCandles(before, signal, minutes = 5) {
      return (await history(before * 1000 - 1, signal, minutes)).candles;
    },
    async getTrades(signal) {
      const rows = await query({ type: 'recentTrades', coin }, signal);
      return snapshot(source, unit, rows.map(marketTrade), 'trades');
    },
    async getOI(signal) {
      if (spot) return { source, value: null, timestamp: null };
      const { row, timestamp } = await context(signal);
      return { source, value: finite(row?.openInterest), timestamp, timestampKind: 'received', unit };
    },
    async getFunding(signal) {
      if (spot) return { source, value: null, timestamp: null };
      const { row, timestamp } = await context(signal);
      return { source, value: finite(row?.funding), timestamp, timestampKind: 'received', unit: 'ratio', fundingKind: 'indicative', intervalMs: 3_600_000 };
    },
    streamCandles(onCandle, disconnect, minutes = 5) {
      const { channelInterval } = candlePlan('hyperliquid', instrument.type, minutes);
      return stream('candle', row => {
        const value = marketCandle(row, channelInterval);
        if (value && value.time * 1000 >= Date.now() - 2 * minutes * 60000) onCandle(value, Date.now());
      }, disconnect, channelInterval);
    },
    streamTrades(onTrades, disconnect) {
      return stream('trades', rows => {
        const trades = Array.isArray(rows) ? rows.map(marketTrade).filter(Boolean) : [];
        if (trades.length) onTrades(trades);
      }, disconnect);
    },
  };
}
