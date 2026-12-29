const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const { setTimeout: sleep } = require('node:timers/promises');
const { chromium } = require('playwright');

async function run() {
  const { default: worker } = await import(pathToFileURL(process.argv[2]).href);
  const origin = 'https://cryptoscope-worker.test';
  const sha = (await (await worker.fetch(new Request(origin + '/preview-sha.txt'))).text()).trim();
  const catalogue = await (await worker.fetch(new Request(origin + '/assets/venue-catalogue.json'))).json();
  const now = Date.now();
  for (const scopes of Object.values(catalogue.catalogue)) for (const scope of scopes) {
    scope.retrievedAt = new Date(now).toISOString();
    for (const market of scope.markets) {
      market.active = ['BTCUSDT', 'BTC-USDT'].includes(market.id) && market.type === 'spot';
      delete market.stale;
      delete market.observedAt;
    }
  }
  const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const sockets = [];
    const traces = [];
    const start = Math.floor(now / 300000) * 300000;
    const row = (price, i) => [String(start - i * 300000), String(price), String(price + 2),
      String(price - 2), String(price), '1'];
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/assets/venue-catalogue.json') return route.fulfill({ json: catalogue });
      if (url.pathname.startsWith('/market-data/')) return route.fulfill({ status: 503 });
      const response = await worker.fetch(new Request(url));
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer()) });
    });
    await page.route('https://api.bybit.com/**', route => {
      const url = new URL(route.request().url());
      const rows = url.pathname.endsWith('/kline') && !url.searchParams.has('end')
        ? Array.from({ length: 12 }, (_, i) => row(111, i)) : [];
      return route.fulfill({ json: { retCode: 0, time: now, result: { list: rows } } });
    });
    await page.route('https://www.okx.com/**', route => {
      const candles = new URL(route.request().url()).pathname.endsWith('/market/candles');
      return route.fulfill({ json: { code: '0', data: candles ? [row(333, 0), row(333, 1)] : [] } });
    });
    await page.routeWebSocket('wss://stream.bybit.com/**', ws => {
      ws.onMessage(frame => {
        const { op, args } = JSON.parse(frame);
        if (op === 'subscribe' && args?.some(topic => topic.startsWith('kline.')) && !sockets.includes(ws)) sockets.push(ws);
      });
    });
    await page.routeWebSocket('wss://ws.okx.com/**', () => {});
    await page.goto(origin + '/#catalogue', { waitUntil: 'domcontentloaded' });
    const chart = page.locator('#instrument-chart');
    await page.waitForFunction(() => document.getElementById('instrument-chart').dataset.count === '12');
    assert.match(await chart.getAttribute('data-source'), /Bybit.*BTCUSDT/);
    assert.match(await page.locator('#instrument-ohlc').innerText(), /C 111/);
    traces.push({ source: await chart.getAttribute('data-source'), candles: 12, close: 111 });
    for (let i = 0; i < 3; i++) {
      for (let tick = 0; !sockets[i] && tick < 90; tick++) await sleep(100);
      assert.ok(sockets[i]);
      await sockets[i].close({ code: 1011 });
    }
    await page.waitForFunction(() => document.getElementById('instrument-chart').dataset.count === '2',
      undefined, { timeout: 10000 });
    assert.match(await chart.getAttribute('data-source'), /OKX.*BTC-USDT/);
    assert.match(await page.locator('#instrument-ohlc').innerText(), /C 333/);
    traces.push({ source: await chart.getAttribute('data-source'), candles: 2, close: 333 });
    console.log(JSON.stringify({ sha, injectedDisconnects: sockets.length, traces, mixedRows: 0 }));
  } finally { await browser.close(); }
}

run().catch(error => { console.error(error); process.exitCode = 1; });
