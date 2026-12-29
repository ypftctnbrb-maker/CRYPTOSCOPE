import { decimalParts, sameTrade } from './public-market.mjs?v=74c8190b923c';

function addDecimal([left, leftScale], [right, rightScale]) {
  const scale = Math.min(leftScale, rightScale);
  return [left * 10n ** BigInt(leftScale - scale) + right * 10n ** BigInt(rightScale - scale), scale];
}

const zero = [0n, 0];
const minuteMs = 60_000;
const exactAmount = value => typeof value === 'string' && /^\d{1,30}(?:\.\d{1,20})?$/.test(value);

function minuteFlows(rows, start, end) {
  const selected = new Map();
  for (const row of rows) {
    const { time, buy, sell, count, resolution = minuteMs } = row;
    if (![minuteMs, 3_600_000].includes(resolution) || !Number.isSafeInteger(time) ||
        time % resolution || time < start || time + resolution > end) continue;
    if (!exactAmount(buy) || !exactAmount(sell) || !Number.isSafeInteger(count) || count < 0) return null;
    const previous = selected.get(time);
    if (previous && (previous.buy !== buy || previous.sell !== sell || previous.count !== count || (previous.resolution ?? minuteMs) !== resolution)) return null;
    selected.set(time, row);
  }
  if (!selected.size) return null;
  let buys = zero, sells = zero, trades = 0, coveredMs = 0, cursor = start;
  for (const { time, buy, sell, count, resolution = minuteMs } of [...selected.values()].sort((a, b) => a.time - b.time)) {
    if (time < cursor) return null;
    cursor = time + resolution;
    coveredMs += resolution;
    buys = addDecimal(buys, decimalParts(buy));
    sells = addDecimal(sells, decimalParts(sell));
    trades += count;
  }
  return { buys, sells, trades, coveredMs };
}

function exactNumber([sum, scale]) {
  const result = Number(sum + 'e' + scale);
  return Number.isFinite(result) && (result !== 0 || sum === 0n) ? result : null;
}

function tradeCoverage(snapshot, start, end) {
  const ranges = snapshot.coverageRanges ?? (snapshot.coverage ? [snapshot.coverage] : []);
  let last = start, coveredMs = 0;
  for (const range of [...ranges].sort((a, b) => a.start - b.start)) {
    if (!Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end)) continue;
    const left = Math.max(start, range.start, last);
    const right = Math.min(end, range.end);
    if (right > left) {
      coveredMs += right - left;
      last = right;
    }
  }
  return coveredMs;
}

function tradeFlows(market, snapshot, start, end, quote) {
  if (!Array.isArray(snapshot?.trades) || ![market.base, quote].includes(snapshot.unit) ||
      snapshot.tradeConflictTimes?.some(time => time >= start && time < end)) return null;
  const trades = new Map();
  let invalid = false;
  for (const row of snapshot.trades) {
    const { id, time, quantity, price, side } = row;
    if (!Number.isSafeInteger(time)) { invalid = true; continue; }
    if (time < start || time >= end) continue;
    if (!id || !Number.isFinite(quantity) || quantity <= 0 || !['Buy', 'Sell'].includes(side) ||
        snapshot.unit !== quote && !(Number.isFinite(price) && price > 0)) { invalid = true; continue; }
    const previous = trades.get(id);
    if (previous) {
      if (!sameTrade(previous.row, row)) return null;
      continue;
    }
    const amount = decimalParts(row.quantityDecimal ?? quantity);
    const rate = snapshot.unit === quote ? [1n, 0] : decimalParts(row.priceDecimal ?? price);
    if (!amount?.[0] || !rate?.[0]) { invalid = true; continue; }
    trades.set(id, { row, turnover: [amount[0] * rate[0], amount[1] + rate[1]] });
  }
  const coveredMs = invalid ? 0 : tradeCoverage(snapshot, start, end);
  if (!coveredMs && !trades.size) return null;
  let buys = zero, sells = zero;
  for (const { row, turnover } of trades.values()) {
    if (row.side === 'Buy') buys = addDecimal(buys, turnover);
    else sells = addDecimal(sells, turnover);
  }
  return { buys, sells, trades: trades.size, coveredMs };
}

// Convert already certified actual trade executions to the exact quote-unit
// minute format used by the CVD matrix. Never derive sides from OHLCV.
function decimalString([coefficient, scale]) {
  if (coefficient < 0n) return null;
  const digits = coefficient.toString();
  if (coefficient === 0n) return '0';
  if (scale >= 0) return scale + digits.length <= 30 ? digits + '0'.repeat(scale) : null;
  const places = -scale;
  if (places > 20) return null;
  const padded = digits.padStart(places + 1, '0');
  const value = padded.slice(0, -places) + '.' + padded.slice(-places).replace(/0+$/, '');
  const plain = value.replace(/\.$/, '');
  return exactAmount(plain) ? plain : null;
}

export function certifiedQuoteMinute(market, snapshot, time) {
  if (!Number.isSafeInteger(time) || time % minuteMs || time <= 0 ||
      !market?.quote || snapshot?.unit !== market.base) return null;
  const sample = tradeFlows(market, snapshot, time, time + minuteMs, market.quote);
  if (!sample || sample.coveredMs !== minuteMs) return null;
  const buy = decimalString(sample.buys), sell = decimalString(sample.sells);
  return buy !== null && sell !== null ? { time, buy, sell, count: sample.trades } : null;
}

function evaluateCvd(sources, type, start, end, quote = 'USD', progressive = false, sourceFlows = false) {
  const missing = { value: null, venues: 0, complete: 0, trades: 0, buy: null, sell: null, total: null, sourceCoverage: [] };
  if (!['spot', 'perp'].includes(type) || !Number.isFinite(start) || !Number.isFinite(end) || start >= end) return missing;
  const eligible = sources.filter(({ market }) => market.type === type && market.quote === quote);
  if (new Set(eligible.map(({ market }) => market.base)).size > 1) return missing;
  const samples = new Map();
  for (const { market, snapshot } of eligible) {
    const previous = samples.get(market.venue);
    if (previous && (!progressive || previous.coveredMs === end - start)) continue;
    const sample = Array.isArray(snapshot?.minutes) ?
      snapshot.unit === quote && !snapshot.trades?.length && minuteFlows(snapshot.minutes, start, end) :
      tradeFlows(market, snapshot, start, end, quote);
    if (sample && (!previous || sample.coveredMs > previous.coveredMs)) samples.set(market.venue, sample);
  }
  if (!samples.size) return missing;
  const sourceCoverage = [...samples].map(([venue, sample]) => ({
    venue, complete: sample.coveredMs === end - start, coveredMs: sample.coveredMs, trades: sample.trades,
    ...(sourceFlows && { buy: exactNumber(sample.buys), sell: exactNumber(sample.sells),
      value: exactNumber(addDecimal(sample.buys, [-sample.sells[0], sample.sells[1]])) }),
  }));
  const complete = sourceCoverage.filter(item => item.complete).length;
  let buys = zero, sells = zero, trades = 0;
  for (const sample of samples.values()) {
    if (progressive && complete && sample.coveredMs !== end - start) continue;
    buys = addDecimal(buys, sample.buys);
    sells = addDecimal(sells, sample.sells);
    trades += sample.trades;
  }
  return {
    value: exactNumber(addDecimal(buys, [-sells[0], sells[1]])),
    buy: exactNumber(buys), sell: exactNumber(sells), total: exactNumber(addDecimal(buys, sells)),
    venues: samples.size, complete, trades, sourceCoverage,
  };
}

export function aggregateCvd(sources, type, start, end) {
  const { value, venues } = evaluateCvd(sources, type, start, end);
  return { value, venues };
}

export function windowCvd(sources, type, start, end, { candidates = sources.length, quote = 'USD', details = false, flows = false, progressive = false, sourceFlows = false } = {}) {
  const { value, venues, complete, trades, buy, sell, total, sourceCoverage } = evaluateCvd(sources, type, start, end, quote, progressive, sourceFlows);
  const full = complete > 0 && complete === candidates;
  const verified = full || progressive && complete > 0;
  const confirmed = !verified && value === 0 ? null : value;
  const status = verified && confirmed !== null ? full ? 'complete' : 'confirmed'
    : confirmed !== null || progressive && venues ? 'partial' : 'unavailable';
  return { value: confirmed, venues, complete, ...(details && { trades }),
    status,
    ...(flows && { buy, sell, total, buyShare: total > 0 ? buy / total : null,
      sellShare: total > 0 ? sell / total : null, sourceCoverage }),
  };
}

// One common closed-UTC-minute cutoff for every owner CVD window.
// Short windows use the same day of minute buckets; the weekly window may
// contain non-overlapping hourly buckets and minute edges. Never concatenate
// those overlapping histories or combine different quote currencies/types.
export const cvdTimeframes = Object.freeze([5, 15, 30, 60, 240, 360, 1440, 10080]);
export const cvdDayMs = 1440 * minuteMs;
export const cvdWeekMs = 10080 * minuteMs;
export function windowCvdMatrix(sources, weeklySources, type, end, { quote, candidates } = {}) {
  const cutoff = Math.floor(end / minuteMs) * minuteMs;
  return cvdTimeframes.map(minutes => {
    const start = cutoff - minutes * minuteMs;
    const period = minutes < 60 ? minutes + 'm' : minutes < 1440 ? minutes / 60 + 'h' : minutes === 1440 ? '1d' : '1w';
    const observed = windowCvd(minutes === 10080 ? weeklySources : sources, type, start, cutoff,
      { quote, candidates, details: true, flows: true, progressive: true, sourceFlows: true });
    // Recent executions are observations, not proof of an entire timeframe.
    // Keep them in source diagnostics, but never publish the same incomplete
    // sample as a period total. Fully covered sources still contribute.
    const result = observed.status === 'complete' || observed.status === 'confirmed' ? observed :
      { ...observed, value: null, buy: null, sell: null, total: null, buyShare: null, sellShare: null };
    return { start, end: cutoff, minutes, period, result };
  });
}
