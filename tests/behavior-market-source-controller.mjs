import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMarketSourceController } from '../assets/market-source-controller.mjs';

const venues = ['binance', 'okx', 'bybit', 'bitfinex', 'hyperliquid', 'mexc'];
const end = Date.UTC(2026, 11, 10, 6);
const key = (source, instrument = 'BTCUSD', ms = 300_000) => ({
  source, market: 'spot', instrument, metric: 'cvd', unit: 'USD', window: ms,
  windowStart: end - ms, windowEnd: end,
});
const transportError = (status, retryAt) => Object.assign(Error('upstream'), { status, retryAt });
const exact = spec => ({ asOf: spec.windowEnd, resolution: 1, coverageIntervals: [[spec.windowStart, spec.windowEnd]], value: 0 });

test('clock tolerance applies to point receipts without admitting samples past their window', async () => {
  const receivedAt = 1796889600000;
  for (const [kind, offset, status] of [['point', 900, 'healthy'], ['point', 1000, 'healthy'],
    ['point', 1001, 'unavailable'], ['point', 1500, 'unavailable'], ['sample', 900, 'unavailable']]) {
    const controller = createMarketSourceController({ now: () => receivedAt });
    const spec = { source: 'bybit', market: 'spot', instrument: 'BTCUSDT', metric: 'price', kind,
      window: 60_000, windowStart: receivedAt - 60_000, windowEnd: receivedAt, unit: 'USDT' };
    const result = await controller.fetch({ spec, load: async () => ({
      asOf: receivedAt + offset, resolution: 1, coverageIntervals: [], value: 5,
    }) });
    assert.equal(result.status, status, kind + ' ' + offset);
    assert.equal(result.asOf, status === 'healthy' ? receivedAt + offset : null);
  }
});
const options = (spec, load = async () => exact(spec), extra = {}) => ({ spec, load, ...extra });

test('the request queue is bounded and an aborted selection frees its slot immediately', async () => {
  const controller = createMarketSourceController({ now: () => end, concurrency: 1, queueLimit: 1 });
  const active = key('bybit'), old = key('okx'), next = key('mexc');
  let release;
  const run = controller.fetch(options(active, () => new Promise(resolve => { release = resolve; })));
  const abort = new AbortController();
  let oldLoads = 0;
  const aborted = controller.fetch(options(old, async () => { oldLoads++; return exact(old); }, { signal: abort.signal }));
  const overflow = await Promise.race([controller.fetch(options(next)), Promise.resolve(null)]);
  assert.equal(overflow?.error?.code, 'queue_full');
  abort.abort();
  await assert.rejects(aborted, { name: 'AbortError' });
  assert.equal(controller.state(old).status, 'idle');
  const retry = controller.fetch(options(next));
  release(exact(active));
  assert.equal((await run).status, 'healthy');
  assert.equal((await retry).status, 'healthy');
  assert.equal(oldLoads, 0);
});

test('six independent states distinguish two healthy endpoints from four failures and recover', async () => {
  let now = end;
  const controller = createMarketSourceController({ now: () => now, sleep: async () => {}, random: () => 0 });
  const errors = [null, null, 429, 403, 451, 503];
  let fallbacks = 0;
  const records = await Promise.all(venues.map((venue, i) => {
    const spec = key(venue);
    return controller.fetch(options(spec, async () => {
      if (errors[i]) throw transportError(errors[i], errors[i] === 429 ? end + 50_000 : undefined);
      return exact(spec);
    }, { fallback: i === 3 ? async () => { fallbacks++; return exact(spec); } : undefined }));
  }));
  assert.deepEqual(records.map(x => x.status), ['healthy', 'healthy', 'rate_limited', 'unavailable', 'unavailable', 'unavailable']);
  assert.equal(fallbacks, 0);
  assert.equal(records[0].value, 0);
  assert.equal(records[2].retryAt, end + 50_000);
  assert.equal(controller.issues().length, 4);
  assert.equal((await controller.fetch(options(key('bybit')))).status, 'rate_limited');
  assert.equal((await controller.fetch(options(key('bybit', 'BTCUSD', 900_000)))).status, 'rate_limited');
  now += 60_001;
  assert.equal(controller.state(key('binance')).status, 'stale');
  // Use fresh exact bounds on recovery, preserving the previous-success timestamp.
  const recovered = { ...key('bybit'), windowStart: now - 300_000, windowEnd: now };
  assert.equal((await controller.fetch(options(recovered))).status, 'healthy');
  assert.equal(controller.issues().find(x => x.source === 'bybit'), undefined);
});

test('same request is shared, consumers detach independently, and late responses cannot leak', async () => {
  const controller = createMarketSourceController({ now: () => end });
  const old = new AbortController();
  const next = new AbortController();
  const spec = key('bitfinex');
  let done, calls = 0;
  const pending = new Promise(resolve => { done = resolve; });
  const load = () => { calls++; return pending; };
  const first = controller.fetch(options(spec, load, { signal: old.signal }));
  const second = controller.fetch(options(spec, load, { signal: next.signal }));
  old.abort();
  const newAsset = controller.fetch(options(key('bitfinex', 'ETHUSD')));
  done(exact(spec));
  await assert.rejects(first, { name: 'AbortError' });
  assert.equal((await second).instrument, 'BTCUSD');
  assert.equal((await newAsset).instrument, 'ETHUSD');
  assert.equal(calls, 1);
});

test('a hole, staleness and unit disagreement cannot validate a total', async () => {
  const controller = createMarketSourceController({ now: () => end });
  const spec = key('binance');
  const hole = await controller.fetch(options(spec, async () => ({ ...exact(spec), coverageIntervals: [
    [spec.windowStart, spec.windowStart + 10], [spec.windowStart + 11, spec.windowEnd],
  ] })));
  assert.equal(hole.status, 'partial');
  assert.equal((await controller.fetch(options(key('okx'), async () => ({ ...exact(spec), unit: 'USDT' })))).status, 'unavailable');
  assert.equal((await controller.fetch(options(key('bybit'), async () => ({ ...exact(spec), asOf: end - 75_000 })))).status, 'stale');
  assert.equal((await controller.fetch(options(key('mexc'), undefined, { unsupported: 'contract_missing' }))).status, 'unsupported');
});

test('all six can recover independently, with retry using only the supplied same-source endpoint', async () => {
  const waitTimes = [];
  const controller = createMarketSourceController({ now: () => end, random: () => 0.4,
    sleep: async ms => waitTimes.push(ms) });
  const result = await Promise.all(venues.map(venue => {
    const spec = key(venue);
    return controller.fetch(options(spec, async () => { throw transportError(503); },
      { fallback: async () => exact(spec) }));
  }));
  assert.deepEqual(result.map(record => [record.source, record.status]), venues.map(venue => [venue, 'healthy']));
  assert.ok(waitTimes.every(ms => ms === 350));
  assert.equal(controller.issues().length, 0);
});

test('partial context samples expire, preserve fresh zero and reload for the next window', async () => {
  let now = end;
  const controller = createMarketSourceController({ now: () => now, maxAge: 1000 });
  const spec = { ...key('bybit'), market: 'perp', metric: 'liquidation', kind: 'sample', unit: 'BTC' };
  const sample = value => async () => ({ asOf: now, resolution: 1, coverageIntervals: [], value });
  await controller.fetch(options(spec, sample(0)));
  now += 1000;
  assert.equal(controller.state(spec).status, 'partial');
  assert.equal(controller.state(spec).value, 0);
  now++;
  assert.equal(controller.state(spec).status, 'stale');
  assert.equal(controller.state(spec).value, null);

  const next = { ...spec, windowStart: now - spec.window, windowEnd: now };
  const cached = controller.state(next);
  assert.equal(cached.status, 'stale');
  assert.equal(cached.windowStart, next.windowStart);
  assert.equal(cached.windowEnd, next.windowEnd);
  assert.equal(cached.asOf, null);
  assert.equal(cached.lastSuccessfulAt, end);
  const current = await controller.fetch(options(next, sample({ count: 1 })));
  assert.equal(current.status, 'partial');
  assert.deepEqual(controller.state(next).value, { count: 1 });
});

test('CVD coverage from another window is dropped even when the prior observation is fresh', async () => {
  const controller = createMarketSourceController({ now: () => end });
  const full = key('binance');
  const partial = key('bitfinex');
  await controller.fetch(options(full));
  await controller.fetch(options(partial, async () => ({ ...exact(partial),
    coverageIntervals: [[partial.windowStart + 1, partial.windowEnd]],
  })));
  assert.equal(controller.state(full).value, 0);
  assert.equal(controller.state(partial).status, 'partial');
  assert.equal(controller.state(partial).value, null);
  for (const spec of [full, partial]) {
    const shifted = { ...spec, windowEnd: spec.windowEnd - 1, windowStart: spec.windowStart - 1 };
    const record = controller.state(shifted);
    assert.equal(record.status, 'stale');
    assert.equal(record.windowEnd, shifted.windowEnd);
    assert.deepEqual(record.coverageIntervals, []);
    assert.equal(record.value, null);
    assert.equal(controller.state(spec).windowEnd, end);
  }
});
