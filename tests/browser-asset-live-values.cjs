'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const now = Date.parse('2026-12-04T13:20:30Z');
const origin = 'https://cryptoscope.test';
const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.css': 'text/css' };

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  throw Error('Network fixture did not run');
}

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
  try {
    for (const width of (process.env.WIDTHS || '320,375,390,430,1920').split(',').map(Number)) {
      const page = await browser.newPage({ viewport: { width, height: width === 1920 ? 1080 : 844 },
        isMobile: width < 500, hasTouch: width < 500, reducedMotion: 'reduce', timezoneId: 'America/New_York' });
      await page.clock.install({ time: new Date(now) });
      const faults = [], consoleErrors = [], requests = [];
      let latestTick = 51943;
      let cap = 1.8e12;
      let offline = false;
      let rateLimit = false;
      let bitcoinPair = 'BTCUSDT';
      let holdSol;
      page.on('pageerror', error => faults.push(error.message));
      page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.fulfill({ status: 503 });
        const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname);
        return route.fulfill({ body: await fs.readFile(file), contentType: types[path.extname(file)] });
      });
      await page.route('**/assets/venue-catalogue.json', route => route.fulfill({ json: catalogue }));
      await page.route('https://api.bybit.com/**', async route => {
        const url = new URL(route.request().url());
        const symbol = url.searchParams.get('symbol');
        const timestamp = await page.evaluate(() => Date.now());
        let list = [];
        if (url.pathname.endsWith('/tickers')) {
          requests.push({ kind: 'quote', symbol, timestamp, offline });
          if (offline) return route.fulfill({ status: 503 });
          if (holdSol && symbol === 'SOLUSDT') await holdSol;
          const price = symbol === 'ETHUSDT' ? '0.0000000004298' : symbol === 'SOLUSDT' ? '140' : String(latestTick);
          list = [{ symbol, lastPrice: price, price24hPcnt: '0.01' }];
        } else if (url.pathname.endsWith('/kline')) {
          const interval = url.searchParams.get('interval');
          const minutes = interval === 'D' ? 1440 : Number(interval);
          const step = minutes * 60000;
          const recent = Math.floor(timestamp / step) * step;
          list = Array.from({ length: 120 }, (_, i) => [String(recent - i * step), '51000', '53000', '50000', '51900', '1']);
        } else if (url.pathname.endsWith('/instruments-info') && url.searchParams.get('category') === 'spot') {
          list = ['BTC', 'ETH', 'SOL'].map(baseCoin => {
            const symbol = baseCoin === 'BTC' ? bitcoinPair : baseCoin + 'USDT';
            return { symbol, baseCoin, quoteCoin: symbol.slice(baseCoin.length), status: 'Trading' };
          });
        }
        await route.fulfill({ json: { retCode: 0, result: { list }, time: timestamp } }).catch(error => {
          if (symbol !== 'SOLUSDT') throw error;
        });
      });
      await page.routeWebSocket('**/*', () => {});
      await page.routeWebSocket('wss://stream.bybit.com/**', () => {});
      await page.route('https://api.coingecko.com/**', async route => {
        const ids = new URL(route.request().url()).searchParams.get('ids').split(',');
        const timestamp = await page.evaluate(() => Date.now());
        requests.push({ kind: 'cap', ids, timestamp, rateLimit });
        if (rateLimit) return route.fulfill({ status: 429, headers: {
          'Retry-After': '180', 'Access-Control-Expose-Headers': 'Retry-After',
        } });
        const row = (usd, size) => ({ usd, usd_market_cap: size, last_updated_at: Math.floor(timestamp / 1000) });
        const catalogueBatch = ids.includes('bitcoin') && !ids.includes('tether');
        return route.fulfill({ json: { bitcoin: row(52000, catalogueBatch ? 2.1e12 : cap), ethereum: row(1600, 150000000000),
          solana: row(140, 10000000000), tether: row(0.975, 1.2e11), 'usd-coin': row(0.999, 1.2e11) } });
      });
      await page.addInitScript(() => {
        window.abortedMarketUrls = [];
        let charts;
        Object.defineProperty(window, 'LightweightCharts', {
          get: () => charts,
          set: library => { charts = { ...library, createChart(host, options) {
            const chart = library.createChart(host, options);
            if (host.id !== 'instrument-chart') return chart;
            const add = chart.addSeries.bind(chart);
            chart.addSeries = (type, ...args) => {
              const series = add(type, ...args);
              if (type === library.CandlestickSeries) window.priceAxis = series;
              return series;
            };
            window.chartLocalization = options.localization;
            return chart;
          } }; },
        });
        const original = window.fetch;
        window.fetch = (url, options) => {
          if (options?.signal && /tickers|simple\/price/.test(String(url))) {
            options.signal.addEventListener('abort', () => window.abortedMarketUrls.push(String(url)), { once: true });
          }
          return original(url, options);
        };
      });

      await page.goto(origin);
      const bar = page.locator('.asset-live-values');
      const price = page.locator('#instrument-live-price');
      const marketCap = page.locator('#instrument-live-cap');
      await page.waitForFunction(() => document.querySelector('#instrument-live-price').textContent.startsWith('≈') &&
        document.querySelector('#instrument-live-cap').dataset.state === 'fresh' &&
        Number(document.querySelector('#instrument-chart').dataset.count) === 120);
      assert.match(await price.innerText(), /^≈ 50[\s\u00a0]644/);
      assert.match(await marketCap.innerText(), /1,8\s*трлн USD/);
      assert.equal(await price.getAttribute('data-pair'), 'BTCUSDT');
      const utcStamp = '04.12.2026, 13:20:00 UTC';
      const chartStatus = await page.locator('#instrument-chart-status').innerText();
      const axis = await page.evaluate(time => ({ price: window.priceAxis.priceFormatter().format(51900.1),
        crosshair: window.chartLocalization?.timeFormatter?.(time), zone: Intl.DateTimeFormat().resolvedOptions().timeZone }),
      Math.floor(now / 300000) * 300);
      assert.equal(axis.zone, 'America/New_York');
      assert.ok(chartStatus.includes(utcStamp), chartStatus);
      assert.ok(chartStatus.includes('04.12.2026 UTC'), chartStatus);
      assert.match(axis.price, /^51[\s\u00a0]900,1$/);
      assert.equal(axis.crosshair, '04.12.2026, 13:20 UTC');
      await bar.scrollIntoViewIfNeeded();
      const measure = () => page.evaluate(() => {
        const rect = node => {
          const { x, y, width, height } = node.getBoundingClientRect();
          return [x, y, width, height];
        };
        const bar = document.querySelector('.asset-live-values');
        const chart = document.querySelector('#instrument-chart');
        return { bar: rect(bar), fields: [...bar.querySelectorAll('dd > *')].map(rect),
          chart: rect(chart), y: scrollY, viewportWidth: innerWidth, documentWidth: document.documentElement.scrollWidth };
      });
      const before = await measure();
      const theme = page.locator('#instrument-theme');
      for (const color of ['green', 'blue', 'lilac']) {
        await theme.click();
        assert.equal(await page.locator('html').getAttribute('data-theme'), color);
        await bar.scrollIntoViewIfNeeded();
        assert.deepEqual(await measure(), before);
      }
      await page.evaluate(() => {
        const bar = document.querySelector('.asset-live-values');
        const reference = document.querySelector('#instrument-live-price');
        window.valueGeometry = { reference, text: reference.firstChild, bar, shifts: 0, changed: 0 };
        new PerformanceObserver(entries => {
          for (const entry of entries.getEntries()) {
            if (!entry.hadRecentInput && entry.sources.some(source => source.node && bar.contains(source.node))) {
              window.valueGeometry.shifts += entry.value;
            }
          }
        }).observe({ type: 'layout-shift' });
        new MutationObserver(entries => {
          window.valueGeometry.changed += entries.filter(entry => entry.type === 'characterData').length;
        }).observe(bar, { subtree: true, characterData: true });
      });

      const steps = width === 390 ? 12 : 5;
      for (let step = 0; step < steps; step++) {
        latestTick = step % 2 ? 0.000003245 + step * 1e-9 : 51943 + step * 1037;
        cap = step % 2 ? 1.368e9 : 1.83e12;
        const beforeRequests = requests.filter(entry => entry.kind === 'quote').length;
        await page.clock.fastForward(13000);
        await waitFor(() => requests.filter(entry => entry.kind === 'quote').length > beforeRequests);
        await page.waitForFunction(() => document.querySelector('#instrument-live-price').dataset.state === 'fresh');
      }
      const after = await measure();
      assert.deepEqual(after, before);
      assert.ok(after.documentWidth <= after.viewportWidth);
      const layout = await page.evaluate(() => {
        const { reference, text, bar, shifts, changed } = window.valueGeometry;
        return { same: reference === document.querySelector('#instrument-live-price') && text === reference.firstChild &&
          bar === document.querySelector('.asset-live-values'), shifts, changed,
          digits: getComputedStyle(reference).fontVariantNumeric };
      });
      assert.equal(layout.same, true);
      assert.equal(layout.shifts, 0);
      assert.equal(layout.digits, 'tabular-nums');
      assert.ok(layout.changed >= steps - 1, JSON.stringify(layout));
      if (process.env.EVIDENCE) {
        await bar.screenshot({ path: path.join(process.env.EVIDENCE, 'values-' + width + '.png') });
      }

      const chart = page.locator('#instrument-chart');
      const panelSize = after.bar.slice(2);
      for (const minutes of [15, 5]) {
        await page.locator('[data-minutes="' + minutes + '"]').click();
        await page.waitForFunction(minutes => {
          const chart = document.querySelector('#instrument-chart');
          return Number(chart.dataset.interval) === minutes && Number(chart.dataset.count) > 0;
        }, minutes);
        const metrics = await measure();
        assert.deepEqual(metrics.bar.slice(2), panelSize);
        assert.ok(metrics.documentWidth <= metrics.viewportWidth);
      }
      if (width === 390) {
        rateLimit = true;
        const limitStart = requests.length;
        await page.clock.fastForward(65000);
        await waitFor(() => requests.slice(limitStart).some(entry => entry.rateLimit));
        offline = true;
        await page.clock.fastForward(70000);
        await price.locator('xpath=..').getByText('Устарело').waitFor();
        offline = false;
        await page.clock.fastForward(15000);
        await page.waitForFunction(() => document.querySelector('#instrument-live-price').dataset.state === 'fresh');

        let releaseSol;
        holdSol = new Promise(resolve => { releaseSol = resolve; });
        await page.locator('#instrument-search').fill('Solana');
        await page.clock.fastForward(1600);
        await waitFor(() => requests.some(entry => entry.symbol === 'SOLUSDT'));
        await page.locator('#instrument-search').fill('Ethereum');
        assert.equal(await price.getAttribute('data-asset'), 'ETH');
        assert.equal(await price.innerText(), '—');
        await page.clock.fastForward(1600);
        releaseSol();
        await page.waitForFunction(() => document.querySelector('#instrument-live-price').dataset.pair === 'ETHUSDT');
        assert.match(await price.innerText(), /E-10 USD/);
        assert.equal(await price.getAttribute('data-state'), 'fresh');
        const cancelled = await page.evaluate(() => window.abortedMarketUrls);
        assert.ok(cancelled.some(url => url.includes('SOLUSDT')));
        assert.equal(requests.slice(limitStart).filter(entry => entry.kind === 'cap').length, 1);
        rateLimit = false;
        await page.clock.fastForward(190000);
        await page.waitForFunction(() => document.querySelector('#instrument-live-cap').dataset.state === 'fresh');
        assert.match(await marketCap.innerText(), /150\s*млрд USD/);
        const limit = requests.slice(limitStart).find(entry => entry.rateLimit);
        const recovered = requests.slice(limitStart).find(entry => entry.kind === 'cap' && !entry.rateLimit);
        assert.ok(recovered.timestamp - limit.timestamp >= 180000);
      }
      if (width !== 390) {
        await page.locator('[data-market-key="ETH"]').click();
        await page.waitForFunction(() => document.querySelector('#instrument-live-price').dataset.pair === 'ETHUSDT');
      } else await page.locator('#instrument-search').clear();
      await page.locator('[data-market-key="BTC"]').click();
      await page.waitForFunction(() => document.querySelector('#instrument-live-price').dataset.pair === 'BTCUSDT');
      const snapshotSource = 'CoinGecko · snapshot';
      const chartBeforeRefresh = await page.waitForFunction(() => {
        const chart = document.querySelector('#instrument-chart');
        return chart.dataset.source === 'Bybit spot · BTCUSDT' && Number(chart.dataset.count) > 0 && chart.querySelector('canvas');
      });
      await page.clock.fastForward(1500);
      await page.getByText('Источники и покрытие', { exact: true }).click();
      await page.locator('#instrument-refresh').click();
      await page.waitForFunction(source => {
        const panel = document.querySelector('#instrument-live-cap');
        return !document.querySelector('#instrument-refresh').disabled && panel.dataset.source === source &&
          /2,1\s*трлн USD/.test(panel.textContent);
      }, snapshotSource, { timeout: 8000 });
      assert.equal(await chartBeforeRefresh.evaluate(canvas => canvas === document.querySelector('#instrument-chart canvas')), true);
      await chartBeforeRefresh.dispose();
      bitcoinPair = 'BTCUSDC';
      await page.locator('#instrument-refresh').click();
      await page.waitForFunction(() => !document.querySelector('#instrument-refresh').disabled);
      const requestsAfterRefresh = requests.length;
      await page.clock.fastForward(2500);
      await page.waitForFunction(() => {
        const chart = document.querySelector('#instrument-chart');
        return chart.dataset.source === 'Bybit spot · BTCUSDC' && Number(chart.dataset.count) > 0 &&
          document.querySelector('#instrument-live-price').dataset.pair === 'BTCUSDC';
      }, null, { timeout: 6000 });
      assert.equal(await page.locator('[data-market-key="BTC"][aria-pressed="true"]').count(), 1);
      await page.clock.fastForward(13000);
      assert.ok(!requests.slice(requestsAfterRefresh).some(request => request.symbol === 'BTCUSDT'));
      assert.deepEqual(faults, []);
      assert.ok(consoleErrors.every(error => /429|503|net::ERR_ABORTED/.test(error)), JSON.stringify(consoleErrors));
      console.log(JSON.stringify({ width, steps, before, after, layout, pageErrors: faults, consoleErrors, requests, axis, chartStatus, themeSwitches: 3, periods: [15, 5], assetSwitches: 2 }));
      await page.close();
    }
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
