'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(process.env.PREVIEW_ROOT || '.');
const origin = 'https://cryptoscope.test';
const now = Date.UTC(2026, 11, 10, 8);
const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };

async function main() {
  const { catalogue } = JSON.parse(await fs.readFile(path.join(root, 'assets/venue-catalogue.json')));
  for (const scopes of Object.values(catalogue)) for (const scope of scopes) {
    for (const m of scope.markets) m.active =
      (m.venue === 'bybit' && m.type === 'spot' && ['BTCUSDT', 'ETHUSDT'].includes(m.id)) ||
      (m.venue === 'bitfinex' && m.type === 'spot' && m.id === 'BTCUSD') ||
      (m.venue === 'hyperliquid' && m.type === 'perp' && ['BTC', 'ETH'].includes(m.id));
  }
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    for (const width of [390, 1920]) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: width === 390 });
      await page.clock.setFixedTime(new Date(now));
      await page.routeWebSocket('**/*', () => {});
      let bybitReads = 0, bitfinexReads = 0;
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin === origin) {
          if (url.pathname === '/assets/venue-catalogue.json') return route.fulfill({ json: { catalogue } });
          const file = path.join(root, url.pathname);
          return route.fulfill({ body: await fs.readFile(file), contentType: types[path.extname(file)] });
        }
        if (url.hostname === 'api.bybit.com') {
          const symbol = url.searchParams.get('symbol');
          const price = symbol === 'BTCUSDT' ? '11' : '7';
          if (url.pathname.endsWith('/recent-trade')) {
            bybitReads++;
            const buy = { execId: 'x', price, size: '1', side: 'Buy', time: String(now - 1000) };
            const sell = { execId: 'y', price, size: '2', side: 'Sell', time: String(now - 2000) };
            return route.fulfill({ json: { retCode: 0, time: now, result: { list: [buy, buy, sell] } } });
          }
          if (url.pathname.endsWith('/tickers'))
            return route.fulfill({ json: { retCode: 0, time: now, result: { list: [{ symbol, lastPrice: price }] } } });
          if (url.pathname.endsWith('/kline')) {
            const begin = Math.floor(now / 300000) * 300000;
            const list = Array.from({ length: 3 }, (_, i) => [String(begin - i * 300000), '10', '12', '9', '11', '2']);
            return route.fulfill({ json: { retCode: 0, time: now, result: { list } } });
          }
        }
        if (url.hostname === 'api-pub.bitfinex.com' && url.pathname === '/v2/trades/tBTCUSD/hist') {
          bitfinexReads++;
          return route.fulfill({ json: [[1, now - 500, '1', '21'], [2, now - 500, '1', '22']] });
        }
        if (url.hostname === 'api.hyperliquid.xyz') {
          const { type, coin, req } = route.request().postDataJSON();
          if (type === 'recentTrades') return route.fulfill({ json: [
            { coin, tid: 1, time: now - 500, px: '11', sz: '2', side: 'A' },
            { coin, tid: 2, time: now - 1500, px: '10', sz: '1', side: 'B' },
            { coin: 'SOL', tid: 3, time: now - 1500, px: '9', sz: '1', side: 'B' },
          ] });
          if (type === 'candleSnapshot') {
            const begin = Math.floor(now / 300000) * 300000;
            return route.fulfill({ json: Array.from({ length: 3 }, (_, i) => ({
              s: req.coin, i: req.interval, t: begin - i * 300000, o: '10', h: '12', l: '9', c: '11', v: '2',
            })) });
          }
          if (type === 'metaAndAssetCtxs') return route.fulfill({ json: [{ universe: [] }, []] });
        }
        return route.fulfill({ status: 503 });
      });
      await page.goto(origin + '/instruments.html');
      await page.locator('[data-market-key="BTC"]').click();
      const check = async (source, instrument, market, unit, span) => {
        const handle = await page.waitForFunction(({ source, instrument, market }) => {
          const raw = document.querySelector('#instrument-metrics span')?.dataset.sourceDiagnostic;
          const result = raw && JSON.parse(raw);
          return result?.source === source && result.instrument === instrument && result.market === market ? result : null;
        }, { source, instrument, market }, { timeout: 9000 });
        const result = await handle.jsonValue();
        assert.equal(result.status, 'partial');
        assert.equal(result.unit, unit);
        assert.equal(result.value.count, 2);
        assert.equal(result.value.observedEnd - result.value.observedStart, span);
        assert.deepEqual(result.coverageIntervals, []);
        assert.match(await page.locator('#instrument-metrics span').first().innerText(), /2 · выборка/);
        assert.match(await page.locator('#instrument-metrics .metric-time').first().innerText(),
          /07:59:58 UTC — .*07:59:59 UTC/, 'Recent trades must visibly show the observed time range');
      };
      await check('bybit', 'BTCUSDT', 'spot', 'BTC', 1000);
      await page.waitForFunction(() => document.querySelector('#instrument-live-price').dataset.state === 'fresh');
      assert.match(await page.locator('#instrument-live-price').innerText(), /11.*USDT/);
      const cap = page.locator('#instrument-live-cap');
      const capStatus = page.locator('#instrument-live-cap-status');
      assert.equal(await cap.getAttribute('data-state'), 'stale');
      const observed = await capStatus.getAttribute('title');
      assert.match(observed, /\d{2}\.\d{2}\.\d{4}, \d{2}:\d{2}:\d{2} UTC/);
      assert.equal(await capStatus.innerText(), 'Устарело · ' + observed,
        'Stale capitalization must visibly show its observation time');
      assert.ok(await capStatus.evaluate(node => node.scrollWidth <= node.clientWidth));
      assert.ok(bitfinexReads > 0, 'the ambiguous USD sample was requested before using the spot ticker');
      assert.equal(bybitReads, 1);
      await page.locator('[data-market-key="ETH"]').click();
      await check('bybit', 'ETHUSDT', 'spot', 'ETH', 1000);
      await page.locator('#instrument-type').selectOption('perp');
      await check('hyperliquid', 'ETH', 'perp', 'ETH', 1000);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      console.log(JSON.stringify({ width, bybitReads, mode: 'synthetic', stages: ['BTC spot', 'ETH spot', 'ETH perp'],
        nativePrice: true, noAttestedCoverage: true, deduplication: true }));
      await page.close();
    }
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
