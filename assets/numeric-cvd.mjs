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

function evaluateCvd(sources, type, start, end, quote = 'USD') {
  const missing = { value: null, venues: 0, complete: 0, trades: 0 };
  if (!['spot', 'perp'].includes(type) || !Number.isFinite(start) || !Number.isFinite(end) || start >= end) return missing;
  const eligible = sources.filter(({ market }) => market.type === type && market.quote === quote);
  if (new Set(eligible.map(({ market }) => market.base)).size > 1) return missing;
  let total = [0n, 0], complete = 0, count = 0;
  const covered = new Set();
  for (const { market, snapshot } of eligible) {
    if (covered.has(market.venue) || !Array.isArray(snapshot?.trades)) continue;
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
    // Complete minute buckets use an exact decimal subtotal. For the two
    // edge minutes only the executions already filtered into the window count.
    const minuteSums = new Map();
    for (const { time, quantity, price, side } of trades.values()) {
      const [amount, amountScale] = decimal(quantity);
      const [rate, rateScale] = snapshot.unit === quote ? [1n, 0] : decimal(price);
      const signed = side === 'Buy' ? amount * rate : -amount * rate;
      const minute = Math.floor(time / 60000);
      minuteSums.set(minute, addDecimal(minuteSums.get(minute) ?? [0n, 0], [signed, amountScale + rateScale]));
    }
    for (const subtotal of minuteSums.values()) total = addDecimal(total, subtotal);
    count += trades.size;
  }
  const [sum, scale] = total;
  const value = Number(sum + 'e' + scale);
  return { value: covered.size && Number.isFinite(value) && (value !== 0 || sum === 0n) ? value : null,
    venues: covered.size, complete, trades: count };
}

export function aggregateCvd(sources, type, start, end) {
  const { value, venues } = evaluateCvd(sources, type, start, end);
  return { value, venues };
}

export function windowCvd(sources, type, start, end, { candidates = sources.length, quote = 'USD', details = false } = {}) {
  const { value, venues, complete, trades } = evaluateCvd(sources, type, start, end, quote);
  const full = complete > 0 && complete === candidates;
  const confirmed = !full && value === 0 ? null : value;
  return { value: confirmed, venues, complete, ...(details && { trades }),
    status: confirmed === null ? 'unavailable' : full ? 'complete' : 'partial' };
}
