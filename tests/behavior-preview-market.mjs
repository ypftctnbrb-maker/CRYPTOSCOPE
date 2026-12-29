import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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

test('Binance Vision archive provenance does not grant live REST or WebSocket rights', () => {
  const registry = JSON.parse(readFileSync(new URL(
    '../docs/evidence/issue-128/source-rights-candidate.json', import.meta.url)));
  const archive = registry.sources.binance_vision_archive;
  const live = registry.sources.binance_live;
  assert.equal(registry.default_decision, 'DENIED');
  assert.equal(archive.provenance.origin, 'https://data.binance.vision');
  assert.equal(archive.provenance.kind, 'historical_archive');
  assert.equal(archive.applicable_license, 'CC BY-NC-SA 4.0');
  assert.equal(archive.decisions.raw_relay, 'DENIED');
  assert.equal(archive.decisions.derived_display, 'UNKNOWN');
  assert.equal(live.provenance.kind, 'live_rest_ws');
  assert.ok(live.provenance.origins.includes('https://data-api.binance.vision'));
  assert.equal(live.applicable_license, null);
  assert.equal(Object.keys(live.decisions).length, Object.keys(archive.decisions).length);
  assert.ok(Object.values(live.decisions).every(value => value === 'UNKNOWN'));
});

test('both isolated builds narrow HTML CSP and deny Binance archive and live routes', async t => {
  const root = mkdtempSync(join(tmpdir(), 'cryptoscope-preview-policy-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const html = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; connect-src 'self' https://data.binance.vision https://data-api.binance.vision wss://stream.binance.com:9443; object-src 'none'"><body data-default-market>`;
  for (const profile of ['--no-market-data', '--demo']) {
    const directory = join(root, profile);
    const output = join(root, profile + '.mjs');
    mkdirSync(join(directory, 'assets', 'market-logos'), { recursive: true });
    writeFileSync(join(directory, 'index.html'), html);
    writeFileSync(join(directory, 'instruments.html'), html);
    writeFileSync(join(directory, 'graphics.html'), html);
    for (const file of ['preview-demo.mjs', 'venue-catalogue.json', 'market-cap-snapshot.json', 'graphics-logo-index.json']) {
      writeFileSync(join(directory, 'assets', file), '{}');
    }
    if (profile === '--demo') {
      writeFileSync(join(directory, 'assets', 'market-logo-index.json'),
        readFileSync(new URL('../assets/market-logo-index.json', import.meta.url)));
      for (const file of ['bitcoin.svg', 'bitcoin-emblem.svg', 'ethereum.svg', 'ethereum-emblem.svg']) {
        writeFileSync(join(directory, 'assets', 'market-logos', file),
          readFileSync(new URL('../assets/market-logos/' + file, import.meta.url)));
      }
    }
    execFileSync(process.execPath, ['scripts/prepare-preview-worker.mjs', directory, output, profile], { stdio: 'inherit' });
    const { default: worker } = await import(output);
    for (const path of ['/', '/instruments.html', '/graphics.html']) {
      const page = await worker.fetch(new Request(origin + path));
      assert.equal(page.status, 200);
      const csp = page.headers.get('content-security-policy');
      assert.match(csp, /(?:^|; )connect-src 'self'(?:;|$)/);
      assert.match(csp, /default-src 'none'/);
      assert.match(csp, /frame-ancestors 'self' https:\/\/chatgpt\.com/);
      assert.match(await page.text(), /connect-src 'self'; object-src/);
    }
    for (const path of ['/market-data/binance/klines', '/market-data/binance/stream',
      '/market-data/binance-vision/archive', '/market-data/binance-live/trades']) {
      for (const method of ['GET', 'HEAD']) {
        const blocked = await worker.fetch(new Request(origin + path, { method }));
        assert.equal(blocked.status, 404, path);
        assert.equal(blocked.headers.get('cache-control'), 'no-store');
      }
    }
  }
});

test('market brief uses only fixed sources, filters fields and caches metadata', async () => {
  const { normalizeBrief } = await import('../assets/market-brief-data.mjs');
  const now=Date.now(), pub=new Date(now-60000).toUTCString();
  const rss='<rss><channel><item><title>Bitcoin outlook &amp; markets</title><link>https://www.coindesk.com/markets/article?tracking=1</link><pubDate>'+pub+'</pubDate><description>Public news snippet.</description><content:encoded>Never relay full text</content:encoded></item><item><title>Bitcoin duplicate</title><link>https://www.coindesk.com/markets/article</link><pubDate>'+pub+'</pubDate></item><item><title>Bad URL</title><link>https://example.org/</link><pubDate>'+pub+'</pubDate></item></channel></rss>';
  const normalized=normalizeBrief('desk',rss,now);
  assert.equal(normalized.length,1);
  assert.equal(normalized[0].title,'Bitcoin outlook & markets');
  assert.equal(normalized[0].url,'https://www.coindesk.com/markets/article');
  assert.ok(!JSON.stringify(normalized).includes('Never relay'));
  const loads=[];
  const worker=createPreviewWorker({}, {mexc:[],bitfinex:[]},async (url,options)=>{loads.push([url.href,options.redirect]);
    if(url.hostname==='api.mymemory.translated.net'){
      assert.equal(url.searchParams.get('langpair'),'en|ru');
      const text=url.searchParams.get('q');
      assert.equal(text,'Bitcoin outlook & markets');
      return Response.json({responseStatus:200,responseData:{translatedText:text.startsWith('Bitcoin')?'Перспективы биткоина и рынки':'Краткое сообщение о рынке.'}});
    }
    return new Response(rss);},{noMarketData:true,ownerCvd:true});
  const req=path=>new Request(origin+path);
  assert.equal((await worker.fetch(req('/market-brief/desk?url=https://example.org'))).status,404);
  assert.equal((await worker.fetch(req('/market-brief/toString'))).status,404);
  assert.equal((await worker.fetch(new Request(origin+'/market-brief/desk',{method:'POST'}))).status,405);
  const result=await worker.fetch(req('/market-brief/desk'));
  assert.equal(result.status,200);
  const localized=(await result.json()).rows;
  assert.equal(localized.length,1);
  assert.equal(localized[0].title,'Перспективы биткоина и рынки');
  assert.equal(localized[0].excerpt,undefined);
  assert.equal(localized[0].url,'https://www.coindesk.com/markets/article');
  assert.equal(localized[0].language,'ru');
  assert.equal((await worker.fetch(req('/market-brief/desk'))).status,200);
  assert.equal(loads.length,2);
  assert.deepEqual(loads[0],['https://www.coindesk.com/arc/outboundfeeds/rss/','manual']);
  assert.ok(loads.slice(1).every(([url,redirect])=>new URL(url).hostname==='api.mymemory.translated.net'&&redirect==='manual'));
  assert.equal((await worker.fetch(req('/market-data/mexc/klines'))).status,404);
});

test('calendar selects real future releases and uses Eastern DST, duplicate keys and strict dates', async () => {
  const {normalizeBrief,fomcSchedule}=await import('../assets/market-brief-data.mjs');
  const events=[['20270108T083000','The Employment Situation'],['20270108T083000','The Employment Situation'],['20270312T083000','Consumer Price Index'],['20270230T083000','Consumer Price Index'],['20270210T083000','Unrelated report']];
  const ics='BEGIN:VCALENDAR\r\n'+events.map(([date,title])=>'BEGIN:VEVENT\r\nDTSTART;TZID=US-Eastern:'+date+'\r\nSUMMARY:'+title+'\r\nEND:VEVENT\r\n').join('')+'END:VCALENDAR';
  const rows=normalizeBrief('bls',ics,Date.parse('2026-12-28T18:00:00Z'));
  assert.equal(rows.length,2);
  assert.equal(new Date(rows[0].time).toISOString(),'2027-01-08T13:30:00.000Z');
  assert.equal(normalizeBrief('bls','<html>unavailable</html>'),null);
  assert.equal(new Date(fomcSchedule[1].time).toISOString(),'2027-03-17T18:00:00.000Z');
  const {briefSelection}=await import('../assets/market-brief.mjs');
  assert.equal(briefSelection({bls:rows},Date.parse('2027-01-09')).calendar.some(r=>r.time===rows[0].time),false);
});

test('news translation failure never relays English title as Russian', async () => {
  const rss='<rss><channel><item><title>Bitcoin price</title><link>https://www.coindesk.com/markets/article</link><pubDate>'+new Date(Date.now()-60000).toUTCString()+'</pubDate></item></channel></rss>';
  const worker=createPreviewWorker({}, {mexc:[],bitfinex:[]},async url=>url.hostname==='api.mymemory.translated.net'?Response.json({responseStatus:200,responseData:{translatedText:'Bitcoin price'}}):new Response(rss),{noMarketData:true,ownerCvd:true});
  const response=await worker.fetch(new Request(origin+'/market-brief/desk'));
  assert.equal(response.status,200);
  const body=await response.json();
  assert.deepEqual(body.rows,[]);
  assert.equal(body.pending.length,1);
  const {localizePendingNews}=await import('../assets/market-brief.mjs');
  assert.deepEqual(await localizePendingNews('desk',body.pending,async()=> 'Bitcoin price'),[]);
  const localized=await localizePendingNews('desk',body.pending,async()=> 'Цена биткоина');
  assert.equal(localized[0].title,'Цена биткоина');
  assert.equal(localized[0].language,'ru');
  const snapshot=JSON.parse(readFileSync('assets/market-brief-snapshot.json','utf8'));
  for(const id of ['desk','fed','sec'])assert.ok(snapshot.sources[id].every(row=>row.language==='ru'&&/\p{Script=Cyrillic}/u.test(row.title)&&/\p{Script=Cyrillic}/u.test(row.excerpt)));
});

test('news links go directly to the publisher using a normal top-level hyperlink',()=>{
  const source=readFileSync('assets/market-brief.mjs','utf8');
  assert.match(source,/a\.href=row\.url; a\.target=kind==='news'\?'_top':'_blank'/);
  assert.match(source,/a\.className='market-news-source-link'/);
  assert.doesNotMatch(source,/translate\.google\.com/);
});

test('public relay adds browser security headers to static, error and rate-limited responses', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1798506000000 });
  const html = ['text/html; charset=utf-8', false, Buffer.from('<h1>Test</h1>').toString('base64'), '"test"'];
  const worker = createPreviewWorker({'index.html':html}, {}, async () => { throw Error('unexpected upstream'); }, {noMarketData:true,ownerCvd:true});
  const page = await worker.fetch(new Request(origin));
  assert.equal(page.status, 200);
  assert.match(page.headers.get('strict-transport-security'), /max-age=86400/);
  assert.equal(page.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(page.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.match(page.headers.get('permissions-policy'), /camera=\(\)/);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'self'/);
  const req = ip => new Request(origin+'/market-brief/not-a-source',{headers:{'cf-connecting-ip':ip}});
  for(let i=0;i<120;i++) assert.equal((await worker.fetch(req('192.0.2.1'))).status,404);
  const limited=await worker.fetch(req('192.0.2.1'));
  assert.equal(limited.status,429);
  assert.ok(Number(limited.headers.get('retry-after'))>0);
  assert.equal(limited.headers.get('x-frame-options'),'DENY');
  assert.equal((await worker.fetch(req('192.0.2.2'))).status,404);
  assert.equal((await worker.fetch(new Request(origin))).status,200);
});
