'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const origin = 'https://cryptoscope.test';

const contentTypes = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.css': 'text/css' };

async function main() {
  const root = path.resolve(process.env.PREVIEW_ROOT);
  const data = JSON.parse(await fs.readFile(process.env.CHART_ORACLE));
  const now = Date.parse(data.capture.observedAt);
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
      page.setDefaultTimeout(10000);
      await page.clock.install({ time: new Date(now) });
      const errors = [], requests = [], sockets = new Map(), assetFailures = [];
      page.on('pageerror', err => { errors.push(err.message); console.error(err.message); });
      page.on('console', message => { if (message.type() === 'warning') errors.push(message.text()); });
      page.on('response', response => {
        if (response.url().startsWith(origin) && !response.ok()) assetFailures.push(response.url());
      });
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.fulfill({ status: 503 });
        const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname);
        return route.fulfill({ body: await fs.readFile(file), contentType: contentTypes[path.extname(file)] });
      });
      await page.route('**/assets/lightweight-charts-5.3.0.js?*', async route => {
        const source = await fs.readFile(path.join(root, 'assets/lightweight-charts-5.3.0.js'), 'utf8');
        await route.fulfill({ contentType: 'text/javascript', body: source + `
          const library = window.LightweightCharts;
          const audit = window.chartAudit = { mounts: 0, removes: 0, updates: 0 };
          window.LightweightCharts = { ...library, createChart(host, options) {
            const chart = library.createChart(host, options);
            audit.mounts++;
            audit.chart = chart;
            const remove = chart.remove.bind(chart);
            chart.remove = () => { audit.removes++; remove(); };
            const add = chart.addSeries.bind(chart);
            chart.addSeries = (type, ...args) => {
              const series = add(type, ...args);
              if (type === library.CandlestickSeries) {
                audit.candles = series;
                const update = series.update.bind(series);
                series.update = row => { audit.updates++; update(row); };
              }
              return series;
            };
            return chart;
          } };
        ` });
      });
      await page.addInitScript(() => {
        const averages = [7, 14, 28, 50, 100, 200];
        const settings = Object.fromEntries(['sma', 'ema', 'bollinger', 'sar', 'volume', 'mavol', 'macd', 'kdj', 'rsi', 'atr', 'adx']
          .map(id => [id, { enabled: true }]));
        for (const id of ['sma', 'ema']) settings[id].lines = averages.map(period => ({
          enabled: true, period, color: '#c49bef', width: 1,
        }));
        localStorage.setItem('cryptoscope-indicators-v2:' + JSON.stringify(['BTC', 5]), JSON.stringify(settings));
      });
      await page.route('**/assets/venue-catalogue.json', route => route.fulfill({ json: catalogue }));
      await page.route('https://api.bybit.com/**', route => {
        const { pathname, searchParams } = new URL(route.request().url());
        const end = Number(searchParams.get('end')) || Infinity;
        let rows = [];
        if (pathname.endsWith('/kline')) {
          requests.push({ end });
          rows = data.rows.filter(row => row.time * 1000 <= end).slice(-120).reverse()
            .map(row => [row.time * 1000, row.open, row.high, row.low, row.close, row.volume].map(String));
        }
        return route.fulfill({ json: { retCode: 0, result: { list: rows }, time: now } });
      });
      await page.routeWebSocket('wss://stream.bybit.com/**', socket => socket.onMessage(message => {
        const topic = JSON.parse(message).args?.[0];
        if (topic) sockets.set(topic, socket);
      }));
      await page.goto(origin);
      await page.waitForFunction(count => Number(document.querySelector('#instrument-chart').dataset.count) === count &&
        document.querySelectorAll('.chart-pane-legend span').length === 30, data.rows.length, { timeout: 20000 });
      const host = page.locator('#instrument-chart');
      const readings = async time => page.evaluate(time => {
        const { chart, candles } = chartAudit;
        const paneRows = chart.panes().map(pane => ({ pane, top: pane.getHTMLElement().getBoundingClientRect().top }));
        const legendRows = [...document.querySelectorAll('.chart-pane-legend')].map(el => ({
          el, top: el.getBoundingClientRect().top,
        })).sort((a, b) => a.top - b.top);
        if (paneRows.length !== legendRows.length) throw Error('Pane/legend mismatch');
        return paneRows.flatMap(({ pane }, index) => pane.getSeries().filter(series => series !== candles).map((series, slot) => {
          const legend = legendRows[index].el.children[slot];
          return { id: legend.dataset.indicator, text: legend.textContent,
            plotted: series.dataByIndex(chart.timeScale().timeToIndex(time))?.value };
        }));
      }, time);
      const match = async ({ time, values }) => {
        await page.waitForFunction(time => [...document.querySelectorAll('.chart-pane-legend')]
          .every(el => el.dataset.time === String(time)), time);
        const labels = { volume: 'VOL', upper: 'BB ↑', middle: 'BB', lower: 'BB ↓',
          sar: 'SAR', macd: 'MACD', signal: 'Сигнал', histogram: 'Гистограмма',
          k: 'K', d: 'D', j: 'J', rsi: 'RSI 14', atr: 'ATR 14', adx: 'ADX', plus: '+DI', minus: '−DI' };
        const format = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 7 });
        const pending = new Map(Object.entries(values).map(([id, tracks]) => [id, Object.entries(tracks)]));
        let maxError = 0;
        for (const reading of await readings(time)) {
          const [key, expected] = pending.get(reading.id).shift();
          const label = labels[key] ?? key.replace(/^sma(\d+)$/, 'MA $1').replace(/^ema(\d+)$/, 'EMA $1')
            .replace(/^mavol(\d+)$/, 'MAVOL $1');
          assert.equal(reading.text, label + ' ' + format.format(expected), key + ' legend');
          const delta = Math.abs(reading.plotted - expected);
          assert.ok(delta <= 1e-10 + Math.abs(expected) * 1e-8, key + ' native plot delta ' + delta);
          maxError = Math.max(maxError, delta);
        }
        assert.ok([...pending.values()].every(lines => lines.length === 0));
        return maxError;
      };
      const latest = await match(data.last);
      await host.evaluate(el => el.scrollIntoView({ block: 'start' }));
      const box = await host.boundingBox();
      const x = await page.evaluate(time => chartAudit.chart.timeScale().timeToCoordinate(time), data.hover.time);
      assert.ok(x > 0 && x < box.width - 55);
      await page.mouse.move(box.x + x, box.y + 110);
      const hover = await match(data.hover);
      await page.mouse.move(0, 0);
      const topic = 'kline.5.BTCUSDT';
      const socket = sockets.get(topic);
      assert.ok(socket);
      const { bar, values } = data.revision;
      const { time, open, high, low, close, volume } = bar;
      const range = await page.evaluate(() => chartAudit.chart.timeScale().getVisibleLogicalRange());
      const before = await page.evaluate(() => ({ y: scrollY, mounts: chartAudit.mounts, updates: chartAudit.updates }));
      socket.send(JSON.stringify({ topic, data: [{
        start: time * 1000, timestamp: now + 200, open, high, low, close, volume, confirm: false,
      }] }));
      await page.waitForFunction(price => chartAudit.candles.data().at(-1).close === price, close);
      await page.waitForFunction(() => document.querySelector('#instrument-chart-status').textContent.includes('LIVE'));
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const revised = await match({ time, values });
      assert.deepEqual(await page.evaluate(() => chartAudit.chart.timeScale().getVisibleLogicalRange()), range);
      assert.deepEqual(await page.evaluate(() => ({ y: scrollY, mounts: chartAudit.mounts, updates: chartAudit.updates })),
        { ...before, updates: before.updates + 1 });
      assert.deepEqual(errors, []);
      assert.deepEqual(assetFailures, []);
      assert.ok(requests.length >= 8);
      if (process.env.EVIDENCE) await host.screenshot({ path: path.join(process.env.EVIDENCE, 'oracle-' + width + '.png') });
      console.log(JSON.stringify({ width, source: data.capture, candles: data.rows.length, tracks: 30,
        absoluteError: { latest, hover, revised }, errors, assetFailures }));
      await page.close();
    }
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
