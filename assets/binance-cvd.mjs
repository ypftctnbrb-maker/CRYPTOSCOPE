import { candlePlan, candleBucket, shiftCandle } from './candle-history.mjs';
import { collect, instrument } from './venue-discovery.mjs';
import { candle, rest, sharedSnapshot, snapshot, trade } from './public-market.mjs?v=74c8190b923c';

const api = 'https://data-api.binance.vision/api/v3/';
const futuresApi = 'https://fapi.binance.com/fapi/v1/';
const request = rest();
export const binanceMinuteMs = 60_000;
const pageSize = 1000;
const dayMs = 86_400_000;
const hourMs = 3_600_000;
const archiveMicroseconds = Date.UTC(2025, 0, 1);
const decimal = /^\d{1,24}(?:\.\d{1,18})?$/;
const reviewedSpotSymbols = { bitcoin: 'BTCUSDT', ethereum: 'ETHUSDT' };
// U is a specifically reviewed United Stables spot identity; do not broaden
// the native market filters to arbitrary single-character tickers.
const ownerSpotBase = base => typeof base === 'string' && /^(?:U|[A-Z0-9]{2,20})$/.test(base);
export const ownerSpotId = id => typeof id === 'string' && /^(?:U|[A-Z0-9]{2,20})USDT$/.test(id);

export function binanceCvdMarket(asset, type) {
  const id = Object.hasOwn(reviewedSpotSymbols, asset.canonicalId) && reviewedSpotSymbols[asset.canonicalId];
  return type === 'spot' && asset.verified && id
    ? { id, type, venue: 'binance', quote: 'USDT', base: id.slice(0, -4) } : null;
}

// Direct public market-data endpoint, only used in the owner-private research
// profile. Symbol identity comes from exchangeInfo, not a joined ticker.
export function isBinanceOwnerSpot(market) {
  return market?.venue === 'binance' && market.active === true && market.type === 'spot' &&
    market.quote === 'USDT' && ownerSpotBase(market.base) &&
    market.id === market.base + 'USDT';
}

export async function binanceOwnerCatalogue(get = request) {
  const url = api + 'exchangeInfo?permissions=SPOT';
  const scope = await collect('spot', async () => {
    const data = await get(url);
    if (!Array.isArray(data?.symbols)) throw Error('Invalid Binance exchangeInfo');
    const rows = data.symbols.filter(row => row?.quoteAsset === 'USDT' &&
      row.status === 'TRADING' && row.isSpotTradingAllowed === true &&
      ownerSpotBase(row.baseAsset) && row.symbol === row.baseAsset + 'USDT')
      .map(row => instrument('binance', 'spot', row.symbol, { base: row.baseAsset,
        quote: row.quoteAsset, active: true, provenance: { url } }));
    return { rows };
  });
  return { binance: [{ ...scope, retrievedAt: new Date().toISOString() }] };
}

// Direct USD-M perpetual CVD only; no chart, price or account routing.
export function isBinanceOwnerPerp(market) {
  return market?.venue === 'binance' && market.active === true && market.type === 'perp' &&
    market.quote === 'USDT' && market.settle === 'USDT' && market.linear === true &&
    market.inverse === false && /^[A-Z0-9]{2,20}$/.test(market.base ?? '') &&
    market.id === market.base + 'USDT';
}

// A candidate is only a same-venue, same-native-symbol pair observed active.
// The index constituent has to confirm its underlying before CVD is fetched.
function matchingIndexCandidate(spot, perp, now) {
  const observed = Date.parse(spot?.observedAt);
  // A dated cached spot ID may be checked against a fresh futures index.
  // This does not certify fresh spot trading or refresh the spot quote.
  const referenceAvailable = !spot?.stale || Number.isFinite(observed) &&
    observed >= now - 7 * dayMs && observed <= now + 30_000;
  return referenceAvailable && !perp.stale && spot.id === perp.id && spot.base === perp.base;
}
export function isBinanceFuturesCandidate(spot, perp, now = Date.now()) {
  return isBinanceOwnerSpot(spot) && isBinanceOwnerPerp(perp) && matchingIndexCandidate(spot, perp, now);
}

export async function binanceOwnerFuturesCatalogue(get = request) {
  const url = futuresApi + 'exchangeInfo';
  const scope = await collect('perp', async () => {
    const data = await get(url);
    if (!Array.isArray(data?.symbols)) throw Error('Invalid Binance futures exchangeInfo');
    return { rows: data.symbols.filter(row => row?.status === 'TRADING' &&
      row.contractType === 'PERPETUAL' && row.quoteAsset === 'USDT' && row.marginAsset === 'USDT' &&
      row.underlyingType === 'COIN' && /^[A-Z0-9]{2,20}$/.test(row.baseAsset ?? '') &&
      row.symbol === row.baseAsset + 'USDT')
      .map(row => instrument('binance', 'perp', row.symbol, { base: row.baseAsset,
        quote: 'USDT', settle: 'USDT', linear: true, inverse: false, active: true, provenance: { url } })) };
  });
  return { binance: [{ ...scope, retrievedAt: new Date().toISOString() }] };
}

export function createBinanceFuturesRequest(get = rest()) {
  let denied;
  return async (url, signal) => {
    const target = new URL(url), params = target.searchParams;
    const route = target.origin + target.pathname;
    const fields = ['symbol', 'interval', 'startTime', 'endTime', 'limit'];
    const res = params.get('interval') === '1m' ? binanceMinuteMs : params.get('interval') === '1h' ? hourMs : 0;
    const [start, end, limit] = ['startTime','endTime','limit'].map(key =>
      /^\d+$/.test(params.get(key) ?? '') ? Number(params.get(key)) : NaN);
    const valid = route === futuresApi + 'exchangeInfo' && !target.search ||
      route === futuresApi + 'constituents' && [...params.keys()].length === 1 &&
      /^[A-Z0-9]{2,20}USDT$/.test(params.get('symbol') ?? '') ||
      route === futuresApi + 'klines' && fields.every(key => params.getAll(key).length === 1) &&
      [...params.keys()].length === fields.length && /^[A-Z0-9]{2,20}USDT$/.test(params.get('symbol') ?? '') &&
      res && [start, end, limit].every(Number.isSafeInteger) && start >= 0 && end >= start &&
      start % res === 0 && (end + 1) % res === 0 && limit > 0 && limit <= pageSize &&
      end - start + 1 === limit * res;
    if (!valid || target.username || target.password || target.hash) throw Error('Unapproved Binance futures route');
    if (denied) throw denied;
    try { return await get(url, signal); }
    catch (error) {
      if ([403, 418, 451].includes(error?.status)) denied = error;
      throw error;
    }
  };
}

const indexProofAge = 120_000;
const indexProofCache = 300_000;

function validIndexIdentity(data, market, spot, now, field, requirePrice) {
  if (data?.symbol !== market.id || !Number.isSafeInteger(data.time) ||
      data.time < now - indexProofAge || data.time > now + 30_000 ||
      !Array.isArray(data[field])) return false;
  const native = data[field].filter(row => row?.exchange === spot.venue);
  const row = native[0];
  const positive = value => typeof value === 'string' && decimal.test(value) && Number(value) > 0;
  return native.length === 1 && row.symbol === spot.id &&
    (!requirePrice || positive(row.price)) && positive(row.weight) && Number(row.weight) <= 1;
}

// Only request the proof when a selected asset actually needs perpetual CVD.
// Concurrent period requests share it; cache positive and negative evidence
// briefly, but do not swallow HTTP denials, rate limits or aborts.
function indexConfirmedMinutes(getMinutes, get, url, market, spot, now, field, requirePrice) {
  const confirm = sharedSnapshot(async signal => {
    const data = await get(url + '?' + new URLSearchParams({ symbol: market.id }), signal);
    signal?.throwIfAborted();
    return validIndexIdentity(data, market, spot, now(), field, requirePrice);
  }, indexProofCache);
  return { async getMinutes(start, end, signal) {
    if (!await confirm(signal)) throw Object.assign(Error('Unconfirmed futures index identity'), { code: 'unverified_identity' });
    signal?.throwIfAborted();
    return getMinutes(start, end, signal);
  } };
}

export function binanceFuturesCvdAdapter(market, get = createBinanceFuturesRequest(), { now = Date.now, referenceSpot } = {}) {
  if (!isBinanceOwnerPerp(market)) throw new TypeError('Unsupported Binance futures CVD market');
  const reviewed = Object.values(reviewedSpotSymbols).includes(market.id);
  if (!reviewed && !isBinanceFuturesCandidate(referenceSpot, market, now()))
    throw new TypeError('Unconfirmed Binance futures identity');
  const { getMinutes } = minuteCvdAdapter(market, get, undefined, { now }, futuresApi, 'Binance perp');
  if (reviewed) return { getMinutes };
  return indexConfirmedMinutes(getMinutes, get, futuresApi + 'constituents', market, referenceSpot, now, 'constituents', true);
}

export const minuteCvdFeedKey = market => market.venue + ':' + market.type + ':' + market.id;

// All owner-private Binance requests share this gate. A denial is terminal
// for the page session; never switch hosts or use a server relay.
export function createBinanceOwnerRequest(get = rest()) {
  let denied;
  return async (url, signal) => {
    if (denied) throw denied;
    const target = new URL(url);
    if (target.origin !== 'https://data-api.binance.vision' ||
        !['/api/v3/exchangeInfo', '/api/v3/ticker/price', '/api/v3/klines', '/api/v3/aggTrades'].includes(target.pathname))
      throw Error('Unapproved Binance route');
    try {
      return await get(url, signal);
    } catch (error) {
      if ([403, 451].includes(error?.status)) denied = error;
      throw error;
    }
  };
}

// Aster V3 public market data: spot and linear crypto perpetuals are
// separate native markets. Never use private endpoints or relay requests.
export const asterApi = { spot: 'https://sapi.asterdex.com/api/v3/', perp: 'https://fapi.asterdex.com/fapi/v3/' };
export function isAsterOwnerMarket(market) {
  return market?.venue === 'aster' && market.active === true &&
    Object.hasOwn(asterApi, market.type) && market.quote === 'USDT' &&
    (market.type === 'spot' ? ownerSpotBase(market.base) : /^[A-Z0-9]{2,20}$/.test(market.base ?? '')) && market.id === market.base + 'USDT' &&
    (market.type === 'spot' || market.linear === true && market.settle === 'USDT');
}
export function isAsterFuturesCandidate(spot, perp, now = Date.now()) {
  const reference = isBinanceOwnerSpot(spot) || isAsterOwnerMarket(spot) && spot.type === 'spot';
  return reference && isAsterOwnerMarket(perp) && perp.type === 'perp' &&
    perp.inverse !== true && matchingIndexCandidate(spot, perp, now);
}
export async function asterOwnerCatalogue(get = request) {
  const scopes = await Promise.all(Object.entries(asterApi).map(async ([type, endpoint]) => {
    const url = endpoint + 'exchangeInfo';
    const scope = await collect(type, async () => {
      const data = await get(url);
      if (!Array.isArray(data?.symbols)) throw Error('Invalid Aster exchangeInfo');
      const rows = data.symbols.filter(row => row?.status === 'TRADING' && row.symbolType === 0 &&
        row.quoteAsset === 'USDT' && (type === 'spot' ? ownerSpotBase(row.baseAsset) : /^[A-Z0-9]{2,20}$/.test(row.baseAsset ?? '')) &&
        !/^TEST/i.test(row.baseAsset) && row.symbol === row.baseAsset + 'USDT' &&
        (type === 'spot' || row.contractType === 'PERPETUAL' && row.marginAsset === 'USDT' &&
          row.underlyingType === 'COIN' && Array.isArray(row.underlyingSubType) &&
          row.underlyingSubType.every(tag => ['Top', 'Meme', 'AI'].includes(tag))))
        .map(row => instrument('aster', type, row.symbol, { base: row.baseAsset, quote: 'USDT', active: true,
          ...(type === 'perp' && { linear: true, settle: 'USDT' }), provenance: { url } }));
      return { rows };
    });
    return { ...scope, retrievedAt: new Date().toISOString() };
  }));
  return { aster: scopes };
}
export function createAsterOwnerRequest(get = rest()) {
  const denied = new Map();
  return async (url, signal) => {
    const target = new URL(url);
    const endpoint = Object.values(asterApi).find(base => url.startsWith(base));
    const route = target.origin + target.pathname;
    const index = route === asterApi.perp + 'indexreferences' &&
      [...target.searchParams.keys()].length === 1 &&
      /^[A-Z0-9]{2,20}USDT$/.test(target.searchParams.get('symbol') ?? '');
    if (!endpoint || target.username || target.password || target.hash ||
      !index && !['exchangeInfo','ticker/price','klines','aggTrades'].some(path =>
      route === endpoint + path)) throw Error('Unapproved Aster route');
    if (denied.has(target.origin)) throw denied.get(target.origin);
    try { return await get(url, signal); }
    catch (error) {
      if ([403, 418, 451].includes(error?.status)) denied.set(target.origin, error);
      throw error;
    }
  };
}
export function asterCvdAdapter(market, get = createAsterOwnerRequest(), { now = Date.now, referenceSpot } = {}) {
  if (!isAsterOwnerMarket(market)) throw new TypeError('Unsupported Aster CVD market');
  const adapter = minuteCvdAdapter(market, get, undefined, { now }, asterApi[market.type], 'Aster ' + market.type);
  if (market.type === 'spot' || Object.values(reviewedSpotSymbols).includes(market.id)) return adapter;
  if (!isAsterFuturesCandidate(referenceSpot, market, now())) throw new TypeError('Unconfirmed Aster futures identity');
  return indexConfirmedMinutes(adapter.getMinutes, get, asterApi.perp + 'indexreferences', market, referenceSpot, now, 'references', false);
}

// Price history for the same approved native markets. This is OHLCV only:
// candle volume is never substituted for aggressor-buy/sell CVD.
export function ownerKlineAdapter(market, get = request, { now = Date.now } = {}) {
  const binance = isBinanceOwnerSpot(market);
  if (!binance && !isAsterOwnerMarket(market)) throw new TypeError('Unsupported native chart market');
  const endpoint = binance ? api : asterApi[market.type];
  const source = (binance ? 'Binance' : 'Aster') + ' ' + market.type + ' · ' + market.id;
  const limit = 300;
  async function history(signal, minutes, before) {
    const plan = candlePlan(market.venue, market.type, minutes);
    if (!plan || plan.minutes !== minutes) throw new RangeError('Unsupported native candle interval');
    const endTime = before === undefined ? now() : before * 1000 - 1;
    const last = candleBucket(Math.floor(endTime / 1000), minutes);
    const startTime = Math.max(0, shiftCandle(last, minutes, 1 - limit) * 1000);
    const rows = await get(endpoint + 'klines?' + new URLSearchParams({
      symbol: market.id, interval: plan.interval, startTime, endTime, limit,
    }), signal);
    signal?.throwIfAborted();
    if (!Array.isArray(rows) || rows.length > limit) throw new TypeError('Invalid native candle page');
    const candles = rows.flatMap(row => {
      if (!Array.isArray(row) || row.length < 7 ||
          !Number.isSafeInteger(Number(row[0])) || !Number.isSafeInteger(Number(row[6]))) return [];
      const open = Number(row[0]), close = Number(row[6]), time = open / 1000;
      if (open < startTime || open > endTime || time !== candleBucket(time, minutes) ||
          close !== shiftCandle(time, minutes) * 1000 - 1) return [];
      const bar = candle(open, row[1], row[2], row[3], row[4], row[5]);
      return bar ? [{ ...bar, closed: close < now() }] : [];
    });
    return { ...snapshot(source, market.base, candles, 'candles'), transport: 'rest' };
  }
  return { source, volumeUnit: market.base, pollCandles: true,
    getCandles: (signal, minutes = 5) => history(signal, minutes),
    getOlderCandles: async (before, signal, minutes = 5) => (await history(signal, minutes, before)).candles,
  };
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

export function binanceCvdAdapter(market, get = request, loadArchive, { now = Date.now } = {}) {
  if (market.type !== 'spot' || market.quote !== 'USDT' || !ownerSpotId(market.id))
    throw new TypeError('Unsupported Binance CVD market');
  return minuteCvdAdapter(market, get, loadArchive, { now }, api, 'Binance spot');
}

function minuteCvdAdapter(market, get, loadArchive, { now = Date.now } = {}, endpoint, label) {
  const source = label + ' · ' + market.id;
  const url = (path, query) => endpoint + path + '?' + new URLSearchParams({ symbol: market.id, ...query });
  const minutes = new Map();
  const hours = new Map();
  const archiveDays = new Set();
  const stale = new Map([[binanceMinuteMs, new Set()], [hourMs, new Set()]]);
  const reviewAfter = new Map();
  const pending = new Map();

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
        if (row.time >= end - 7 * dayMs && !minutes.has(row.time) && !stale.get(binanceMinuteMs).has(row.time)) {
          minutes.set(row.time, row);
        }
      }
    }
  }

  async function readBuckets(cache, start, end, resolution, signal, reviewTail = true) {
    const unverified = stale.get(resolution);
    const time = now();
    let review;
    if (reviewTail && time >= (reviewAfter.get(resolution) ?? 0)) {
      // One recheck per symbol/resolution/minute, limited to the two last closed slots.
      reviewAfter.set(resolution, time + binanceMinuteMs);
      review = [...unverified].find(slot => slot >= start && slot < end) ??
        [end - resolution, end - 2 * resolution].find(slot => slot >= start && cache.has(slot));
      if (review !== undefined) {
        cache.delete(review);
        unverified.add(review);
      }
    }
    const needsFetch = slot => slot === review || !cache.has(slot) && !unverified.has(slot);
    let cursor = start;
    while (cursor < end) {
      signal?.throwIfAborted();
      if (!needsFetch(cursor)) {
        cursor += resolution;
        continue;
      }
      let until = Math.min(end, cursor + pageSize * resolution);
      for (let time = cursor + resolution; time < until; time += resolution) {
        if (!needsFetch(time)) { until = time; break; }
      }
      const rows = await get(url('klines', { interval: resolution === hourMs ? '1h' : '1m', startTime: cursor,
        endTime: until - 1, limit: (until - cursor) / resolution }), signal);
      signal?.throwIfAborted();
      if (!Array.isArray(rows) || rows.length > (until - cursor) / resolution)
        throw new TypeError('Invalid ' + label + ' minute page');
      const page = new Map();
      const conflicts = new Set();
      for (const raw of rows) {
        const row = binanceMinute(raw, { resolution });
        if (!row || row.time < cursor || row.time >= until) continue;
        const old = page.get(row.time);
        if (old && (old.buy !== row.buy || old.sell !== row.sell || old.count !== row.count)) conflicts.add(row.time);
        page.set(row.time, row);
      }
      for (const [time, row] of page) {
        if (conflicts.has(time)) continue;
        cache.set(time, row);
        unverified.delete(time);
      }
      cursor = until;
    }
  }

  async function loadMinutes(start, end, signal) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
        start % binanceMinuteMs || end % binanceMinuteMs || end <= start ||
        end - start > 7 * dayMs || end > Math.floor(now() / binanceMinuteMs) * binanceMinuteMs)
      throw new RangeError(label + ' CVD requires closed UTC minutes within seven days');
    for (const time of minutes.keys()) if (time < end - 7 * dayMs || time >= end) minutes.delete(time);
    await readArchives(start, end, signal).catch(error => {
      if (signal?.aborted) throw error;
    });
    for (const time of hours.keys()) if (time < end - 7 * dayMs || time >= end) hours.delete(time);
    for (const slots of stale.values()) for (const time of slots) if (time < end - 7 * dayMs) slots.delete(time);
    const weekly = end - start === 7 * dayMs;
    const middleStart = weekly ? Math.ceil(start / hourMs) * hourMs : end;
    const middleEnd = weekly ? Math.floor(end / hourMs) * hourMs : end;
    let error;
    try {
      await readBuckets(minutes, start, middleStart, binanceMinuteMs, signal, !weekly);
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
    const staleRevision = [...stale.get(binanceMinuteMs)].some(time => time >= start && time < end &&
      (!weekly || time < middleStart || time >= middleEnd)) ||
      weekly && [...stale.get(hourMs)].some(time => time >= middleStart && time < middleEnd);
    return { source, unit: market.quote, minutes: buckets, ...(error && { error }),
      ...(staleRevision && { revisionStatus: 'stale' }) };
  }

  return {
    async getMinutes(start, end, signal) {
      signal?.throwIfAborted();
      const key = `${start}/${end}`;
      if (!pending.has(key)) {
        let loading = 0;
        const shared = sharedSnapshot(async activeSignal => {
          loading++;
          try { return await loadMinutes(start, end, activeSignal); }
          finally { if (!--loading && pending.get(key) === shared) pending.delete(key); }
        }, 0);
        pending.set(key, shared);
      }
      return pending.get(key)(signal);
    },

    // The minute feed certifies minute windows. Use aggTrades for independent
    // reconciliation only, since a capped response cannot certify an edge.
    async getAggTrades(start, end, signal) {
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start || end - start > 3600_000)
        throw new RangeError('Invalid ' + label + ' aggTrades interval');
      const rows = await get(url('aggTrades', { startTime: start, endTime: end - 1, limit: pageSize }), signal);
      if (!Array.isArray(rows) || rows.length > pageSize) throw new TypeError('Invalid ' + label + ' aggTrades page');
      return snapshot(source, market.base, rows.map(row =>
        typeof row.m === 'boolean' && Number.isSafeInteger(row.T) && row.T >= start && row.T < end
          ? trade(row.a, row.T, row.p, row.q, row.m ? 'Sell' : 'Buy') : null), 'trades');
    },
  };
}
