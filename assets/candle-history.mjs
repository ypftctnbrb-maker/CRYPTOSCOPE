// A sentinel for the calendar interval. Its length is determined in UTC.
export const monthFrame = 43200;
const daySeconds = 86400;
export const candleLiveTimeoutMs = 120000;
export const rawCandleLimit = 3000;
const candleClockToleranceMs = 30000;

export function freshCandleEvent(eventTime, now = Date.now()) {
  return Number.isFinite(eventTime) && eventTime > 0 &&
    eventTime >= now - candleLiveTimeoutMs && eventTime <= now + candleClockToleranceMs;
}

// Exchange interval spellings shared by history, pagination and the current stream.
// Three-day bars use UTC day candles to keep their anchor consistent.
const nativeKlines = { 5: '5m', 15: '15m', 30: '30m', 60: '1h', 120: '2h', 240: '4h', 360: '6h', 720: '12h', 1440: '1d', 10080: '1w', [monthFrame]: '1M' };
const intervals = {
  binance: nativeKlines,
  aster: nativeKlines,
  bybit: { 5: '5', 15: '15', 30: '30', 60: '60', 120: '120', 240: '240', 360: '360', 720: '720', 1440: 'D', 10080: 'W', [monthFrame]: 'M' },
  okx: { 5: '5m', 15: '15m', 30: '30m', 60: '1H', 120: '2H', 240: '4H', 360: '6Hutc', 720: '12Hutc', 1440: '1Dutc', 10080: '1Wutc', [monthFrame]: '1Mutc' },
  bitfinex: { 5: '5m', 15: '15m', 30: '30m', 60: '1h', 360: '6h', 720: '12h', 1440: '1D', 10080: '1W', [monthFrame]: '1M' },
  hyperliquid: { 5: '5m', 15: '15m', 30: '30m', 60: '1h', 120: '2h', 240: '4h', 720: '12h', 1440: '1d' },
  mexc: { 5: '5m', 15: '15m', 30: '30m', 60: '60m', 240: '4h', 1440: '1d', 10080: '1W', [monthFrame]: '1M' },
  mexcPerp: { 5: 'Min5', 15: 'Min15', 30: 'Min30', 60: 'Min60', 240: 'Hour4', 1440: 'Day1', 10080: 'Week1' },
};
const mexcSpotSocket = { 5: 'Min5', 15: 'Min15', 30: 'Min30', 60: 'Min60', 240: 'Hour4', 1440: 'Day1', 10080: 'Week1', [monthFrame]: 'Month1' };

// Hyperliquid weekly and monthly candles use fixed durations anchored at the
// Unix epoch. Use its daily candles for aligned weeks and calendar months.
export const chartTimeframes = [5, 15, 30, 60, 240, 360, 1440, 10080, monthFrame];

export function candlePlan(venue, type, requested) {
  if (![...chartTimeframes, 120, 720, 4320].includes(requested)) return null;
  if (venue === 'demo') return { requested, minutes: requested, interval: String(requested) };
  if (venue === 'bitfinex' && type === 'spot' && requested === 240) {
    return { requested, minutes: requested, interval: '4h', channelInterval: '4h' };
  }
  const name = venue === 'mexc' && type === 'perp' ? 'mexcPerp' : venue;
  const mapping = intervals[name];
  if (!mapping) return null;
  const minutes = mapping[requested] ? requested : requested >= 4320 ? 1440 : 60;
  return { requested, minutes, interval: mapping[minutes],
    channelInterval: name === 'mexc' ? mexcSpotSocket[minutes] : mapping[minutes] };
}

export function candleBucket(time, minutes) {
  if (minutes === monthFrame) {
    const date = new Date(time * 1000);
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / 1000;
  }
  const width = minutes * 60;
  const anchor = minutes === 10080 ? 4 * daySeconds : 0;
  return Math.floor((time - anchor) / width) * width + anchor;
}

export function shiftCandle(time, minutes, count = 1) {
  if (minutes !== monthFrame) return time + count * minutes * 60;
  const date = new Date(time * 1000);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + count, 1) / 1000;
}

export function candleDistance(start, end, minutes) {
  if (minutes !== monthFrame) return (end - start) / (minutes * 60);
  const first = new Date(start * 1000);
  const last = new Date(end * 1000);
  return (last.getUTCFullYear() - first.getUTCFullYear()) * 12 + last.getUTCMonth() - first.getUTCMonth();
}

export function validCandle(row) {
  return row != null && [row.time, row.open, row.high, row.low, row.close].every(value => Number.isFinite(value) && value > 0) &&
    Number.isSafeInteger(row.time) && Number.isFinite(row.volume) && row.volume >= 0 &&
    row.high >= Math.max(row.open, row.close) && row.low <= Math.min(row.open, row.close);
}

export function candleChangePercent(row) {
  if (!validCandle(row)) return null;
  const value = (row.close - row.open) / row.open * 100;
  return Number.isFinite(value) ? value : null;
}

const candleValues = ['open', 'high', 'low', 'close', 'volume'];
const sameCandle = (left, right) => candleValues.every(key => left[key] === right[key]);
const finality = (row, current) => row.closed === true ? 2 : row.closed !== false && row.time < current ? 1 : 0;

export function acceptCandleUpdate(existing, row, eventTime, previousEvent, current = row.time) {
  if (previousEvent != null && eventTime < previousEvent) return false;
  if (!existing) return true;
  if (existing.closed === true || previousEvent == null && finality(existing, current)) {
    return row.closed === true && sameCandle(existing, row) && eventTime !== previousEvent;
  }
  // Reject conflicting frames with the same revision, except when the venue explicitly closes the bar.
  return eventTime !== previousEvent || row.closed === true;
}

export function candleHistoryCapacity({ minutes, requested }) {
  if (minutes === requested) return rawCandleLimit;
  const shortest = requested === monthFrame ? 28 * 1440 : requested;
  // A final, in-progress aggregate can occupy fewer native bars.
  return Math.floor(rawCandleLimit / (shortest / minutes)) + 1;
}

export function normalizeHistory(rows, minutes, now = Math.floor(Date.now() / 1000), onConflict) {
  const current = candleBucket(now, minutes);
  const byTime = new Map();
  for (const row of rows) {
    if (!validCandle(row) || row.time > current || row.time !== candleBucket(row.time, minutes)) continue;
    const previous = byTime.get(row.time);
    const priority = finality(row, current);
    if (!previous || priority > previous.priority || priority === 0 && previous.priority === 0) {
      byTime.set(row.time, { row, priority, conflict: false });
    } else if (priority === previous.priority && !sameCandle(previous.row, row)) {
      // No revision order is available within a snapshot. Mark a gap rather than choose a value.
      previous.conflict = true;
    }
  }
  const verified = [];
  for (const { row, conflict } of byTime.values()) {
    if (conflict) onConflict?.(row.time);
    else verified.push(row);
  }
  return verified.sort((a, b) => a.time - b.time);
}

export function priceHistory(rows, plan, now = Math.floor(Date.now() / 1000)) {
  const { minutes, requested } = plan;
  const source = normalizeHistory(rows, minutes, now);
  const current = candleBucket(now, requested);
  if (minutes === requested) {
    return source.map(row => ({ ...row, partial: row.closed !== true && (row.closed === false || row.time === current) }));
  }
  const step = minutes * 60;
  const result = [];
  let bucket, last, contiguous;
  function append() {
    if (!validCandle(bucket) || !contiguous) return;
    const closed = last + step === shiftCandle(bucket.time, requested) && bucket.time < current;
    const live = bucket.time === current && last === candleBucket(now, minutes);
    if (closed || live) result.push({ ...bucket, partial: live || bucket.partial });
  }
  for (const row of source) {
    const time = candleBucket(row.time, requested);
    if (bucket?.time !== time) {
      append();
      const { closed, ...candle } = row;
      bucket = { ...candle, time, partial: closed === false };
      contiguous = row.time === time;
    } else {
      contiguous &&= row.time === last + step;
      bucket.high = Math.max(bucket.high, row.high);
      bucket.low = Math.min(bucket.low, row.low);
      bucket.close = row.close;
      bucket.volume += row.volume;
      bucket.partial ||= row.closed === false;
    }
    last = row.time;
  }
  append();
  return result;
}

export function mergeCandleHistory(earlier, newer, minutes, now = Math.floor(Date.now() / 1000),
  limit = rawCandleLimit, authoritative = true) {
  const current = candleBucket(now, minutes);
  const merged = new Map(normalizeHistory(earlier, minutes, now).map(row => [row.time, row]));
  for (const row of normalizeHistory(newer, minutes, now)) {
    const previous = merged.get(row.time);
    if (!previous) {
      merged.set(row.time, row);
      continue;
    }
    const priorRank = finality(previous, current);
    const nextRank = finality(row, current);
    // Only an ordered REST refresh may revise established final history.
    if ((!priorRank || authoritative) && nextRank >= priorRank) merged.set(row.time, row);
  }
  return [...merged.values()].sort((a, b) => a.time - b.time).slice(-limit);
}
