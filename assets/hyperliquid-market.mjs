import { candlePlan } from './candle-history.mjs';
import { candle, decimalParts, finite, rest, sameTrade, sharedSnapshot, snapshot, subscribe, trade } from './public-market.mjs?v=74c8190b923c';

import { certifiedQuoteMinute } from './numeric-cvd.mjs';

const host = 'https://api.hyperliquid.xyz/info';
const ws = 'wss://api.hyperliquid.xyz/ws';
const publicJson = rest();

const minuteMs = 60_000;
const proofMinutes = 60;

// Candle v is base volume and n is trade count. Use the candle only as an
// independent completeness check, never as an aggressor-side observation.
function matchesTradeVolume(trades, volume) {
  if (typeof volume !== 'string' || !/^\d{1,30}(?:\.\d{1,20})?$/.test(volume)) return false;
  const expected = decimalParts(volume);
  const quantities = trades.map(row => decimalParts(row.quantityDecimal ?? row.quantity));
  if (!expected || quantities.some(value => !value?.[0])) return false;
  const scale = Math.min(expected[1], ...quantities.map(value => value[1]));
  const scaled = ([coefficient, exponent]) => coefficient * 10n ** BigInt(exponent - scale);
  return quantities.reduce((sum, value) => sum + scaled(value), 0n) === scaled(expected);
}

function proofBars(proof, coin) {
  if (!Array.isArray(proof?.bars) || proof.bars.length > proofMinutes ||
      !Number.isSafeInteger(proof.end) || proof.end % minuteMs ||
      proof.start !== proof.end - proofMinutes * minuteMs) return null;
  const bars = new Map(), duplicates = new Set();
  for (const bar of proof.bars) {
    const time = bar?.t;
    if (!Number.isSafeInteger(time) || time % minuteMs || time < proof.start || time >= proof.end) continue;
    if (bars.has(time)) duplicates.add(time);
    bars.set(time, bar);
  }
  for (const [time, bar] of bars) {
    if (duplicates.has(time) || bar.s !== coin || bar.i !== '1m' || bar.T !== time + minuteMs - 1 ||
        !Number.isSafeInteger(bar.n) || bar.n < 0 ||
        typeof bar.v !== 'string' || !/^\d{1,30}(?:\.\d{1,20})?$/.test(bar.v)) bars.delete(time);
  }
  return bars;
}

function certifiedMinutes(observation, proof, coin, source, unit) {
  if (observation?.source !== source || observation.unit !== unit ||
      !Array.isArray(observation.trades)) return [];
  const bars = proofBars(proof, coin);
  if (!bars) return [];
  const trades = new Map(), conflicts = new Set(), ids = new Map();
  for (const row of observation.trades) {
    if (!Number.isSafeInteger(row?.time)) return [];
    if (row.time < proof.start || row.time >= proof.end) continue;
    const time = Math.floor(row.time / minuteMs) * minuteMs;
    if (ids.has(row.id)) { conflicts.add(time); conflicts.add(ids.get(row.id)); continue; }
    if (!row.id || !['Buy','Sell'].includes(row.side) || !Number.isFinite(row.price) || row.price <= 0 ||
        !Number.isFinite(row.quantity) || row.quantity <= 0) { conflicts.add(time); continue; }
    ids.set(row.id, time);
    if (!trades.has(time)) trades.set(time, []);
    trades.get(time).push(row);
  }
  for (const time of observation.tradeConflictTimes ?? []) {
    if (!Number.isSafeInteger(time)) return [];
    conflicts.add(Math.floor(time / minuteMs) * minuteMs);
  }
  const coverage = [];
  for (const [time, bar] of bars) {
    const rows = trades.get(time) ?? [];
    if (conflicts.has(time) || bar.n !== rows.length || !matchesTradeVolume(rows, bar.v)) continue;
    coverage.push({ start: time, end: time + minuteMs, rows, bar });
  }
  return coverage.sort((a,b) => a.start-b.start);
}

// Session-only bounded ledger. A verified minute survives raw-trade eviction,
// but missing/revised candles or late unrecognized executions revoke its proof.
export function createHyperliquidCvdLedger(market, { identityLimit = 4096 } = {}) {
  const coin = market.id, source = 'Hyperliquid ' + market.type + ' · ' + coin, unit = market.base;
  if (market.venue !== 'hyperliquid' || !['spot','perp'].includes(market.type) || !market.quote ||
      !Number.isSafeInteger(identityLimit) || identityLimit < 0 || identityLimit > 4096) throw new TypeError('Invalid native CVD ledger');
  const bins = new Map(), disputed = new Set();
  const retention = 7 * 86400000;
  let latestEnd = 0, identities = 0;
  const minute = time => Math.floor(time / minuteMs) * minuteMs;
  const volumeKey = value => decimalParts(value).join('e');
  const validObservation = sample => sample?.source === source && sample.unit === unit && Array.isArray(sample.trades);
  function remove(time) {
    const prior = bins.get(time);
    if (prior) identities -= prior.rows?.size ?? 0;
    bins.delete(time);
  }
  function quarantine(time) {
    if (!bins.has(time)) return;
    remove(time);
    disputed.add(time);
  }
  function observe(sample) {
    if (!validObservation(sample)) return;
    for (const row of sample.trades) {
      if (!Number.isSafeInteger(row?.time)) continue;
      const time = minute(row.time), prior = bins.get(time);
      if (!prior) continue;
      const original = prior.rows?.get(row.id);
      if (!original || !sameTrade(original, row)) quarantine(time);
    }
    for (const time of sample.tradeConflictTimes ?? []) if (Number.isSafeInteger(time)) quarantine(minute(time));
  }
  function reconcile(sample, proof) {
    if (!validObservation(sample)) return;
    const bars = proofBars(proof, coin);
    if (!bars || proof.end < latestEnd) return;
    latestEnd = proof.end;
    const cutoff = latestEnd - retention;
    for (const time of bins.keys()) if (time < cutoff || time >= latestEnd) remove(time);
    for (const time of disputed) if (time < cutoff || time >= latestEnd) disputed.delete(time);
    for (const time of sample.tradeConflictTimes ?? []) if (Number.isSafeInteger(time)) quarantine(minute(time));
    // Revalidate all previously certified bins in the queried window, including
    // missing or duplicate candles. Retain compacted bins only for the same
    // exact count and base volume; no raw-history assumption.
    for (const [time, prior] of bins) if (time >= proof.start && time < proof.end) {
      const bar = bars.get(time);
      if (!bar || prior.n !== bar.n || prior.v !== volumeKey(bar.v)) remove(time);
    }
    for (const entry of certifiedMinutes(sample, proof, coin, source, unit)) {
      if (disputed.has(entry.start) || entry.start < cutoff) continue;
      const bucket = certifiedQuoteMinute(market, { source, unit, trades: entry.rows,
        coverageRanges: [{ start: entry.start, end: entry.end }] }, entry.start);
      if (!bucket) { remove(entry.start); continue; }
      // A raw replay that changes directional turnover under the same
      // candle count/volume is conflicting evidence, not an update to sum.
      const prior = bins.get(entry.start);
      if (prior && (prior.bucket.buy !== bucket.buy || prior.bucket.sell !== bucket.sell ||
          prior.bucket.count !== bucket.count || prior.rows && entry.rows.some(row => {
            const original = prior.rows.get(row.id);
            return !original || !sameTrade(original, row);
          }))) { quarantine(entry.start); continue; }
      remove(entry.start);
      const rows = new Map(entry.rows.map(row => [row.id, { ...row }]));
      bins.set(entry.start, { n: entry.bar.n, v: volumeKey(entry.bar.v), bucket, rows });
      identities += rows.size;
    }
    // Keep at most identityLimit actual trade fingerprints, dropping oldest
    // minute identity sets whole; quote buckets remain bounded to one week.
    if (identities > identityLimit) for (const time of [...bins.keys()].sort((a,b)=>a-b)) {
      const entry = bins.get(time);
      identities -= entry.rows?.size ?? 0;
      entry.rows = null;
      if (identities <= identityLimit) break;
    }
  }
  function read(start, end) {
    return { source, unit: market.quote, minutes: [...bins.values()].map(entry => entry.bucket)
      .filter(row => row.time >= start && row.time + minuteMs <= end).sort((a,b)=>a.time-b.time) };
  }
  return { observe, reconcile, read, stats: () => ({ minutes: bins.size, identities, disputed: disputed.size }) };
}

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
  // The documented TID is a hash of the order IDs, not globally unique.
  const marketTrade = row => row?.coin === coin && Number.isSafeInteger(row.time) &&
      Number.isSafeInteger(row.tid) && row.tid >= 0
    ? trade(row.time + ':' + coin + ':' + row.tid, row.time, row.px, row.sz, { B: 'Buy', A: 'Sell' }[row.side]) : null;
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
    async getTradeProof(end, signal) {
      if (!Number.isSafeInteger(end) || end % minuteMs || end <= proofMinutes * minuteMs ||
          end > Math.floor(Date.now() / minuteMs) * minuteMs) throw new RangeError('Invalid closed trade proof window');
      const start = end - proofMinutes * minuteMs;
      const bars = await query({ type: 'candleSnapshot',
        req: { coin, interval: '1m', startTime: start, endTime: end - 1 } }, signal);
      signal?.throwIfAborted();
      if (!Array.isArray(bars) || bars.length > proofMinutes) throw new TypeError('Invalid trade proof candle page');
      return { start, end, bars };
    },
    applyTradeProof(observation, proof) {
      return certifiedMinutes(observation, proof, coin, source, unit).map(({start,end})=>({start,end}));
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
