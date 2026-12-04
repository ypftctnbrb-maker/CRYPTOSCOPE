const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const origin = 'https://cryptoscope-preview-99.wr76j56yrh.chatgpt.site';
const mime = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.css': 'text/css' };
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
  const local = process.env.PREVIEW_ROOT;
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const network = [], errors = [];
    if (local) await page.route(origin + '/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      const file = path.join(local, pathname === '/' ? 'index.html' : pathname);
      return route.fulfill({ contentType: mime[path.extname(file)], body: await fs.readFile(file) });
    });
    page.on('response', response => {
      if (/history-candles|\/candles\?|\/kline\?|\/klines\?/.test(response.url())) network.push({ url: response.url(), http: response.status() });
    });
    page.on('requestfailed', request => {
      if (/klines|history-candles/.test(request.url())) network.push({ url: request.url(), error: request.failure().errorText });
    });
    page.on('websocket', socket => socket.on('framesent', frame => {
      if (String(frame.payload).includes('candle')) network.push({ socket: socket.url(), request: String(frame.payload) });
    }));
    page.on('pageerror', error => errors.push(error.message));
    try {
      const response = await page.goto(origin + '/#catalogue', { waitUntil: 'domcontentloaded', timeout: 20000 });
      assert.equal(response.status(), 200);
      await page.locator('#instrument-results button[data-market-key="BTC"]').waitFor();
      const chart = page.locator('#instrument-chart');
      await page.locator('[data-minutes="43200"]').click();
      for (const [label, key] of [['Bitcoin', 'BTC'], ['Ethereum', 'ETH']]) {
        await page.locator('#instrument-search').fill(label);
        await page.locator('#instrument-results button[data-market-key="' + key + '"]').click();
        await page.waitForFunction(key => {
          const chart = document.querySelector('#instrument-chart');
          return chart.dataset.source?.includes(key) && chart.dataset.interval === '43200' && Number(chart.dataset.count) > 8;
        }, key, { timeout: 25000 });
        const details = await chart.evaluate(chart => ({ ...chart.dataset }));
        assert.equal(new Date(Number(details.latest) * 1000).getUTCDate(), 1);
        await page.locator('#instrument-chart-status').getByText(/LIVE/).waitFor({ timeout: 25000 });
        await page.waitForFunction(() => ['price','cap'].every(key =>
          document.querySelector('#instrument-live-' + key).dataset.state === 'fresh'), {}, { timeout: 25000 });
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        const controls = page.locator('#instrument-chart-tools');
        if (!(await controls.evaluate(element => element.open))) await controls.locator('summary').click();
        await controls.locator('[data-indicator-toggle="rsi"]').check();
        const panel = page.locator('[data-indicator="rsi"][data-ready="true"]');
        await panel.waitFor();
        console.log(JSON.stringify({ local: Boolean(local), asset: key, width: 390, details,
          live: await page.locator('#instrument-chart-status').innerText(),
          rsi: await panel.innerText(), build: await page.locator('aside[aria-label="Тестовая сборка"]').count() ?
            await page.locator('aside[aria-label="Тестовая сборка"]').innerText() : null }));
        await chart.screenshot({ path: 'screens/real-month-' + key + '.png' });
      }
      assert.deepEqual(errors, []);
    } finally { console.log(JSON.stringify({ network, errors })); }
  } finally { await browser.close(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
