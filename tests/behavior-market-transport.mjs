import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rest, sharedSnapshot, subscribe, transportUnavailable } from '../assets/public-market.mjs';
import { createAssetValues, takeLiveQuote } from '../assets/asset-live-values.mjs';
import { bybitAdapter } from '../assets/bybit-market.mjs';
import { okxAdapter } from '../assets/okx-market.mjs';

test('100 reconnect cycles leave no subscriptions, event handlers or heartbeats', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const sockets = [];
  const NativeWebSocket = globalThis.WebSocket;
  t.after(() => { globalThis.WebSocket = NativeWebSocket; });
  globalThis.WebSocket = class {
    constructor() {
      this.readyState = 0;
      this.sent = [];
      sockets.push(this);
    }
    send(payload) { this.sent.push(payload); }
    close() { this.readyState = 3; }
    open() { this.readyState = 1; this.onopen(); }
    frame(data) { this.onmessage({ data: JSON.stringify(data) }); }
  };
  const url = 'wss://public.test/spot';
  let disconnects = 0;
  for (let i = 0; i < 100; i++) {
    const values = [];
    const disconnect = () => { disconnects++; };
    const a = subscribe(url, 'sub A', data => values.push(['A', data]), disconnect, 'ping', 'unsub A', 100);
    const b = subscribe(url, 'sub A', data => values.push(['A2', data]), disconnect, 'ping', 'unsub A', 100);
    const c = subscribe(url, 'sub C', data => values.push(['C', data]), disconnect, 'ping', 'unsub C', 100);
    assert.equal(sockets.length, i + 1);
    const socket = sockets.at(-1);
    socket.open();
    assert.deepEqual(socket.sent, ['sub A', 'sub C']);
    socket.frame(i);
    assert.deepEqual(values, [['A', i], ['A2', i], ['C', i]]);
    a();
    assert.equal(socket.sent.length, 2);
    b();
    assert.equal(socket.sent.at(-1), 'unsub A');
    t.mock.timers.tick(100);
    assert.equal(socket.sent.at(-1), 'ping');
    const error = socket.onerror;
    error();
    error();
    c();
    assert.equal(disconnects, i + 1);
    assert.equal(socket.readyState, 3);
    assert.deepEqual([socket.onopen, socket.onmessage, socket.onerror, socket.onclose], [null, null, null, null]);
    t.mock.timers.tick(100);
    assert.equal(socket.sent.length, 4);
  }
});

test('parallel snapshot readers share a request and cancel independently', async () => {
  const requests = [];
  const load = sharedSnapshot(signal => new Promise((resolve, reject) => {
    requests.push({ signal, resolve });
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  }), 10000);
  const first = new AbortController();
  const second = new AbortController();
  const abandoned = load(first.signal);
  const received = load(second.signal);
  await Promise.resolve();
  first.abort();
  await assert.rejects(abandoned, { name: 'AbortError' });
  assert.equal(requests.length, 1);
  assert.equal(requests[0].signal.aborted, false);
  requests[0].resolve('batch');
  assert.equal(await received, 'batch');
  assert.equal(await load(), 'batch');
  assert.equal(requests.length, 1);
});

test('a rate-limited upstream stays deferred while a same-origin route works', async t => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url);
    return url.startsWith('https:') ?
      new Response('', { status: 429, headers: { 'retry-after': '60' } }) : Response.json({ ok: true });
  });
  const load = rest();
  for (let i = 0; i < 2; i++) {
    await assert.rejects(load('https://provider.test/price'), error => error.retryAt > Date.now() + 59000);
  }
  assert.deepEqual(await load('./market-data/valuation?asset=bitcoin'), { ok: true });
  assert.deepEqual(calls, ['https://provider.test/price', './market-data/valuation?asset=bitcoin']);
});

test('a closed REST circuit retains a network fallback without treating a restriction as an outage', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    calls++;
    throw new TypeError('network failure');
  });
  const load = rest();
  for (let i = 0; i < 4; i++) await assert.rejects(load('https://provider.test/price'), transportUnavailable);
  assert.equal(calls, 3);
  assert.equal(transportUnavailable(Object.assign(new Error('Forbidden'), { status: 403 })), false);
});

test('closing a quote after a synchronous first observation releases the subscription once', async () => {
  let closed = 0;
  const value = await takeLiveQuote(receive => {
    receive({ price: 1 });
    return () => { closed++; };
  }, new AbortController().signal);
  assert.equal(value.price, 1);
  assert.equal(closed, 1);
});

test('spot batch quote reads share one HTTP request per venue with per-symbol values', async t => {
  const calls = [];
  const timestamp = Date.now();
  t.mock.method(globalThis, 'fetch', async address => {
    const url = new URL(address);
    calls.push(url);
    if (url.hostname.includes('bybit')) return Response.json({ retCode: 0, time: timestamp,
      result: { list: [{ symbol: 'BTCUSDT', lastPrice: '2', price24hPcnt: '0.01' },
        { symbol: 'ETHUSDT', lastPrice: '3', price24hPcnt: '0.02' }] } });
    return Response.json({ code: '0', data: [{ instId: 'BTC-USDT', last: '4', open24h: '3', ts: String(timestamp) },
      { instId: 'ETH-USDT', last: '5', open24h: '4', ts: String(timestamp) }] });
  });
  const options = { batchQuotes: true };
  const instruments = ['BTCUSDT', 'ETHUSDT'].map(id => bybitAdapter({ venue: 'bybit', type: 'spot', id }, undefined, options))
    .concat(['BTC-USDT', 'ETH-USDT'].map(id => okxAdapter({ venue: 'okx', type: 'spot', id }, undefined, options)));
  const quotes = await Promise.all(instruments.map(adapter => adapter.getQuote24()));
  assert.deepEqual(quotes.map(quote => quote.price), [2, 3, 4, 5]);
  assert.equal(calls.length, 2);
  assert.ok(calls.every(url => !url.searchParams.has('symbol') && !url.searchParams.has('instId')));
});

test('fresh relay capitalization replaces stale direct data using provider timestamp', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  const now = Date.now();
  const observedAt = Math.floor(now / 1000) * 1000;
  const providers = [];
  const paints = [];
  const data = (cap, time) => ({ bitcoin: { usd_market_cap: cap, last_updated_at: time / 1000 } });
  const values = createAssetValues({
    loadQuote: () => null,
    render: sample => paints.push(sample),
    loadCap: async () => { providers.push('direct'); return data(1000, observedAt - 360000); },
    loadCapFallback: async id => { providers.push(id); return data(5000, observedAt); },
  });
  values.select({ key: 'id:bitcoin', canonicalId: 'bitcoin', verified: true, markets: [] });
  t.mock.timers.tick(450);
  for (let i = 0; i < 5; i++) await Promise.resolve();
  assert.deepEqual(providers, ['direct', 'bitcoin']);
  assert.deepEqual(paints.at(-1).cap, { value: 5000, at: observedAt, transport: 'relay', source: 'CoinGecko', stale: false });
  values.stop();
});

test('native Bybit and OKX limit envelopes pace requests even when HTTP succeeds', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async address => {
    calls++;
    return Response.json(address.includes('bybit') ? { retCode: 10006 } : { code: '50011' });
  });
  const adapters = [bybitAdapter({ venue: 'bybit', type: 'spot', id: 'DRIFTUSDT', base: 'DRIFT' }),
    okxAdapter({ venue: 'okx', type: 'spot', id: 'BTC-USDT', base: 'BTC' })];
  for (const adapter of adapters) {
    for (let i = 0; i < 2; i++) {
      await assert.rejects(adapter.getCandles(), error => error.status === 429 && error.retryAt > Date.now() + 29000);
    }
  }
  assert.equal(calls, 2);
});
