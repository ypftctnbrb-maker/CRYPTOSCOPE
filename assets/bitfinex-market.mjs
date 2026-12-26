import { candlePlan } from './candle-history.mjs';
import { candle, finite, rest, sharedSnapshot, snapshot, subscribe, trade, transportUnavailable } from './public-market.mjs?v=74c8190b923c';

const host = 'https://api-pub.bitfinex.com/v2/';
const ws = 'wss://api-pub.bitfinex.com/ws/2';
const publicJson = rest();

export function bitfinexAdapter(instrument, getJson = publicJson, { candleRelay = false } = {}) {
  const perp = instrument.type === 'perp';
  const symbol = 't' + instrument.id;
  const source = 'Bitfinex ' + instrument.type + ' · ' + symbol;
  // Trading quantities on the derivative feed are kept in native contract units.
  const unit = perp ? 'контрактов' : instrument.base ?? instrument.id.split(':')[0];
  const candleKey = minutes => 'trade:' + candlePlan('bitfinex', instrument.type, minutes).interval + ':' + symbol;
  const candleUrl = (minutes, before) => {
    const end = before === undefined ? undefined : String(before * 1000 - 1);
    if (candleRelay && !perp) return './market-data/bitfinex/klines?' + new URLSearchParams({
      symbol: instrument.id, interval: candlePlan('bitfinex', 'spot', minutes).interval, limit: '120', ...(end && { end }),
    });
    return host + 'candles/' + candleKey(minutes) + '/hist?limit=120' + (end ? '&end=' + end : '');
  };
  const marketCandle = ([time, open, close, high, low, volume]) => candle(time, open, high, low, close, volume);
  const marketTrade = ([id, time, amount, price]) => trade(id, time, price,
    typeof amount === 'string' ? amount.trim().replace(/^-/, '') : Math.abs(amount), amount > 0 ? 'Buy' : 'Sell');

  function stream(subscription, receive, disconnect) {
    let channel;
    return subscribe(ws, { event: 'subscribe', ...subscription }, frame => {
      if (frame?.event === 'error' || frame?.event === 'info' && [20051, 20060].includes(frame.code)) return disconnect();
      if (frame?.event === 'subscribed' && frame.channel === subscription.channel &&
          (subscription.symbol ? frame.symbol === symbol : frame.key === subscription.key)) channel = frame.chanId;
      if (Array.isArray(frame) && channel != null && frame[0] === channel) receive(frame);
    }, disconnect);
  }

  function socketSnapshot(subscription, parse, kind, signal) {
    const timeout = AbortSignal.timeout(5000);
    const deadline = signal ? AbortSignal.any([signal, timeout]) : timeout;
    deadline.throwIfAborted();
    return new Promise((resolve, reject) => {
      const finish = (settle, value) => {
        deadline.removeEventListener('abort', cancel);
        close();
        settle(value);
      };
      const cancel = () => finish(reject, deadline.reason);
      const close = stream(subscription, ([, rows]) => {
        if (Array.isArray(rows) && (!rows.length || Array.isArray(rows[0]))) {
          finish(resolve, { ...snapshot(source, unit, rows.map(parse), kind), transport: 'ws' });
        }
      }, () => finish(reject, Error('Bitfinex snapshot disconnected')));
      deadline.addEventListener('abort', cancel);
    });
  }

  const status = sharedSnapshot(async signal => {
    const rows = await getJson(host + 'status/deriv?keys=' + encodeURIComponent(symbol), signal);
    return rows.find(row => row[0] === symbol);
  }, 15000);
  return {
    source, volumeUnit: unit, priceStep: null,
    async getCandles(signal, minutes = 5) {
      const key = candleKey(minutes);
      try {
        const rows = await getJson(candleUrl(minutes), signal);
        return snapshot(source, unit, rows.filter(Array.isArray).map(marketCandle), 'candles');
      } catch (error) {
        if (!transportUnavailable(error) || signal?.aborted) throw error;
        return socketSnapshot({ channel: 'candles', key }, marketCandle, 'candles', signal);
      }
    },
    async getOlderCandles(before, signal, minutes = 5) {
      const rows = await getJson(candleUrl(minutes, before), signal);
      return rows.filter(Array.isArray).map(marketCandle).filter(Boolean);
    },
    async getTrades(signal) {
      let rows;
      try {
        rows = await getJson(host + 'trades/' + symbol + '/hist?limit=100', signal);
      } catch (error) {
        // A browser can reject public REST at the network layer without a CORS header.
        if (!transportUnavailable(error) || signal?.aborted) throw error;
        return socketSnapshot({ channel: 'trades', symbol }, marketTrade, 'trades', signal);
      }
      return snapshot(source, unit, rows.filter(Array.isArray).map(marketTrade), 'trades');
    },
    // Bitfinex REST uses inclusive millisecond bounds. Overlap the last
    // timestamp to avoid silently skipping trades sharing a page boundary.
    ...(!perp && { async getTradeHistory(start, end, signal) {
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= end) {
        throw new RangeError('Invalid trade window');
      }
      const limit = 500;
      const trades = [];
      let cursor = end - 1;
      let verifiedStart = end, failure;
      for (let page = 0; page < 4; page++) {
        const params = new URLSearchParams({ start, end: cursor, limit, sort: -1 });
        let rows;
        try {
          rows = await getJson(host + 'trades/' + symbol + '/hist?' + params, signal);
        } catch (error) {
          if (signal?.aborted || !trades.length) throw error;
          failure = error;
          break;
        }
        if (!Array.isArray(rows) || rows.length > limit) break;
        const parsed = rows.map(row => Array.isArray(row) ? marketTrade(row) : null);
        trades.push(...parsed.filter(row => row && row.time >= start && row.time < end));
        if (parsed.some((row, index) => !row || !Number.isSafeInteger(row.time) || row.time < start ||
            row.time > cursor || index > 0 && parsed[index - 1]?.time < row.time)) break;
        if (rows.length < limit) {
          verifiedStart = start;
          break;
        }
        const oldest = parsed.at(-1).time;
        verifiedStart = oldest + 1;
        if (oldest >= cursor) break;
        cursor = oldest;
      }
      return { ...snapshot(source, unit, trades, 'trades'),
        ...(verifiedStart < end && { coverage: { start: verifiedStart, end }, authoritativeCoverage: true }),
        ...(failure && { error: failure }) };
    } }),
    async getOI(signal) {
      if (!perp) return { source, value: null, timestamp: null };
      const row = await status(signal);
      return { source, value: [23, 24].includes(row?.length) ? finite(row[row.length === 23 ? 17 : 18]) : null,
        timestamp: finite(row?.[1]), unit };
    },
    async getFunding(signal) {
      if (!perp) return { source, value: null, timestamp: null };
      const row = await status(signal);
      return { source, value: [23, 24].includes(row?.length) ? finite(row[row.length === 23 ? 11 : 12]) : null,
        timestamp: finite(row?.[1]), unit: 'ratio' };
    },
    streamCandles(onCandle, disconnect, minutes = 5) {
      return stream({ channel: 'candles', key: candleKey(minutes) }, ([, row]) => {
        if (!Array.isArray(row) || Array.isArray(row[0])) return;
        const value = marketCandle(row);
        if (value && value.time * 1000 >= Date.now() - 2 * minutes * 60000) onCandle(value, Date.now());
      }, disconnect);
    },
    streamTrades(onTrades, disconnect) {
      return stream({ channel: 'trades', symbol }, ([, kind, row]) => {
        if (kind !== 'te' || !Array.isArray(row)) return;
        const value = marketTrade(row);
        if (value) onTrades([value]);
      }, disconnect);
    },
  };
}
