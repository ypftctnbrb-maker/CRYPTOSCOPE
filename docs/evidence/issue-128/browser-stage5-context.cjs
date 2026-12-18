'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');
const root = path.resolve(process.env.PREVIEW_ROOT || '.');
const origin = 'https://cryptoscope.test';
const live = process.env.LIVE_REST === '1';
const now = live ? Date.now() : Date.UTC(2026, 11, 10, 12, 2);
const day = 86400000;
const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json',
  '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const widths = (process.env.WIDTHS || '320,390,430,1920').split(',').map(Number);

async function verify(browser, width, catalogue) {
  const mobile = width <= 430;
  const page = await browser.newPage({ viewport: { width, height: mobile ? 844 : 1080 }, isMobile: mobile, hasTouch: mobile });
  try {
    if (!live) await page.clock.install({ time: new Date(now) });
    const errors = [], calls = [], sockets = new Map();
    let subscriptionCount = 0;
    let rateLimited = false;
    let staleSentiment = false;
    page.on('pageerror', error => errors.push(error.message));
    await page.routeWebSocket('**/*', socket => socket.onMessage(frame => {
      const { op, args, req_id } = JSON.parse(frame);
      if (op === 'subscribe' && args?.[0]?.startsWith('allLiquidation.')) {
        sockets.set(args[0], socket);
        subscriptionCount++;
        socket.send(JSON.stringify({ op, req_id, success: true }));
      }
      if (op === 'unsubscribe') sockets.delete(args[0]);
    }));
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) {
        if (url.pathname === '/assets/venue-catalogue.json') return route.fulfill({ json: { catalogue } });
        const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname);
        return route.fulfill({ body: await fs.readFile(file), contentType: types[path.extname(file)] });
      }
      if (url.hostname === 'api.alternative.me') {
        if (live) return route.continue();
        const timestamp = Date.UTC(2026, 11, staleSentiment ? 7 : 10);
        return route.fulfill({ json: { metadata: { error: null }, data: [timestamp, timestamp - day].map(time =>
          ({ value: '5', value_classification: 'Extreme Fear', timestamp: String(time / 1000) })) } });
      }
      if (url.hostname !== 'api.bybit.com') return route.fulfill({ status: 503 });
      const { pathname, searchParams } = url;
      const symbol = searchParams.get('symbol');
      let list = [];
      if (pathname.endsWith('/account-ratio')) {
        calls.push([symbol, searchParams.get('category'), searchParams.get('period')]);
        if (live) return route.continue();
        if (rateLimited) return route.fulfill({ status: 429, headers: { 'Retry-After': '600', 'Access-Control-Expose-Headers': 'Retry-After' } });
        const btc = symbol === 'BTCUSDT';
        list = [{ symbol, buyRatio: btc ? '0.664' : '0', sellRatio: btc ? '0.336' : '1', timestamp: String(now - 120000) }];
      } else if (pathname.endsWith('/kline')) {
        const open = Math.floor(Number(searchParams.get('end') ?? now) / 300000) * 300000;
        list = Array.from({ length: 120 }, (_, i) => [open - i * 300000, 110, 118, 105, 115, 1].map(String));
      } else if (pathname.endsWith('/recent-trade')) {
        list = [{ execId: symbol + '-1', side: 'Buy', size: '1', price: '115', time: String(now - 60000) }];
      }
      return route.fulfill({ json: { retCode: 0, time: now, result: { list } } });
    });
    await page.goto(origin + '/instruments.html');
    if (!live) await page.evaluate(() => {
      window.fixtureSockets = [];
      window.WebSocket = class extends WebSocket {
        constructor(...args) {
          super(...args);
          window.fixtureSockets.push(this);
        }
      };
    });
    const asset = key => page.locator('[data-market-key="' + key + '"]');
    const ui = id => page.locator('#instrument-' + id);
    const waitText = (id, match) => page.waitForFunction(({ id, match }) =>
      (document.getElementById('instrument-' + id)?.textContent ?? '').includes(match), { id, match }, { timeout: 6000 });
    const activate = target => mobile ? target.tap() : target.click();
    await activate(asset('BTC'));
    assert.ok(await ui('long-short-source').count(), 'stage-5 metric hooks missing');
    await waitText('long-short-source', 'Неприменимо к споту');
    assert.equal(await ui('liquidation').innerText(), '—');
    assert.equal(await ui('trade-flow').innerText(), '—');
    if (live) {
      const read = (id, instrument) => page.waitForFunction(({ id, instrument }) => {
        const element = document.getElementById('instrument-' + id);
        const record = JSON.parse(element?.dataset.sourceDiagnostic || 'null');
        return record?.instrument === instrument && record;
      }, { id, instrument }, { timeout: 16000 }).then(handle => handle.jsonValue());
      const index = await read('fear-greed-status', 'BTC');
      await ui('type').selectOption('perp');
      const btc = await read('long-short', 'BTCUSDT');
      await activate(asset('ETH'));
      const eth = await read('long-short', 'ETHUSDT');
      assert.deepEqual(errors, []);
      return { width, engine: browser.version(), transport: 'direct REST for ratio and F&G, fixtures otherwise',
        index, btc, eth, ratioDisplay: await ui('long-short').innerText() };
    }
    await waitText('fear-greed', '5');
    assert.equal(await ui('fear-greed-delta').innerText(), '0');
    assert.deepEqual(calls, []);
    assert.equal(sockets.size, 0);
    await ui('type').selectOption('perp');
    await waitText('long-short', '66,4% / 33,6%');
    assert.deepEqual(calls[0], ['BTCUSDT', 'linear', '5min']);
    await waitText('liquidation-source', 'ожидание события');
    async function send(symbol, events) {
      const topic = 'allLiquidation.' + symbol;
      await expectSocket(topic);
      sockets.get(topic).send(JSON.stringify({ topic, data: events }));
    }
    async function expectSocket(topic) {
      for (let i = 0; i < 25 && !sockets.has(topic); i++) await new Promise(resolve => setTimeout(resolve, 40));
      assert.ok(sockets.has(topic), topic);
    }
    const event = (s, S, T, v) => ({ s, S, T, v, p: '47982.295' });
    await send('BTCUSDT', [event('ETHUSDT', 'Buy', now - 1, '5'), event('BTCUSDT', 'Sell', now - 2, '0.002')]);
    await waitText('liquidation', 'Шорт · 0,002 BTC');
    const btc = await ui('liquidation').getAttribute('data-source-diagnostic');
    await send('BTCUSDT', [event('BTCUSDT', 'Buy', now - 3, '9'), event('BTCUSDT', 'Sell', now - 2, '0.002')]);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await ui('liquidation').getAttribute('data-source-diagnostic'), btc);
    await page.evaluate(events => {
      const socket = window.fixtureSockets.find(socket => socket.url.endsWith('/v5/public/linear'));
      const originalNow = Date.now;
      const observedAt = originalNow();
      Date.now = () => observedAt;
      try {
        for (const event of events) socket.dispatchEvent(new MessageEvent('message', {
          data: JSON.stringify({ topic: 'allLiquidation.BTCUSDT', data: [event] }),
        }));
      } finally { Date.now = originalNow; }
    }, [event('BTCUSDT', 'Sell', now - 1, '0.003'), event('BTCUSDT', 'Buy', now, '0.004')]);
    await waitText('liquidation', 'Лонг · 0,004 BTC');
    assert.equal(JSON.parse(await ui('liquidation').getAttribute('data-source-diagnostic')).asOf, now);
    await activate(asset('ETH'));
    await waitText('long-short', '0% / 100%');
    assert.equal(await ui('liquidation').innerText(), '—');
    await send('ETHUSDT', [event('ETHUSDT', 'Buy', now - 1, '0.4')]);
    await waitText('liquidation', 'Лонг · 0,4 ETH');
    const disconnected = sockets.get('allLiquidation.ETHUSDT');
    sockets.delete('allLiquidation.ETHUSDT');
    await disconnected.close();
    await waitText('liquidation-source', 'поток недоступен');
    assert.equal(await ui('liquidation').innerText(), '—');
    await page.clock.fastForward(6000);
    await send('ETHUSDT', [event('ETHUSDT', 'Sell', now - 2, '9'), event('ETHUSDT', 'Sell', now + 4000, '0.1')]);
    await waitText('liquidation', 'Шорт · 0,1 ETH');
    assert.equal(subscriptionCount, 3);
    rateLimited = true;
    await page.clock.fastForward(301000);
    await waitText('long-short-source', 'лимит запросов');
    assert.equal(await ui('liquidation').innerText(), '—');
    await waitText('liquidation-source', 'наблюдение устарело');
    const limited = JSON.parse(await ui('long-short').getAttribute('data-source-diagnostic'));
    assert.ok(limited.retryAt >= now + 900000);
    const before = calls.length;
    await page.clock.fastForward(301000);
    assert.equal(calls.length, before);
    staleSentiment = true;
    await page.clock.fastForward(3_601_000);
    await waitText('fear-greed-status', 'Индекс устарел');
    assert.equal(await ui('fear-greed').innerText(), '—');
    assert.equal(await ui('fear-greed-needle').getAttribute('hidden'), 'hidden');
    await ui('type').selectOption('spot');
    await waitText('liquidation-source', 'Неприменимо к споту');
    assert.equal(await ui('long-short').getAttribute('data-source-diagnostic'), null);
    assert.equal(await ui('liquidation').getAttribute('data-source-diagnostic'), null);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(errors, []);
    return { width, engine: browser.version(), transport: 'fixtures', calls: before, zeroShares: true,
      latePacket: 'ignored', assetChange: 'cleared', reconnect: 'recovered', staleLiquidation: 'cleared', retryAfter: 'honored', staleSentiment: 'cleared' };
  } finally { await page.close(); }
}

async function main() {
  const { catalogue } = JSON.parse(await fs.readFile(path.join(root, 'assets/venue-catalogue.json')));
  for (const scopes of Object.values(catalogue)) for (const scope of scopes) {
    for (const market of scope.markets) market.active = market.venue === 'bybit' && ['BTCUSDT', 'ETHUSDT'].includes(market.id);
  }
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/chromium', args: ['--no-sandbox'] });
  try {
    for (const width of widths) console.log(JSON.stringify(await verify(browser, width, catalogue)));
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
