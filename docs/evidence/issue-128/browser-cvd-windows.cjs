'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium, webkit } = require('playwright');

const origin = 'https://cryptoscope.test';
const now = Date.UTC(2026, 11, 8, 12, 0, 0, 250);
const minutes = [5, 15, 30, 60, 240, 360, 1440, 10080];
const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml' };
const edges = minutes.flatMap((period, i) => {
  const t = now - period * 60000;
  return [[i * 2, t, 1, 2], [i * 2 + 1, t - 1, 1, 1]];
});
edges.push([123, now, 1, 1000]);

async function testPage(browser, root, catalogue, width, mode) {
  const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: width === 390 });
  let replay = false;
  try {
    await page.clock.setFixedTime(new Date(now));
    await page.routeWebSocket('**/*', () => {});
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin === origin) {
        if (url.pathname === '/assets/venue-catalogue.json') return route.fulfill({ json: catalogue });
        const file = path.join(root, url.pathname);
        let body = await fs.readFile(file);
        if (url.pathname === '/instruments.html' && mode === 'partial') body = body.toString('utf8').replace('<body>', '<body data-cvd-fixtures>');
        return route.fulfill({ contentType: types[path.extname(file)], body });
      }
      if (url.hostname === 'api-pub.bitfinex.com' && url.pathname === '/v2/trades/tBTCUSD/hist') {
        const start = url.searchParams.get('start');
        if (!start) return route.fulfill({ json: [] });
        if (replay) return route.fulfill({ status: 503 });
        const end = Number(url.searchParams.get('end'));
        // This response is intentionally not proof of completeness. A trade at
        // END is outside the request and must never enter the displayed window.
        const rows = mode !== 'edges' ? [[123, now, 1, 1000], [999, now - 1000, 1, 3]]
          : edges.filter(row => row[1] >= Number(start) && row[1] <= end).sort((a, b) => b[1] - a[1]);
        return route.fulfill({ json: rows });
      }
      return route.fulfill({ status: 503 });
    });
    const startPage = async () => {
      await page.goto(origin + '/instruments.html');
      await page.locator('[data-market-key="BTC"]').click();
    };
    const value = page.locator('#instrument-cvd-value');
    const period = page.locator('#instrument-cvd-period');
    const status = page.locator('#instrument-cvd-status');
    const wait = (usd, coverage) => page.waitForFunction(({ usd, coverage }) => {
      const field = document.querySelector('#instrument-cvd-value');
      const note = document.querySelector('#instrument-cvd-status');
      if (field.dataset.coverage !== coverage) return false;
      if (coverage === 'partial') return field.textContent === '—' && note.textContent.includes('частичная сумма ' + usd);
      return field.textContent === usd;
    }, { usd, coverage }, { timeout: 9000 });
    const checkWindow = async (duration, count) => {
      assert.equal(await value.getAttribute('data-window-start'), String(now - duration * 60000));
      assert.equal(await value.getAttribute('data-window-end'), String(now));
      assert.equal(await value.getAttribute('data-trades'), String(count));
    };
    await startPage();
    if (process.env.CVD_BASELINE === '1') {
      const before = [];
      for (const duration of minutes) {
        await period.selectOption(String(duration * 60));
        await page.waitForFunction(() => document.querySelector('#instrument-cvd-value').dataset.coverage === 'partial');
        before.push({ minutes: duration, value: await value.innerText(), coverage: await value.getAttribute('data-coverage') });
      }
      console.log(JSON.stringify({ source: 'synthetic', width, actual: before }));
      assert.ok(before.every(row => row.value === '—'), 'Partial totals should be absent from the primary field');
    }
    if (mode === 'edges') {
      const grid = [];
      for (const [index, duration] of minutes.entries()) {
        await period.selectOption(String(duration * 60));
        const expected = '+' + (2 + index * 3) + ' USD';
        await wait(expected, 'complete');
        await checkWindow(duration, 1 + 2 * index);
        assert.match(await status.innerText(), new RegExp('сделок: ' + (1 + 2 * index) + '\\b'));
        grid.push(await value.innerText());
      }
      assert.equal(await page.evaluate(async () =>
        (await indexedDB.databases()).some(db => db.name === 'cryptoscope-cvd-v1')), false);
      return { grid, coverage: 'complete', storedInDefaultProfile: false };
    }
    const partial = [];
    for (const duration of minutes) {
      await period.selectOption(String(duration * 60));
      await wait('+3 USD', 'partial');
      await checkWindow(duration, 1);
      partial.push({ minutes: duration, value: await value.innerText(), count: 1 });
    }
    if (mode === 'ordinary') {
      replay = true;
      await startPage();
      await wait('—', 'unavailable');
      assert.equal(await value.getAttribute('data-trades'), '0');
      return { partialAmount: '+3 USD', partial, afterReload: 'unavailable' };
    }
    const savedCount = () => page.evaluate(() => new Promise((resolve, reject) => {
      const req = indexedDB.open('cryptoscope-cvd-v1', 1);
      req.onsuccess = () => {
        const db = req.result;
        const count = db.transaction('windows').objectStore('windows').count();
        count.onsuccess = () => { db.close(); resolve(count.result); };
        count.onerror = () => { db.close(); reject(count.error); };
      };
      req.onerror = () => reject(req.error);
    }));
    let count = 0;
    for (let attempt = 0; attempt < 60 && count === 0; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 250));
      count = await savedCount();
    }
    assert.equal(count, 1);
    const cas = await page.evaluate(async () => {
      const { openTradeCheckpoints } = await import('/assets/instrument-trades.mjs');
      const first = openTradeCheckpoints(indexedDB);
      const second = openTradeCheckpoints(indexedDB);
      const now = Date.now();
      const token = await first.write('race-test', null, {}, now);
      const changed = await second.write('race-test', token, {}, now);
      return token !== changed && await first.write('race-test', token, {}, now) === null;
    });
    assert.equal(cas, true);
    const checkpointCoverage = await page.evaluate(async () => {
      const { createTradeWindowHistory, openTradeCheckpoints, keepTradeCheckpoint } = await import('/assets/instrument-trades.mjs');
      const store = openTradeCheckpoints(indexedDB);
      const source = 'fixture', unit = 'BTC', end = Date.now(), start = end - 500;
      const coverage = { start, end };
      const trades = Array.from({ length: 9 }, (_, i) => ({ id: String(i), time: start + i,
        side: 'Buy', quantity: 1, price: 1 }));
      const history = createTradeWindowHistory(source, unit, 8);
      history.append({ source, unit, trades, coverage }, end);
      const key = 'eviction-test';
      const originalToken = await store.write(key, null, history.checkpoint(), end);
      const restored = createTradeWindowHistory(source, unit, 8);
      restored.restore((await store.read(key, end)).history, end);
      restored.append({ source, unit, trades: [], coverage }, end);
      const partial = restored.read(start, end).coverage === undefined;
      const recoverable = { start: start + 1, end };
      restored.append({ source, unit, trades: trades.slice(1), coverage: recoverable, authoritativeCoverage: true }, end);
      const nextToken = await store.write(key, originalToken, restored.checkpoint(), end);
      const reopened = createTradeWindowHistory(source, unit, 8);
      reopened.restore((await store.read(key, end)).history, end);
      const recovered = reopened.read(start + 1, end).coverage && !reopened.read(start, end).coverage &&
        reopened.checkpoint().trades.length === 8;
      const many = Array.from({ length: 30 }, (_, i) => ({ ...trades[0], id: 'many-' + i, time: start + 100 + i }));
      reopened.append({ source, unit, trades: many, coverage }, end);
      const cappedToken = await store.write(key, nextToken, reopened.checkpoint(), end);
      const capped = createTradeWindowHistory(source, unit, 8);
      capped.restore((await store.read(key, end)).history, end);
      const forgotten = { start: start + 100, end: start + 101 };
      capped.append({ source, unit, trades: [], coverage: forgotten, authoritativeCoverage: true }, end);
      const stopped = keepTradeCheckpoint(store, 'selection-stop-test', capped);
      await stopped.ready;
      stopped.save();
      await stopped.flush();
      const flushed = await store.read('selection-stop-test', end);
      return Boolean(originalToken && nextToken && partial && recovered && cappedToken &&
        !capped.read(forgotten.start, forgotten.end).coverage &&
        flushed?.history?.trades.length === capped.checkpoint().trades.length);
    });
    assert.equal(checkpointCoverage, true);
    replay = true;
    await startPage();
    await wait('+3 USD', 'partial').catch(async error => {
      console.error(await page.evaluate(() => ({
        value: document.querySelector('#instrument-cvd-value').textContent,
        state: document.querySelector('#instrument-cvd-status').textContent,
        fixtures: document.body.hasAttribute('data-cvd-fixtures'),
        now: Date.now(),
      })));
      throw error;
    });
    assert.match(await status.innerText(), /сделок: 1\b/);
    return { first: '+3 USD', longer: '+3 USD', afterReloadWithNoTradesFromNetwork: '+3 USD',
      coverage: 'partial', checkpointRejectsStaleWriter: cas, checkpointCoverage };
  } finally {
    await page.close();
  }
}

async function main() {
  const root = path.resolve(process.env.PREVIEW_ROOT);
  const catalogue = JSON.parse(await fs.readFile(path.join(root, 'assets/venue-catalogue.json'))).catalogue;
  for (const scopes of Object.values(catalogue)) for (const scope of scopes) {
    for (const market of scope.markets) market.active = market.venue === 'bitfinex' && market.type === 'spot' && market.id === 'BTCUSD';
  }
  const engine = process.env.BROWSER_ENGINE || 'chromium';
  const browser = engine === 'webkit' ? await webkit.launch() : await chromium.launch({
    executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    for (const width of [390, 1920]) for (const mode of ['ordinary', 'edges', 'partial']) {
      const sample = await testPage(browser, root, { catalogue }, width, mode);
      console.log(JSON.stringify({ source: 'synthetic', engine, version: browser.version(), width, mode, ...sample }));
    }
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
