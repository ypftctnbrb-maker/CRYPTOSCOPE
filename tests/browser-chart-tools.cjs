'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const origin = 'https://cryptoscope.test';
const now = Date.parse('2026-12-04T14:20:00Z');
const month = Date.UTC(2026, 11, 1);
const contentTypes = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.css': 'text/css' };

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
    for (const width of [320, 375, 390, 430, 1920]) {
      const page = await browser.newPage({ viewport: { width, height: width === 1920 ? 1080 : 844 },
        isMobile: width < 500, hasTouch: width < 500 });
      page.setDefaultTimeout(10000);
      await page.clock.install({ time: new Date(now) });
      const errors = [], requests = [], sockets = new Map(), assetFailures = [];
      page.on('pageerror', err => { errors.push(err.message); console.error(err.message); });
      page.on('console', message => { if (message.type() === 'warning') errors.push(message.text()); });
      page.on('response', response => {
        if (response.url().startsWith(origin) && !response.ok()) assetFailures.push(response.url());
      });
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== origin) return route.fulfill({ status: 503 });
        const file = path.join(root, url.pathname === '/' ? 'index.html' : url.pathname);
        return route.fulfill({ body: await fs.readFile(file), contentType: contentTypes[path.extname(file)] });
      });
      await page.route('**/assets/lightweight-charts-5.3.0.js?*', async route => {
        const source = await fs.readFile(path.join(root, 'assets/lightweight-charts-5.3.0.js'), 'utf8');
        await route.fulfill({ contentType: 'text/javascript', body: source + `
          const library = window.LightweightCharts;
          const audit = window.chartAudit = { mounts: 0, removes: 0, updates: 0 };
          window.LightweightCharts = { ...library, createChart(host, options) {
            const chart = library.createChart(host, options);
            audit.mounts++;
            audit.chart = chart;
            const remove = chart.remove.bind(chart);
            chart.remove = () => { audit.removes++; remove(); };
            const add = chart.addSeries.bind(chart);
            chart.addSeries = (type, ...args) => {
              const series = add(type, ...args);
              if (type === library.CandlestickSeries) {
                audit.candles = series;
                const update = series.update.bind(series);
                series.update = row => { audit.updates++; update(row); };
              }
              return series;
            };
            return chart;
          } };
        ` });
      });
      await page.addInitScript(() => {
        const key = 'cryptoscope-indicators-v1:' + JSON.stringify(['BTC', 43200]);
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({
          sma: { enabled: true, values: ['3,20,50'] }, rsi: { enabled: true, values: ['8'] },
        }));
        const drawingKey = 'cryptoscope-drawings-v1:' + JSON.stringify(['BTC', 43200, 'Bybit spot · BTCUSDT']);
        if (!localStorage.getItem(drawingKey)) localStorage.setItem(drawingKey, JSON.stringify([
          { type: 'horizontal', first: { time: 1785542400, price: 920 } },
        ]));
      });
      await page.route('**/assets/venue-catalogue.json', route => route.fulfill({ json: catalogue }));
      await page.route('https://api.bybit.com/**', route => {
        const { pathname, searchParams } = new URL(route.request().url());
        const interval = searchParams.get('interval');
        const symbol = searchParams.get('symbol');
        let rows = [];
        if (pathname.endsWith('/kline')) {
          requests.push({ symbol, interval, end: searchParams.get('end') });
          const width = 300000;
          const bucket = Math.floor(now / width) * width;
          rows = Array.from({ length: 240 }, (_, i) => {
            const time = interval === 'M' ? Date.UTC(2026, 11 - i, 1) : bucket - i * width;
            const close = 1000 - i * 3 + Math.sin(i / 2) * 30;
            return [String(time), String(close - 1), String(close + 6), String(close - 7), String(close), '11'];
          });
        }
        return route.fulfill({ json: { retCode: 0, result: { list: rows }, time: now } });
      });
      await page.routeWebSocket('wss://stream.bybit.com/**', socket => socket.onMessage(message => {
        const topic = JSON.parse(message).args?.[0];
        if (topic) sockets.set(topic, socket);
      }));
      await page.goto(origin);
      const chart = page.locator('#instrument-chart');
      const tools = page.locator('#instrument-chart-tools');
      const toolbar = page.locator('#instrument-indicator-toolbar');
      const indicator = id => toolbar.locator('[data-indicator-toggle="' + id + '"]');
      const settings = id => tools.locator('[data-indicator-settings="' + id + '"]');
      const legend = id => chart.locator('[data-indicator="' + id + '"]');
      const range = () => page.evaluate(() => chartAudit.chart.timeScale().getVisibleLogicalRange());
      const active = id => indicator(id).getAttribute('aria-pressed');
      const tap = control => width < 500 ? control.tap() : control.click();
      const waitPanes = count => page.waitForFunction(count => window.chartAudit?.chart?.panes().length === count, count);
      const timeframe = minutes => page.locator('[data-minutes="' + minutes + '"]');
      const waitChart = (minutes, pair = 'BTCUSDT') => page.waitForFunction(({ minutes, pair }) => {
        const { dataset } = document.querySelector('#instrument-chart');
        return Number(dataset.interval) === minutes && dataset.source?.includes(pair) && Number(dataset.count) === 240;
      }, { minutes, pair });
      await waitChart(5);
      await waitPanes(2);
      if (width < 500) {
        const scaleMode = page.locator('#instrument-price-scale-mode');
        assert.equal(await scaleMode.isVisible(), true);
        assert.equal(await scaleMode.getAttribute('aria-pressed'), 'false');
        const area = await chart.evaluate(host => {
          const body = document.body, style = getComputedStyle(body), rect = host.getBoundingClientRect();
          return { width: host.clientWidth, left: rect.left, right: rect.right,
            viewport: document.documentElement.clientWidth,
            safeLeft: parseFloat(style.paddingLeft), safeRight: parseFloat(style.paddingRight),
            scrollWidth: document.documentElement.scrollWidth,
            axis: chartAudit.chart.priceScale('right').width(), height: chartAudit.chart.panes()[0].getHeight() };
        });
        assert.ok(Math.abs(area.left - area.safeLeft) <= 1 &&
          Math.abs(area.right - (area.viewport - area.safeRight)) <= 1 &&
          area.scrollWidth <= area.viewport + 1, JSON.stringify(area));
        assert.ok(area.axis <= 75 && area.width - area.axis >= area.width * 0.75, JSON.stringify(area));
        assert.ok(area.height >= 300, JSON.stringify(area));
        await tap(scaleMode);
        assert.equal(await scaleMode.getAttribute('aria-pressed'), 'true');
        await tap(scaleMode);
        assert.equal(await scaleMode.getAttribute('aria-pressed'), 'false');
      } else assert.equal(await page.locator('#instrument-price-scale-mode').isVisible(), false);
      assert.equal(await tools.getAttribute('open'), null);
      assert.deepEqual(await toolbar.locator('button').allTextContents(),
        ['MA', 'EMA', 'BOLL', 'SAR', 'VOL', 'MAVOL', 'MACD', 'KDJ', 'RSI', 'ATR', 'ADX']);
      assert.deepEqual((await legend('sma').allTextContents()).map(text => text.match(/^MA \d+/)[0]),
        ['MA 50', 'MA 100', 'MA 200']);
      assert.deepEqual(await legend('sma').evaluateAll(elements => elements.map(el => el.style.getPropertyValue('--reading-color'))),
        ['#f4cc64', '#76cde6', '#c49bef']);
      await timeframe(43200).click();
      await waitChart(43200);
      await legend('rsi').filter({ hasText: /^RSI 8/ }).waitFor();
      assert.equal(await tools.getAttribute('data-drawings'), '1');
      assert.deepEqual((await legend('sma').allTextContents()).map(text => text.match(/^MA \d+/)[0]), ['MA 50', 'MA 3', 'MA 20']);
      for (const id of ['ema', 'bollinger', 'sar', 'mavol', 'macd', 'kdj', 'atr', 'adx']) await tap(indicator(id));
      await waitPanes(7);
      assert.equal(await chart.locator('.tv-lightweight-charts').count(), 1);
      assert.equal(await chart.locator('.chart-pane-legend').count(), 7);
      await chart.evaluate(el => el.scrollIntoView({ block: 'start' }));
      assert.equal(await chart.locator('[data-pane=price]').evaluate(el => {
        const { left, top } = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(left + 7, top + 7));
      }), true, 'legend remains above the canvas');
      await page.mouse.move(0, 0);
      await legend('adx').filter({ hasText: /^ADX [0-9]/ }).waitFor();
      assert.match(await legend('adx').first().innerText(), /^ADX [0-9]/);
      assert.match(await legend('adx').nth(1).innerText(), /^\+DI [0-9]/);
      assert.match(await legend('adx').nth(2).innerText(), /^−DI [0-9]/);
      assert.equal(await legend('mavol').first().locator('..').getAttribute('data-pane'), 'volume');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      const layout = await chart.evaluate(host => {
        const panes = chartAudit.chart.panes();
        return panes.map(pane => ({ height: pane.getHeight(), top: pane.getHTMLElement().getBoundingClientRect().top -
          host.getBoundingClientRect().top, series: pane.getSeries().length }));
      });
      assert.ok(layout[0].height >= (width < 500 ? 210 : 420), JSON.stringify(layout));
      assert.ok(layout.slice(1).every(pane => pane.height >= 73 && pane.height <= 125), JSON.stringify(layout));
      assert.deepEqual(layout.map(pane => pane.series), [14, 3, 1, 3, 3, 1, 3]);
      const toolbarRow = await toolbar.locator('button').evaluateAll(items => new Set(items.map(item => item.offsetTop)).size);
      assert.equal(toolbarRow, 1);
      await tools.locator(':scope > summary').click();
      await settings('sma').locator('summary').click();
      const ma = settings('sma').locator('[data-average-row="3"]');
      const period = ma.locator('[data-average-setting=period]');
      const color = ma.locator('[data-average-setting=color]');
      const lineWidth = ma.locator('[data-average-setting=width]');
      await period.fill('20');
      await period.press('Tab');
      assert.equal(await period.getAttribute('aria-invalid'), 'true');
      await period.fill('33');
      await period.press('Tab');
      await color.fill('#abcdef');
      await lineWidth.fill('3');
      await lineWidth.press('Tab');
      const ma33 = legend('sma').filter({ hasText: /MA 33/ });
      await ma33.waitFor();
      assert.equal(await ma33.evaluate(el => el.style.getPropertyValue('--reading-color')), '#abcdef');
      await page.waitForFunction(() => chartAudit.chart.panes()[0].getSeries().some(track => {
        const { color, lineWidth } = track.options();
        return color === '#abcdef' && lineWidth === 3;
      }));
      await settings('ema').locator('summary').click();
      const showEma = settings('ema').locator('[data-average-row="14"] [data-average-setting=enabled]');
      await showEma.uncheck();
      await page.waitForFunction(() => ![...document.querySelectorAll('[data-pane=price] [data-indicator=ema]')]
        .some(el => el.textContent.startsWith('EMA 14 ')));
      await showEma.check();
      await legend('ema').filter({ hasText: /^EMA 14 / }).waitFor();
      await tap(indicator('volume'));
      assert.equal(await active('volume'), 'false');
      await page.waitForFunction(() => !document.querySelector('#instrument-chart [data-indicator=volume]'));

      const placeChart = async () => {
        await chart.evaluate(el => el.scrollIntoView({ block: 'start' }));
        return chart.boundingBox();
      };
      let box = await placeChart();
      const ranges = [await range()];
      if (width < 500) {
        const cdp = await page.context().newCDPSession(page);
        const swipe = (type, points) => cdp.send('Input.dispatchTouchEvent', { type,
          touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
        const y = box.y + 125, center = box.x + box.width / 2;
        // Horizontal drag before pinch, so both gestures are independently checked.
        for (let attempt = 0; attempt < 2 && (await range()).from === ranges[0].from; attempt++) {
          await swipe('touchStart', [[center - 35, y]]);
          await page.waitForTimeout(40);
          for (const dx of [8, 16, 28, 40, 52, 64, 76, 88, 95]) {
            await swipe('touchMove', [[center - 35 + dx, y]]);
            await page.waitForTimeout(35);
          }
          await page.waitForTimeout(95);
          await swipe('touchEnd', []);
          await page.waitForTimeout(200);
        }
        ranges.push(await range());
        await swipe('touchStart', [[center - 22, y], [center + 22, y]]);
        for (const dx of [28, 43, 61]) {
          await swipe('touchMove', [[center - dx, y], [center + dx, y]]);
          await page.waitForTimeout(30);
        }
        await swipe('touchEnd', []);
        await cdp.detach();
      } else {
        await page.mouse.move(box.x + 400, box.y + 110);
        await page.mouse.down();
        await page.mouse.move(box.x + 505, box.y + 110, { steps: 8 });
        await page.mouse.up();
        ranges.push(await range());
        await page.mouse.wheel(0, -220);
        await page.waitForTimeout(160);
      }
      ranges.push(await range());
      const span = item => item.to - item.from;
      assert.notEqual(ranges[0].from, ranges[1].from, JSON.stringify(ranges));
      assert.ok(span(ranges[2]) < span(ranges[1]), JSON.stringify(ranges));
      // Crosshair from a lower native pane resolves one candle across the widget.
      await page.waitForTimeout(700);
      const hover = await page.evaluate(() => {
        const { chart, candles } = chartAudit;
        const time = chart.timeScale().coordinateToTime(95);
        const pane = chart.panes()[1].getHTMLElement().getBoundingClientRect();
        return { time, y: pane.top + 35, candle: candles.data().some(point => point.time === time) };
      });
      assert.equal(hover.candle, true);
      await page.mouse.move(box.x + 95, hover.y);
      await page.waitForFunction(time => [...document.querySelectorAll('.chart-pane-legend')].every(el => el.dataset.time === String(time)), hover.time);
      await page.mouse.move(0, 0);
      // Use the actual current month. The test sends one obsolete duplicate first.
      const beforeLive = await legend('rsi').innerText();
      const previous = await page.evaluate(() => ({ mounts: chartAudit.mounts, removes: chartAudit.removes, updates: chartAudit.updates, scroll: scrollY }));
      const beforeRange = await range();
      const socket = sockets.get('kline.M.BTCUSDT');
      assert.ok(socket);
      const liveMessage = (timestamp, close) => JSON.stringify({ topic: 'kline.M.BTCUSDT', data: [{
        start: month, timestamp, open: '999', high: '1250', low: '990', close, volume: '23',
      }] });
      const eventTime = await page.evaluate(() => Date.now());
      socket.send(liveMessage(eventTime, '1120'));
      socket.send(liveMessage(eventTime, '1120'));
      socket.send(liveMessage(eventTime - 100, '1100'));
      await page.waitForFunction(previous => document.querySelector('#instrument-chart [data-indicator="rsi"]').innerText !== previous, beforeLive);
      assert.deepEqual(await range(), beforeRange);
      assert.deepEqual(await page.evaluate(() => ({
        mounts: chartAudit.mounts, removes: chartAudit.removes, updates: chartAudit.updates, scroll: scrollY,
        newest: chartAudit.candles.data().at(-1).close,
      })), { ...previous, updates: previous.updates + 1, newest: 1120 });
      assert.equal(await chart.getAttribute('data-count'), '240');

      const mode = tools.locator('[data-draw-mode]');
      async function mark(type, positions, edit = false) {
        if (edit) await tools.locator('[data-edit-drawing]').click();
        else await mode.selectOption(type);
        box = await placeChart();
        for (const position of positions) {
          const x = box.x + box.width * position;
          const y = box.y + 95 + position * 40;
          if (width < 500) await page.touchscreen.tap(x, y);
          else await page.mouse.click(x, y);
        }
        await tools.getByText('Разметка сохранена').waitFor({ timeout: 4000 });
      }
      const drawingPrice = () => page.evaluate(() =>
        JSON.parse(localStorage.getItem('cryptoscope-drawings-v1:' + JSON.stringify(['BTC', 43200, 'Bybit spot · BTCUSDT'])))[0].first.price);
      const originalPrice = await drawingPrice();
      await mark('horizontal', [0.22], true);
      assert.notEqual(await drawingPrice(), originalPrice);
      await mark('trend', [0.25, 0.52]);
      await mark('fibonacci', [0.21, 0.56]);
      assert.equal(await tools.getAttribute('data-drawings'), '3');
      await tools.locator('[data-drawing-list]').selectOption('1');
      await tools.locator('[data-remove-drawing]').click();
      assert.equal(await tools.getAttribute('data-drawings'), '2');
      await timeframe(5).click();
      await waitChart(5);
      assert.equal(await tools.getAttribute('data-drawings'), '0');
      assert.equal(await active('rsi'), 'true');
      assert.equal(await active('volume'), 'false');
      await timeframe(43200).click();
      await waitChart(43200);
      await ma33.waitFor();
      const savedMa = settings('sma').locator('[data-average-row="33"]');
      assert.equal(await savedMa.locator('[data-average-setting=period]').inputValue(), '33');
      assert.equal(await savedMa.locator('[data-average-setting=color]').inputValue(), '#abcdef');
      assert.equal(await savedMa.locator('[data-average-setting=width]').inputValue(), '3');
      assert.equal(await tools.getAttribute('data-drawings'), '2');
      assert.equal(await active('volume'), 'false');
      assert.equal(await page.locator('#instrument-live-price').getAttribute('data-asset'), 'BTC');
      if (process.env.EVIDENCE) await chart.screenshot({ path: path.join(process.env.EVIDENCE, 'green-' + width + '.png') });

      await page.locator('#instrument-search').fill('Ethereum');
      await waitChart(43200, 'ETHUSDT');
      assert.equal(await tools.getAttribute('data-drawings'), '0');
      assert.equal(await active('rsi'), 'true');
      assert.equal(await active('volume'), 'false');
      await page.locator('#instrument-search').fill('Bitcoin');
      await waitChart(43200);
      assert.equal(await tools.getAttribute('data-drawings'), '2');
      await tools.locator('[data-reset-drawings]').click();
      assert.equal(await tools.getAttribute('data-drawings'), '0');
      assert.equal(await page.evaluate(() => chartAudit.mounts - chartAudit.removes), 1);

      const performance = await page.evaluate(async () => {
        const { indicatorInput, indicatorDefinitions, validateIndicator } = await import('/assets/technical-indicators.mjs');
        const bars = Array.from({ length: 3000 }, (_, i) => {
          const price = 1000 + i / 10 + Math.sin(i / 10) * 15;
          return { time: Date.UTC(1970, i + 1, 1) / 1000, open: price, high: price + 1, low: price - 1, close: price, volume: 100 };
        });
        const actual = globalThis.performance;
        const timings = [];
        for (let run = 0; run < 12; run++) {
          const start = actual.now();
          const calculate = indicatorInput(bars, 43200);
          for (const [id, definition] of Object.entries(indicatorDefinitions)) {
            const params = ['sma', 'ema'].includes(id) ? [[7, 14, 28, 50, 100, 200]]
              : validateIndicator(id, definition.parameters.map(parameter => parameter.initial));
            const series = calculate(id, params);
            if (!series.length || series.some(line => line.points.length !== bars.length)) {
              throw Error('Benchmark did not calculate every input candle');
            }
          }
          timings.push(actual.now() - start);
        }
        return { bars: bars.length, calculationMs: timings.sort((a, b) => a - b) };
      });
      assert.deepEqual(errors, []);
      assert.deepEqual(assetFailures, []);
      assert.ok(requests.some(item => item.symbol === 'ETHUSDT' && item.interval === 'M'));
      console.log(JSON.stringify({ width, touch: width < 500, errors, assetFailures, layout, ranges, performance }));
      await page.close();
    }
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
