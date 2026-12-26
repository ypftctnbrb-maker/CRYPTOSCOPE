'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { chromium, webkit } = require('playwright');
const host = process.env.ORIGIN || 'https://cryptoscope-preview-99.wr76j56yrh.chatgpt.site';
const engines = { chromium, webkit };
const intervals = [5, 15, 30, 60, 240, 360, 1440, 10080, 43200];
const studies = ['sma', 'ema', 'bollinger', 'sar', 'volume', 'mavol', 'macd', 'kdj', 'rsi', 'atr', 'adx'];
const modes = (process.env.ENGINES || 'chromium,webkit').split(',');
const widths = (process.env.WIDTHS || '390,1920').split(',').map(Number);
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

async function main() {
  for (const engine of modes) {
    const browser = await engines[engine].launch(engine === 'chromium'
      ? { executablePath: process.env.CHROME_BIN || '/usr/bin/chromium', args: ['--no-sandbox'] } : {});
    try {
      for (const width of widths) {
        const report = await inspect(browser, engine, width);
        if (report.failures.length || report.errors.length || report.frames.length !== intervals.length) process.exitCode = 1;
      }
    } finally { await browser.close(); }
  }
}

async function inspect(browser, engine, width) {
  const mobile = width < 500;
  const height = mobile ? 844 : 1080;
  const context = await browser.newContext({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile,
    reducedMotion: 'reduce' });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);
  // Observe native time-scale state while leaving chart options and data intact.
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
  const chart = page.locator('#instrument-chart');
  const toolbar = page.locator('#instrument-indicator-toolbar');
  const indicator = id => toolbar.locator('[data-indicator-toggle="' + id + '"]');
  const spans = id => chart.locator('[data-indicator="' + id + '"]');
  const status = page.locator('#instrument-chart-status');
  const errors = [], failed = [], consoleErrors = [], feed = [], scripts = [];
  const observations = { engine, version: browser.version(), width, serviceWorker: null, frames: [],
    toggles: [], failures: [], consoleErrors, errors, failed, network: feed };
  page.on('pageerror', e => {
    if (/^\/(?:api\.mexc\.com|api-pub\.bitfinex\.com|api\.coingecko\.com)\/.+ due to access control checks\.$/.test(e.message)) {
      consoleErrors.push(e.message);
    } else errors.push(e.message);
  });
  page.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') consoleErrors.push(m.text().slice(0, 300)); });
  page.on('requestfailed', req => {
    if (/kline|candles|chart-tools|instruments\.|technical-indicators/.test(req.url())) {
      failed.push({ url: req.url(), error: req.failure().errorText });
    }
  });
  page.on('response', res => {
    const url = new URL(res.url());
    if (/candles|kline/.test(url.pathname)) feed.push([url.href, res.status()]);
    if (url.origin === host && /(?:chart-tools|technical-indicators|cand[l]e-history|instruments|lightweight-charts).*\.(?:mjs|js)$/.test(url.pathname)) {
      scripts.push(res.body().then(body => ({ file: url.pathname, url: url.href, http: res.status(),
        cacheControl: res.headers()['cache-control'], sha256: createHash('sha256').update(body).digest('hex') }),
      error => ({ file: url.pathname, url: url.href, error: error.message })));
    }
  });
  const tap = target => mobile ? target.tap() : target.click();
  const pane = id => chart.locator('[data-pane="' + id + '"]');
  const openTools = async () => {
    const target = page.locator('#instrument-chart-tools');
    if (!(await target.evaluate(el => el.open))) await target.locator(':scope > summary').click();
    return target;
  };
  const ready = (frame, asset = 'BTC') => page.waitForFunction(({ frame, asset }) => {
    const target = document.querySelector('#instrument-chart');
    return Number(target.dataset.interval) === frame && target.dataset.source?.includes(asset) && Number(target.dataset.count) > 0;
  }, { frame, asset }, { timeout: 22000 });
  async function check(label, body) {
    try { return await body(); } catch (error) {
      observations.failures.push({ label, message: String(error.message).split('\n').slice(0, 5).join('\n') });
      return null;
    }
  }
  const shot = async name => {
    if (!process.env.EVIDENCE) return;
    await page.screenshot({ path: path.join(process.env.EVIDENCE, name + '-' + engine + '-' + width + '.png'), timeout: 12000 });
  };
  try {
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
    const response = await page.goto(host + '/#catalogue', { waitUntil: 'domcontentloaded', timeout: 25000 });
    assert.equal(response.status(), 200);
    observations.versionTag = await page.locator('aside[aria-label="Тестовая сборка"]').innerText();
    observations.client = await page.evaluate(async () => ({
      ua: navigator.userAgent, secure: isSecureContext, swController: navigator.serviceWorker?.controller?.scriptURL ?? null,
      registrations: navigator.serviceWorker ? (await navigator.serviceWorker.getRegistrations()).length : null,
    }));
    assert.ok(observations.versionTag.includes(process.env.EXPECTED_SHA.slice(0, 12)));
    await ready(5);
    observations.initial = await chart.evaluate(el => ({ ...el.dataset }));
    observations.initialStatus = await status.innerText();
    await check('pane toggle keeps pressed control inside viewport', async () => {
      const rsi = indicator('rsi');
      const centre = await rsi.evaluate(el => {
        el.scrollIntoView({ block: 'end', inline: 'center' });
        const y = el.getBoundingClientRect().top;
        window.scrollBy(0, Math.max(0, y - innerHeight + 70));
        return Math.round(el.getBoundingClientRect().top);
      });
      await shot('before-toggle');
      await tap(rsi);
      await pane('rsi').waitFor();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const after = await rsi.evaluate(el => ({
        top: Math.round(el.getBoundingClientRect().top), bottom: Math.round(el.getBoundingClientRect().bottom),
        screen: innerHeight, scroll: scrollY, pressed: el.getAttribute('aria-pressed'),
      }));
      observations.layout = { before: centre, after };
      await shot('after-toggle');
      await tap(rsi);
      await pane('rsi').waitFor({ state: 'detached' });
      assert.ok(after.bottom <= after.screen, 'control moved off screen after enabling the lower pane');
    });
    await check('all eleven indicator controls', async () => {
      for (const id of studies) {
        const c = indicator(id);
        if (await c.getAttribute('aria-pressed') !== 'true') await tap(c);
        await spans(id).first().waitFor({ state: 'attached' });
        observations.toggles.push({ id, count: await spans(id).count() });
      }
      assert.equal(await chart.locator('.chart-pane-legend').count(), 7);
      assert.equal(await chart.locator('.tv-lightweight-charts').count(), 1);
    });
    await check('UI period changes, validation and persistence', async () => {
      const tools = await openTools();
      for (const id of ['sma', 'ema']) {
        const form = tools.locator('[data-indicator-settings="' + id + '"]');
        await form.locator('summary').click();
        for (const period of [7, 14, 28, 50, 100, 200]) {
          const field = form.locator('[data-average-row="' + period + '"] [data-average-setting="enabled"]');
          if (!(await field.isChecked())) await field.check();
        }
        const input = form.locator('[data-average-row="7"] [data-average-setting="period"]');
        await input.fill('9');
        await input.press('Tab');
        await spans(id).filter({ hasText: id === 'sma' ? /^MA 9 / : /^EMA 9 / }).waitFor({ state: 'attached' });
        await input.fill('7');
        await input.press('Tab');
        await form.locator('summary').click();
      }
      const form = tools.locator('[data-indicator-settings="rsi"]');
      await form.locator('summary').click();
      const input = form.locator('input');
      await input.fill('1');
      await input.press('Tab');
      assert.equal(await input.getAttribute('aria-invalid'), 'true');
      await input.fill('21');
      await input.press('Tab');
      await spans('rsi').filter({ hasText: /^RSI 21 / }).waitFor({ state: 'attached' });
      await tools.locator(':scope > summary').click();
    });
    await check('crosshair updates all visible panes', async () => {
      await chart.evaluate(el => el.scrollIntoView({ block: 'start' }));
      const box = await chart.boundingBox();
      if (mobile && engine === 'chromium') {
        const cdp = await context.newCDPSession(page);
        const point = { x: Math.round(box.x + box.width * .5), y: Math.round(box.y + 140), id: 0 };
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
        await delay(480);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...point, x: point.x + 15 }] });
        await delay(80);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        await cdp.detach();
      } else await page.mouse.move(box.x + box.width * .5, box.y + 140);
      const time = await chart.locator('.chart-pane-legend').evaluateAll(a => a.map(x => x.dataset.time));
      observations.crosshair = time;
      assert.equal(time.length, 7);
      assert.equal(new Set(time).size, 1);
      assert.ok(Number(time[0]) < Number(await chart.getAttribute('data-latest')), 'crosshair did not select a historical candle');
    });
    await check('pan and zoom change the native visible range', async () => {
      await chart.evaluate(el => el.scrollIntoView({ block: 'start' }));
      await delay(600);
      const box = await chart.boundingBox();
      const x = box.x + box.width * .43, y = box.y + 125;
      const range = () => page.evaluate(() => window.observedChart.timeScale().getVisibleLogicalRange());
      // A tap exits the native touch crosshair's tracking mode before dragging.
      if (mobile && engine === 'chromium') {
        await page.touchscreen.tap(x, y);
        await delay(200);
      }
      const ranges = [await range()];
      if (mobile && engine === 'chromium') {
        const cdp = await context.newCDPSession(page);
        const touch = (type, offsets) => cdp.send('Input.dispatchTouchEvent', { type,
          touchPoints: offsets.map((dx, id) => ({ x: x + dx, y, id })) });
        for (const direction of [1, -1]) {
          await touch('touchStart', [-35 * direction]);
          await delay(45);
          for (const dx of [-27, -19, -7, 5, 17, 29, 41, 53, 60]) {
            await touch('touchMove', [dx * direction]);
            await delay(40);
          }
          await delay(95);
          await touch('touchEnd', []);
          await delay(250);
          if (Math.abs((await range()).from - ranges[0].from) > 0.1) break;
        }
        ranges.push(await range());
        await touch('touchStart', [-22, 22]);
        for (const offset of [28, 43, 61]) {
          await touch('touchMove', [-offset, offset]);
          await delay(30);
        }
        await touch('touchEnd', []);
        await cdp.detach();
      } else {
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 94, y, { steps: 8 });
        await page.mouse.up();
        ranges.push(await range());
        if (mobile && engine === 'webkit') {
          const timeAxis = chart.locator('.tv-lightweight-charts tr').last().locator('canvas').first();
          await timeAxis.scrollIntoViewIfNeeded();
          const axis = await timeAxis.boundingBox();
          const start = axis.x + axis.width * .55, middle = axis.y + axis.height / 2;
          await page.mouse.move(start, middle);
          await page.mouse.down();
          await page.mouse.move(start - 52, middle, { steps: 7 });
          await page.mouse.up();
        } else await page.mouse.wheel(0, -220);
      }
      await delay(200);
      ranges.push(await range());
      observations.navigation = { input: mobile && engine === 'chromium' ? 'touch' : 'mouse', ranges };
      assert.notEqual(ranges[0].from, ranges[1].from);
      const span = ({ from, to }) => to - from;
      assert.ok(Math.abs(span(ranges[2]) - span(ranges[1])) > 0.1);
    });
    for (const frame of intervals) {
      await check('frame ' + frame, async () => {
        await tap(page.locator('[data-minutes="' + frame + '"]'));
        await ready(frame);
        if (await indicator('rsi').getAttribute('aria-pressed') !== 'true') await tap(indicator('rsi'));
        await spans('rsi').first().waitFor({ state: 'attached' });
        const checked = ['rsi'];
        if (process.env.FULL_STUDIES === '1') {
          for (const id of studies.filter(id => id !== 'rsi')) {
            const control = indicator(id);
            const enabled = (await control.getAttribute('aria-pressed')) === 'true';
            if (!enabled) await tap(control);
            await spans(id).first().waitFor({ state: 'attached' });
            if (!enabled) {
              await tap(control);
              await spans(id).first().waitFor({ state: 'detached' });
            }
            checked.push(id);
          }
        }
        observations.frames.push({ ...await chart.evaluate(el => ({ ...el.dataset })),
          rsi: await spans('rsi').first().innerText(), checked });
      });
    }
    await check('swap asset without stale studies and restore BTC settings', async () => {
      await page.locator('#instrument-search').fill('Ethereum');
      await tap(page.locator('#instrument-results button[data-market-key="ETH"]'));
      await ready(43200, 'ETH');
      assert.equal(await indicator('rsi').getAttribute('aria-pressed'), 'false');
      assert.equal(await chart.locator('[data-indicator="rsi"]').count(), 0);
      await page.locator('#instrument-search').fill('Bitcoin');
      await tap(page.locator('#instrument-results button[data-market-key="BTC"]'));
      await tap(page.locator('[data-minutes="5"]'));
      await ready(5);
      await spans('rsi').filter({ hasText: /^RSI 21 / }).waitFor({ state: 'attached' });
      assert.equal(await chart.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    });
    await status.getByText(/LIVE/).waitFor({ timeout: 18000 }).catch(() => {});
    observations.liveStatus = await status.innerText();
    await shot('last');
  } finally {
    observations.scripts = (await Promise.allSettled(scripts)).filter(x => x.status === 'fulfilled').map(x => x.value);
    console.log(JSON.stringify(observations));
    await context.close();
  }
  return observations;
}

main().catch(error => { console.error(error); process.exitCode = 1; });
