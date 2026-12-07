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
        const original = window.fetch;
        window.fetch = (url, options) => {
          if (String(url).includes('/trades/tBTCUSD/hist?start=')) {
            options.signal.addEventListener('abort', () => cvdAborted.push(new URL(url).searchParams.get('start')), { once: true });
          }
          return original(url, options);
        };
      });
      await page.routeWebSocket('**/*', () => {});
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
          return route.fulfill({ json: { code: '0', data: [
            { instId: 'NMR-USDT', tradeId: 'nmr', ts: String(now - 1), px: '11', sz: '2', side: 'buy' },
          ] } });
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
      const waitValue = value => page.waitForFunction(value =>
        document.querySelector('#instrument-cvd-value').textContent === value, value);
      const period = page.locator('#instrument-cvd-period');
      await page.goto(origin);
      await waitRequest(5);
      await period.selectOption('900');
      await waitValue('+7 USD');
      waiting.get(String(now - 300000)).release();
      await period.selectOption('1800');
      await waitRequest(30);
      await page.locator('#instrument-search').fill('Numeraire');
      await page.locator('[data-market-key="numeraire"]').click();
      await waitValue('+22 USDT');
      waiting.get(String(now - 1800000)).release();
      const aborted = (await page.evaluate(() => window.cvdAborted)).filter(start => waiting.has(start));
      assert.deepEqual(aborted, [String(now - 300000), String(now - 1800000)]);
      assert.equal(await page.locator('#instrument-cvd-value').getAttribute('data-coverage'), 'partial');
      assert.equal(await page.locator('#instrument-cvd-value').innerText(), '+22 USDT');
      console.log(JSON.stringify({ source: 'synthetic', width, aborted, newPeriod: '+7 USD', newAsset: '+22 USDT' }));
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
