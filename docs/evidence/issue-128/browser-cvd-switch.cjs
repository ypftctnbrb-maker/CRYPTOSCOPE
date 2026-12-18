'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const origin = 'https://cryptoscope.test';
const now = Date.UTC(2026, 11, 7, 12);
const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml' };

async function main() {
  const root = path.resolve(process.env.PREVIEW_ROOT);
  const catalogue = JSON.parse(await fs.readFile(path.join(root, 'assets/venue-catalogue.json')));
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    for (const width of [390, 1920]) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: width === 390, hasTouch: width === 390 });
      await page.clock.setFixedTime(new Date(now));
      const waiting = new Map();
      for (const duration of [5, 30]) {
        const start = now - duration * 60000;
        const gate = { requested: false };
        gate.promise = new Promise(resolve => { gate.release = resolve; });
        waiting.set(String(start), gate);
      }
      await page.addInitScript(() => {
        window.cvdAborted = [];
        window.cvdPendingTimeouts = new Set();
        const set = window.setTimeout, clear = window.clearTimeout;
        window.setTimeout = (callback, wait, ...args) => {
          const timer = set((...values) => {
            cvdPendingTimeouts.delete(timer);
            callback(...values);
          }, wait, ...args);
          cvdPendingTimeouts.add(timer);
          return timer;
        };
        window.clearTimeout = timer => { cvdPendingTimeouts.delete(timer); clear(timer); };
        const original = window.fetch;
        window.fetch = (url, options) => {
          if (String(url).includes('/trades/tBTCUSD/hist?start=')) {
            options.signal.addEventListener('abort', () => cvdAborted.push(new URL(url).searchParams.get('start')), { once: true });
          }
          return original(url, options);
        };
      });
      const nmrSockets = [];
      let repair = false;
      let repairResponses = 0;
      const activeSockets = new Set();
      let maxSockets = 0, opens = 0, closes = 0;
      await page.routeWebSocket('**/*', socket => {
        activeSockets.add(socket);
        opens++;
        maxSockets = Math.max(maxSockets, activeSockets.size);
        socket.onClose(() => { if (activeSockets.delete(socket)) closes++; });
        socket.onMessage(message => {
        if (typeof message !== 'string' || !message.startsWith('{')) return;
        const { op, args } = JSON.parse(message);
        if (op === 'subscribe' && args?.some(arg => arg.channel === 'trades-all' && arg.instId === 'NMR-USDT')) {
          nmrSockets.push(socket);
        }
        });
      });
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin === origin) {
          if (url.pathname === '/assets/venue-catalogue.json') return route.fulfill({ json: catalogue });
          const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname);
          return route.fulfill({ contentType: types[path.extname(file)], body: await fs.readFile(file) });
        }
        if (url.pathname === '/v2/trades/tBTCUSD/hist') {
          const gate = waiting.get(url.searchParams.get('start'));
          if (gate) {
            gate.requested = true;
            await gate.promise;
          }
          return route.fulfill({ json: [[42, now - 1, 1, gate ? 999 : 7]] }).catch(error => {
            if (!gate) throw error;
          });
        }
        if (url.pathname.endsWith('/market/history-trades') && url.searchParams.get('instId') === 'NMR-USDT') {
          if (repair) repairResponses++;
          return route.fulfill({ json: { code: '0', data: repair
            ? [{ instId: 'NMR-USDT', tradeId: 'repair', ts: String(now + 10000), px: '4', sz: '1', side: 'buy' }]
            : [{ instId: 'NMR-USDT', tradeId: 'nmr', ts: String(now - 1), px: '11', sz: '2', side: 'buy' }],
          } });
        }
        if (url.hostname === 'www.okx.com') return route.fulfill({ json: { code: '0', data: [] } });
        return route.fulfill({ status: 503 });
      });
      const waitRequest = async duration => {
        const gate = waiting.get(String(now - duration * 60000));
        for (let attempts = 0; attempts < 120 && !gate.requested; attempts++) {
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        assert.equal(gate.requested, true);
      };
      const waitValue = (value, partial = false) => page.waitForFunction(({ value, partial }) => {
        const displayed = document.querySelector('#instrument-cvd-value').textContent;
        const detail = document.querySelector('#instrument-cvd-status').textContent;
        return partial ? displayed === '—' && detail.includes('частичная сумма ' + value) : displayed === value;
      }, { value, partial });
      const period = page.locator('#instrument-cvd-period');
      await page.goto(origin + '/instruments.html');
      await page.locator('[data-market-key="BTC"]').click();
      await waitRequest(5);
      await page.locator('#instrument-timeframes [data-minutes="15"]').click();
      assert.equal(await period.inputValue(), 'auto');
      await waitValue('+7 USD');
      waiting.get(String(now - 300000)).release();
      await period.selectOption('1800');
      await waitRequest(30);
      await page.locator('#instrument-search').fill('Numeraire');
      await page.locator('[data-market-key="numeraire"]').click();
      await waitValue('+22 USDT', true);
      waiting.get(String(now - 1800000)).release();
      const aborted = (await page.evaluate(() => window.cvdAborted)).filter(start => waiting.has(start));
      assert.deepEqual(aborted, [String(now - 300000), String(now - 1800000)]);
      assert.equal(await page.locator('#instrument-cvd-value').getAttribute('data-coverage'), 'partial');
      assert.equal(await page.locator('#instrument-cvd-value').innerText(), '—');
      const waitSockets = async (count) => {
        for (let attempts = 0; attempts < 160 && nmrSockets.length < count; attempts++) {
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        assert.ok(nmrSockets.length >= count);
      };
      await waitSockets(1);
      const late = JSON.stringify({ arg: { channel: 'trades-all', instId: 'NMR-USDT' },
        data: [{ instId: 'NMR-USDT', tradeId: 'late', ts: String(now - 1000), px: '11', sz: '1', side: 'buy' }] });
      nmrSockets.at(-1).send(late);
      nmrSockets.at(-1).send(late);
      await waitValue('+33 USDT', true);

      // Restore after a socket gap. REST intentionally returns only the missed
      // trade. Both earlier observations must survive together with the repair.
      const previousConnections = nmrSockets.length;
      await page.clock.setFixedTime(new Date(now + 12000));
      repair = true;
      await nmrSockets.at(-1).close();
      await waitSockets(previousConnections + 1);
      await waitValue('+37 USDT', true);
      assert.ok(repairResponses > 0);
      assert.equal(await page.locator('#instrument-cvd-value').getAttribute('data-coverage'), 'partial');
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Performance.enable');
      const measure = async () => {
        await cdp.send('HeapProfiler.collectGarbage');
        const { metrics } = await cdp.send('Performance.getMetrics');
        return { ...Object.fromEntries(metrics.filter(x => ['Nodes', 'JSEventListeners', 'JSHeapUsedSize'].includes(x.name))
          .map(x => [x.name, x.value])), timers: await page.evaluate(() => cvdPendingTimeouts.size), ws: activeSockets.size };
      };
      const before = await measure();
      const count = Number(process.env.CVD_STRESS_SWITCHES || 0);
      for (let i = 0; i < count; i++) {
        const btc = i % 2 === 0;
        await page.locator('#instrument-search').fill(btc ? 'Bitcoin' : 'Numeraire');
        await page.locator(btc ? '[data-market-key="BTC"]' : '[data-market-key="numeraire"]').click();
        await page.locator('#instrument-timeframes [data-minutes="5"]').click();
        await page.locator('#instrument-timeframes [data-minutes="15"]').click();
        await page.locator('#instrument-theme').click();
        assert.equal(await period.inputValue(), '1800');
      }
      const after = await measure();
      await page.goto('about:blank');
      for (let attempt = 0; attempt < 100 && activeSockets.size; attempt++) await new Promise(r => setTimeout(r, 20));
      assert.equal(activeSockets.size, 0);
      assert.equal(opens, closes);
      await cdp.detach();
      console.log(JSON.stringify({ source: 'synthetic', width, aborted, newPeriod: '+7 USD', newAsset: '+22 USDT',
        afterRepeatedLateTrade: '+33 USDT', afterReconnect: '+37 USDT', repairResponses,
        count, before, after, opens, closes, maxSockets, activeAfterNavigation: activeSockets.size }));
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
