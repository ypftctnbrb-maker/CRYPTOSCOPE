import { transportUnavailable, validMarketTimestamp } from './public-market.mjs?v=74c8190b923c';

const identity = ({ source, market, instrument, metric, unit }) => JSON.stringify([source, market, instrument, metric, unit]);
const windowKey = spec => JSON.stringify([identity(spec), spec.window]);
const copyKey = ({ source, market, instrument, metric, unit, windowStart, windowEnd }) =>
  ({ source, market, instrument, metric, unit, windowStart, windowEnd });

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener('abort', abort, { once: true });
  });
}

function normalizeCoverage(intervals, start, end) {
  if (!Array.isArray(intervals) || intervals.some(range => !Array.isArray(range) ||
      range.length !== 2 || !range.every(Number.isSafeInteger) || range[0] >= range[1]))
    throw new TypeError('Invalid coverage intervals');
  const joined = [];
  for (const [left, right] of [...intervals].sort((a, b) => a[0] - b[0])) {
    const from = Math.max(left, start), to = Math.min(right, end);
    if (from >= to) continue;
    const previous = joined.at(-1);
    if (previous && from <= previous[1]) previous[1] = Math.max(previous[1], to);
    else joined.push([from, to]);
  }
  return joined;
}

export function createMarketSourceController({ now = Date.now, sleep = delay, random = Math.random,
  maxAge = 60_000, limit = 96, concurrency = 6, queueLimit = limit } = {}) {
  const states = new Map(), active = new Map(), circuits = new Map(), problems = new Map();
  const queue = [];
  let running = 0;

  function pump() {
    while (running < concurrency && queue.length) {
      const job = queue.shift();
      job.signal.removeEventListener('abort', job.remove);
      if (job.signal.aborted) { job.reject(job.signal.reason); continue; }
      running++;
      job.run().then(job.resolve, job.reject).finally(() => { running--; pump(); });
    }
  }

  function store(map, key, value) {
    map.delete(key);
    map.set(key, value);
    if (map.size > limit) map.delete(map.keys().next().value);
  }

  function initial(spec, status) {
    return { ...copyKey(spec), asOf: null, receivedAt: null, resolution: null, coverageIntervals: [],
      status, value: null, error: null, lastSuccessfulAt: null, retryAt: null };
  }

  function state(spec) {
    const record = states.get(windowKey(spec)) ?? initial(spec, 'idle');
    if (record.windowStart !== spec.windowStart || record.windowEnd !== spec.windowEnd) {
      const status = record.asOf === null ? record.status : 'stale';
      return { ...initial(spec, status), error: record.error, retryAt: record.retryAt,
        lastSuccessfulAt: record.lastSuccessfulAt };
    }
    if (record.asOf !== null && now() - record.asOf > (record.freshFor ?? spec.maxAge ?? maxAge))
      return { ...record, status: 'stale', value: null };
    return record;
  }

  function fetch({ spec, load, fallback, signal, unsupported }) {
    signal?.throwIfAborted();
    const id = identity(spec);
    const key = windowKey(spec);
    const request = JSON.stringify([key, spec.windowStart, spec.windowEnd]);
    const pending = active.get(request);
    if (pending && !pending.abort.signal.aborted) return wait(pending, signal);
    const previous = states.get(key);
    if (unsupported) {
      const record = { ...initial(spec, 'unsupported'), error: { code: unsupported } };
      store(states, key, record);
      return Promise.resolve(record);
    }
    const circuit = circuits.get(id);
    if (circuit?.retryAt > now()) {
      const record = { ...initial(spec, circuit.status), error: circuit.error, retryAt: circuit.retryAt,
        lastSuccessfulAt: previous?.lastSuccessfulAt ?? null };
      store(states, key, record);
      return Promise.resolve(record);
    }
    if (running >= concurrency && queue.length >= queueLimit) {
      const record = { ...initial(spec, 'unavailable'), error: { code: 'queue_full' },
        lastSuccessfulAt: previous?.lastSuccessfulAt ?? null };
      store(states, key, record);
      return Promise.resolve(record);
    }
    const abort = new AbortController();
    const holder = { abort, consumers: 0 };
    const loading = { ...initial(spec, circuit ? 'recovering' : 'loading'),
      lastSuccessfulAt: previous?.lastSuccessfulAt ?? null };
    store(states, key, loading);

    function commit(record) {
      abort.signal.throwIfAborted();
      if (states.get(key) === loading) store(states, key, record);
      return record;
    }

    async function run() {
      const { windowStart, windowEnd } = spec;
      let observed, fault;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          observed = await (attempt && fallback ? fallback : load)(abort.signal);
          fault = null;
          break;
        } catch (error) {
          abort.signal.throwIfAborted();
          fault = error;
          if (attempt || error.retryAt || [403, 429, 451].includes(error.status) ||
              !transportUnavailable(error)) break;
          await sleep(250 + Math.floor(random() * 250), abort.signal);
        }
      }
      abort.signal.throwIfAborted();
      let normalized;
      if (!fault) {
        try {
          const { asOf, resolution, unit = spec.unit, value, reportedSource, derivative, validForMs } = observed;
          const receivedAt = now();
          if (unit !== spec.unit || !validMarketTimestamp(asOf, receivedAt) ||
              spec.kind !== 'point' && asOf > windowEnd || !Number.isSafeInteger(resolution) || resolution < 1)
            throw TypeError('Invalid source observation');
          const coverageIntervals = normalizeCoverage(observed.coverageIntervals, windowStart, windowEnd);
          const point = spec.kind === 'point';
          if (point && (!Number.isFinite(value) || coverageIntervals.length)) throw TypeError('Invalid point observation');
          if (spec.kind === 'sample' && coverageIntervals.length) throw TypeError('Sample cannot attest coverage');
          const full = point || coverageIntervals.length === 1 && coverageIntervals[0][0] === windowStart &&
            coverageIntervals[0][1] === windowEnd;
          const freshFor = Number.isSafeInteger(validForMs) && validForMs > 0
            ? Math.min(validForMs, spec.maxAge ?? maxAge) : spec.maxAge ?? maxAge;
          const stale = receivedAt - asOf > freshFor;
          normalized = { ...initial(spec, stale ? 'stale' : full ? 'healthy' : 'partial'),
            asOf, receivedAt, resolution, coverageIntervals, value: stale || !full && spec.kind !== 'sample' ? null : value,
            ...(typeof reportedSource === 'string' && { reportedSource }),
            ...(derivative && { derivative, freshFor }),
            lastSuccessfulAt: stale ? previous?.lastSuccessfulAt ?? null : receivedAt };
        } catch {
          fault = { code: 'invalid_observation' };
        }
      }
      if (!fault) {
        if (states.get(key) === loading) {
          circuits.delete(id);
          problems.delete(id);
        }
        return commit(normalized);
      }
      const code = fault.status ?? fault.code ?? 'transport';
      const status = code === 429 ? 'rate_limited' : 'unavailable';
      const failures = (circuit?.failures ?? 0) + 1;
      const backoff = [403, 451].includes(code) ? 15 * 60_000 : Math.min(60_000, 5000 * 2 ** (failures - 1));
      const retryAt = Math.max(now() + backoff, fault.retryAt ?? 0);
      const error = { code };
      if (states.get(key) === loading) {
        store(circuits, id, { failures, status, error, retryAt });
        store(problems, id, { ...copyKey(spec), error, retryAt, failures,
          fallbackAvailable: Boolean(fallback) && ![403, 429, 451].includes(code) });
      }
      return commit({ ...initial(spec, status), error, retryAt, lastSuccessfulAt: loading.lastSuccessfulAt });
    }

    holder.promise = new Promise((resolve, reject) => {
      function remove() {
        const index = queue.indexOf(job);
        if (index >= 0) queue.splice(index, 1);
        reject(abort.signal.reason);
      }
      const job = { run, resolve, reject, signal: abort.signal, remove };
      abort.signal.addEventListener('abort', remove, { once: true });
      queue.push(job);
      pump();
    }).finally(() => {
      if (active.get(request) === holder) active.delete(request);
      if (abort.signal.aborted && states.get(key) === loading) states.delete(key);
    });
    active.set(request, holder);
    return wait(holder, signal);
  }

  function wait(holder, signal) {
    holder.consumers++;
    return new Promise((resolve, reject) => {
      let released = false;
      function settle(done, value) {
        if (released) return;
        released = true;
        signal?.removeEventListener('abort', abort);
        if (!--holder.consumers) holder.abort.abort();
        done(value);
      }
      function abort() { settle(reject, signal.reason); }
      signal?.addEventListener('abort', abort, { once: true });
      holder.promise.then(value => settle(resolve, value), error => settle(reject, error));
    });
  }

  return { fetch, state, issues: () => [...problems.values()] };
}
