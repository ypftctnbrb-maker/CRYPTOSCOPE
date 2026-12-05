const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const { chromium, webkit } = require('playwright');

const [workerFile, sha, engine = 'chromium'] = process.argv.slice(2);
if (!workerFile || !/^[a-f0-9]{40}$/.test(sha) || !['chromium', 'webkit'].includes(engine)) {
  throw Error('Usage: node --use-env-proxy browser-worker.cjs <worker.mjs> <sha> [chromium|webkit]');
}

async function open() {
  const { default: worker } = await import(pathToFileURL(workerFile).href);
  const origin = 'https://cryptoscope-worker.test';
  const browser = engine === 'webkit' ? await webkit.launch() : await chromium.launch({
    executablePath: '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    for (const width of [390, 1920]) {
      const page = await browser.newPage({
        viewport: { width, height: width < 500 ? 844 : 1080 }, isMobile: width < 500, hasTouch: width < 500,
        reducedMotion: 'reduce',
      });
      const requests = [], faults = [];
      let proceedWithValuation;
      const valuationGate = new Promise(resolve => { proceedWithValuation = resolve; });
      page.on('pageerror', error => faults.push(error.message));
      await page.route(origin + '/**', async route => {
        const url = route.request().url();
        const response = await worker.fetch(new Request(url));
        const headers = Object.fromEntries(response.headers);
        const body = Buffer.from(await response.arrayBuffer());
        if (url.includes('/market-data/valuation')) await valuationGate;
        if (url.includes('/market-data/')) {
          requests.push({ url, status: response.status, source: headers['x-market-source'], at: Date.now() });
        }
        await route.fulfill({ status: response.status, headers, body });
      });
      await page.route('https://api.coingecko.com/api/v3/simple/price?**', route => route.abort('failed'));
      await page.goto(origin + '/#catalogue', { waitUntil: 'domcontentloaded' });
      assert.match(await page.locator('aside[aria-label="Тестовая сборка"]').innerText(), new RegExp(sha.slice(0, 12)));
      const value = page.locator('#instrument-live-cap');
      const measure = () => page.evaluate(() => {
        const box = node => {
          const { x, y, width, height } = node.getBoundingClientRect();
          return [x + scrollX, y + scrollY, width, height];
        };
        const bar = document.querySelector('.asset-live-values');
        return { bar: box(bar), fields: Array.from(bar.querySelectorAll('dd > *'), box),
          scroll: [scrollX, scrollY], overflow: document.documentElement.scrollWidth > innerWidth };
      });
      await page.waitForFunction(() => {
        const quote = document.querySelector('#instrument-live-price');
        return quote.dataset.asset === 'BTC' && quote.dataset.state === 'fresh';
      }, undefined, { timeout: 5500 }).catch(() => {});
      await page.evaluate(async () => { await document.fonts.ready; });
      const sampledBefore = await measure();
      const before = await value.evaluate(node => ({ text: node.textContent, state: node.dataset.state }));
      proceedWithValuation();
      let problem;
      try {
        await page.waitForFunction(() => {
          const node = document.querySelector('#instrument-live-cap');
          return node?.dataset.state === 'fresh' && node.dataset.transport === 'relay';
        }, undefined, { timeout: 25000 });
      } catch (error) { problem = error.message; }
      const after = await value.evaluate(node => ({ text: node.textContent, ...node.dataset }));
      const sampledAfter = await measure();
      const sameBox = JSON.stringify(sampledBefore) === JSON.stringify(sampledAfter);
      await page.waitForFunction(() => document.querySelector('#instrument-live-price').dataset.state === 'fresh',
        undefined, { timeout: 14000 }).catch(() => {});
      const price = await page.locator('#instrument-live-price').evaluate(node => ({ text: node.textContent, ...node.dataset }));
      const record = { sha, engine, width, before, after, price, sampledBefore, sampledAfter, sameBox, requests, faults, problem };
      console.log(JSON.stringify(record));
      assert.ok(!problem && sameBox);
      assert.deepEqual(faults.filter(error => !/api-pub\.bitfinex\.com\/v2\/trades\/.* (?:access control checks|Load failed)/.test(error)), []);
      assert.equal(after.source, 'CoinGecko');
      assert.equal(after.asset, 'BTC');
      assert.ok(Date.now() - Date.parse(after.at) <= 300000 && Date.parse(after.at) <= Date.now() + 30000);
      assert.ok(requests.some(row => row.status === 200 && row.source === 'coingecko'));
      await page.close();
    }
  } finally { await browser.close(); }
}
open().catch(error => { console.error(error); process.exitCode = 1; });
