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
      const toolbar = page.locator('#instrument-indicator-toolbar');
      const ma200 = chart.locator('[data-indicator=sma]').filter({ hasText: /^MA 200 [0-9]/ });
      const ema200 = chart.locator('[data-indicator=ema]').filter({ hasText: /^EMA 200 [0-9]/ });
      await ma200.waitFor({ timeout: 25000 });
      await toolbar.locator('[data-indicator-toggle=ema]').tap();
      await ema200.waitFor({ timeout: 30000 });
      await page.waitForFunction(() => Number(document.querySelector('#instrument-chart').dataset.count) >= 891, null, { timeout: 35000 });
      const intraday = await chart.evaluate(node => ({ ...node.dataset }));
      assert.equal(await chart.locator('.tv-lightweight-charts').count(), 1);
      console.log(JSON.stringify({ phase: 'intraday', details: intraday, ma200: await ma200.innerText(),
        ema200: await ema200.innerText(), build: await page.locator('aside[aria-label="Тестовая сборка"]').innerText() }));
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
        const maMissing = chart.locator('[data-indicator=sma]').filter({ hasText: /^MA 200 —$/ });
        await maMissing.waitFor();
        assert.match(await maMissing.getAttribute('title'), /Недостаточно непрерывной истории/);
        const rsi = toolbar.locator('[data-indicator-toggle="rsi"]');
        if (await rsi.getAttribute('aria-pressed') !== 'true') await rsi.tap();
        const panel = chart.locator('[data-pane="rsi"] [data-indicator="rsi"]').filter({ hasText: /^RSI \d+ [0-9]/ });
        await panel.waitFor();
        assert.equal(await chart.locator('.tv-lightweight-charts').count(), 1);
        const panes = chart.locator('.chart-pane-legend');
        assert.equal(await panes.count(), 3);
        const style = await toolbar.evaluate(el => ({
          visible: el.clientWidth, contents: el.scrollWidth, count: el.querySelectorAll('button').length,
        }));
        assert.equal(style.count, 11);
        assert.ok(style.visible > 0 && style.visible <= 390);
        if (process.env.EXPECTED_SHA) {
          const expected = process.env.EXPECTED_SHA.slice(0, 12);
          assert.match(await page.locator('aside[aria-label="Тестовая сборка"]').innerText(), new RegExp(expected));
        }
        console.log(JSON.stringify({ local: Boolean(local), asset: key, width: 390, details, ma200: await maMissing.innerText(),
          live: await page.locator('#instrument-chart-status').innerText(), toolbar: style,
          rsi: await panel.innerText(), build: await page.locator('aside[aria-label="Тестовая сборка"]').count() ?
            await page.locator('aside[aria-label="Тестовая сборка"]').innerText() : null }));
        if (process.env.EVIDENCE) await chart.screenshot({ path: path.join(process.env.EVIDENCE, 'live-390-' + key + '.png') });
      }
      assert.deepEqual(errors, []);
    } finally { console.log(JSON.stringify({ network, errors })); }
  } finally { await browser.close(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
