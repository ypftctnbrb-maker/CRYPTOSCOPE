'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const origin = 'https://cryptoscope.test';
const now = Date.parse('2026-12-04T14:20:00Z');
const month = Date.UTC(2026, 11, 1);
const contentTypes = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.css': 'text/css' };

async function main() {
  const root = path.resolve(process.env.PREVIEW_ROOT);
  const catalogue = JSON.parse(await fs.readFile(path.join(root, 'assets/venue-catalogue.json')));
  for (const scopes of Object.values(catalogue.catalogue)) {
    for (const scope of scopes) {
      for (const market of scope.markets) {
        if (market.venue !== 'bybit') market.active = false;
      }
    }
  }
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    for (const width of [390, 1920]) {
      const page = await browser.newPage({ viewport: { width, height: width === 1920 ? 1080 : 844 },
        isMobile: width < 500, hasTouch: width < 500 });
      await page.clock.install({ time: new Date(now) });
      const errors = [], requests = [], sockets = new Map();
      page.on('pageerror', err => errors.push(err.message));
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.fulfill({ status: 503 });
        const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname);
        return route.fulfill({ body: await fs.readFile(file), contentType: contentTypes[path.extname(file)] });
      });
      await page.route('**/assets/venue-catalogue.json', route => route.fulfill({ json: catalogue }));
      await page.route('https://api.bybit.com/**', route => {
        const { pathname, searchParams } = new URL(route.request().url());
        const interval = searchParams.get('interval');
        const symbol = searchParams.get('symbol');
        let rows = [];
        if (pathname.endsWith('/kline')) {
          requests.push({ symbol, interval, end: searchParams.get('end') });
          const width = 300000;
          const bucket = Math.floor(now / width) * width;
          rows = Array.from({ length: 240 }, (_, i) => {
            const time = interval === 'M' ? Date.UTC(2026, 11 - i, 1) : bucket - i * width;
            const close = 1000 - i * 3 + Math.sin(i / 2) * 30;
            return [String(time), String(close - 1), String(close + 6), String(close - 7), String(close), '11'];
          });
        }
        return route.fulfill({ json: { retCode: 0, result: { list: rows }, time: now } });
      });
      await page.routeWebSocket('wss://stream.bybit.com/**', socket => socket.onMessage(message => {
        const topic = JSON.parse(message).args?.[0];
        if (topic) sockets.set(topic, socket);
      }));
      await page.goto(origin);
      const chart = page.locator('#instrument-chart');
      const tools = page.locator('#instrument-chart-tools');
      const indicator = id => tools.locator('[data-indicator-toggle="' + id + '"]');
      const row = id => indicator(id).locator('xpath=../..');
      const timeframe = minutes => page.locator('[data-minutes="' + minutes + '"]');
      const waitChart = (minutes, pair = 'BTCUSDT') => page.waitForFunction(({ minutes, pair }) => {
        const { dataset } = document.querySelector('#instrument-chart');
        return Number(dataset.interval) === minutes && dataset.source?.includes(pair) && Number(dataset.count) === 240;
      }, { minutes, pair });
      await waitChart(5);
      assert.equal(await tools.getAttribute('open'), null);
      assert.equal(await page.locator('.chart-indicator-pane').count(), 0);
      await timeframe(43200).click();
      await waitChart(43200);
      await tools.locator('summary').click();
      await indicator('rsi').check();
      await page.locator('.chart-indicator-pane canvas').first().waitFor();
      const red = await page.evaluate(() => ({ lib: LightweightCharts.version(),
        shortcutCount: document.querySelectorAll('#instrument-indicator-toolbar button').length,
        configured: [...document.querySelectorAll('[data-indicator-toggle]')].map(el => el.dataset.indicatorToggle),
        rsiWithinPriceHost: !!document.querySelector('#instrument-chart [data-indicator=rsi]'),
        separateChartCards: document.querySelectorAll('#instrument-indicator-panes section').length,
        chartRoots: document.querySelectorAll('.tv-lightweight-charts').length,
        banner: document.querySelector('aside[aria-label="Тестовая сборка"]').innerText }));
      assert.equal(red.shortcutCount, 0);
      assert.equal(red.separateChartCards, 1);
      assert.equal(red.rsiWithinPriceHost, false);
      assert.equal(red.chartRoots, 2);
      assert.ok(['sar','kdj','mavol'].every(id => !red.configured.includes(id)));
      const before = await row('rsi').innerText();
      await chart.locator('canvas').first().evaluate(el => { el.dataset.redMount = 'initial'; });
      const socket = sockets.get('kline.M.BTCUSDT');
      assert.ok(socket);
      socket.send(JSON.stringify({ topic: 'kline.M.BTCUSDT', data: [{
        start: month, timestamp: now + 100000, open: '999', high: '1250', low: '990', close: '1120', volume: '23',
      }] }));
      await page.waitForFunction(before => document.querySelector('[data-indicator-toggle="rsi"]').closest('div').innerText !== before, before);
      red.samePriceCanvasAfterLive = await chart.locator('canvas').first().getAttribute('data-red-mount') === 'initial';
      red.candlesAfterLive = Number(await chart.getAttribute('data-count'));
      assert.equal(red.samePriceCanvasAfterLive, true);
      assert.equal(red.candlesAfterLive, 240);
      assert.deepEqual(errors, []);
      await page.locator('#instrument-price-heading').scrollIntoViewIfNeeded();
      await page.locator('#instrument-chart').screenshot({ path: process.env.EVIDENCE + '/red-' + width + '.png' });
      console.log(JSON.stringify({ width, ...red, errors }));
      await page.close();
    }
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
