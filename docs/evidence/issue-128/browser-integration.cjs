'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium, webkit } = require('playwright');

const origin = 'https://cryptoscope.test';
const now = Date.UTC(2026, 11, 4, 14, 20);
const monday = Date.UTC(2026, 10, 30);
const day = 86400000;
const grids = [
  [5, '5'], [15, '15'], [30, '30'], [60, '60'], [120, '120'], [240, '240'],
  [360, '360'], [720, '720'], [1440, 'D'], [4320, 'D'], [10080, 'W'], [43200, 'M'],
];
const contentTypes = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.css': 'text/css', '.txt': 'text/plain' };
const numberFormat = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 7 });

function fixtureCandles(interval, isEther) {
  const minutes = interval === 'D' ? 1440 : interval === 'W' ? 10080 : Number(interval);
  const period = minutes * 60000;
  const anchor = interval === 'W' ? monday : 0;
  const last = anchor + Math.floor((now - anchor) / period) * period;
  return Array.from({ length: isEther ? 2 : 120 }, (_, i) => {
    const time = interval === 'M' ? Date.UTC(2026, 11 - i, 1) : last - i * period;
    const close = (isEther ? 210 : 500) - i;
    return [time, close - 1, close + 2, close - 3, close, 9].map(String);
  });
}

async function main() {
  const root = path.resolve(process.env.PREVIEW_ROOT);
  const evidence = process.env.EVIDENCE;
  const interactive = process.argv.includes('--interactive');
  const engine = process.env.BROWSER_ENGINE || 'chromium';
  assert.ok(['chromium', 'webkit'].includes(engine));
  const catalogue = JSON.parse(await fs.readFile(path.join(root, 'assets/venue-catalogue.json')));
  for (const scopes of Object.values(catalogue.catalogue)) {
    for (const scope of scopes) {
      scope.retrievedAt = new Date(now).toISOString();
      for (const market of scope.markets) {
        if (market.venue !== 'bybit') market.active = false;
        delete market.observedAt;
        delete market.stale;
      }
    }
  }
  const browser = engine === 'webkit' ? await webkit.launch({ headless: !interactive }) : await chromium.launch({
    headless: !interactive,
    executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    for (const width of interactive ? [1280] : [390, 1920]) {
      const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 1080 },
        isMobile: width === 390, hasTouch: width === 390, reducedMotion: 'reduce' });
      await page.clock.setFixedTime(new Date(now));
      const requests = [], blocked = [], sockets = [], errors = [], consoleErrors = [], assetFailures = [];
      const oiRows = {
        BTCUSDT: [{ symbol: 'BTCUSDT', openInterest: '125.5', timestamp: String(now - 16 * 60_000) }],
        ETHUSDT: [{ symbol: 'ETHUSDT', openInterest: '0', timestamp: String(now - 5 * 60_000) }],
      };
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
      page.on('response', response => {
        if (response.url().startsWith(origin) && !response.ok()) assetFailures.push(response.url());
      });
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) {
          blocked.push(url.hostname);
          return route.fulfill({ status: 503 });
        }
        if (url.pathname === '/assets/venue-catalogue.json') return route.fulfill({ json: catalogue });
        const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname);
        return route.fulfill({ contentType: contentTypes[path.extname(file)], body: await fs.readFile(file) });
      });
      await page.route('https://api.bybit.com/**', route => {
        const { pathname, searchParams } = new URL(route.request().url());
        const interval = searchParams.get('interval');
        const category = searchParams.get('category');
        const symbol = searchParams.get('symbol');
        const isEther = symbol === 'ETHUSDT';
        requests.push({ endpoint: pathname, category, symbol, interval });
        let list = [];
        if (pathname.endsWith('/kline') && ['BTCUSDT', 'ETHUSDT'].includes(symbol)) {
          list = fixtureCandles(interval, isEther);
        }
        if (pathname.endsWith('/recent-trade') && ['BTCUSDT', 'ETHUSDT'].includes(symbol)) {
          list = [{ execId: symbol + '-buy', size: '2', time: String(now - 1000), price: isEther ? '210' : '500', side: 'Buy' },
            { execId: symbol + '-sell', size: '1', time: String(now - 2000), price: isEther ? '210' : '500', side: 'Sell' }];
        }
        if (pathname.endsWith('/open-interest')) {
          list = oiRows[symbol] ?? [];
        }
        if (pathname.endsWith('/funding/history') && ['BTCUSDT', 'ETHUSDT'].includes(symbol)) {
          list = [{ fundingRate: isEther ? '0' : '-0.00025', fundingRateTimestamp: String(now - 3600000) }];
        }
        return route.fulfill({ json: { retCode: 0, result: { list }, time: now } });
      });
      await page.routeWebSocket('**/*', socket => sockets.push(socket.url()));
      await page.goto(origin);
      const chart = page.locator('#instrument-chart');
      const waitHistory = (minutes, source) => page.waitForFunction(({ minutes, source }) => {
        const { dataset } = document.querySelector('#instrument-chart');
        return dataset.source === source && Number(dataset.interval) === minutes && dataset.coverage === 'rest';
      }, { minutes, source });
      if (interactive) {
        await waitHistory(5, 'Bybit spot · BTCUSDT');
        console.log('Local preview with synthetic BTC/ETH observations. Close the tab to exit.');
        await page.waitForEvent('close', { timeout: 0 });
        break;
      }
      const cvd = page.locator('#instrument-cvd-value');
      await page.waitForFunction(() => document.querySelector('#instrument-cvd-status').textContent.includes('частичная сумма +500 USDT'));
      assert.equal(await cvd.getAttribute('data-coverage'), 'partial');
      const readout = (indicator, period) => chart.locator('[data-indicator="' + indicator + '"]')
        .filter({ hasText: new RegExp('^' + (indicator === 'sma' ? 'MA' : 'EMA') + ' ' + period + ' ') });
      const selectFrame = async minutes => {
        await page.locator('#instrument-timeframes [data-minutes="' + minutes + '"]').click();
        await page.mouse.move(0, 0);
      };
      const metric = name => page.locator('#instrument-metrics li').filter({ hasText: new RegExp('^' + name) });
      const readMetric = async (kind, instrument, windowEnd) => {
        const handle = await page.waitForFunction(({ kind, instrument, windowEnd }) => {
          for (const span of document.querySelectorAll('#instrument-metrics [data-source-diagnostic]')) {
            const observation = JSON.parse(span.dataset.sourceDiagnostic);
            if (observation.metric === kind && observation.instrument === instrument && observation.windowEnd === windowEnd) {
              return { observation, value: span.textContent, time: span.parentElement.querySelector('small').textContent };
            }
          }
          return false;
        }, { kind, instrument, windowEnd }, { timeout: 9000 });
        const result = await handle.jsonValue();
        await handle.dispose();
        assert.equal(result.observation.source, 'bybit', kind);
        assert.equal(result.observation.market, 'perp', kind);
        return result;
      };
      const renderedGrids = [];
      for (const [minutes, interval] of grids) {
        if (minutes !== 5) await selectFrame(minutes);
        await waitHistory(minutes, 'Bybit spot · BTCUSDT');
        assert.ok(requests.some(row => row.symbol === 'BTCUSDT' && row.interval === interval));
        assert.match(await page.locator('#instrument-ohlc').innerText(), /C 500$/);
        // The mean of closes 451 through 500 is their midpoint. The daily
        // fixture can only supply 40 three-day bars, below the 50-bar warmup.
        const expected = minutes === 4320 ? '—' : numberFormat.format((500 + 451) / 2);
        assert.equal(await readout('sma', 50).innerText(), 'MA 50 ' + expected);
        renderedGrids.push({ minutes, request: interval, close: 500,
          count: Number(await chart.getAttribute('data-count')), ma50: await readout('sma', 50).innerText() });
      }
      await selectFrame(5);
      await waitHistory(5, 'Bybit spot · BTCUSDT');
      await page.locator('[data-indicator-toggle="ema"]').click();
      const expectedAverage = numberFormat.format((500 + 451) / 2);
      assert.equal(await readout('ema', 50).innerText(), 'EMA 50 ' + expectedAverage);
      assert.equal(await readout('sma', 200).innerText(), 'MA 200 —');
      assert.match(await metric('OI').innerText(), /неприменимо к споту/);
      assert.match(await metric('Funding').innerText(), /неприменимо к споту/);
      assert.ok(!requests.some(row => /open-interest|funding/.test(row.endpoint)));
      await page.locator('#instrument-type').selectOption('perp');
      await waitHistory(5, 'Bybit linear · BTCUSDT');
      const stale = await readMetric('oi', 'BTCUSDT', now);
      assert.deepEqual([stale.observation.status, stale.observation.value, stale.observation.unit,
        stale.observation.asOf, stale.observation.freshFor, stale.observation.derivative.timestampKind],
        ['stale', null, 'BTC', now - 960_000, 900_000, 'source']);
      assert.equal(stale.value, ' · — · устарело · Бессрочный фьючерс');
      assert.equal(stale.time, '04.12.2026, 14:04:00 UTC');
      const btcFunding = await readMetric('funding', 'BTCUSDT', now);
      assert.deepEqual([btcFunding.observation.status, btcFunding.observation.value], ['healthy', -0.025]);
      assert.equal(btcFunding.value, ' · -0,025 % · Бессрочный фьючерс');
      const btcDerivatives = await page.locator('#instrument-metrics').allInnerTexts();
      if (evidence) await page.locator('#instrument-metrics').screenshot({ path: path.join(evidence, engine + '-btc-perp-' + width + '.png') });
      const freshEnd = now + 1000;
      const freshTime = freshEnd - 900_000;
      oiRows.BTCUSDT[0].timestamp = String(freshTime);
      await page.clock.setFixedTime(new Date(freshEnd));
      await selectFrame(15);
      await waitHistory(15, 'Bybit linear · BTCUSDT');
      const fresh = await readMetric('oi', 'BTCUSDT', freshEnd);
      assert.deepEqual([fresh.observation.status, fresh.observation.value, fresh.observation.unit, fresh.observation.asOf],
        ['healthy', 125.5, 'BTC', freshTime]);
      assert.equal(fresh.value, ' · 125,5 BTC · Бессрочный фьючерс');
      assert.equal(fresh.time, '04.12.2026, 14:05:01 UTC');
      await page.locator('#instrument-search').fill('Ethereum');
      await page.mouse.move(0, 0);
      await waitHistory(15, 'Bybit linear · ETHUSDT');
      const zero = await readMetric('oi', 'ETHUSDT', freshEnd);
      assert.deepEqual([zero.observation.status, zero.observation.value, zero.observation.unit, zero.observation.asOf],
        ['healthy', 0, 'ETH', now - 300_000]);
      assert.equal(zero.value, ' · 0 ETH · Бессрочный фьючерс');
      assert.equal(zero.time, '04.12.2026, 14:15:00 UTC');
      const ethFunding = await readMetric('funding', 'ETHUSDT', freshEnd);
      assert.deepEqual([ethFunding.observation.status, ethFunding.observation.value], ['healthy', 0]);
      assert.equal(ethFunding.value, ' · 0 % · Бессрочный фьючерс');
      await page.waitForFunction(() => document.querySelector('#instrument-cvd-status').textContent.includes('частичная сумма +210 USDT'));
      assert.equal(await cvd.getAttribute('data-coverage'), 'partial');
      oiRows.ETHUSDT = [];
      const missingEnd = freshEnd + 1000;
      await page.clock.setFixedTime(new Date(missingEnd));
      await selectFrame(5);
      await waitHistory(5, 'Bybit linear · ETHUSDT');
      const missing = await readMetric('oi', 'ETHUSDT', missingEnd);
      assert.deepEqual([missing.observation.status, missing.observation.value, missing.observation.asOf, missing.observation.error.code],
        ['unavailable', null, null, 'invalid_observation']);
      assert.equal(missing.value, ' · — · недоступно · Бессрочный фьючерс');
      assert.equal(missing.time, '');
      assert.match(await page.locator('#instrument-ohlc').innerText(), /C 210$/);
      assert.equal(await readout('sma', 50).innerText(), 'MA 50 —');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.deepEqual(errors, []);
      assert.deepEqual(assetFailures, []);
      assert.ok(consoleErrors.every(error => /503/.test(error)), JSON.stringify(consoleErrors));
      console.log(JSON.stringify({ source: 'synthetic', engine, version: browser.version(), width, grid: renderedGrids, ema50: expectedAverage,
        btcDerivatives, ethDerivatives: await page.locator('#instrument-metrics').allInnerTexts(), requests,
        openInterest: { stale, fresh, zero, missing },
        interceptedSockets: [...new Set(sockets)], blockedHosts: [...new Set(blocked)].sort(), errors, consoleErrors, assetFailures }));
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
