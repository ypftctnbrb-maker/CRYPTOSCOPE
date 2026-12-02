export function aggregateCvd(sources, type, start, end) {
  let value = 0;
  const covered = new Set();
  for (const { market, snapshot } of sources) {
    if (market.type !== type || market.quote !== 'USD' || covered.has(market.venue)) continue;
    if (![market.base, 'USD'].includes(snapshot.unit)) continue;
    const trades = new Map();
    let conflicting = false;
    for (const { id, time, quantity, price, side } of snapshot.trades) {
      if (!id || !Number.isFinite(time) || time < start || time >= end ||
          !Number.isFinite(quantity) || quantity <= 0 || !['Buy', 'Sell'].includes(side)) continue;
      const usd = snapshot.unit === 'USD' ? quantity : quantity * price;
      if (!Number.isFinite(usd) || usd <= 0) continue;
      const signed = side === 'Buy' ? usd : -usd;
      if (trades.has(id) && (trades.get(id).time !== time || trades.get(id).signed !== signed)) conflicting = true;
      trades.set(id, { time, signed });
    }
    if (conflicting || !trades.size) continue;
    covered.add(market.venue);
    for (const trade of trades.values()) value += trade.signed;
  }
  return { value: covered.size && Number.isFinite(value) ? value : null, venues: covered.size };
}
