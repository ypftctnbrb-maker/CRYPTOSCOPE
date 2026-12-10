// Use the decimal form of the normalized feed values, avoiding both binary
// multiplication error and cancellation when very different trades net out.
function decimal(value) {
  const [digits, exponent = '0'] = String(value).split('e');
  const [whole, fraction = ''] = digits.split('.');
  return [BigInt(whole + fraction), Number(exponent) - fraction.length];
}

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
    buys = addDecimal(buys, decimal(buy));
    sells = addDecimal(sells, decimal(sell));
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
  for (const { id, time, quantity, price, side } of snapshot.trades) {
    if (!Number.isSafeInteger(time)) { invalid = true; continue; }
    if (time < start || time >= end) continue;
    if (!id || !Number.isFinite(quantity) || quantity <= 0 || !['Buy', 'Sell'].includes(side) ||
        snapshot.unit !== quote && !(Number.isFinite(price) && price > 0)) { invalid = true; continue; }
    const previous = trades.get(id);
    if (previous && (previous.time !== time || previous.quantity !== quantity ||
        previous.price !== price || previous.side !== side)) return null;
    trades.set(id, { time, quantity, price, side });
  }
  const coveredMs = invalid ? 0 : tradeCoverage(snapshot, start, end);
  if (!coveredMs && !trades.size) return null;
  let buys = zero, sells = zero;
  for (const { quantity, price, side } of trades.values()) {
    const [amount, amountScale] = decimal(quantity);
    const [rate, rateScale] = snapshot.unit === quote ? [1n, 0] : decimal(price);
    const turnover = [amount * rate, amountScale + rateScale];
    if (side === 'Buy') buys = addDecimal(buys, turnover);
    else sells = addDecimal(sells, turnover);
  }
  return { buys, sells, trades: trades.size, coveredMs };
}

function evaluateCvd(sources, type, start, end, quote = 'USD', progressive = false) {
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

export function windowCvd(sources, type, start, end, { candidates = sources.length, quote = 'USD', details = false, flows = false, progressive = false } = {}) {
  const { value, venues, complete, trades, buy, sell, total, sourceCoverage } = evaluateCvd(sources, type, start, end, quote, progressive);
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
