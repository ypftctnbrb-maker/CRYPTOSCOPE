'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const origin = 'http://cryptoscope.test';
const frames = { 5: '5', 15: '15', 30: '30', 60: '60', 240: '240', 360: '360', 1440: 'D', 10080: 'W', 43200: 'M' };
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.css': 'text/css', '.png': 'image/png' };
const monday = Date.parse('2026-11-30T00:00:00Z');
const now = Date.parse('2026-12-04T11:35:30Z');
const bucket = minutes => minutes === 43200 ? Date.UTC(2026, 11, 1)
  : monday + Math.floor((now - monday) / (minutes * 60000)) * minutes * 60000;
const shift = (time, minutes, count) => {
  if (minutes !== 43200) return time + count * minutes * 60000;
  const value = new Date(time);
  return Date.UTC(value.getUTCFullYear(), value.getUTCMonth() + count, 1);
};

async function main() {
  const root = path.resolve(process.env.PREVIEW_ROOT);
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    for (const width of [320, 390, 430, 1920]) {
      const page = await browser.newPage({ viewport: { width, height: width === 1920 ? 1080 : 844 },
        isMobile: width < 500, hasTouch: width < 500, reducedMotion: 'reduce' });
      await page.clock.install({ time: new Date(now) });
      const errors = [], errorsInConsole = [], requests = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => {
        if (message.type() === 'error') errorsInConsole.push(message.text());
      });
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.fulfill({ status: 503 });
        const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname);
        return route.fulfill({ contentType: types[path.extname(file)], body: await fs.readFile(file) });
      });
      const gates = new Map(), sockets = new Map();
      const nodeSeed = JSON.parse(await fs.readFile(path.join(root, 'assets/venue-catalogue.json')));
      for (const scopes of Object.values(nodeSeed.catalogue)) {
        for (const scope of scopes) {
          scope.retrievedAt = new Date(now).toISOString();
          for (const market of scope.markets) {
            if (market.venue !== 'bybit') market.active = false;
            delete market.observedAt;
            delete market.stale;
          }
        }
      }
      await page.route('**/assets/venue-catalogue.json', route => route.fulfill({ json: nodeSeed }));
      await page.addInitScript(() => {
        window.abortedHistory = [];
        const fetcher = window.fetch;
        window.fetch = (resource, options) => {
          if (String(resource).includes('/kline?')) {
            options.signal.addEventListener('abort', () => window.abortedHistory.push(String(resource)));
          }
          return fetcher(resource, options);
        };
      });
      let phase = 'normal';
      let backfillPages = 0;
      let restoreHistory;
      const suspended = new Promise(resolve => { restoreHistory = resolve; });
      await page.route('https://api.bybit.com/**', async route => {
        const url = new URL(route.request().url());
        const symbol = url.searchParams.get('symbol');
        const interval = url.searchParams.get('interval');
        const minutes = Number(Object.keys(frames).find(key => frames[key] === interval)) || 5;
        const period = minutes * 60000;
        const before = Number(url.searchParams.get('end'));
        const reply = rows => route.fulfill({ json: { retCode: 0, result: { list: rows }, time: now } });
        if (!url.pathname.endsWith('/kline')) return reply([]);
        requests.push({ symbol, interval, before, phase, time: await page.evaluate(() => Date.now()) });
        if (phase === 'rate' && minutes === 15) {
          phase = 'rate-wait';
          return route.fulfill({ status: 429, headers: { 'Retry-After': '180', 'Access-Control-Expose-Headers': 'Retry-After' } });
        }
        if (phase === 'older-rate' && minutes === 60 && before) {
          phase = 'older-rate-wait';
          return route.fulfill({ status: 429, headers: { 'Retry-After': '45', 'Access-Control-Expose-Headers': 'Retry-After' } });
        }
        const pending = gates.get(interval);
        if (pending) await pending;
        if (phase === 'reconnect-wait') {
          await suspended;
          if (!before) phase = 'backfill';
        }
        let start = before ? shift(before + 1, minutes, -1) : bucket(minutes);
        let length = before ? 10 : 90;
        if (phase === 'backfill') {
          if (before && (before < bucket(minutes) - 4 * period || ++backfillPages > 1))
            return route.fulfill({ status: 503 });
          length = before ? 1 : 2;
        }
        const close = symbol.startsWith('ETH') ? '210' : '110';
        const open = symbol.startsWith('ETH') ? '200' : '100';
        if (phase === 'normal' && width === 1920 && !before && minutes === 5 && symbol.startsWith('BTC')) start -= 4 * period;
        const rows = Array.from({ length }, (_, i) => [
          String(shift(start, minutes, -i)), open, '220', '80', close, '9',
        ]);
        if (!before && length > 3) {
          rows.splice(5, 1);
          rows.push(rows[2], [String(start - 1000), open, '80', '220', close, '9']);
        }
        return reply(rows).catch(error => {
          if (!pending) throw error;
        });
      });
      await page.routeWebSocket('wss://stream.bybit.com/**', socket => {
        socket.onMessage(message => {
          const topic = JSON.parse(message).args?.[0];
          if (topic) sockets.set(topic, socket);
        });
      });

      await page.goto(origin, { waitUntil: 'domcontentloaded' });
      const chart = page.locator('#instrument-chart');
      const status = page.locator('#instrument-chart-status');
      const hasHistory = (minutes, count) => page.waitForFunction(({ minutes, count }) => {
        const data = document.querySelector('#instrument-chart').dataset;
        return Number(data.interval) === minutes && Number(data.count) >= count && data.coverage === 'rest';
      }, { minutes, count }, { timeout: 8000 });
      const select = minutes => page.locator('#instrument-timeframes [data-minutes="' + minutes + '"]').click();
      await hasHistory(5, 89);
      assert.equal(await chart.getAttribute('data-count'), '89');
      assert.equal(await chart.getAttribute('data-gaps'), '1');
      if (width === 1920) {
        // A failed second page must not discard the first recovered candle.
        await waitFor(() => sockets.has('kline.5.BTCUSDT'));
        phase = 'reconnect-wait';
        await sockets.get('kline.5.BTCUSDT').close();
        await page.clock.fastForward(2000);
        await waitFor(() => requests.filter(request => request.interval === '5' && !request.before).length >= 2);
        restoreHistory();
        await hasHistory(5, 92);
        assert.equal(backfillPages, 2);
        assert.equal(await chart.getAttribute('data-count'), '92');
        assert.equal(await chart.getAttribute('data-gaps'), '2');
        assert.match(await status.innerText(), /часть истории при переподключении недоступна|старые свечи временно недоступны/);
        assert.equal(await chart.getAttribute('data-source'), 'Bybit spot · BTCUSDT');
        phase = 'normal';

        await select(60);
        await hasHistory(60, 89);
        await chart.scrollIntoViewIfNeeded();
        await page.clock.fastForward(700);
        const bounds = await chart.boundingBox();
        await page.mouse.move(bounds.x + bounds.width * 0.35, bounds.y + 80);
        phase = 'older-rate';
        await page.mouse.wheel(-4500, 0);
        await waitFor(() => phase === 'older-rate-wait');
        await status.getByText(/старые свечи временно недоступны/).waitFor();
        const limited = requests.find(request => request.phase === 'older-rate');
        const samePage = request => request.interval === '60' && request.before === limited.before && request.time >= limited.time;
        await page.clock.fastForward(40000);
        assert.equal(requests.filter(samePage).length, 1);
        await page.clock.fastForward(7000);
        await waitFor(() => requests.filter(samePage).length === 2);
        const older = requests.filter(samePage);
        assert.ok(older[1].time - older[0].time >= 45000);
        await hasHistory(60, 99);

        // 429 grace period applies to the reconnect. No second API call before the header expires.
        phase = 'rate';
        await select(15);
        await waitFor(() => phase === 'rate-wait');
        await status.getByText(/переподключение/).waitFor();
        await page.clock.fastForward(179000);
        assert.equal(requests.filter(request => request.interval === '15').length, 1);
        await page.clock.fastForward(3000);
        await hasHistory(15, 89);
        const rate = requests.filter(request => request.interval === '15');
        assert.ok(rate[1].time - rate[0].time >= 180000);
        phase = 'normal';
      }

      for (const minutes of [15, 60, 240, 360, 1440]) {
        await select(minutes);
        await hasHistory(minutes, 89);
        assert.ok(requests.some(request => request.interval === frames[minutes] && !request.before));
      }

      await select(43200);
      await hasHistory(43200, 89);
      assert.match(await status.innerText(), /текущая свеча неполная/);
      assert.equal(await chart.getAttribute('data-gaps'), '1');
      assert.ok(requests.some(request => request.interval === 'M' && request.symbol === 'BTCUSDT'));
      await waitFor(() => sockets.has('kline.M.BTCUSDT'));
      const monthlySocket = sockets.get('kline.M.BTCUSDT');
      const observedAt = await page.evaluate(() => Date.now());
      const sendMonthly = (timestamp, close) => monthlySocket.send(JSON.stringify({
        topic: 'kline.M.BTCUSDT',
        data: [{ start: bucket(43200), timestamp, open: '100', high: '280', low: '90', close, volume: '11' }],
      }));
      sendMonthly(observedAt + 60000, '271');
      sendMonthly(observedAt, '270');
      await status.getByText(/LIVE/).waitFor();
      await page.locator('#instrument-ohlc').getByText(/C 270/).waitFor({ timeout: 5000 });
      assert.match(await page.locator('#instrument-summary').innerText(), /01\.12\.2026, 00:00:00 UTC$/,
        'The monthly summary must show the candle opening time after a live update');
      assert.match(await status.innerText(), /04\.12\.2026, 11:/,
        'The chart status must keep the observation time');
      if (process.env.EVIDENCE) {
        await chart.screenshot({ path: path.join(process.env.EVIDENCE, 'monthly-' + width + '.png') });
      }
      if (width === 1920) {
        await chart.scrollIntoViewIfNeeded();
        const bounds = await chart.boundingBox();
        await page.mouse.move(bounds.x + bounds.width * 0.4, bounds.y + 80);
        await page.clock.fastForward(600);
        await page.mouse.wheel(-4500, 0);
        await hasHistory(43200, 99);
        assert.ok(requests.some(request => request.interval === 'M' && request.before));
      }

      // Change asset and timeframe while the old asset's request is in flight.
      let release;
      gates.set('30', new Promise(resolve => { release = resolve; }));
      await select(30);
      await waitFor(() => requests.some(request => request.interval === '30' && request.symbol === 'BTCUSDT'));
      await page.locator('#instrument-search').fill('Ethereum');
      await select(10080);
      await hasHistory(10080, 89);
      const request = requests.find(row => row.interval === 'W' && row.symbol === 'ETHUSDT');
      assert.ok(request);
      assert.match(await chart.getAttribute('data-source'), /ETHUSDT/);
      const aborted = await page.evaluate(() => window.abortedHistory);
      assert.ok(aborted.some(url => url.includes('BTCUSDT') && url.includes('interval=30')));
      assert.ok(aborted.some(url => url.includes('ETHUSDT') && url.includes('interval=30')) ||
        !requests.some(request => request.symbol === 'ETHUSDT' && request.interval === '30'));
      release();
      gates.delete('30');
      await waitFor(() => sockets.has('kline.W.ETHUSDT'));
      const socket = sockets.get('kline.W.ETHUSDT');
      socket.send(JSON.stringify({ topic: 'kline.W.ETHUSDT', data: [{
        start: bucket(10080), timestamp: await page.evaluate(() => Date.now()), open: '200', high: '280', low: '190', close: '270', volume: '11',
      }] }));
      await status.getByText(/LIVE/).waitFor();
      assert.match(await page.locator('#instrument-ohlc').innerText(), /C 270/);
      assert.equal(await chart.getAttribute('data-latest'), String(bucket(10080) / 1000));
      assert.equal(await chart.getAttribute('data-count'), '89');
      if (width === 1920) {
        await select(43200);
        await hasHistory(43200, 89);
        await waitFor(() => sockets.has('kline.M.ETHUSDT'));
        const january = Date.UTC(2027, 0, 1);
        await page.clock.setSystemTime(january + 10000);
        sockets.get('kline.M.ETHUSDT').send(JSON.stringify({ topic: 'kline.M.ETHUSDT', data: [{
          start: january, timestamp: january + 5000, open: '200', high: '280', low: '190', close: '269', volume: '11',
        }] }));
        await hasHistory(43200, 90);
        assert.equal(await chart.getAttribute('data-latest'), String(january / 1000));
        assert.match(await page.locator('#instrument-ohlc').innerText(), /C 269/);
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.deepEqual(errors, []);
      assert.ok(errorsInConsole.every(error => /429|503|net::ERR_ABORTED/.test(error)), JSON.stringify(errorsInConsole));
      if (process.env.EVIDENCE) {
        await page.locator('#instrument-detail').screenshot({ path: path.join(process.env.EVIDENCE, 'weekly-' + width + '.png') });
      }
      console.log(JSON.stringify({ width, requests, pageErrors: errors, consoleErrors: errorsInConsole }));
      await page.close();
    }
  } finally { await browser.close(); }
}

async function waitFor(predicate) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw Error('Timed out waiting for a browser request or subscription');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
