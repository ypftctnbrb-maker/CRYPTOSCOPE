'use strict';

const assert = require('node:assert/strict');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const origin = 'https://cryptoscope-demo.test';
const now = Date.UTC(2026, 11, 13, 12, 0, 33);
const windows = [300, 900, 1800, 3600, 14400, 21600, 86400, 604800];
const demoLogos = { BTC: 'bitcoin', ETH: 'ethereum' };
const productionKeys = {
  'cryptoscope-theme-v1': 'green',
  'cryptoscope-instrument-favorites-v1': '["ETH"]',
  'cryptoscope-venue-catalogue-v1': '{"bybit":[{"scope":"spot","markets":[{"base":"SOL"}]}]}',
  'cryptoscope-indicators-v2:["BTC",5]': '{"sma":{"enabled":true}}',
};
const forbiddenPaths = ['/market-data/mexc/klines', '/market-data/valuation',
  '/assets/venue-catalogue.json', '/assets/market-cap-snapshot.json', '/assets/graphics-logo-index.json'];

async function verifyPage(browser, worker, width) {
  const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width === 390 });
  try {
    const external = [], sockets = [], requests = [], errors = [], policyErrors = [];
    let failedEmblem = false;
    let failedCardLogo = false;
    const page = await context.newPage();
    await page.clock.setFixedTime(new Date(now));
    await page.addInitScript(seed => {
      for (const [key, value] of Object.entries(seed)) localStorage.setItem(key, value);
      window.marketDatabaseOpens = [];
      const open = indexedDB.open.bind(indexedDB);
      indexedDB.open = (...args) => {
        window.marketDatabaseOpens.push(args[0]);
        return open(...args);
      };
    }, productionKeys);
    await page.addInitScript(() => {
      let library;
      Object.defineProperty(window, 'LightweightCharts', {
        get: () => library,
        set: value => {
          library = { ...value, createChart(host, options) {
            const chart = value.createChart(host, options);
            const subscribe = chart.subscribeCrosshairMove.bind(chart);
            const listeners = [];
            window.priceCrosshairFixture ??= event => listeners.forEach(listener => listener(event));
            chart.subscribeCrosshairMove = listener => {
              listeners.push(listener);
              subscribe(listener);
            };
            return chart;
          } };
        },
      });
    });
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (/content security policy/i.test(message.text())) policyErrors.push(message.text());
    });
    await page.routeWebSocket('**/*', socket => sockets.push(socket.url()));
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) {
        external.push(url.href);
        return route.abort();
      }
      requests.push(url.pathname);
      if (!failedEmblem && url.pathname === '/assets/market-logos/bitcoin-emblem.svg') {
        failedEmblem = true;
        return route.fulfill({ status: 503, headers: { 'cache-control': 'no-store' } });
      }
      if (!failedCardLogo && url.pathname === '/assets/market-logos/ethereum.svg') {
        failedCardLogo = true;
        return route.fulfill({ status: 503, headers: { 'cache-control': 'no-store' } });
      }
      const response = await worker.fetch(new Request(url));
      await route.fulfill({ status: response.status, headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer()) });
    });
    const response = await page.goto(origin + '/');
    await page.waitForFunction(() => /Демо|недоступны в этой сборке/.test(
      document.querySelector('#instrument-status').textContent));
    const assets = page.locator('#instrument-results button');
    assert.equal(await assets.count(), 2, 'Синтетический каталог BTC/ETH должен быть доступен');
    assert.deepEqual(await assets.evaluateAll(nodes => nodes.map(node => node.dataset.marketKey)), ['BTC', 'ETH']);
    assert.equal(response.headers()['content-security-policy'], "connect-src 'self'");
    assert.match(await page.locator('aside[aria-label="Тестовая сборка"]').innerText(), /Синтетические данные BTC и ETH/);
    const catalogueNote = page.locator('#instrument-category-note');
    assert.match(await catalogueNote.innerText(), /Синтетические цены и капитализация BTC и ETH/);
    assert.equal(await catalogueNote.locator('a').count(), 0);
    assert.equal(await page.locator('#instrument-fear-greed-status').innerText(), 'Индекс отсутствует в демо');
    assert.equal(await page.locator('#fear-and-greed .sentiment-source a').count(), 0);
    assert.ok(await page.locator('#instrument-refresh').isDisabled());
    assert.equal(await page.locator('html').getAttribute('data-theme'), 'lilac');

    const chart = page.locator('#instrument-chart');
    const waitChart = async interval => {
      await page.waitForFunction(interval => {
        const data = document.querySelector('#instrument-chart').dataset;
        return data.source === 'Синтетические данные' && Number(data.interval) === interval && Number(data.count) >= 120;
      }, interval);
      assert.equal(await chart.getAttribute('data-gaps'), '0');
    };
    await waitChart(5);
    const ohlc = page.locator('#instrument-ohlc');
    const volume = page.locator('#instrument-volume');
    const summary = page.locator('#instrument-summary');
    const trendLegend = chart.locator('[data-pane="price"]');
    const movingAverage = trendLegend.locator('[data-indicator="sma"]').first();
    await page.waitForFunction(() => /MA 50 \d/.test(document.querySelector('#instrument-chart [data-indicator="sma"]')?.textContent));
    const latestAverage = await movingAverage.innerText();
    const latestOhlc = await ohlc.innerText();
    const latestVolume = await volume.innerText();
    const latestSummary = await summary.innerText();
    assert.match(latestSummary, /0,1002004\d*%.*11:55:00 UTC/);
    assert.notEqual(latestOhlc, 'O — · H — · L — · C —');
    assert.equal(latestVolume, '12 BTC');
    const previousTime = Number(await chart.getAttribute('data-latest')) - 300;
    await page.evaluate(time => window.priceCrosshairFixture({ time, point: { x: 20, y: 20 }, seriesData: new Map() }), previousTime);
    assert.equal(await volume.innerText(), '18 BTC', 'The displayed volume must belong to the inspected candle');
    assert.match(await summary.innerText(), /0,1003009\d*%.*11:50:00 UTC/);
    await page.evaluate(() => window.priceCrosshairFixture({ point: { x: 20, y: 20 }, seriesData: new Map() }));
    assert.equal(await ohlc.innerText(), 'O — · H — · L — · C —', 'An empty chart area must not display the latest candle');
    assert.equal(await volume.innerText(), '—');
    assert.equal(await summary.innerText(), 'Нет данных для выбранной свечи.');
    assert.equal(await movingAverage.innerText(), 'MA 50 —', 'An empty chart area must not display the latest MA');
    assert.equal(await trendLegend.getAttribute('data-time'), '');
    await page.evaluate(() => window.priceCrosshairFixture({ seriesData: new Map() }));
    assert.equal(await ohlc.innerText(), latestOhlc);
    assert.equal(await volume.innerText(), latestVolume);
    assert.equal(await summary.innerText(), latestSummary);
    assert.equal(await movingAverage.innerText(), latestAverage);
    const fallback = page.locator('#instrument-sphere-logo[data-logo-state="unavailable"]');
    await fallback.waitFor({ timeout: 5000 });
    assert.equal(await fallback.innerText(), 'BTC');
    assert.equal(failedEmblem, true);
    const ethCard = assets.filter({ has: page.getByText('ETH', { exact: true }) });
    const cardFallback = ethCard.locator('span.asset-logo[aria-hidden="true"]');
    await cardFallback.waitFor({ timeout: 5000 });
    assert.equal(await cardFallback.innerText(), '◈');
    assert.equal(failedCardLogo, true);
    await ethCard.click();
    await page.waitForFunction(() => {
      const image = document.querySelector('[data-market-key="ETH"] img.asset-logo');
      return image?.naturalWidth > 0 && new URL(image.src).pathname === '/assets/market-logos/ethereum.svg';
    }, null, { timeout: 4000 }).catch(error => {
      throw new Error('The local ETH card logo must recover after selecting the card', { cause: error });
    });
    assert.equal(await ethCard.getAttribute('aria-pressed'), 'true');
    const search = page.locator('#instrument-search');
    await search.fill('BTC');
    await search.clear();
    assert.equal(await page.locator('#instrument-live-price').getAttribute('data-source'), 'Синтетические данные');
    assert.equal(await page.locator('#instrument-live-cap').getAttribute('data-asset'), 'BTC');
    assert.match(await page.locator('#instrument-chart-status').innerText(), /Синтетические данные/);

    const cvd = page.locator('#instrument-cvd-value');
    const period = page.locator('#instrument-cvd-period');
    const originalCanvas = await chart.locator('canvas').first().elementHandle();
    const seen = [];
    for (const [asset, tradeValue] of [['BTC', 1000], ['ETH', -200]]) {
      const card = assets.filter({ has: page.getByText(asset, { exact: true }) });
      await card.click();
      await page.waitForFunction(({ asset, id }) => {
        const cardImage = document.querySelector('[data-market-key="' + asset + '"] img');
        const sphere = document.querySelector('#instrument-sphere-logo');
        const emblem = sphere.querySelector('.sphere-emblem img');
        return sphere.dataset.logo === id && cardImage?.naturalWidth > 0 && emblem?.naturalWidth > 0 &&
          new URL(cardImage.src).pathname === '/assets/market-logos/' + id + '.svg' &&
          new URL(emblem.src).pathname === '/assets/market-logos/' + id + '-emblem.svg';
      }, { asset, id: demoLogos[asset] }, { timeout: 5000 });
      await waitChart(5);
      for (const field of ['price', 'cap']) {
        const value = page.locator('#instrument-live-' + field);
        assert.equal(await value.getAttribute('data-asset'), asset);
        assert.equal(await value.getAttribute('data-transport'), 'synthetic');
        const sourceLabel = page.locator('#instrument-live-' + field + '-status');
        assert.match(await sourceLabel.innerText(),
          /^Синтетические данные · \d{2}:\d{2}:\d{2} UTC$/,
          'Selected asset ' + field + ' must visibly identify synthetic data');
        assert.equal(await sourceLabel.evaluate(node => node.scrollWidth <= node.clientWidth),
          true, 'The source label must fit in its panel without horizontal clipping');
      }
      if (asset === 'BTC') {
        assert.equal(await originalCanvas.evaluate(canvas => canvas.isConnected), true,
          'Reselecting the active card must preserve the mounted chart');
        await originalCanvas.dispose();
      }
      for (const seconds of windows) {
        await period.selectOption(String(seconds));
        const expected = new Intl.NumberFormat('ru-RU', { signDisplay: 'always', maximumSignificantDigits: 7 })
          .format(tradeValue * (seconds / 300)) + ' USD';
        await page.waitForFunction(({ seconds, expected }) => {
          const node = document.querySelector('#instrument-cvd-value');
          return node.dataset.coverage === 'complete' &&
            Number(node.dataset.windowEnd) - Number(node.dataset.windowStart) === seconds * 1000 &&
            node.textContent === expected;
        }, { seconds, expected }, { timeout: 9000 });
        assert.equal(Number(await cvd.getAttribute('data-trades')), seconds / 300);
        seen.push([asset, seconds, expected]);
      }
    }
    await page.locator('#instrument-timeframes [data-minutes="60"]').click();
    await waitChart(60);
    assert.equal(await period.inputValue(), '604800', 'A manual CVD window must survive a candle interval change');
    assert.equal(Number(await cvd.getAttribute('data-window-end')) - Number(await cvd.getAttribute('data-window-start')),
      604800000);
    const automaticOption = period.locator('option[value="auto"]');
    assert.equal(await automaticOption.textContent(), 'Авто · 1h',
      'The automatic option must announce its effective window even while a manual option is selected');
    await period.selectOption('auto');
    const waitCvdWindow = seconds => page.waitForFunction(seconds => {
      const { coverage, windowStart, windowEnd } = document.querySelector('#instrument-cvd-value').dataset;
      return coverage === 'complete' && Number(windowEnd) - Number(windowStart) === seconds * 1000;
    }, seconds);
    await waitCvdWindow(3600);
    await page.locator('#instrument-timeframes [data-minutes="15"]').click();
    await waitChart(15);
    await waitCvdWindow(900);
    assert.equal(await period.inputValue(), 'auto');
    const automaticWindows = [[120, 3600, '1h'], [720, 21600, '6h'], [4320, 86400, '1d'],
      [43200, 604800, '1w'], [120, 3600, '1h']];
    for (const [minutes, seconds, label] of automaticWindows) {
      await page.locator('#instrument-timeframes [data-minutes="' + minutes + '"]').click();
      assert.equal(await automaticOption.textContent(), 'Авто · ' + label);
      await waitChart(minutes);
      await waitCvdWindow(seconds).catch(error => {
        throw new Error('Auto CVD must select ' + seconds + ' seconds for a ' + minutes + ' minute candle', { cause: error });
      });
    }
    assert.equal(await period.inputValue(), 'auto');
    await page.locator('#instrument-timeframes [data-minutes="60"]').click();
    await waitChart(60);
    await waitCvdWindow(3600);
    const oi = page.locator('#instrument-metrics li').filter({ hasText: /^OI/ });
    assert.match(await oi.innerText(), /неприменимо к споту/);
    await page.locator('#instrument-type').selectOption('perp');
    await page.waitForFunction(() => {
      const field = document.querySelector('#instrument-metrics li:nth-child(2) span');
      const record = JSON.parse(field.dataset.sourceDiagnostic ?? 'null');
      return record?.source === 'demo' && record.instrument === 'ETHUSD' && record.status === 'healthy' && record.value === 0;
    });
    assert.match(await oi.innerText(), /0 ETH/);
    await page.waitForFunction(() => {
      const value = document.querySelector('#instrument-cvd-value');
      const records = JSON.parse(document.querySelector('#instrument-cvd-primary').dataset.sourceDiagnostics ?? '[]');
      const expected = new Intl.NumberFormat('ru-RU', { signDisplay: 'always' }).format(-4800) + ' USD';
      return value.textContent === expected && records.some(record => record.observations.some(observation =>
        observation.market === 'perp' && observation.instrument === 'ETHUSD' && observation.status === 'healthy'));
    });
    const funding = page.locator('#instrument-metrics li').filter({ hasText: /^Funding/ });
    await funding.getByText(/0 %/).waitFor();
    for (const metric of ['long-short', 'liquidation']) {
      assert.equal(await page.locator('#instrument-' + metric).innerText(), '—');
      assert.equal(await page.locator('#instrument-' + metric + '-source').innerText(), 'Данные отсутствуют в демо.');
    }
    assert.equal(await page.locator('#instrument-liquidation-summary').innerText(), '—');
    await page.locator('#instrument-type').selectOption('spot');
    for (const metric of ['long-short', 'liquidation']) {
      assert.equal(await page.locator('#instrument-' + metric + '-source').innerText(), 'Неприменимо к споту');
    }
    assert.equal(await page.locator('#instrument-live-price').getAttribute('data-asset'), 'ETH');
    assert.equal(await page.locator('#instrument-favorite').getAttribute('aria-pressed'), 'false');
    await page.locator('#instrument-favorite').click();
    await page.locator('#instrument-theme').click();
    await page.locator('[data-indicator-toggle="ema"]').click();
    assert.deepEqual(await page.evaluate(keys => Object.fromEntries(keys.map(key => [key, localStorage.getItem(key)])),
      Object.keys(productionKeys)), productionKeys);
    assert.equal(await page.evaluate(() => localStorage.getItem('cryptoscope-demo-v1:cryptoscope-instrument-favorites-v1')), '["ETH"]');
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem(
      'cryptoscope-demo-v1:cryptoscope-indicators-v2:["ETH",60]')).ema.enabled), true);
    const selectedPrice = page.locator('#instrument-live-price');
    const count = page.locator('#instrument-count');
    await search.fill('ZZZNOTLISTED');
    assert.equal(await assets.count(), 0);
    assert.equal(await count.innerText(), 'Активов: 0 · По запросу ничего не найдено.');
    assert.equal(await selectedPrice.getAttribute('data-asset'), 'ETH');
    assert.ok(await page.locator('#instrument-prev').isDisabled());
    assert.ok(await page.locator('#instrument-next').isDisabled());
    await search.clear();
    assert.equal(await assets.count(), 2);
    await page.locator('#instrument-favorites').click();
    await search.fill('BTC');
    assert.equal(await assets.count(), 0);
    assert.equal(await count.innerText(), 'Активов: 0 · По запросу ничего не найдено.');
    assert.equal(await selectedPrice.getAttribute('data-asset'), 'ETH', 'Search must leave the chart on ETH when BTC is filtered out');
    await search.clear();
    await page.locator('#instrument-all').click();
    assert.match(await catalogueNote.innerText(), /Синтетические цены и капитализация BTC и ETH/);
    await search.fill('BTC');
    assert.equal(await assets.count(), 1);
    assert.equal(await selectedPrice.getAttribute('data-asset'), 'BTC');
    await search.clear();
    await page.locator('#instrument-favorites').click();
    const peer = await context.newPage();
    try {
      await peer.route(origin + '/favorites-peer', route => route.fulfill({ contentType: 'text/html', body: '<title>Favorites fixture</title>' }));
      await peer.goto(origin + '/favorites-peer');
      await peer.evaluate(() => localStorage.setItem('cryptoscope-demo-v1:cryptoscope-instrument-favorites-v1', '["BTC"]'));
      await assets.filter({ has: page.getByText('BTC', { exact: true }) }).waitFor({ timeout: 4000 });
      assert.equal(await assets.count(), 1);
      assert.equal(await page.locator('#instrument-favorite').getAttribute('aria-pressed'), 'true');
      await page.locator('#instrument-results [data-market-key="BTC"]').focus();
      await peer.evaluate(() => localStorage.setItem('cryptoscope-demo-v1:cryptoscope-instrument-favorites-v1', '["BTC","ETH"]'));
      await page.locator('#instrument-results [data-market-key="ETH"]').waitFor({ timeout: 4000 });
      assert.equal(await page.evaluate(() => document.activeElement.dataset.marketKey), 'BTC',
        'An updated catalogue must keep focus on a card still in the results');
      await peer.evaluate(() => localStorage.setItem('cryptoscope-demo-v1:cryptoscope-instrument-favorites-v1', '["ETH"]'));
      await page.locator('#instrument-results [data-market-key="BTC"]').waitFor({ state: 'detached', timeout: 4000 });
      assert.equal(await page.evaluate(() => document.activeElement.dataset.marketKey), 'ETH');
      await peer.evaluate(() => localStorage.removeItem('cryptoscope-demo-v1:cryptoscope-instrument-favorites-v1'));
      await assets.first().waitFor({ state: 'detached', timeout: 4000 });
      assert.equal(await count.innerText(), 'Активов: 0 · В избранном пока нет монет.');
      assert.equal(await page.evaluate(() => document.activeElement.id), 'instrument-favorites');
      assert.equal(await page.locator('#instrument-favorite').getAttribute('aria-pressed'), 'false');
    } finally {
      await peer.close();
    }
    for (const tab of ['gainers', 'losers']) {
      await page.locator('#instrument-' + tab).click();
      assert.equal(await assets.count(), 0);
      assert.equal(await catalogueNote.innerText(), 'Изменение за 24 часа отсутствует в демо.');
    }
    await waitChart(60);
    const canvas = chart.locator('canvas').first();
    await canvas.waitFor();
    const cvdRecord = page.locator('#instrument-cvd-primary');
    const event = (type, persisted) => page.evaluate(({ type, persisted }) =>
      window.dispatchEvent(new PageTransitionEvent(type, { persisted })), { type, persisted });
    await event('pagehide', true);
    assert.equal(await canvas.count(), 0);
    assert.equal(await cvdRecord.getAttribute('data-source-diagnostics'), null);
    await event('pageshow', false);
    assert.equal(await canvas.count(), 0);
    await event('pageshow', true);
    await canvas.waitFor({ timeout: 4000 });
    await waitChart(60);
    await waitCvdWindow(3600);
    await page.waitForFunction(() => Boolean(document.querySelector('#instrument-cvd-primary').dataset.sourceDiagnostics));
    assert.equal(await selectedPrice.getAttribute('data-asset'), 'BTC');
    assert.equal(await page.locator('#instrument-type').inputValue(), 'spot');
    const type = page.locator('#instrument-type');
    await type.selectOption('futures');
    assert.equal(await chart.isHidden(), true);
    assert.equal(await summary.innerText(), 'Цена и объём выбранного типа рынка недоступны.');
    assert.match(await page.locator('#instrument-source').innerText(), /Источник недоступен/);
    assert.equal(await page.locator('#instrument-long-short-source').innerText(), 'Данные недоступны для срочного рынка');
    assert.equal(await page.locator('#instrument-liquidation-source').innerText(), 'Данные недоступны для срочного рынка');
    assert.match(await oi.innerText(), /— · данные недоступны/, 'Futures OI must explain missing data');
    assert.match(await funding.innerText(), /— · только для бессрочных фьючерсов/);
    assert.equal(await oi.locator('[data-source-diagnostic]').count(), 0);
    assert.equal(await funding.locator('[data-source-diagnostic]').count(), 0);
    assert.equal(await ohlc.innerText(), 'O — · H — · L — · C —');
    assert.equal(await volume.innerText(), '—');
    assert.equal(await selectedPrice.getAttribute('data-asset'), 'BTC');
    const cvdStatus = page.locator('#instrument-cvd-status');
    const flowSource = page.locator('#instrument-trade-flow-source');
    const noTrades = 'Нет источников сделок для выбранного рынка';
    for (const [value, label] of [['auto', '1h'], ['900', '15m']]) {
      await period.selectOption(value);
      await page.waitForFunction(({ label }) => {
        const status = document.querySelector('#instrument-cvd-status');
        const { candidateSources } = document.querySelector('#instrument-cvd-value').dataset;
        return candidateSources === '0' && status.textContent.startsWith(label + ' · ');
      }, { label });
      assert.match(await cvdStatus.innerText(), new RegExp(noTrades));
      assert.doesNotMatch(await cvdStatus.innerText(), /0 из 0 источников|сделок: 0/);
      assert.equal(await flowSource.innerText(), noTrades);
      assert.equal(await cvd.innerText(), '—');
      assert.equal(await page.locator('#instrument-trade-flow').innerText(), '—');
    }
    const setTabHidden = hidden => page.evaluate(hidden => {
      if (hidden) Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      else delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    }, hidden);
    await setTabHidden(true);
    assert.equal(await cvdStatus.innerText(), 'Обновление приостановлено');
    assert.equal(await flowSource.innerText(), 'Обновление приостановлено');
    assert.equal(await cvdRecord.getAttribute('data-source-diagnostics'), null);
    await setTabHidden(false);
    await page.waitForFunction(noTrades =>
      document.querySelector('#instrument-cvd-status').textContent.includes(noTrades), noTrades);
    assert.equal(await flowSource.innerText(), noTrades);
    assert.equal(await chart.isHidden(), true);
    await period.selectOption('auto');
    await type.selectOption('spot');
    await waitChart(60);
    await waitCvdWindow(3600);
    assert.match(await flowSource.innerText(), /Дельта сделок/);
    assert.match(await oi.innerText(), /неприменимо к споту/);
    assert.match(await funding.innerText(), /неприменимо к споту/);
    const restoredCanvas = await canvas.elementHandle();
    await event('pageshow', true);
    assert.equal(await restoredCanvas.evaluate(node => node.isConnected), true);
    await restoredCanvas.dispose();
    assert.deepEqual(await page.evaluate(() => window.marketDatabaseOpens), []);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    assert.deepEqual(requests.filter(path => forbiddenPaths.includes(path) || path.startsWith('/market-data/')), []);
    assert.deepEqual(external, []);
    assert.deepEqual(sockets, []);
    assert.deepEqual(errors, []);
    assert.deepEqual(policyErrors, []);
    console.log(JSON.stringify({ width, version: browser.version(), source: 'synthetic', windows: seen,
      spotOiAbsent: true, perpZeroOi: true, perpCvdIndependent: true, externalRequests: 0, sockets: 0,
      productionStorageUntouched: true, logos: demoLogos, emblemRecoveredOnReselect: true, scopedSearch: true,
      cardLogoFallback: true }));
  } finally {
    await context.close();
  }
}

async function main() {
  const { default: worker } = await import(pathToFileURL(process.argv[2]).href);
  globalThis.caches = { default: { match() { throw Error('Demo must not consult market cache'); } } };
  for (const path of forbiddenPaths.slice(0, -1)) {
    const response = await worker.fetch(new Request(origin + path));
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get('cache-control'), 'no-store', path);
  }
  const index = await (await worker.fetch(new Request(origin + '/assets/market-logo-index.json'))).json();
  for (const path of ['/', '/instruments.html']) {
    const html = await (await worker.fetch(new Request(origin + path))).text();
    assert.match(html, /<p id="instrument-category-note"[^>]*>Синтетические цены и капитализация BTC и ETH<\/p>/);
    assert.match(html, /<span id="instrument-fear-greed-status">Индекс отсутствует в демо<\/span>/);
    assert.match(html, /<small class="sentiment-source">Синтетический профиль<\/small>/);
  }
  assert.deepEqual(Object.keys(index).sort(), Object.values(demoLogos).sort(), 'Demo must contain only BTC and ETH logos');
  for (const id of Object.values(demoLogos)) assert.equal(index[id].license, 'CC0-1.0');
  const manifest = await (await worker.fetch(new Request(origin + '/preview-sha256.txt'))).text();
  const publishedLogos = manifest.split('\n').flatMap(line => line.match(/  \.\/assets\/market-logos\/(.+)$/)?.[1] ?? []);
  assert.deepEqual(publishedLogos.sort(), Object.values(demoLogos).flatMap(id => [id + '.svg', id + '-emblem.svg']).sort());
  const unrelatedLogo = await worker.fetch(new Request(origin + '/assets/market-logos/solana.svg'));
  assert.equal(unrelatedLogo.status, 404);
  const browser = await chromium.launch({ executablePath: '/usr/bin/chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    for (const width of [390, 1920]) await verifyPage(browser, worker, width);
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
