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
    const { time, buy, sell, count } = row;
    if (!Number.isSafeInteger(time) || time % minuteMs || time < start || time + minuteMs > end) continue;
    if (!exactAmount(buy) || !exactAmount(sell) || !Number.isSafeInteger(count) || count < 0) return null;
    const previous = selected.get(time);
    if (previous && (previous.buy !== buy || previous.sell !== sell || previous.count !== count)) return null;
    selected.set(time, row);
  }
  if (!selected.size) return null;
  let buys = zero, sells = zero, trades = 0;
  for (const { buy, sell, count } of selected.values()) {
    buys = addDecimal(buys, decimal(buy));
    sells = addDecimal(sells, decimal(sell));
    trades += count;
  }
  return { buys, sells, trades, full: selected.size * minuteMs === end - start };
}

function exactNumber([sum, scale]) {
  const result = Number(sum + 'e' + scale);
  return Number.isFinite(result) && (result !== 0 || sum === 0n) ? result : null;
}

function evaluateCvd(sources, type, start, end, quote = 'USD') {
  const missing = { value: null, venues: 0, complete: 0, trades: 0, buy: null, sell: null, total: null, sourceCoverage: [] };
  if (!['spot', 'perp'].includes(type) || !Number.isFinite(start) || !Number.isFinite(end) || start >= end) return missing;
  const eligible = sources.filter(({ market }) => market.type === type && market.quote === quote);
  if (new Set(eligible.map(({ market }) => market.base)).size > 1) return missing;
  let buys = zero, sells = zero, complete = 0, count = 0;
  const sourceCoverage = [];
  const covered = new Set();
  for (const { market, snapshot } of eligible) {
    if (covered.has(market.venue)) continue;
    if (Array.isArray(snapshot?.minutes)) {
      const sample = snapshot.unit === quote && !snapshot.trades?.length && minuteFlows(snapshot.minutes, start, end);
      if (!sample) continue;
      covered.add(market.venue);
      buys = addDecimal(buys, sample.buys);
      sells = addDecimal(sells, sample.sells);
      count += sample.trades;
      if (sample.full) complete++;
      sourceCoverage.push({ venue: market.venue, complete: sample.full, trades: sample.trades });
      continue;
    }
    if (!Array.isArray(snapshot?.trades)) continue;
    if (![market.base, quote].includes(snapshot.unit) ||
        snapshot.tradeConflictTimes?.some(time => time >= start && time < end)) continue;
    const trades = new Map();
    let conflicting = false, invalid = false;
    for (const { id, time, quantity, price, side } of snapshot.trades) {
      if (!Number.isSafeInteger(time)) { invalid = true; continue; }
      if (time < start || time >= end) continue;
      if (!id || !Number.isFinite(quantity) || quantity <= 0 || !['Buy', 'Sell'].includes(side) ||
          snapshot.unit !== quote && !(Number.isFinite(price) && price > 0)) { invalid = true; continue; }
      const previous = trades.get(id);
      if (previous && (previous.time !== time || previous.quantity !== quantity ||
          previous.price !== price || previous.side !== side)) conflicting = true;
      trades.set(id, { time, quantity, price, side });
    }
    const full = !invalid && snapshot.coverage?.start <= start && snapshot.coverage?.end >= end;
    if (conflicting || !full && !trades.size) continue;
    covered.add(market.venue);
    if (full) complete++;
    for (const { quantity, price, side } of trades.values()) {
      const [amount, amountScale] = decimal(quantity);
      const [rate, rateScale] = snapshot.unit === quote ? [1n, 0] : decimal(price);
      const turnover = [amount * rate, amountScale + rateScale];
      if (side === 'Buy') buys = addDecimal(buys, turnover);
      else sells = addDecimal(sells, turnover);
    }
    count += trades.size;
    sourceCoverage.push({ venue: market.venue, complete: full, trades: trades.size });
  }
  if (!covered.size) return missing;
  return {
    value: exactNumber(addDecimal(buys, [-sells[0], sells[1]])),
    buy: exactNumber(buys), sell: exactNumber(sells), total: exactNumber(addDecimal(buys, sells)),
    venues: covered.size, complete, trades: count, sourceCoverage,
  };
}

export function aggregateCvd(sources, type, start, end) {
  const { value, venues } = evaluateCvd(sources, type, start, end);
  return { value, venues };
}

export function windowCvd(sources, type, start, end, { candidates = sources.length, quote = 'USD', details = false, flows = false } = {}) {
  const { value, venues, complete, trades, buy, sell, total, sourceCoverage } = evaluateCvd(sources, type, start, end, quote);
  const full = complete > 0 && complete === candidates;
  const confirmed = !full && value === 0 ? null : value;
  return { value: confirmed, venues, complete, ...(details && { trades }),
    status: confirmed === null ? 'unavailable' : full ? 'complete' : 'partial',
    ...(flows && { buy, sell, total, buyShare: total > 0 ? buy / total : null,
      sellShare: total > 0 ? sell / total : null, sourceCoverage }),
  };
}
