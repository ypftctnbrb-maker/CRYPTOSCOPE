export function aggregateCvd(sources, type, start, end) {
  const missing = { value: null, venues: 0 };
  if (!['spot', 'perp'].includes(type) || !Number.isFinite(start) || !Number.isFinite(end) || start >= end) return missing;
  const eligible = sources.filter(({ market }) => market.type === type && market.quote === 'USD');
  if (new Set(eligible.map(({ market }) => market.base)).size > 1) return missing;
  let sum = 0, correction = 0;
  const covered = new Set();
  for (const { market, snapshot } of eligible) {
    if (covered.has(market.venue) || !Array.isArray(snapshot?.trades)) continue;
    if (![market.base, 'USD'].includes(snapshot.unit) ||
        snapshot.tradeConflictTimes?.some(time => time >= start && time < end)) continue;
    const trades = new Map();
    let conflicting = false;
    for (const { id, time, quantity, price, side } of snapshot.trades) {
      if (!id || !Number.isFinite(time) || time < start || time >= end ||
          !Number.isFinite(quantity) || quantity <= 0 || !['Buy', 'Sell'].includes(side)) continue;
      const usd = snapshot.unit === 'USD' ? quantity : quantity * price;
      if (!Number.isFinite(usd) || usd <= 0) continue;
      const signed = side === 'Buy' ? usd : -usd;
      const previous = trades.get(id);
      if (previous && (previous.time !== time || previous.quantity !== quantity ||
          previous.price !== price || previous.side !== side)) conflicting = true;
      trades.set(id, { time, quantity, price, side, signed });
    }
    if (conflicting || !trades.size) continue;
    covered.add(market.venue);
    for (const { signed } of trades.values()) {
      const next = sum + signed;
      correction += Math.abs(sum) >= Math.abs(signed) ? (sum - next) + signed : (signed - next) + sum;
      sum = next;
    }
  }
  const value = sum + correction;
  return { value: covered.size && Number.isFinite(value) ? value : null, venues: covered.size };
}
