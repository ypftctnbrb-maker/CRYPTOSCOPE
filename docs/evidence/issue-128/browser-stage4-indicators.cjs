'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium, webkit } = require('playwright');

const origin = 'https://cryptoscope.test';
const now = Date.parse('2026-12-10T15:24:50Z');
const interval = 300_000;
const mime = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
const engines = { chromium, webkit };

async function inspect(browser, width, root, catalogue) {
  const mobile = width === 390;
  const page = await browser.newPage({ viewport: { width, height: mobile ? 844 : 1080 }, isMobile: mobile, hasTouch: mobile });
  try {
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.clock.install({ time: new Date(now) });
    await page.addInitScript(() => {
      let api;
      Object.defineProperty(window, 'LightweightCharts', {
        get: () => api,
        set: source => { api = { ...source, createChart(host, options) {
          const chart = source.createChart(host, options);
          if (host.id === 'instrument-chart') window.observedChart = chart;
          return chart;
        } }; },
      });
    });
    await page.route('**/*', async route => {
      const { origin: requested, pathname } = new URL(route.request().url());
      if (requested !== origin) return route.fulfill({ status: 503 });
      const file = path.join(root, pathname === '/' ? 'index.html' : pathname);
      return route.fulfill({ body: await fs.readFile(file), contentType: mime[path.extname(file)] });
    });
    await page.route('**/assets/venue-catalogue.json', route => route.fulfill({ json: catalogue }));
    await page.route('https://api.bybit.com/**', route => {
      const { pathname, searchParams } = new URL(route.request().url());
      if (!pathname.endsWith('/kline')) return route.fulfill({ json: { retCode: 0, result: { list: [] }, time: now } });
      const open = Math.floor(Number(searchParams.get('end') ?? now) / interval) * interval;
      const unit = searchParams.get('symbol') === 'PEPEUSDT' ? 1e-8 : 100;
      const list = Array.from({ length: 120 }, (_, i) => {
        const time = open - i * interval;
        const close = unit * (11 + Math.sin(time / interval / 7) + 0.3 * Math.cos(time / interval / 11));
        return [time, close - unit * 0.01, close + unit * 0.09, close - unit * 0.07, close, 12].map(String);
      });
      return route.fulfill({ json: { retCode: 0, result: { list }, time: now } });
    });
    await page.routeWebSocket('**/*', () => {});
    const activate = target => mobile ? target.tap() : target.click();
    const indicator = id => page.locator('#instrument-indicator-toolbar [data-indicator-toggle="' + id + '"]');
    const chart = page.locator('#instrument-chart');
    const ready = asset => page.waitForFunction(asset => {
      const { source, count } = document.querySelector('#instrument-chart').dataset;
      return source?.includes(asset + 'USDT') && Number(count) >= 120;
    }, asset);
    await page.goto(origin + '/#catalogue');
    await ready('BTC');
    assert.ok((await page.locator('aside[aria-label="Тестовая сборка"]').innerText()).includes(process.env.EXPECTED_SHA.slice(0, 12)));
    const rsi = indicator('rsi');
    await rsi.evaluate(el => {
      el.scrollIntoView({ block: 'end', inline: 'center', behavior: 'instant' });
      window.scrollBy({ top: el.getBoundingClientRect().bottom - innerHeight + 8, behavior: 'instant' });
    });
    const position = el => ({ top: el.getBoundingClientRect().top, bottom: el.getBoundingClientRect().bottom, screen: innerHeight });
    const before = await rsi.evaluate(position);
    assert.ok(before.top >= 0 && before.bottom <= before.screen, JSON.stringify(before));
    await activate(rsi);
    await chart.locator('[data-pane="rsi"]').waitFor();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const after = await rsi.evaluate(position);
    assert.ok(after.top >= 0 && after.bottom <= after.screen, JSON.stringify({ before, after }));
    await activate(rsi);
    await chart.locator('[data-pane="rsi"]').waitFor({ state: 'detached' });
    await page.locator('#instrument-search').fill('pepe');
    const pepe = page.locator('#instrument-results button').filter({ has: page.locator('strong', { hasText: /^PEPE$/ }) });
    await activate(pepe.first());
    await ready('PEPE');
    for (const id of ['atr', 'macd']) {
      await activate(indicator(id));
      await chart.locator('[data-pane="' + id + '"]').waitFor();
    }
    const scales = await page.evaluate(() => {
      const panes = observedChart.panes();
      const legends = [...document.querySelectorAll('#instrument-chart .chart-pane-legend')]
        .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
      return legends.flatMap(({ dataset }, index) => ['atr', 'macd'].includes(dataset.pane)
        ? panes[index].getSeries().map(series => {
          const labels = series.data().filter(row => Number.isFinite(row.value) && row.value !== 0).slice(-20)
            .map(row => series.priceFormatter().format(row.value));
          const visible = labels.map(label => Number(label.replace(',', '.').replaceAll('−', '-')));
          return { pane: dataset.pane, distinct: new Set(labels).size,
            nonzero: visible.filter(value => Number.isFinite(value) && value !== 0).length, sample: labels.at(-1) };
        }) : []);
    });
    assert.equal(scales.length, 4);
    assert.ok(scales.every(scale => scale.distinct > 1 && scale.nonzero > 0), JSON.stringify(scales));
    assert.deepEqual(errors, []);
    return { width, browser: browser.version(), before, after, scales, errors };
  } finally { await page.close(); }
}

async function main() {
  const root = path.resolve(process.env.PREVIEW_ROOT);
  const catalogue = JSON.parse(await fs.readFile(path.join(root, 'assets/venue-catalogue.json')));
  for (const [venue, scopes] of Object.entries(catalogue.catalogue)) {
    if (venue === 'bybit') continue;
    for (const scope of Object.values(scopes)) for (const market of scope.markets) market.active = false;
  }
  for (const engine of (process.env.ENGINES || 'chromium').split(',')) {
    const browser = await engines[engine].launch(engine === 'chromium'
      ? { executablePath: process.env.CHROME_BIN || '/usr/bin/chromium', args: ['--no-sandbox'] }
      : { executablePath: process.env.WEBKIT_BIN });
    try {
      for (const width of [390, 1920]) console.log(JSON.stringify({ engine, ...(await inspect(browser, width, root, catalogue)) }));
    } finally { await browser.close(); }
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
