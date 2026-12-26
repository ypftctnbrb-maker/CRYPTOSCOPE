import { sameTrade } from './public-market.mjs?v=74c8190b923c';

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

// Keep a minute of slack for the request that closes an exact seven-day window.
const tradeWindowAge = 7 * 86400000 + 60000;
const validCheckpointTrade = row => row && row.id && Number.isSafeInteger(row.time) &&
  Number.isFinite(row.quantity) && row.quantity > 0 && Number.isFinite(row.price) && row.price > 0 &&
  ['Buy', 'Sell'].includes(row.side);

export function createTradeWindowHistory(source, unit, limit = 4096) {
  const trades = new Map();
  const conflicts = new Set();
  const evictedTrades = new Map();
  let coverage = [], pruneAt = 0, evictedThrough = null, unknownThrough = null;

  function append(observation, now, restoring = false) {
    if (observation.source !== source || observation.unit !== unit) return;
    const cutoff = now - tradeWindowAge;
    for (const row of observation.trades) {
      if (!Number.isSafeInteger(row.time) || row.time < cutoff || row.time > now + 30000) continue;
      const evicted = evictedTrades.get(row.id);
      if (evicted && evicted.time >= cutoff && !sameTrade(evicted, row)) {
        conflicts.add(evicted.time);
        conflicts.add(row.time);
        continue;
      }
      const previous = trades.get(row.id);
      if (!previous) trades.set(row.id, row);
      else if (!sameTrade(previous, row)) {
        conflicts.add(previous.time);
        conflicts.add(row.time);
      }
    }
    for (const time of observation.tradeConflictTimes ?? []) {
      if (Number.isSafeInteger(time) && time >= cutoff && time <= now + 30000) conflicts.add(time);
    }
    if (conflicts.size > 2 * limit) {
      // Discard observations together with their proof if conflicts exceed the budget.
      let discardedThrough = Math.max(now, evictedThrough ?? now);
      for (const row of trades.values()) discardedThrough = Math.max(discardedThrough, row.time);
      for (const time of conflicts) discardedThrough = Math.max(discardedThrough, time);
      trades.clear();
      conflicts.clear();
      evictedTrades.clear();
      coverage = [];
      evictedThrough = unknownThrough = discardedThrough;
      return;
    }

    const prune = now >= pruneAt;
    let retainedStart = cutoff;
    if (trades.size > limit) {
      const evicted = [...trades.values()].sort(compareTrades).slice(0, trades.size - limit + Math.floor(limit / 8));
      for (const row of evicted) {
        trades.delete(row.id);
        evictedTrades.delete(row.id);
        evictedTrades.set(row.id, row);
      }
      while (evictedTrades.size > limit) {
        const [id, { time }] = evictedTrades.entries().next().value;
        unknownThrough = Math.max(unknownThrough ?? time, time);
        evictedTrades.delete(id);
      }
      // A partial millisecond can no longer be certified.
      retainedStart = Math.max(cutoff, evicted.at(-1).time + 1);
      evictedThrough = Math.max(evictedThrough ?? cutoff, retainedStart - 1);
    }
    if (prune) {
      for (const [id, row] of trades) if (row.time < cutoff) trades.delete(id);
      for (const time of conflicts) if (time < cutoff) conflicts.delete(time);
      for (const [id, row] of evictedTrades) if (row.time < cutoff) evictedTrades.delete(id);
      if (evictedThrough !== null && evictedThrough < cutoff) evictedThrough = null;
      if (unknownThrough !== null && unknownThrough < cutoff) unknownThrough = null;
      pruneAt = now + 30000;
    }
    // A snapshot cannot prove it returned trades whose identities were lost.
    if (unknownThrough !== null) retainedStart = Math.max(retainedStart, unknownThrough + 1);

    const reported = observation.coverageRanges ?? (observation.coverage ? [observation.coverage] : []);
    if (!reported.length && !prune && retainedStart === cutoff) return;
    const incoming = observation.authoritativeCoverage === true && !restoring && evictedThrough !== null
      ? new Map(observation.trades.map(row => [row.id, row])) : null;
    const intervals = [...coverage];
    for (const interval of reported) {
      if (!interval || !Number.isSafeInteger(interval.start) || !Number.isSafeInteger(interval.end) ||
          interval.start >= interval.end || interval.end > now) continue;
      let start = Math.max(interval.start, retainedStart);
      // Only a bounded, verified response can repair an evicted range. Any
      // known old executions in that range must be present in the response.
      if (!restoring && evictedThrough !== null && start <= evictedThrough) {
        if (!incoming || [...evictedTrades].some(([id, row]) => {
          const replayed = incoming.get(id);
          return row.time >= start && row.time < interval.end && (!replayed || !sameTrade(row, replayed));
        })) {
          start = evictedThrough + 1;
        }
      }
      if (start < interval.end) intervals.push({ start, end: interval.end });
    }
    intervals.sort((a, b) => a.start - b.start);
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
      coverage: coverage.find(interval => interval.start <= start && interval.end >= end),
      coverageRanges: coverage.filter(interval => interval.start < end && interval.end > start) };
  }

  function backfillStart(start, end) {
    const existing = coverage.find(interval => interval.start <= start && interval.end > start);
    // Requery a small overlap to recover late reports along with the new range.
    return existing ? Math.max(start, Math.min(end, existing.end) - 10000) : start;
  }

  function checkpoint() {
    return { source, unit, trades: [...trades.values()], tradeConflictTimes: [...conflicts], coverageRanges: coverage,
      evictedThrough, unknownThrough, evictedTrades: [...evictedTrades] };
  }

  function restore(saved, now) {
    if (!saved || saved.source !== source || saved.unit !== unit || !Array.isArray(saved.trades) || saved.trades.length > limit ||
        !Array.isArray(saved.tradeConflictTimes) || saved.tradeConflictTimes.length > 2 * limit ||
        !Array.isArray(saved.coverageRanges) || saved.coverageRanges.length > 64 ||
        saved.trades.some(row => !validCheckpointTrade(row))) return;
    const savedBoundary = Number.isSafeInteger(saved.evictedThrough) && saved.evictedThrough <= now + 30000;
    const supportedProof = Array.isArray(saved.evictedTrades) && saved.evictedTrades.length <= limit &&
      (saved.evictedThrough === null ? saved.evictedTrades.length === 0 :
        savedBoundary) &&
      (saved.unknownThrough === null || savedBoundary && Number.isSafeInteger(saved.unknownThrough) &&
        saved.unknownThrough <= saved.evictedThrough) &&
      saved.evictedTrades.every(row => Array.isArray(row) && row.length === 2 &&
        typeof row[0] === 'string' && validCheckpointTrade(row[1]) && row[0] === row[1].id && row[1].time <= saved.evictedThrough);
    // Older checkpoints can lack full eviction evidence. Retain their
    // trades as a sample and rebuild coverage from the source.
    if (!supportedProof || trades.size || coverage.length || evictedThrough !== null) {
      if (!supportedProof && savedBoundary) {
        unknownThrough = Math.max(unknownThrough ?? saved.evictedThrough, saved.evictedThrough);
        evictedThrough = Math.max(evictedThrough ?? unknownThrough, unknownThrough);
      }
      append({ ...saved, coverageRanges: [], authoritativeCoverage: false }, now);
      return;
    }
    evictedThrough = saved.evictedThrough;
    unknownThrough = saved.unknownThrough;
    for (const [id, row] of saved.evictedTrades) evictedTrades.set(id, row);
    append(saved, now, true);
  }

  return { append, read, backfillStart, checkpoint, restore };
}

export function followTradeStream(adapter, receive, recover, clock = globalThis, onStale) {
  let close, timer, watchdog, generation = 0, delay = 1000, stopped = false;

  function connect() {
    const current = ++generation;
    let lastTrade = -Infinity;
    function disconnected() {
      if (stopped || generation !== current) return;
      generation++;
      clock.clearTimeout(watchdog);
      close?.();
      close = undefined;
      onStale?.();
      timer = clock.setTimeout(() => {
        connect();
        recover();
      }, delay);
      delay = Math.min(delay * 2, 30000);
    }
    watchdog = clock.setTimeout(disconnected, staleMs);
    try {
      const unsubscribe = adapter.streamTrades(rows => {
        if (stopped || generation !== current || !rows.length) return;
        const now = clock.Date.now();
        let latest = lastTrade;
        for (const row of rows) {
          if (Number.isSafeInteger(row.time) && row.time > now - staleMs && row.time <= now + 1000)
            latest = Math.max(latest, row.time);
        }
        if (latest > lastTrade) {
          lastTrade = latest;
          delay = 1000;
          clock.clearTimeout(watchdog);
          watchdog = clock.setTimeout(disconnected, Math.min(staleMs, latest + staleMs - now));
        }
        receive(rows, latest > -Infinity && latest > now - staleMs);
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
    close = undefined;
    clock.clearTimeout(watchdog);
    clock.clearTimeout(timer);
  };
}

export function openTradeCheckpoints(indexedDB) {
  let connection;
  function database() {
    return connection ??= new Promise((resolve, reject) => {
      const request = indexedDB.open('cryptoscope-cvd-v1', 1);
      request.onupgradeneeded = () => {
        const entries = request.result.createObjectStore('windows', { keyPath: 'key' });
        entries.createIndex('updated', 'updated');
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(Error('Checkpoint storage unavailable'));
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => db.close();
        resolve(db);
      };
    });
  }

  async function read(key, now) {
    const db = await database();
    return new Promise((resolve, reject) => {
      const request = db.transaction('windows').objectStore('windows').get(key);
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const row = request.result;
        resolve(row && { token: row.token,
          history: row.updated <= now && now - row.updated <= tradeWindowAge ? row.history : null });
      };
    });
  }

  async function write(key, expected, history, now) {
    const db = await database();
    return new Promise((resolve, reject) => {
      let token = null;
      const tx = db.transaction('windows', 'readwrite');
      const entries = tx.objectStore('windows');
      const reading = entries.get(key);
      reading.onsuccess = () => {
        if ((reading.result?.token ?? null) !== expected) return;
        token = crypto.randomUUID();
        entries.put({ key, token, history, updated: now });
        const count = entries.count();
        count.onsuccess = () => {
          let excess = count.result - 12;
          const listing = entries.index('updated').openCursor();
          listing.onsuccess = () => {
            const cursor = listing.result;
            if (!cursor || (excess <= 0 && cursor.key >= now - tradeWindowAge)) return;
            if (cursor.primaryKey !== key) {
              cursor.delete();
              excess--;
            }
            cursor.continue();
          };
        };
      };
      tx.oncomplete = () => resolve(token);
      tx.onabort = () => reject(tx.error);
    });
  }
  return { read, write };
}

/** Maintain an origin-local checkpoint for explicitly authorized test data. */
export function keepTradeCheckpoint(store, key, history, clock = globalThis) {
  if (!store) return { ready: Promise.resolve(), save() {}, async flush() {} };
  let token = null, writable = true, timer, writing, dirty = false;
  const ready = store.read(key, clock.Date.now()).then(row => {
    token = row?.token ?? null;
    history.restore(row?.history, clock.Date.now());
  }).catch(() => { writable = false; });

  async function write() {
    clock.clearTimeout(timer);
    timer = undefined;
    dirty = false;
    try {
      token = await store.write(key, token, history.checkpoint(), clock.Date.now());
      writable = token !== null;
    } catch {
      writable = false;
    }
  }

  async function flush() {
    clock.clearTimeout(timer);
    timer = undefined;
    await ready;
    if (writing) await writing;
    if (!writable || !dirty) return;
    writing = write().finally(() => {
      writing = undefined;
      if (dirty) save();
    });
    await writing;
  }

  function save() {
    dirty = true;
    if (writable && timer === undefined && !writing) timer = clock.setTimeout(flush, 5000);
  }

  return { ready, save, flush };
}
