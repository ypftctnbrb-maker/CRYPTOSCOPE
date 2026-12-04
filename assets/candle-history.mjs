// Exchange interval spellings shared by history, pagination and the current stream.
// Three-day bars use UTC day candles to keep their anchor consistent.
const intervals = {
  bybit: { 5: '5', 15: '15', 30: '30', 60: '60', 120: '120', 240: '240', 360: '360', 720: '720', 1440: 'D', 10080: 'W' },
  okx: { 5: '5m', 15: '15m', 30: '30m', 60: '1H', 120: '2H', 240: '4H', 360: '6Hutc', 720: '12Hutc', 1440: '1Dutc', 10080: '1Wutc' },
  bitfinex: { 5: '5m', 15: '15m', 30: '30m', 60: '1h', 360: '6h', 720: '12h', 1440: '1D', 10080: '1W' },
  hyperliquid: { 5: '5m', 15: '15m', 30: '30m', 60: '1h', 120: '2h', 240: '4h', 720: '12h', 1440: '1d' },
  mexc: { 5: '5m', 15: '15m', 30: '30m', 60: '60m', 240: '4h', 1440: '1d', 10080: '1W' },
  mexcPerp: { 5: 'Min5', 15: 'Min15', 30: 'Min30', 60: 'Min60', 240: 'Hour4', 1440: 'Day1', 10080: 'Week1' },
};
const mexcSpotSocket = { 5: 'Min5', 15: 'Min15', 30: 'Min30', 60: 'Min60', 240: 'Hour4', 1440: 'Day1', 10080: 'Week1' };

// Hyperliquid weekly candles start on Thursday (Unix epoch). Use its daily
// candles for Monday UTC weeks, matching other venues and the chart.
export const chartTimeframes = [5, 15, 30, 60, 240, 360, 1440, 10080];

export function candlePlan(venue, type, requested) {
  if (![...chartTimeframes, 120, 720, 4320].includes(requested)) return null;
  const name = venue === 'mexc' && type === 'perp' ? 'mexcPerp' : venue;
  const mapping = intervals[name];
  if (!mapping) return null;
  const minutes = mapping[requested] ? requested : requested >= 4320 ? 1440 : 60;
  return { requested, minutes, interval: mapping[minutes],
    channelInterval: name === 'mexc' ? mexcSpotSocket[minutes] : mapping[minutes] };
}

export function candleBucket(time, minutes) {
  const width = minutes * 60;
  const anchor = minutes === 10080 ? 4 * 86400 : 0;
  return Math.floor((time - anchor) / width) * width + anchor;
}

export function validCandle(row) {
  return row != null && [row.time, row.open, row.high, row.low, row.close].every(value => Number.isFinite(value) && value > 0) &&
    Number.isSafeInteger(row.time) && Number.isFinite(row.volume) && row.volume >= 0 &&
    row.high >= Math.max(row.open, row.close) && row.low <= Math.min(row.open, row.close);
}

export function normalizeHistory(rows, minutes, now = Math.floor(Date.now() / 1000)) {
  const current = candleBucket(now, minutes);
  return [...new Map(rows.filter(row => validCandle(row) && row.time <= current &&
    row.time === candleBucket(row.time, minutes)).map(row => [row.time, row])).values()]
    .sort((a, b) => a.time - b.time);
}

export function priceHistory(rows, plan, now = Math.floor(Date.now() / 1000)) {
  const { minutes, requested } = plan;
  const source = normalizeHistory(rows, minutes, now);
  if (minutes === requested) return source;
  const width = requested * 60;
  const step = minutes * 60;
  const current = candleBucket(now, requested);
  const result = [];
  let bucket, last, contiguous;
  function append() {
    if (!bucket || !contiguous) return;
    const closed = last + step === bucket.time + width && bucket.time < current;
    const live = bucket.time === current && last === candleBucket(now, minutes);
    if (closed || live) result.push({ ...bucket, partial: live });
  }
  for (const row of source) {
    const time = candleBucket(row.time, requested);
    if (bucket?.time !== time) {
      append();
      bucket = { ...row, time };
      contiguous = row.time === time;
    } else {
      contiguous &&= row.time === last + step;
      bucket.high = Math.max(bucket.high, row.high);
      bucket.low = Math.min(bucket.low, row.low);
      bucket.close = row.close;
      bucket.volume += row.volume;
    }
    last = row.time;
  }
  append();
  return result;
}

export function mergeCandleHistory(earlier, newer, minutes, now, limit = 3000) {
  return normalizeHistory([...earlier, ...newer], minutes, now).slice(-limit);
}
