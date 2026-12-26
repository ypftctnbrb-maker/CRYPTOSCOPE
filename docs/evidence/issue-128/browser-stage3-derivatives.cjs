'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');
const root = path.resolve(process.env.PREVIEW_ROOT || '.');
const origin = 'https://cryptoscope.test';
const now = Date.UTC(2026, 11, 10, 10);
const hour = 3_600_000;
const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };

async function main() {
  const { catalogue } = JSON.parse(await fs.readFile(path.join(root, 'assets/venue-catalogue.json')));
  for (const scopes of Object.values(catalogue)) for (const scope of scopes) {
    for (const m of scope.markets) m.active = (m.venue === 'bybit' &&
      (m.type === 'spot' && ['BTCUSDT', 'ETHUSDT'].includes(m.id) || m.type === 'perp' && m.id === 'BTCUSDT')) ||
      (m.venue === 'hyperliquid' && m.type === 'perp' && m.id === 'ETH');
  }
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    for (const width of [390, 1920]) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: width === 390 });
      await page.clock.install({ time: new Date(now) });
      await page.routeWebSocket('**/*', () => {});
      let oiReads = 0, fundingReads = 0, contextReads = 0;
      let blocked = false, malformedFundingTime = false;
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin === origin) {
          if (url.pathname === '/assets/venue-catalogue.json') return route.fulfill({ json: { catalogue } });
          const file = path.join(root, url.pathname);
          return route.fulfill({ body: await fs.readFile(file), contentType: types[path.extname(file)] });
        }
        if (url.hostname === 'api.bybit.com') {
          const symbol = url.searchParams.get('symbol');
          let list = [];
          if (url.pathname.endsWith('/open-interest')) {
            oiReads++;
            list = [{ symbol, openInterest: '0', timestamp: String(now - 300000) }];
          } else if (url.pathname.endsWith('/funding/history')) {
            fundingReads++;
            if (blocked) return route.fulfill({ status: 429, headers: { 'Retry-After': '240', 'Access-Control-Expose-Headers': 'Retry-After' } });
            list = malformedFundingTime ? [{ symbol, fundingRate: '0.1' },
              { symbol, fundingRate: '0', fundingRateTimestamp: String(now - hour + 1000) }] :
              [{ symbol, fundingRate: '-0.0001', fundingRateTimestamp: String(now - hour) },
              { symbol, fundingRate: '0.0002', fundingRateTimestamp: String(now - 9 * hour) }];
          }
          return route.fulfill({ json: { retCode: 0, time: now, result: { list } } });
        }
        if (url.hostname === 'api.hyperliquid.xyz') {
          const { type } = route.request().postDataJSON();
          if (type === 'metaAndAssetCtxs') {
            contextReads++;
            return route.fulfill({ json: [{ universe: [{ name: 'ETH' }] }, [{ openInterest: '12.25', funding: '0' }]] });
          }
          return route.fulfill({ json: [] });
        }
        return route.fulfill({ status: 503 });
      });
      await page.goto(origin + '/instruments.html');
      await page.locator('[data-market-key="BTC"]').click();
      const rows = page.locator('#instrument-metrics li');
      assert.match(await rows.nth(1).innerText(), /неприменимо к споту/);
      assert.deepEqual([oiReads, fundingReads], [0, 0]);
      const type = page.locator('#instrument-type');
      await type.selectOption('perp');
      const read = async (metric, source, expectedStatus) => {
        const handle = await page.waitForFunction(({ metric, source, expectedStatus }) => {
          const records = Array.from(document.querySelectorAll('#instrument-metrics [data-source-diagnostic]'))
            .map(node => JSON.parse(node.dataset.sourceDiagnostic));
          return records.find(record => record.metric === metric && record.source === source && record.status === expectedStatus);
        }, { metric, source, expectedStatus }, { timeout: 9000 });
        return handle.jsonValue();
      };
      const [oi, funding] = await Promise.all([read('oi', 'bybit', 'healthy'), read('funding', 'bybit', 'healthy')]);
      assert.deepEqual([oi.value, oi.unit, funding.value, funding.derivative.intervalMs], [0, 'BTC', -0.01, 8 * hour]);
      assert.match(await rows.nth(2).innerText(), /расчётная.*8 ч/);
      malformedFundingTime = true;
      await page.clock.fastForward(61000);
      await rows.nth(2).getByText(/период неизвестен/).waitFor({ timeout: 8000 });
      const recovered = await read('funding', 'bybit', 'healthy');
      assert.deepEqual([recovered.value, recovered.asOf, recovered.derivative.intervalMs], [0, now - hour + 1000, null]);
      blocked = true;
      await page.clock.fastForward(61000);
      const limited = await read('funding', 'bybit', 'rate_limited');
      assert.equal(limited.error.code, 429);
      assert.ok(limited.retryAt > now + 240000);
      assert.equal((await read('oi', 'bybit', 'healthy')).value, 0);
      const attempts = fundingReads;
      await page.clock.fastForward(61_000);
      assert.equal(fundingReads, attempts);
      await page.locator('[data-market-key="ETH"]').click();
      const [otherOi, otherFunding] = await Promise.all([read('oi', 'hyperliquid', 'healthy'),
        read('funding', 'hyperliquid', 'healthy')]);
      assert.deepEqual([otherOi.instrument, otherOi.value, otherFunding.value, otherFunding.derivative.intervalMs,
        otherFunding.derivative.timestampKind], ['ETH', 12.25, 0, hour, 'received']);
      assert.match(await rows.nth(2).innerText(), /текущая оценка.*1 ч.*получено/);
      assert.equal(contextReads, 1);
      await type.selectOption('spot');
      assert.match(await rows.nth(1).innerText(), /неприменимо к споту/);
      assert.equal(await rows.nth(2).locator('span').getAttribute('data-source-diagnostic'), null);
      console.log(JSON.stringify({ width, source: 'synthetic', oiReads, fundingReads, sharedHyperliquidReads: contextReads,
        spotSeparate: true, trueZero: true, cooldown: true, noPreviousAssetValue: true }));
      await page.close();
    }
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
