import { rest, snapshot, trade } from './public-market.mjs?v=8994e0908415';

const api = 'https://data-api.binance.vision/api/v3/';
const request = rest();
export const binanceMinuteMs = 60_000;
const pageSize = 1000;
const dayMs = 86_400_000;
const hourMs = 3_600_000;
const archiveMicroseconds = Date.UTC(2025, 0, 1);
const decimal = /^\d{1,24}(?:\.\d{1,18})?$/;
const reviewedSpotSymbols = { bitcoin: 'BTCUSDT', ethereum: 'ETHUSDT' };

export function binanceCvdMarket(asset, type) {
  const id = Object.hasOwn(reviewedSpotSymbols, asset.canonicalId) && reviewedSpotSymbols[asset.canonicalId];
  return type === 'spot' && asset.verified && id
    ? { id, type, venue: 'binance', quote: 'USDT', base: id.slice(0, -4) } : null;
}

function subtract(total, buy) {
  if (![total, buy].every(value => typeof value === 'string' && decimal.test(value))) return null;
  const [whole, fraction = ''] = total.split('.');
  const [buyWhole, buyFraction = ''] = buy.split('.');
  const scale = Math.max(fraction.length, buyFraction.length);
  const sold = BigInt(whole + fraction.padEnd(scale, '0')) - BigInt(buyWhole + buyFraction.padEnd(scale, '0'));
  if (sold < 0n) return null;
  if (!scale) return String(sold);
  const digits = String(sold).padStart(scale + 1, '0');
  return digits.slice(0, -scale) + '.' + digits.slice(-scale);
}

export function binanceMinute(row, { archive = false, resolution = binanceMinuteMs } = {}) {
  if (!Array.isArray(row) || row.length < 11) return null;
  if (![row[0], row[6], row[8]].every(value =>
      (typeof value === 'number' || typeof value === 'string') && /^\d+$/.test(String(value)))) return null;
  const [open, close, count] = [row[0], row[6], row[8]].map(Number);
  const micros = archive && open >= archiveMicroseconds * 1000;
  const time = micros ? open / 1000 : open;
  const expectedClose = micros ? open + resolution * 1000 - 1 : open + resolution - 1;
  if (!Number.isSafeInteger(open) || !Number.isSafeInteger(close) || !Number.isSafeInteger(time) || time <= 0 || time % resolution || close !== expectedClose ||
      !Number.isSafeInteger(count) || count < 0 ||
      archive && (time >= archiveMicroseconds) !== micros) return null;
  const buy = row[10];
  const sell = subtract(row[7], buy);
  if (sell === null || count === 0 && (Number(buy) || Number(sell))) return null;
  return { time, buy, sell, count, ...(resolution !== binanceMinuteMs && { resolution }) };
}

export function binanceCvdAdapter(market, get = request, loadArchive) {
  if (market.type !== 'spot' || market.quote !== 'USDT' || !/^[A-Z0-9]{2,20}USDT$/.test(market.id))
    throw new TypeError('Unsupported Binance CVD market');
  const source = 'Binance spot · ' + market.id;
  const url = (path, query) => api + path + '?' + new URLSearchParams({ symbol: market.id, ...query });
  const minutes = new Map();
  const hours = new Map();
  const archiveDays = new Set();

  async function readArchives(start, end, signal) {
    if (!loadArchive) return;
    const first = Math.floor(start / dayMs) * dayMs;
    for (const day of archiveDays) if (day < first) archiveDays.delete(day);
    for (let day = first; day + dayMs <= end; day += dayMs) {
      const date = new Date(day).toISOString().slice(0, 10);
      if (archiveDays.has(day)) continue;
      const rows = await loadArchive(date, signal);
      signal?.throwIfAborted();
      if (!Array.isArray(rows) || rows.length !== dayMs / binanceMinuteMs) continue;
      const parsed = rows.map(row => binanceMinute(row, { archive: true }));
      if (!parsed.every((row, i) => row?.time === day + i * binanceMinuteMs)) continue;
      archiveDays.add(day);
      for (const row of parsed) {
        if (row.time >= end - 7 * dayMs && !minutes.has(row.time)) minutes.set(row.time, row);
      }
    }
  }

  async function readBuckets(cache, start, end, resolution, signal) {
    let cursor = start;
    while (cursor < end) {
      signal?.throwIfAborted();
      if (cache.has(cursor)) {
        cursor += resolution;
        continue;
      }
      let until = Math.min(end, cursor + pageSize * resolution);
      for (let time = cursor + resolution; time < until; time += resolution) {
        if (cache.has(time)) { until = time; break; }
      }
      const rows = await get(url('klines', { interval: resolution === hourMs ? '1h' : '1m', startTime: cursor,
        endTime: until - 1, limit: (until - cursor) / resolution }), signal);
      signal?.throwIfAborted();
      if (!Array.isArray(rows) || rows.length > (until - cursor) / resolution)
        throw new TypeError('Invalid Binance minute page');
      const page = new Map();
      const conflicts = new Set();
      for (const raw of rows) {
        const row = binanceMinute(raw, { resolution });
        if (!row || row.time < cursor || row.time >= until) continue;
        const old = page.get(row.time);
        if (old && (old.buy !== row.buy || old.sell !== row.sell || old.count !== row.count)) conflicts.add(row.time);
        page.set(row.time, row);
      }
      for (const [time, row] of page) if (!conflicts.has(time)) cache.set(time, row);
      cursor = until;
    }
  }

  return {
    async getMinutes(start, end, signal) {
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
          start % binanceMinuteMs || end % binanceMinuteMs || end <= start ||
          end - start > 7 * dayMs || end > Math.floor(Date.now() / binanceMinuteMs) * binanceMinuteMs)
        throw new RangeError('Binance CVD requires closed UTC minutes within seven days');
      for (const time of minutes.keys()) if (time < end - 7 * dayMs || time >= end) minutes.delete(time);
      await readArchives(start, end, signal).catch(error => {
        if (signal?.aborted) throw error;
      });
      for (const time of hours.keys()) if (time < end - 7 * dayMs || time >= end) hours.delete(time);
      const weekly = end - start === 7 * dayMs;
      const middleStart = weekly ? Math.ceil(start / hourMs) * hourMs : end;
      const middleEnd = weekly ? Math.floor(end / hourMs) * hourMs : end;
      let error;
      try {
        await readBuckets(minutes, start, middleStart, binanceMinuteMs, signal);
        if (weekly) {
          await readBuckets(hours, middleStart, middleEnd, hourMs, signal);
          await readBuckets(minutes, middleEnd, end, binanceMinuteMs, signal);
        }
      } catch (fault) {
        if (signal?.aborted || !minutes.size && !hours.size) throw fault;
        error = fault;
      }
      const buckets = [...minutes.values()].filter(row => row.time >= start && row.time < end &&
        (!weekly || row.time < middleStart || row.time >= middleEnd));
      if (weekly) buckets.push(...[...hours.values()].filter(row => row.time >= middleStart && row.time < middleEnd));
      if (error && !buckets.length) throw error;
      return { source, unit: market.quote, minutes: buckets, ...(error && { error }) };
    },

    // The minute feed certifies minute windows. Use aggTrades for independent
    // reconciliation only, since a capped response cannot certify an edge.
    async getAggTrades(start, end, signal) {
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start || end - start > 3600_000)
        throw new RangeError('Invalid Binance aggTrades interval');
      const rows = await get(url('aggTrades', { startTime: start, endTime: end - 1, limit: pageSize }), signal);
      if (!Array.isArray(rows) || rows.length > pageSize) throw new TypeError('Invalid Binance aggTrades page');
      return snapshot(source, market.base, rows.map(row =>
        typeof row.m === 'boolean' && Number.isSafeInteger(row.T) && row.T >= start && row.T < end
          ? trade(row.a, row.T, row.p, row.q, row.m ? 'Sell' : 'Buy') : null), 'trades');
    },
  };
}
