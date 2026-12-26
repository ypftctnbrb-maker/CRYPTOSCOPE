'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const origin = 'https://cryptoscope.test';
const minute = 60_000;
const now = Date.UTC(2026, 11, 9, 16, 55, 15);
const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml' };
const root = path.resolve(process.env.PREVIEW_ROOT || '.');

async function verify(browser, width) {
  const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: width === 390 });
  let resumeBybit, bybitRequested = false;
  const bybitGate = new Promise(resolve => { resumeBybit = resolve; });
  let backfillAvailable = false;
  let off = false;
  let fractionalShares = false;
  let boundedCalls = 0;
  await page.clock.setFixedTime(new Date(now));
  await page.addInitScript(() => {
    const set = window.setTimeout.bind(window);
    window.setTimeout = (callback, delay, ...args) => set(callback, delay === 30_000 ? 400 : delay, ...args);
  });
  try {
    const { catalogue } = JSON.parse(await fs.readFile(path.join(root, 'assets/venue-catalogue.json')));
    for (const scopes of Object.values(catalogue)) for (const scope of scopes) {
      for (const market of scope.markets) {
        market.active = market.type === 'spot' &&
          ((market.venue === 'bitfinex' && ['BTCUSD', 'ETHUSD'].includes(market.id)) ||
           (market.venue === 'bybit' && market.id === 'BTCUSDT'));
        if (market.active && market.venue === 'bybit') market.quote = 'USD'; // Same currency in the fixture.
      }
    }
    await page.routeWebSocket('**/*', () => {});
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) {
        if (url.pathname === '/assets/venue-catalogue.json') return route.fulfill({ json: { catalogue } });
        const file = path.join(root, url.pathname);
        return route.fulfill({ contentType: types[path.extname(file)], body: await fs.readFile(file) });
      }
      if (url.hostname === 'api.bybit.com' && url.pathname === '/v5/market/recent-trade') {
        bybitRequested = true;
        await bybitGate;
        return route.fulfill({ json: { retCode: 0, time: now, result: { list: [
          { execId: 'x', size: '1000', price: '1', time: String(now - 1), side: 'Sell' },
        ] } } }).catch(() => {});
      }
      if (url.hostname === 'api-pub.bitfinex.com' && /\/v2\/trades\/t(?:BTC|ETH)USD\/hist/.test(url.pathname)) {
        if (off) return route.fulfill({ status: 451 });
        const start = Number(url.searchParams.get('start'));
        const end = Number(url.searchParams.get('end'));
        if (!start) return route.fulfill({ json: [] });
        boundedCalls++;
        if (url.pathname.includes('ETH')) return route.fulfill({ json: fractionalShares
          ? [[4001, now - 1000, 667, 1], [4002, now - 2000, -1333, 1]] : [] });
        if (now - start > 30 * minute && !backfillAvailable) {
          return route.fulfill({ json: Array.from({ length: 500 }, () => [2001, now - 1, 3, 1]) });
        }
        return route.fulfill({ json: [[2001, now - 1, 3, 1], [2002, now - 5 * minute, -2, 1],
          [2003, now - 15 * minute, 8, 1], [2004, now - 30 * minute, -4, 1]]
          .filter(row => row[1] >= start && row[1] <= end) });
      }
      if (url.hostname === 'data-api.binance.vision') throw Error('Binance must be absent in the ordinary profile');
      return route.fulfill({ status: 503 });
    });
    await page.goto(origin + '/instruments.html');
    await page.locator('[data-market-key="BTC"]').click();
    const option = page.locator('#instrument-cvd-period');
    const field = page.locator('#instrument-cvd-value');
    const note = page.locator('#instrument-cvd-status');
    const go = duration => option.selectOption(String(duration * 60));
    const expect = async (status, shown) => page.waitForFunction(({ status, shown }) => {
      const value = document.querySelector('#instrument-cvd-value');
      return value.dataset.coverage === status && value.textContent === shown;
    }, { status, shown }, { timeout: 8000 });
    await expect('confirmed', '+1 USD');
    const flow = page.locator('#instrument-trade-flow');
    assert.equal(await flow.innerText(), '+1 USD');
    assert.match(await page.locator('#instrument-trade-flow-source').innerText(), /Дельта сделок.*Bitfinex.*1\/2/);
    assert.equal(bybitRequested, true);
    assert.match(await note.innerText(), /учтены Bitfinex.*полных: 1/);
    assert.match(await note.innerText(), /Окно подтверждено по части источников/,
      'CVD must distinguish complete time coverage on only some sources');
    const shares = page.locator('#instrument-cvd-primary [data-cvd-shares]');
    const shareBar = page.locator('#instrument-cvd-primary [data-cvd-bar]');
    assert.match(await shares.innerText(), /покупки 60\s*%.*продажи 40\s*%/);
    assert.equal(await shareBar.isVisible(), true);
    resumeBybit();
    for (const [duration, buy, sell, delta] of [[5, 3, 2, 1], [15, 11, 2, 9], [30, 11, 6, 5]]) {
      await go(duration);
      await expect('confirmed', '+' + delta + ' USD');
      assert.equal(await page.locator('[data-cvd-buy]').innerText(), buy + ' USD');
      assert.equal(await page.locator('[data-cvd-sell]').innerText(), sell + ' USD');
      assert.equal(await field.getAttribute('data-complete-sources'), '1');
      assert.equal(await field.getAttribute('data-candidate-sources'), '2');
    }
    await go(60);
    await expect('partial', '—');
    assert.equal(await flow.innerText(), '—');
    assert.match(await note.innerText(), /Накопление данных.*подтверждено до .* из 60 мин/);
    // A new result from the next scheduled refresh opens the long window.
    backfillAvailable = true;
    await expect('confirmed', '+5 USD');
    for (const duration of [240, 360, 1440, 10080]) {
      await go(duration);
      await expect('confirmed', '+5 USD');
    }
    await page.locator('[data-market-key="ETH"]').click();
    await expect('complete', '0 USD').catch(error => {
      throw new Error('Verified zero CVD must display without a direction sign', { cause: error });
    });
    assert.equal(await field.getAttribute('data-direction'), null);
    assert.match(await note.innerText(), /Окно подтверждено · учтены/);
    assert.doesNotMatch(await note.innerText(), /по части источников/);
    assert.equal(await flow.innerText(), '0 USD');
    assert.equal(await shares.isVisible(), true, 'Verified zero volume must explain why there are no shares');
    assert.equal(await shares.innerText(), 'Доли объёма не определены · нет объёма сделок');
    assert.equal(await shareBar.isHidden(), true);
    fractionalShares = true;
    await page.reload();
    await page.locator('[data-market-key="ETH"]').click();
    await expect('complete', '-666 USD');
    assert.match(await shares.innerText(), /покупки 33,4\s*%.*продажи 66,6\s*%/,
      'Displayed CVD shares must total 100 percent');
    assert.match(await shareBar.evaluate(node => node.style.getPropertyValue('--cvd-buy-share')), /^33\.35/);
    off = true;
    await page.reload();
    await page.locator('[data-market-key="ETH"]').click();
    await expect('unavailable', '—');
    assert.equal(await shares.isHidden(), true);
    assert.equal(await shareBar.isHidden(), true);
    assert.match(await note.innerText(), /Нет данных/);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    return { width, resultBeforeSlowFeed: true, confirmedMinutes: [5, 15, 30, 60, 240, 360, 1440, 10080],
      transitionFromAccumulatingWithoutInteraction: true, exactZero: true, unavailableAfterReload: true, boundedCalls };
  } finally {
    resumeBybit();
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    for (const width of [390, 1920]) console.log(JSON.stringify({ source: 'synthetic', browser: browser.version(),
      ...(await verify(browser, width)) }));
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
