'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const origin = 'https://cryptoscope.test';
const now = Date.parse('2026-12-04T14:24:50Z');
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
  let allPassed = true;
  try {
    for (const width of (process.env.RED ? [390] : [320, 375, 390, 430, 1920])) {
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
      await page.route('**/assets/venue-catalogue.json', route => route.fulfill({ json: catalogue }));
      let reconnect = false;
      const start = Math.floor(now / 300000) * 300000;
      const barStart = start / 1000;
      const fixtureClose = time => 1700 + .5 * (time - start) / 300000;
      await page.route('https://api.bybit.com/**', route => {
        const { pathname, searchParams } = new URL(route.request().url());
        const end = searchParams.get('end');
        const open = end ? Math.floor(Number(end) / 300000) * 300000 : start + (reconnect ? 300000 : 0);
        const rows = [];
        if (pathname.endsWith('/kline')) {
          requests.push({ end, open });
          for (let i = 0; i < 120 && (open - i * 300000) >= start - 1100 * 300000; i++) {
            const time = open - i * 300000, close = fixtureClose(time);
            rows.push([String(time), String(close - 1), String(close + 5), String(close - 5), String(close), '12']);
          }
        }
        return route.fulfill({ json: { retCode: 0, result: { list: rows }, time: now } });
      });
      await page.routeWebSocket('wss://stream.bybit.com/**', socket => socket.onMessage(message => {
        const topic = JSON.parse(message).args?.[0];
        if (topic) sockets.set(topic, socket);
      }));
      await page.goto(origin);
      const chart = page.locator('#instrument-chart');
      const status = page.locator('#instrument-chart-status');
      const toolbar = page.locator('#instrument-indicator-toolbar');
      const read = text => chart.locator('.chart-pane-legend span').filter({ hasText: text });
      await page.waitForFunction(() => Number(document.querySelector('#instrument-chart').dataset.count) >= 120);
      await status.waitFor();
      const partialOnLoad = (await status.innerText()).includes('текущая свеча неполная');
      const ema = toolbar.locator('[data-indicator-toggle="ema"]');
      await (width < 500 ? ema.tap() : ema.click());
      const visibleTime = () => page.evaluate(() => chartAudit.chart.timeScale().getVisibleRange());
      const initial = await visibleTime();
      const mode = process.env.RED === '1';
      if (mode) await page.waitForTimeout(1250);
      else await page.waitForFunction(() => Number(document.querySelector('#instrument-chart').dataset.count) >= 891, null, { timeout: 15000 });
      const ma = await read(/^MA 200 /).innerText();
      const ema200 = await read(/^EMA 200 /).innerText();
      const count = Number(await chart.getAttribute('data-count'));
      const afterWarm = await visibleTime();
      assert.deepEqual(afterWarm, initial, 'history insertion preserves the visible times');

      const topic = 'kline.5.BTCUSDT';
      const waitSocket = old => new Promise((resolve, reject) => {
        const end = Date.now() + 6000;
        const check = () => sockets.has(topic) && sockets.get(topic) !== old ? resolve(sockets.get(topic))
          : Date.now() > end ? reject(Error('socket timeout')) : setTimeout(check, 35);
        check();
      });
      const push = (socket, time, timestamp, close, confirm = false) => socket.send(JSON.stringify({ topic, data: [{
        start: time, timestamp, open: '1699', high: '2000', low: '1670', close: String(close), volume: '19', confirm,
      }] }));
      const rowAt = time => page.evaluate(time => chartAudit.candles.data().find(row => row.time === time)?.close, time);
      const socket = await waitSocket();
      push(socket, start, now, 1710);
      await page.waitForFunction(time => chartAudit.candles.data().find(row => row.time === time)?.close === 1710, barStart);
      await page.clock.fastForward(15000);
      push(socket, start + 300000, now + 15000, 1720);
      await page.waitForFunction(time => chartAudit.candles.data().at(-1)?.time === time, barStart + 300);
      push(socket, start, now + 14990, 1715, true);
      if (mode) await page.waitForTimeout(200);
      else await page.waitForFunction(time => chartAudit.candles.data().find(row => row.time === time)?.close === 1715, barStart);
      const priorFinal = await rowAt(barStart);
      const beforeReconnect = await visibleTime();
      reconnect = true;
      await socket.close();
      await page.clock.fastForward(2100);
      const replacement = await waitSocket(socket);
      push(replacement, start + 300000, now + 14985, 1705);
      if (mode) await page.waitForTimeout(300);
      else await page.waitForTimeout(250);
      const replayClose = await rowAt(barStart + 300);
      const finalAfterReconnect = await rowAt(barStart);
      push(replacement, start + 300000, now + 16000, 1725);
      await page.waitForFunction(time => chartAudit.candles.data().find(row => row.time === time)?.close === 1725, barStart + 300);
      const afterReconnect = await visibleTime();
      const audit = await page.evaluate(() => ({ mounts: chartAudit.mounts, removes: chartAudit.removes }));
      if (!mode) {
        const rows = await page.evaluate(() => chartAudit.candles.data().slice(-200));
        const expected = rows.reduce((sum, row) => sum + row.close, 0) / 200;
        const value = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 7 }).format(expected);
        assert.equal(await read(/^MA 200 /).innerText(), 'MA 200 ' + value);
        assert.deepEqual(afterReconnect, beforeReconnect);
        assert.deepEqual(audit, { mounts: 1, removes: 0 });
      }
      const observations = { width, partialOnLoad, count, measuredInitialMA200: ma, measuredInitialEMA200: ema200,
        expectedInitialMA200: 'MA 200 ' + new Intl.NumberFormat('ru-RU').format(1700 - .5 * 199 / 2),
        expectedInitialEMA200: 'EMA 200 ' + new Intl.NumberFormat('ru-RU').format(1700 - .5 * 199 / 2),
        priorFinal, finalAfterReconnect, expectedPriorFinal: 1715, replayClose, expectedReplayClose: 1720,
        priorRequests: requests.filter(row => row.end).length, audit, errors, assetFailures,
        sha: await page.locator('aside[aria-label="Тестовая сборка"]').innerText() };
      allPassed &&= partialOnLoad && count >= 891 && ma === observations.expectedInitialMA200 &&
        ema200 === observations.expectedInitialEMA200 && priorFinal === 1715 && finalAfterReconnect === 1715 && replayClose === 1720 &&
        !errors.length && !assetFailures.length;
      console.log(JSON.stringify(observations));
      if (process.env.EVIDENCE) await chart.screenshot({ path: path.join(process.env.EVIDENCE, 'history-' + width + '.png') });
      await page.close();
    }
  } finally { await browser.close(); }
  if (!allPassed) process.exitCode = 1;
}
main().catch(error => { console.error(error); process.exitCode = 1; });
