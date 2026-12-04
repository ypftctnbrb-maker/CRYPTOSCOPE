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
    for (const width of [320, 390, 430, 1920]) {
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
      for (const id of ['sma', 'ema', 'bollinger', 'rsi', 'macd', 'atr', 'adx']) await indicator(id).check();
      await page.waitForFunction(() => document.querySelectorAll('.chart-indicator-pane[data-ready="true"]').length === 4);
      assert.match(await row('sma').innerText(), /SMA 200/);
      const sma = row('sma').locator('input[type=text]');
      await sma.fill('200,200');
      assert.equal(await sma.getAttribute('aria-invalid'), 'true');
      await sma.fill('3,20,50');
      await row('sma').getByText(/SMA 3 \d/).waitFor();
      await indicator('volume').uncheck();

      const beforeLive = await row('rsi').innerText();
      assert.ok(sockets.has('kline.M.BTCUSDT'));
      sockets.get('kline.M.BTCUSDT').send(JSON.stringify({ topic: 'kline.M.BTCUSDT', data: [{
        start: month, timestamp: now + 100000, open: '999', high: '1250', low: '990', close: '1120', volume: '23',
      }] }));
      await page.waitForFunction(previous => document.querySelector('[data-indicator-toggle="rsi"]').closest('div').innerText !== previous, beforeLive);
      assert.equal(await chart.getAttribute('data-count'), '240');

      const mode = tools.locator('[data-draw-mode]');
      async function mark(type, positions) {
        await mode.selectOption(type);
        await chart.scrollIntoViewIfNeeded();
        const box = await chart.boundingBox();
        for (const position of positions) {
          const x = box.x + box.width * position;
          const y = box.y + 100 + position * 50;
          if (width < 500) await page.touchscreen.tap(x, y);
          else await page.mouse.click(x, y);
        }
        await tools.getByText('Разметка сохранена').waitFor({ timeout: 4000 });
      }
      await mark('horizontal', [0.22]);
      await mark('trend', [0.25, 0.52]);
      await mark('fibonacci', [0.21, 0.56]);
      assert.equal(await tools.getAttribute('data-drawings'), '3');
      await tools.locator('[data-drawing-list]').selectOption('1');
      await tools.locator('[data-remove-drawing]').click();
      assert.equal(await tools.getAttribute('data-drawings'), '2');
      await timeframe(5).click();
      await waitChart(5);
      assert.equal(await tools.getAttribute('data-drawings'), '0');
      assert.equal(await indicator('sma').isChecked(), false);
      await timeframe(43200).click();
      await waitChart(43200);
      assert.equal(await tools.getAttribute('data-drawings'), '2');
      assert.equal(await indicator('sma').isChecked(), true);
      assert.equal(await sma.inputValue(), '3,20,50');
      assert.equal(await indicator('volume').isChecked(), false);
      assert.equal(await page.locator('#instrument-live-price').getAttribute('data-asset'), 'BTC');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      if (process.env.EVIDENCE) {
        await chart.screenshot({ path: path.join(process.env.EVIDENCE, 'tools-chart-' + width + '.png') });
        await page.locator('#instrument-indicator-panes').screenshot({ path: path.join(process.env.EVIDENCE, 'tools-panes-' + width + '.png') });
      }

      await page.locator('#instrument-search').fill('Ethereum');
      await waitChart(43200, 'ETHUSDT');
      assert.equal(await tools.getAttribute('data-drawings'), '0');
      assert.equal(await indicator('rsi').isChecked(), false);
      await page.locator('#instrument-search').fill('Bitcoin');
      await waitChart(43200);
      assert.equal(await tools.getAttribute('data-drawings'), '2');
      await tools.locator('[data-reset-drawings]').click();
      assert.equal(await tools.getAttribute('data-drawings'), '0');

      const performance = await page.evaluate(async () => {
        const { indicatorSeries, indicatorDefinitions, validateIndicator } = await import('/assets/technical-indicators.mjs');
        const bars = Array.from({ length: 3000 }, (_, i) => {
          const price = 1000 + i / 10 + Math.sin(i / 10) * 15;
          return { time: Date.UTC(1970, i + 1, 1) / 1000, open: price, high: price + 1, low: price - 1, close: price, volume: 100 };
        });
        const actual = globalThis.performance;
        const timings = [];
        for (let run = 0; run < 12; run++) {
          const start = actual.now();
          for (const [id, definition] of Object.entries(indicatorDefinitions)) {
            const params = validateIndicator(id, definition.parameters.map(parameter => parameter.initial));
            const series = indicatorSeries(bars, 43200, id, params);
            if (!series.length || series.some(line => line.points.length !== bars.length)) {
              throw Error('Benchmark did not calculate every input candle');
            }
          }
          timings.push(actual.now() - start);
        }
        return { bars: bars.length, calculationMs: timings.sort((a, b) => a - b) };
      });
      assert.deepEqual(errors, []);
      assert.ok(requests.some(item => item.symbol === 'ETHUSDT' && item.interval === 'M'));
      console.log(JSON.stringify({ width, touch: width < 500, errors, performance }));
      await page.close();
    }
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
