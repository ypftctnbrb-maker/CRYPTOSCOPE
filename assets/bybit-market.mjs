import { candlePlan } from './candle-history.mjs';
import { candle, rest, sharedSnapshot, snapshot, settledFundingInterval, subscribe, trade } from './public-market.mjs?v=74c8190b923c';
const host = 'https://api.bybit.com/v5/market/';
const number = value => (typeof value === 'number' || (typeof value === 'string' && value.trim())) &&
  Number.isFinite(Number(value)) ? Number(value) : null;

function normalizeTrade(id, size, timestamp, rate, side) {
  return typeof id === 'string' ? trade(id, timestamp, rate, size, side) : null;
}

const publicJson = rest({ rateLimited: response => response?.retCode === 10006 });
const spotQuotes = sharedSnapshot(async signal => {
  const result = await publicJson(host + 'tickers?category=spot', signal);
  if (result.retCode !== 0 || !Array.isArray(result.result?.list)) throw Error('Bybit spot tickers unavailable');
  return { rows: new Map(result.result.list.map(row => [row.symbol, row])), timestamp: number(result.time) };
}, 4000);

export function bybitAdapter(instrument, getJson = publicJson, { batchQuotes = false } = {}) {
  if (instrument.venue !== 'bybit' || !['spot', 'perp'].includes(instrument.type)) throw Error('Unsupported instrument');
  const category = instrument.type === 'spot' ? 'spot' : instrument.inverse === true ? 'inverse' : 'linear';
  const symbol = instrument.id;
  const source = 'Bybit ' + category + ' · ' + symbol;
  const volumeUnit = category === 'inverse' ? instrument.quote : instrument.base;
  async function query(path, parameters, signal = new AbortController().signal) {
    const result = await getJson(host + path + '?' + new URLSearchParams({ category, symbol, ...parameters }), signal);
    if (result.retCode !== undefined && result.retCode !== 0) throw Error('Bybit ' + result.retCode + ': ' + result.retMsg);
    return { rows: result.result.list, timestamp: number(result.time) };
  }
  function stream(topic, onRows, onDisconnect) {
    const args = [topic];
    return subscribe('wss://stream.bybit.com/v5/public/' + category, { req_id: topic, op: 'subscribe', args }, response => {
      if (response?.op === 'subscribe' && response.req_id === topic && response.success === false) onDisconnect('subscription_denied');
      if (response?.topic === topic && Array.isArray(response.data)) onRows(response.data, response);
    }, onDisconnect, { op: 'ping' }, { op: 'unsubscribe', args }, 20000);
  }
  return {
    source, category, volumeUnit, priceStep: number(instrument.precision?.price),
    async getCandles(signal, minutes = 5) {
      const { interval } = candlePlan('bybit', instrument.type, minutes);
      const { rows, timestamp } = await query('kline', { interval, limit: '120' }, signal);
      return { source, timestamp, unit: volumeUnit, candles: rows.map(row => candle(...row)).filter(Boolean).reverse() };
    },
    async getOlderCandles(before, signal, minutes = 5) {
      const { interval } = candlePlan('bybit', instrument.type, minutes);
      const { rows } = await query('kline', { interval, limit: '120', end: String(before * 1000 - 1) }, signal);
      return rows.map(row => candle(...row)).filter(Boolean);
    },
    async getQuote24(signal) {
      let row, timestamp;
      if (batchQuotes && category === 'spot' && getJson === publicJson) {
        try {
          const batch = await spotQuotes(signal);
          row = batch.rows.get(symbol);
          timestamp = batch.timestamp;
        } catch (error) {
          if (signal?.aborted || error.retryAt) throw error;
        }
      }
      if (!row) {
        const snapshot = await query('tickers', {}, signal);
        row = snapshot.rows.find(item => item.symbol === symbol);
        timestamp = snapshot.timestamp;
      }
      const change = number(row?.price24hPcnt);
      return { source, timestamp, price: number(row?.lastPrice), change: change === null ? null : change * 100 };
    },
    async getTrades(signal) {
      const { rows, timestamp } = await query('recent-trade', { limit: '60' }, signal);
      const trades = rows.map(row => normalizeTrade(row.execId, row.size, row.time, row.price, row.side));
      return { ...snapshot(source, volumeUnit, trades, 'trades'), timestamp };
    },
    async getOI(signal) {
      if (category === 'spot') return { source, value: null, timestamp: null };
      const { rows } = await query('open-interest', { intervalTime: '5min', limit: '1' }, signal);
      const row = rows[0];
      const matched = !row?.symbol || row.symbol === symbol;
      return { source, value: matched ? number(row?.openInterest) : null, timestamp: number(row?.timestamp),
        unit: category === 'inverse' ? instrument.quote : instrument.base };
    },
    async getFunding(signal) {
      if (category === 'spot') return { source, value: null, timestamp: null };
      const { rows } = await query('funding/history', { limit: '2' }, signal);
      const [latest, previous] = rows.filter(row => row && (!row.symbol || row.symbol === symbol))
        .map(row => ({ timestamp: number(row.fundingRateTimestamp), value: number(row.fundingRate) }))
        .filter(({ timestamp }) => Number.isSafeInteger(timestamp) && timestamp > 0)
        .sort((left, right) => right.timestamp - left.timestamp);
      return { source, value: latest?.value ?? null, timestamp: latest?.timestamp ?? null, unit: 'ratio', fundingKind: 'settled',
        intervalMs: settledFundingInterval(latest?.timestamp, previous?.timestamp) };
    },
    ...(category !== 'spot' && {
      async getLongShort(signal) {
        const { rows } = await query('account-ratio', { period: '5min', limit: '2' }, signal);
        return { source, rows };
      },
    }),
    ...(category === 'linear' && {
      streamLiquidations(onRows, onDisconnect) {
        return stream('allLiquidation.' + symbol, onRows, onDisconnect);
      },
    }),
    streamCandles(onCandle, onDisconnect, minutes = 5) {
      const { channelInterval } = candlePlan('bybit', instrument.type, minutes);
      return stream('kline.' + channelInterval + '.' + symbol, (rows, response) => {
        for (const row of rows) {
          const next = candle(row.start, row.open, row.high, row.low, row.close, row.volume);
          if (next) {
            if (typeof row.confirm === 'boolean') next.closed = row.confirm;
            onCandle(next, number(row.timestamp ?? response.ts));
          }
        }
      }, onDisconnect);
    },
    streamTrades(onTrades, onDisconnect) {
      return stream('publicTrade.' + symbol, rows => {
        const trades = rows.filter(row => row.s === symbol)
          .map(row => normalizeTrade(row.i, row.v, row.T, row.p, row.S)).filter(Boolean);
        if (trades.length) onTrades(trades);
      }, onDisconnect);
    },
  };
}
