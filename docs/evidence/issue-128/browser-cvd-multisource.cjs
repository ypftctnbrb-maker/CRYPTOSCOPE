'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium, webkit } = require('playwright');

const origin = 'https://cryptoscope.test';
const now = Date.UTC(2026, 11, 8, 12, 0, 32);
const minute = 60_000;
const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml' };
const periods = [5, 15, 30, 60, 240, 360, 1440, 10080];
const root = path.resolve(process.env.PREVIEW_ROOT || '.');

async function review(browser, width, reviewEnabled, statusCode = null) {
  const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: width === 390 });
  const calls = [];
  page.setDefaultTimeout(10000);
  page.on("pageerror", error => console.error(error.message));
  try {
    await page.clock.setFixedTime(new Date(now));
    const catalogue = JSON.parse(await fs.readFile(path.join(root, 'assets/venue-catalogue.json'))).catalogue;
    for (const scopes of Object.values(catalogue)) for (const scope of scopes) {
      for (const market of scope.markets) {
        market.active = market.type === 'spot' && market.venue === 'bitfinex' &&
          ['BTCUSD', 'ETHUSD', 'DOGE:USD', 'DOGEUSD'].includes(market.id);
        if (reviewEnabled && !statusCode && market.venue === 'bitfinex' && market.id === 'BTCUST') {
          market.active = true;
          market.quote = 'USDT'; // Comparable quote in this synthetic test catalogue.
        }
      }
    }
    await page.routeWebSocket('**/*', () => {});
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) {
        if (url.pathname === '/assets/venue-catalogue.json') return route.fulfill({ json: { catalogue } });
        const file = path.join(root, url.pathname);
        let body = await fs.readFile(file);
        if (url.pathname === '/instruments.html' && reviewEnabled)
          body = body.toString('utf8').replace('<body>', '<body data-binance-cvd-review>');
        return route.fulfill({ contentType: types[path.extname(file)], body });
      }
      if (url.hostname === 'api-pub.bitfinex.com' && url.pathname === '/v2/trades/tBTCUST/hist') {
        const end = Number(url.searchParams.get('end'));
        const tradeTime = Math.floor(now / minute) * minute - 1000;
        const start = Number(url.searchParams.get('start'));
        return route.fulfill({ json: start <= tradeTime && tradeTime <= end ? [[999, tradeTime, 1, 7]] : [] });
      }
      if (url.hostname === 'api-pub.bitfinex.com' && /\/v2\/trades\/t(?:BTC|ETH|DOGE).*\/hist/.test(url.pathname)) {
        const start = Number(url.searchParams.get('start'));
        return route.fulfill({ json: start ? [[999, now - 1, 1, 7]] : [] });
      }
      if (url.hostname === 'data-api.binance.vision') {
        const params = url.searchParams;
        assert.equal(url.pathname, '/api/v3/klines');
        calls.push(params.get('symbol'));
        if (statusCode) return route.fulfill({ status: statusCode, headers: { 'retry-after': '60' } });
        const start = Number(params.get('startTime'));
        const total = Number(params.get('limit'));
        assert.ok(total <= 1000);
        const scale = params.get('interval') === '1h' ? 60 : 1;
        const buy = (params.get('symbol') === 'BTCUSDT' ? 7 : 2) * scale;
        return route.fulfill({ json: Array.from({ length: total }, (_, i) => {
          const time = start + i * minute * scale;
          // Fixture provides executed taker quote data independently of OHLC.
          return [time, 100, 100, 100, 100, '4', time + minute * scale - 1,
            String(10 * scale), 2 * scale, '1', String(buy), '0'];
        }) });
      }
      return route.fulfill({ status: 503 });
    });
    const primary = page.locator('#instrument-cvd-primary');
    const usdt = page.locator('#instrument-cvd-additional .cvd-series');
    const option = page.locator('#instrument-cvd-period');
    const navigate = () => page.goto(origin + '/instruments.html');
    const choose = ticker => page.locator('[data-market-key="' + ticker + '"]').click();
    const value = (panel, field) => panel.locator('[data-cvd-' + field + ']');
    const numeric = text => Number(text.replace(/[\s\u00a0\u202f]/g, '').replace('USDT', '').replace(',', '.').replace('−', '-'));
    const wait = async (expected, status) => page.waitForFunction(({ expected, status }) => {
      const field = document.querySelector('#instrument-cvd-additional [data-cvd-value]');
      return field?.dataset.coverage === status && (expected === null ? field.textContent === '—' :
        Number(field.textContent.replace(/[^+\-−\d,]/g, '').replace('−', '-').replace(',', '.')) === expected);
    }, { expected, status }, { timeout: 9000 });
    await navigate();
    await choose('BTC');
    if (!reviewEnabled) {
      await primary.locator('[data-cvd-value][data-coverage="complete"]').waitFor();
      assert.equal(calls.length, 0);
      assert.equal(await usdt.count(), 0);
      return { width, defaultProfileBinanceRequests: calls.length };
    }
    if (statusCode) {
      await wait(null, 'unavailable');
      assert.match(await usdt.locator('[data-cvd-status]').innerText(), /источники сделок недоступны/);
      assert.equal(await usdt.locator('[data-cvd-bar]').isVisible(), false);
      await option.selectOption('900');
      await wait(null, 'unavailable');
      assert.equal(calls.length, 1);
      return { width, statusCode, calls: calls.length };
    }
    const grid = [];
    for (const minutes of periods) {
      await option.selectOption(String(minutes * 60));
      await wait(4 * minutes + 7, 'complete');
      assert.equal(numeric(await value(usdt, 'buy').innerText()), 7 * minutes + 7);
      assert.equal(numeric(await value(usdt, 'sell').innerText()), 3 * minutes);
      assert.equal(await value(usdt, 'value').getAttribute('data-trades'), String(2 * minutes + 1));
      const shares = await usdt.locator('[data-cvd-shares]').innerText();
      const share = (7 * minutes + 7) / (10 * minutes + 7);
      const expectedPercent = share.toLocaleString('ru-RU', { style: 'percent', maximumFractionDigits: 1 });
      assert.ok(shares.includes(expectedPercent), shares);
      assert.match(await usdt.locator('[data-cvd-status]').getAttribute('title'), /Bitfinex.*Binance/);
      assert.equal(await usdt.locator('[data-cvd-bar]').isVisible(), true);
      assert.equal(await primary.locator('[data-cvd-value]').innerText(), '+7 USD');
      assert.match(await usdt.locator('[data-cvd-status]').innerText(), /закрытые минуты UTC/);
      grid.push(4 * minutes + 7);
    }
    const requestCount = calls.length;
    await option.selectOption('300');
    await choose('ETH');
    await wait(-30, 'complete');
    assert.equal(await value(usdt, 'value').getAttribute('data-direction'), 'sell');
    await choose('dogecoin');
    await primary.locator('[data-cvd-value][data-coverage="complete"]').waitFor();
    assert.equal(await usdt.count(), 0);
    assert.equal(calls.some(symbol => symbol !== 'BTCUSDT' && symbol !== 'ETHUSDT'), false);
    await page.reload();
    await choose('BTC');
    assert.equal(await option.inputValue(), 'auto');
    await wait(4 * 5 + 7, 'complete');
    assert.equal(Number(await value(usdt, 'value').getAttribute('data-window-end')) -
      Number(await value(usdt, 'value').getAttribute('data-window-start')), 300000);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    assert.equal(overflow, false);
    return { width, grid, weekCallsDuringEightSelections: requestCount, assetSwitch: true, reload: true, overflow };
  } catch (error) {
    console.error(await page.locator('#instrument-cvd-primary').innerText().catch(() => 'CVD unavailable'));
    throw error;
  } finally {
    await page.close();
  }
}

async function main() {
  const browser = process.env.BROWSER_ENGINE === 'webkit' ? await webkit.launch() :
    await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
      args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    for (const width of [390, 1920]) {
      for (const [enabled, status] of [[false], [true], [true, width === 390 ? 429 : 451]]) {
        console.log(JSON.stringify({ source: 'synthetic', version: browser.version(), ...(await review(browser, width, enabled, status)) }));
      }
    }
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
