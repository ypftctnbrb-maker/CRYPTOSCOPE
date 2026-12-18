import { candlePlan, validCandle } from './candle-history.mjs';
import { finite, rest, sharedSnapshot, snapshot, settledFundingInterval, subscribe, trade } from './public-market.mjs?v=74c8190b923c';
const host = 'https://www.okx.com/api/v5/';
const socketHost = 'wss://ws.okx.com/ws/v5/business';

function positive(value) {
  const result = Number(value);
  return Number.isFinite(result) && result > 0 ? result : null;
}

const publicJson = rest({ rateLimited: response => response?.code === '50011' });
const spotQuotes = sharedSnapshot(async signal => {
  const result = await publicJson(host + 'market/tickers?instType=SPOT', signal);
  if (result.code !== '0' || !Array.isArray(result.data)) throw Error('OKX spot tickers unavailable');
  return new Map(result.data.map(row => [row.instId, row]));
}, 4000);

export async function resolveOkxContract(instrument, signal, getJson = publicJson) {
  if (instrument.type === 'spot' || instrument.contractSizeUnit) return instrument;
  const query = new URLSearchParams({ instType: 'SWAP', instId: instrument.id });
  const result = await getJson(host + 'public/instruments?' + query, signal);
  const row = result.code === '0' && result.data?.find(item => item.instId === instrument.id);
  if (!row || !positive(row.ctVal) || ![instrument.base, instrument.quote].includes(row.ctValCcy)) {
    throw Error('OKX contract specification unavailable');
  }
  return { ...instrument, contractSize: row.ctVal, contractSizeUnit: row.ctValCcy,
    precision: { ...instrument.precision, price: row.tickSz } };
}

export function okxAdapter(instrument, getJson = publicJson, { batchQuotes = false } = {}) {
  if (instrument.venue !== 'okx' || !['spot', 'perp'].includes(instrument.type)) throw Error('Unsupported instrument');
  const spot = instrument.type === 'spot';
  const instId = instrument.id;
  const source = 'OKX ' + (spot ? 'spot' : 'swap') + ' · ' + instId;
  const contractSize = spot ? 1 : positive(instrument.contractSize);
  const volumeUnit = spot ? instrument.base : instrument.contractSizeUnit;
  const supportedUnit = volumeUnit && [instrument.base, instrument.quote].includes(volumeUnit);

  function marketTrade(row) {
    if (!supportedUnit || !contractSize || typeof row.tradeId !== 'string' || !['buy', 'sell'].includes(row.side)) return null;
    return trade(row.tradeId, row.ts, row.px, row.sz, row.side === 'buy' ? 'Buy' : 'Sell',
      spot ? undefined : instrument.contractSize);
  }

  function candle(row) {
    if (!Array.isArray(row)) return null;
    const [time, open, high, low, close] = row.slice(0, 5).map(positive);
    const rawVolume = finite(row[5]);
    const volume = rawVolume * contractSize;
    if (!supportedUnit || !contractSize || !time || !open || !high || !low || !close ||
        rawVolume === null || !Number.isFinite(volume) || volume < 0) return null;
    const normalized = { time: time / 1000, open, high, low, close, volume,
      ...(row[8] === '0' || row[8] === '1' ? { closed: row[8] === '1' } : {}) };
    return validCandle(normalized) ? normalized : null;
  }

  async function query(path, parameters, signal = new AbortController().signal) {
    const result = await getJson(host + path + '?' + new URLSearchParams({ instId, ...parameters }), signal);
    if (result.code !== '0' || !Array.isArray(result.data)) {
      throw Error('OKX ' + result.code + ': ' + result.msg);
    }
    return result.data;
  }

  function stream(channel, onRows, onDisconnect) {
    const args = [{ channel, instId }];
    return subscribe(socketHost, { op: 'subscribe', args }, message => {
      if (['error', 'notice'].includes(message?.event) && (!message.arg || message.arg.instId === instId)) onDisconnect();
      if (message?.arg?.channel === channel && message.arg.instId === instId && Array.isArray(message.data)) {
        onRows(message.data);
      }
    }, onDisconnect, 'ping', { op: 'unsubscribe', args });
  }
  return {
    source, volumeUnit: supportedUnit ? volumeUnit : null, priceStep: positive(instrument.precision?.price),
    async getCandles(signal, minutes = 5) {
      const { interval: bar } = candlePlan('okx', instrument.type, minutes);
      const rows = await query('market/candles', { bar, limit: '120' }, signal);
      const candles = rows.map(candle).filter(Boolean).reverse();
      return { source, timestamp: candles.at(-1)?.time * 1000 || null, unit: volumeUnit, candles };
    },
    async getOlderCandles(before, signal, minutes = 5) {
      const { interval: bar } = candlePlan('okx', instrument.type, minutes);
      const rows = await query('market/history-candles', { bar, limit: '100', after: String(before * 1000) }, signal);
      return rows.map(candle).filter(Boolean);
    },
    async getQuote24(signal) {
      let row;
      if (batchQuotes && spot && getJson === publicJson) {
        try { row = (await spotQuotes(signal)).get(instId); } catch (error) {
          if (signal?.aborted || error.retryAt) throw error;
        }
      }
      if (!row) row = (await query('market/ticker', {}, signal)).find(item => item.instId === instId);
      const open = positive(row?.open24h), last = positive(row?.last);
      return { source, timestamp: positive(row?.ts), price: last, change: open && last ? (last / open - 1) * 100 : null };
    },
    async getTrades(signal) {
      const rows = await query('market/history-trades', { limit: '100' }, signal);
      return snapshot(source, volumeUnit, rows.map(row => row?.instId === instId && marketTrade(row)), 'trades');
    },
    async getOI(signal) {
      if (spot) return { source, value: null, timestamp: null };
      const [row] = await query('public/open-interest', { instType: 'SWAP' }, signal);
      return { source, value: row?.instId && row.instId !== instId ? null : finite(row?.oiCcy),
        timestamp: positive(row?.ts), unit: instrument.base };
    },
    async getFunding(signal) {
      if (spot) return { source, value: null, timestamp: null };
      const rows = await query('public/funding-rate-history', { limit: '2' }, signal);
      const [latest, previous] = rows.filter(row => row && (!row.instId || row.instId === instId))
        .map(row => ({ timestamp: finite(row.fundingTime), value: finite(row.realizedRate) }))
        .filter(({ timestamp }) => Number.isSafeInteger(timestamp) && timestamp > 0)
        .sort((left, right) => right.timestamp - left.timestamp);
      return { source, value: latest?.value ?? null, timestamp: latest?.timestamp ?? null, unit: 'ratio', fundingKind: 'settled',
        intervalMs: settledFundingInterval(latest?.timestamp, previous?.timestamp) };
    },
    streamCandles(onCandle, onDisconnect, minutes = 5) {
      const { channelInterval } = candlePlan('okx', instrument.type, minutes);
      return stream('candle' + channelInterval, rows => {
        for (const row of rows) {
          const result = candle(row);
          if (result) onCandle(result, Date.now());
        }
      }, onDisconnect);
    },
    streamTrades(onTrades, onDisconnect) {
      return stream('trades-all', rows => {
        const trades = rows.filter(row => row?.instId === instId).map(marketTrade).filter(Boolean);
        if (trades.length) onTrades(trades);
      }, onDisconnect);
    },
  };
}
