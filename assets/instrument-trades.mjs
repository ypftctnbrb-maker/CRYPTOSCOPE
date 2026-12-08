const candleMs = 300000;
const staleMs = 15000;

const signedVolume = trade => trade.side === 'Buy' ? trade.quantity : -trade.quantity;

function addTrade(bar, trade) {
  bar.close += signedVolume(trade);
  bar.high = Math.max(bar.high, bar.close);
  bar.low = Math.min(bar.low, bar.close);
  bar.last = trade.time;
  bar.delta = bar.close - bar.open;
  bar.cumulative = bar.close;
}

function newBar(time, open, segment, first) {
  return { time, open, high: open, low: open, close: open, segment, first };
}

function compareTrades(a, b) {
  // Preserve the venue's frame order for timestamps shared by multiple executions.
  return a.time - b.time;
}

export function trackTradeSegments(adapter, render, clock = globalThis) {
  let close, watchdog, retryTimer, stopped, segment, current;
  let previousEnd = 0;
  let delay = 1000;

  function disconnect() {
    clock.clearTimeout(watchdog);
    close?.();
    close = null;
  }

  function retry() {
    if (stopped || !close) return;
    previousEnd = segment?.latest ?? previousEnd;
    disconnect();
    render({ state: 'stale', segment });
    retryTimer = clock.setTimeout(connect, delay);
    delay = Math.min(delay * 2, 30000);
  }

  function connect() {
    segment = null;
    const generation = {};
    current = generation;
    let ids = new Map();
    let openBuckets = new Map();
    let closedBars = [];
    function barsForOpenBuckets() {
      let previous = closedBars.at(-1)?.close ?? 0;
      return [...openBuckets.values()].map(({ bar }) => {
        const result = { ...bar, open: previous, high: previous + bar.high, low: previous + bar.low,
          close: previous + bar.close, cumulative: previous + bar.close };
        previous = result.close;
        return result;
      });
    }
    render({ state: 'waiting', segment });
    close = adapter.streamTrades(trades => {
      if (stopped || current !== generation || !close) return;
      const now = clock.Date.now();
      let updated = false;
      for (const trade of [...trades].sort(compareTrades)) {
        if (trade.time <= Math.max(previousEnd, now - staleMs) || trade.time > now + 1000) continue;
        const candle = Math.floor(trade.time / candleMs) * candleMs;
        if (segment && (trade.time < segment.start || candle < segment.candle - candleMs)) continue;
        // Restart when no verified adjacent candle can connect the segment.
        if (!segment || candle > segment.candle + candleMs) {
          segment = { start: trade.time, candle, delta: 0, cumulative: 0, latest: trade.time };
          ids = new Map();
          openBuckets = new Map();
          closedBars = [];
        } else if (candle > segment.candle) {
          const finalized = barsForOpenBuckets().filter(bar => bar.time < candle - candleMs);
          for (const bar of finalized) openBuckets.delete(bar.time);
          closedBars = [...closedBars, ...finalized].slice(-118);
          segment = { ...segment, candle };
          for (const [id, bucket] of ids) if (bucket < candle - candleMs) ids.delete(id);
        }
        if (ids.has(trade.id)) continue;
        ids.set(trade.id, candle);
        let bucket = openBuckets.get(candle);
        if (!bucket) {
          bucket = { bar: newBar(candle, 0, segment.start, trade.time), trades: [] };
          openBuckets.set(candle, bucket);
        }
        bucket.trades.push(trade);
        if (trade.time < bucket.bar.last) {
          bucket.trades.sort(compareTrades);
          bucket.bar = newBar(candle, 0, segment.start, bucket.trades[0].time);
          for (const entry of bucket.trades) addTrade(bucket.bar, entry);
        } else addTrade(bucket.bar, trade);
        segment.latest = Math.max(segment.latest, trade.time);
        updated = true;
      }
      if (!updated) return;
      const bars = [...closedBars, ...barsForOpenBuckets()];
      const last = bars.at(-1);
      segment = { ...segment, bars, delta: last.delta, cumulative: last.close };
      delay = 1000;
      render({ state: 'live', segment });
      clock.clearTimeout(watchdog);
      watchdog = clock.setTimeout(retry, Math.min(staleMs, segment.latest + staleMs - now));
    }, () => {
      if (current === generation) retry();
    });
    watchdog = clock.setTimeout(retry, staleMs);
  }

  connect();
  return () => {
    stopped = true;
    disconnect();
    clock.clearTimeout(retryTimer);
  };
}

// REST trade windows only prove the volume in the returned sample.
// An empty bucket has no observations, so the next observed bucket starts a new segment.
export function tradeHistory(trades) {
  const seen = new Set();
  const buckets = [];
  for (const trade of [...trades].sort(compareTrades)) {
    if (seen.has(trade.id)) continue;
    seen.add(trade.id);
    const time = Math.floor(trade.time / candleMs) * candleMs;
    const previous = buckets.at(-1);
    if (previous?.time !== time) {
      const adjacent = previous?.time === time - candleMs;
      buckets.push(newBar(time, adjacent ? previous.close : 0,
        adjacent ? previous.segment : trade.time, trade.time));
    }
    addTrade(buckets.at(-1), trade);
  }
  return buckets;
}

const tradeWindowAge = 7 * 86400000;

export function createTradeWindowHistory(source, unit, limit = 4096) {
  const trades = new Map();
  const conflicts = new Set();
  let coverage = [], pruneAt = 0;

  function append(observation, now) {
    if (observation.source !== source || observation.unit !== unit) return;
    const cutoff = now - tradeWindowAge;
    for (const row of observation.trades) {
      if (!Number.isSafeInteger(row.time) || row.time < cutoff || row.time > now + 30000) continue;
      const previous = trades.get(row.id);
      if (!previous) trades.set(row.id, row);
      else if (['time', 'price', 'quantity', 'side'].some(field => previous[field] !== row[field])) {
        conflicts.add(previous.time);
        conflicts.add(row.time);
      }
    }
    for (const time of observation.tradeConflictTimes ?? []) conflicts.add(time);

    const prune = now >= pruneAt;
    let retainedStart = cutoff;
    if (trades.size > limit) {
      const evicted = [...trades.values()].sort(compareTrades).slice(0, trades.size - limit + Math.floor(limit / 8));
      for (const row of evicted) trades.delete(row.id);
      // A partial millisecond can no longer be certified.
      retainedStart = Math.max(cutoff, evicted.at(-1).time + 1);
    }
    if (prune) {
      for (const [id, row] of trades) if (row.time < cutoff) trades.delete(id);
      for (const time of conflicts) if (time < cutoff) conflicts.delete(time);
      pruneAt = now + 30000;
    }

    const interval = observation.coverage;
    if (!interval && !prune && retainedStart === cutoff) return;
    const intervals = interval && Number.isSafeInteger(interval.start) && Number.isSafeInteger(interval.end) &&
        interval.start < interval.end && interval.end <= now
      ? [...coverage, interval].sort((a, b) => a.start - b.start) : coverage;
    const joined = [];
    for (const { start, end } of intervals) {
      if (end <= retainedStart) continue;
      const previous = joined.at(-1);
      if (previous && previous.end >= start) previous.end = Math.max(previous.end, end);
      else joined.push({ start: Math.max(start, retainedStart), end });
    }
    coverage = joined.slice(-64);
  }

  function read(start, end) {
    const within = time => time >= start && time < end;
    return { source, unit, trades: [...trades.values()].filter(row => within(row.time)),
      tradeConflictTimes: [...conflicts].filter(within),
      coverage: coverage.find(interval => interval.start <= start && interval.end >= end) };
  }

  function backfillStart(start, end) {
    const existing = coverage.find(interval => interval.start <= start && interval.end > start);
    // Requery a small overlap to recover late reports along with the new range.
    return existing ? Math.max(start, Math.min(end, existing.end) - 10000) : start;
  }

  return { append, read, backfillStart };
}

export function followTradeStream(adapter, receive, recover, clock = globalThis) {
  let close, timer, generation = 0, delay = 1000, stopped = false;

  function connect() {
    const current = ++generation;
    function disconnected() {
      if (stopped || generation !== current) return;
      generation++;
      close?.();
      close = undefined;
      timer = clock.setTimeout(() => {
        connect();
        recover();
      }, delay);
      delay = Math.min(delay * 2, 30000);
    }
    try {
      const unsubscribe = adapter.streamTrades(rows => {
        if (!stopped && generation === current) {
          delay = 1000;
          receive(rows);
        }
      }, disconnected);
      if (generation === current) close = unsubscribe;
      else unsubscribe?.();
    } catch {
      disconnected();
    }
  }

  if (adapter.streamTrades) connect();
  return () => {
    stopped = true;
    generation++;
    close?.();
    clock.clearTimeout(timer);
  };
}
