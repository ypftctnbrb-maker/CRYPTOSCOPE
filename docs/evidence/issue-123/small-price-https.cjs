'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { chromium, webkit } = require('playwright');
const url = 'https://cryptoscope-preview-99.wr76j56yrh.chatgpt.site/#catalogue';
const engines = { chromium, webkit };
(async () => {
  const engine = process.env.ENGINE || 'chromium';
  const browser = await engines[engine].launch(engine === 'chromium'
    ? { executablePath: process.env.CHROME_BIN || '/usr/bin/chromium', args: ['--no-sandbox'] } : {});
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const errors = [], transport = [];
    page.on('pageerror', error => {
      if (/^\/(?:api\.mexc\.com|api-pub\.bitfinex\.com|api\.coingecko\.com)\/.+ due to access control checks\.$/.test(error.message)) {
        transport.push(error.message);
      } else errors.push(error.message);
    });
    // Keep the published scripts and feed intact. Observe the native series API.
    await page.addInitScript(() => {
      let api;
      Object.defineProperty(window, 'LightweightCharts', {
        get: () => api,
        set: source => {
          api = { ...source, createChart(host, options) {
            const chart = source.createChart(host, options);
            if (host.id === 'instrument-chart') window.observedChart = chart;
            return chart;
          } };
        },
      });
    });
    if (process.env.PREVIEW_ROOT) {
      const base = 'https://cryptoscope-preview-99.wr76j56yrh.chatgpt.site';
      const mime = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript',
        '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };
      await page.route(base + '/**', async route => {
        const request = new URL(route.request().url());
        const file = path.join(process.env.PREVIEW_ROOT, request.pathname === '/' ? 'index.html' : request.pathname);
        await route.fulfill({ contentType: mime[path.extname(file)], body: await fs.readFile(file) });
      });
    }
    const response = await page.goto(url, { waitUntil: 'domcontentloaded' });
    assert.equal(response.status(), 200);
    const banner = await page.locator('aside[aria-label="Тестовая сборка"]').innerText();
    assert.ok(banner.includes(process.env.EXPECTED_SHA.slice(0, 12)));
    await page.locator('#instrument-results button[data-market-key="BTC"]').waitFor();
    await page.locator('#instrument-search').fill('pepe');
    const target = page.locator('#instrument-results button').filter({ has: page.locator('strong').filter({ hasText: /^PEPE$/ }) }).first();
    await target.tap();
    const chart = page.locator('#instrument-chart');
    await page.waitForFunction(() => document.querySelector('#instrument-chart').dataset.source?.includes('PEPE') &&
      Number(document.querySelector('#instrument-chart').dataset.count) >= 40, { timeout: 36000 });
    for (const id of ['atr', 'macd']) {
      await page.locator('[data-indicator-toggle="' + id + '"]').tap();
      await chart.locator('[data-pane="' + id + '"]').waitFor();
    }
    const findings = await page.evaluate(() => {
      const chart = window.observedChart;
      const panes = chart.panes();
      const legends = [...document.querySelectorAll('#instrument-chart .chart-pane-legend')]
        .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
      const byPane = new Map(legends.map((el, i) => [el.dataset.pane, panes[i]]));
      return ['atr', 'macd'].flatMap(id => byPane.get(id).getSeries().map((series, index) => {
        const nonzero = series.data().filter(row => row.value && Number.isFinite(row.value));
        const parsed = nonzero.slice(-20).map(row => ({ raw: row.value, label: series.priceFormatter().format(row.value) }));
        const visible = parsed.map(row => Number(row.label.replace(',', '.').replaceAll('−', '-')));
        return { id, index, formats: parsed.slice(-3), hasDistinct: new Set(parsed.map(row => row.label)).size > 1,
          visibleNonZero: visible.some(value => Number.isFinite(value) && value !== 0) };
      }));
    });
    const details = await chart.evaluate(el => ({ ...el.dataset }));
    if (process.env.EVIDENCE) await chart.screenshot({ path: path.join(process.env.EVIDENCE, 'pepe-scales-' + engine + '.png') });
    console.log(JSON.stringify({ engine, version: browser.version(), banner, details, findings, errors, transport }));
    assert.equal(findings.length, 4);
    assert.ok(findings.every(x => x.formats.length && x.hasDistinct && x.visibleNonZero), 'non-zero ATR/MACD values collapse into the same price-scale label');
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
