import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { test } from 'node:test';
import { createPreviewWorker } from '../scripts/preview-market-worker.mjs';
import { mexcAdapter } from '../assets/mexc-market.mjs';
import { bitfinexAdapter } from '../assets/bitfinex-market.mjs';

const origin = 'https://preview.test';
const route = (venue, query) => new Request(origin + '/market-data/' + venue + '/klines?' + query);
const spot = { type: 'spot', id: 'BTWUSDT', base: 'BTW' };
const histories = { mexc: [[1796478000000, '3.148754', '3.15', '3.12', '3.14', '55.68']],
  bitfinex: [[1796478000000, 3.148754, 3.14, 3.15, 3.12, 55.68]] };

test('only reviewed public spot candle requests reach the fixed venue hosts', async () => {
  const loads = [];
  const worker = createPreviewWorker({}, { mexc: ['BTWUSDT'], bitfinex: ['TOKEN:USD'] }, async url => {
    loads.push(url.href);
    return Response.json(histories[url.hostname === 'api.mexc.com' ? 'mexc' : 'bitfinex']);
  });
  const latest = route('mexc', 'symbol=BTWUSDT&interval=5m&limit=120');
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = await worker.fetch(latest);
    assert.deepEqual(await result.json(), histories.mexc);
  }
  assert.deepEqual(loads, ['https://api.mexc.com/api/v3/klines?symbol=BTWUSDT&interval=5m&limit=120']);
  assert.deepEqual(await (await worker.fetch(latest)).json(), histories.mexc);
  assert.equal(loads.length, 1);
  const old = route('bitfinex', 'symbol=TOKEN%3AUSD&interval=1D&limit=120&end=1600000000000');
  assert.deepEqual(await (await worker.fetch(old)).json(), histories.bitfinex);
  assert.equal(loads.at(-1), 'https://api-pub.bitfinex.com/v2/candles/trade:1D:tTOKEN:USD/hist?limit=120&end=1600000000000');
  for (const query of [
    'symbol=UNREVIEWED&interval=5m&limit=120', 'symbol=BTWUSDT&symbol=BTWUSDT&interval=5m&limit=120',
    'symbol=BTWUSDT&interval=1s&limit=120', 'symbol=BTWUSDT&interval=5m&limit=1000',
    'symbol=BTWUSDT&interval=5m&limit=120&endTime=1600000000000',
    'symbol=BTWUSDT&interval=5m&limit=120&startTime=1100000000000&endTime=1600000000000',
  ]) assert.equal((await worker.fetch(route('mexc', query))).status, 400, query);
  assert.equal(loads.length, 2);
});

test('queued requests reuse the cached candle bytes before calling upstream', async () => {
  let loads = 0;
  const worker = createPreviewWorker({}, { mexc: ['BTWUSDT'] }, async () => {
    loads++;
    return Response.json(histories.mexc);
  });
  const requests = Array.from({ length: 3 }, () =>
    worker.fetch(route('mexc', 'symbol=BTWUSDT&interval=5m&limit=120')));
  for (const response of await Promise.all(requests)) {
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), histories.mexc);
  }
  assert.equal(loads, 1);
});

test('market limits are visible and subsequent clients respect Retry-After', async () => {
  let requests = 0;
  const worker = createPreviewWorker({}, { mexc: ['BTWUSDT'] }, async () => {
    requests++;
    return new Response('', { status: 429, headers: { 'retry-after': '60' } });
  });
  const latest = route('mexc', 'symbol=BTWUSDT&interval=5m&limit=120');
  assert.equal((await worker.fetch(latest)).status, 429);
  const blocked = await worker.fetch(latest);
  assert.equal(blocked.status, 429);
  assert.ok(Number(blocked.headers.get('retry-after')) >= 59);
  assert.equal(requests, 1);
});

test('worker serves the original static bytes and marks exact content versions', async () => {
  const html = Buffer.from('<h1>CRYPTOSCOPE</h1>');
  const asset = ['text/html', true, gzipSync(html).toString('base64'), '"same"'];
  const worker = createPreviewWorker({ 'index.html': asset, 'graphics/index.html': asset }, {});
  const page = await worker.fetch(new Request(origin + '/graphics/'));
  assert.deepEqual(Buffer.from(await page.arrayBuffer()), html);
  assert.equal(page.headers.get('etag'), '"same"');
  const revalidated = await worker.fetch(new Request(origin, { headers: { 'if-none-match': '"same"' } }));
  assert.equal(revalidated.status, 304);
});

test('valuation relay uses an allowlisted ID, fixed fields and a fixed HTTPS source', async () => {
  const calls = [];
  const row = { usd: 42000, last_updated_at: 1796478000, usd_market_cap: 840000000000 };
  const worker = createPreviewWorker({}, { coingecko: [['bitcoin', 'bitcoin'], ['xrp-xrp', 'ripple']] }, async (url, options) => {
    calls.push(url);
    assert.equal(options.redirect, 'manual');
    return Response.json(url.searchParams.get('ids').includes('ripple') ? { ripple: row } : { bitcoin: row });
  });
  const valuation = query => new Request(origin + '/market-data/valuation?' + query);
  for (const query of ['asset=unknown', 'asset=ripple', 'asset=bitcoin&asset=ethereum', 'asset=bitcoin&vs_currencies=eur']) {
    assert.equal((await worker.fetch(valuation(query))).status, 400);
  }
  for (let i = 0; i < 3; i++) {
    const result = await worker.fetch(valuation('asset=bitcoin'));
    assert.equal(result.headers.get('x-market-source'), 'coingecko');
    assert.deepEqual(await result.json(), { bitcoin: row });
  }
  assert.equal(calls.length, 1);
  assert.equal(calls[0].origin + calls[0].pathname, 'https://api.coingecko.com/api/v3/simple/price');
  assert.equal(calls[0].searchParams.get('ids'), 'bitcoin,ethereum,tether,usd-coin');
  assert.equal(calls[0].searchParams.get('vs_currencies'), 'usd');
  assert.deepEqual(await (await worker.fetch(valuation('asset=xrp-xrp'))).json(), { ripple: {
    usd_market_cap: row.usd_market_cap, last_updated_at: row.last_updated_at,
  } });
  assert.equal(calls[1].searchParams.get('ids'), 'bitcoin,ethereum,ripple,tether,usd-coin');
});

test('worker bounds upstream streaming bytes and counts three upstream failures', async t => {
  t.mock.timers.enable({ apis: ['Date'] });
  let aborted = 0, calls = 0;
  const worker = createPreviewWorker({}, { mexc: ['BTWUSDT'] }, async () => {
    calls++;
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(150000));
        controller.enqueue(new Uint8Array(150000));
      },
      cancel() { aborted++; },
    }));
  });
  const latest = route('mexc', 'symbol=BTWUSDT&interval=5m&limit=120');
  for (let i = 0; i < 3; i++) {
    t.mock.timers.tick(200);
    assert.equal((await worker.fetch(latest)).status, 502);
  }
  const blocked = await worker.fetch(latest);
  assert.equal(blocked.status, 429);
  assert.equal(aborted, 3);
  assert.equal(calls, 3);
});

test('adapters switch only spot candles and pagination to the isolated relay', async () => {
  const urls = [];
  const mexc = mexcAdapter(spot, async url => { urls.push(url); return histories.mexc; }, { candleRelay: true });
  const bitfinex = bitfinexAdapter({ ...spot, id: 'TOKEN:USD' }, async url => {
    urls.push(url);
    return histories.bitfinex;
  }, { candleRelay: true });
  assert.equal((await mexc.getCandles()).candles.length, 1);
  assert.equal((await bitfinex.getOlderCandles(1796479000)).length, 1);
  assert.equal(urls[0], './market-data/mexc/klines?symbol=BTWUSDT&interval=5m&limit=120');
  assert.equal(urls[1], './market-data/bitfinex/klines?symbol=TOKEN%3AUSD&interval=5m&limit=120&end=1796478999999');
});

test('disabled profile never serves packaged market snapshots or reaches the HTTP cache', async t => {
  const bytes = Buffer.from('{"unapproved":true}').toString('base64');
  const item = ['application/json', false, bytes, '"market"'];
  const files = { 'assets/venue-catalogue.json': item, 'assets/market-cap-snapshot.json': item };
  let accesses = 0;
  const previous = globalThis.caches;
  globalThis.caches = { default: { match() { accesses++; return Response.json({ stale: true }); } } };
  t.after(() => { globalThis.caches = previous; });
  const worker = createPreviewWorker(files, { mexc: ['BTCUSDT'], coingecko: [['bitcoin', 'bitcoin']] },
    () => { accesses++; return Response.json({ fake: true }); }, { noMarketData: true });
  for (const path of [
    '/assets/venue-catalogue.json', '/assets/market-cap-snapshot.json',
    '/market-data/mexc/klines?symbol=BTCUSDT&interval=5m&limit=120',
    '/market-data/valuation?asset=bitcoin',
  ]) {
    for (const method of ['GET', 'HEAD']) {
      const response = await worker.fetch(new Request(origin + path, { method, headers: { 'If-None-Match': '"market"' } }));
      assert.equal(response.status, 404, path);
      assert.equal(response.headers.get('cache-control'), 'no-store');
    }
  }
  assert.equal(accesses, 0);
});
