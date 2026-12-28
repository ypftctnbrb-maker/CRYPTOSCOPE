'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.css': 'text/css', '.json': 'application/json' };

async function main() {
  const root = path.resolve(process.env.PREVIEW_ROOT);
  const { spotChartExclusions } = await import(pathToFileURL(path.join(root, 'assets/spot-chart-exclusions.mjs')));
  const exclusions = Object.keys(spotChartExclusions);
  const { searchAssets } = await import(pathToFileURL(path.join(root, 'assets/venue-catalogue.mjs')));
  const { catalogue } = JSON.parse(await fs.readFile(path.join(root, 'assets/venue-catalogue.json')));
  const { assets: caps } = JSON.parse(await fs.readFile(path.join(root, 'assets/market-cap-snapshot.json')));
  const expectedTotal = searchAssets(catalogue, '', { caps, excluded: new Set(exclusions), valuedAt: Date.now() }).total;
  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://local').pathname;
    const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    try {
      if (!file.startsWith(root + path.sep)) throw Error('outside site');
      res.writeHead(200, { 'Content-Type': types[path.extname(file)] }).end(await fs.readFile(file));
    } catch { if (!res.headersSent) res.writeHead(404); res.end(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    for (const [width, height] of [[320, 740], [375, 812], [390, 844], [430, 932], [1920, 1080]]) {
      const mobile = width <= 430;
      const page = await browser.newPage({ viewport: { width, height }, isMobile: mobile, hasTouch: mobile,
        reducedMotion: 'no-preference' });
      const requests = [], errors = [], remoteImages = [];
      let releaseCandles;
      const initialCandles = new Promise(resolve => { releaseCandles = resolve; });
      let releaseEurcTrades;
      const eurcTrades = new Promise(resolve => { releaseEurcTrades = resolve; });
      page.on('request', request => {
        if (request.resourceType() === 'image' && !request.url().startsWith(origin)) remoteImages.push(request.url());
      });
      page.on('pageerror', error => errors.push(error.message));
      const now = Date.parse('2026-12-07T12:02:00Z');
      await page.clock.setFixedTime(new Date(now));
      const minute = Math.floor(now / 300000) * 300000;
      await page.route('**/*', route => route.request().url().startsWith(origin) ? route.continue() : route.abort());
      await page.route('**/assets/venue-catalogue.json', async route => {
        const seed = JSON.parse(await fs.readFile(path.join(root, 'assets/venue-catalogue.json')));
        for (const scopes of Object.values(seed.catalogue)) {
          for (const scope of scopes) {
            scope.retrievedAt = new Date(now).toISOString();
            for (const market of scope.markets) {
              delete market.observedAt;
              delete market.stale;
            }
          }
        }
        return route.fulfill({ json: seed });
      });
      await page.route('https://api.bybit.com/**', route => {
        if (route.request().url().includes('/kline?')) requests.push('Bybit');
        return route.fulfill({ status: 503 });
      });
      await page.routeWebSocket('**/*', () => {});
      await page.routeWebSocket('wss://stream.bybit.com/**', () => {});
      await page.route('https://www.okx.com/**', async route => {
        const url = new URL(route.request().url());
        const id = url.searchParams.get('instId');
        const tradeTime = id === 'NMR-USDT' ? now : minute;
        const widthMs = (url.searchParams.get('bar') === '15m' ? 15 : 5) * 60000;
        if (url.pathname.endsWith('/history-candles')) {
          const before = Number(url.searchParams.get('after'));
          return route.fulfill({ json: { code: '0', data: Array.from({ length: 20 }, (_, i) =>
            [String(before - (i + 1) * widthMs), '60500', '61200', '60400', '61000', '7']) } });
        }
        const rows = {
          candles: Array.from({ length: 30 }, (_, i) =>
            [String(Math.floor(now / widthMs) * widthMs - i * widthMs), '61000', '61200', '60900', '61010', '5']),
          ticker: [{ instId: id, open24h: id?.startsWith('ETH') ? '62000' : '60000', last: '61010', ts: String(now) }],
          'history-trades': id === 'EURC-USDC' ? [] : [
            { instId: id, tradeId: 'history-buy', ts: String(tradeTime - 2000), px: '61000', sz: '2', side: 'buy' },
            { instId: id, tradeId: 'history-sell', ts: String(tradeTime - 1000), px: '61000', sz: '1', side: 'sell' },
          ],
        };
        if (url.pathname.endsWith('/candles')) {
          requests.push('OKX');
          await initialCandles;
        }
        if (id === 'EURC-USDC' && url.pathname.endsWith('/history-trades')) await eurcTrades;
        return route.fulfill({ json: { code: '0', data: rows[url.pathname.split('/').at(-1)] ?? [] } });
      });
      await page.routeWebSocket('wss://ws.okx.com/**', () => {});
      const bitfinexTrades = [[1, now - 1000, 2, 10], [2, now - 600000, -1, 30]];
      await page.route('https://api-pub.bitfinex.com/v2/trades/**', route => width === 390
        ? route.abort('failed') : route.fulfill({ json: bitfinexTrades }));
      await page.routeWebSocket('wss://api-pub.bitfinex.com/ws/2', socket => {
        socket.onMessage(message => {
          const sub = JSON.parse(message);
          if (sub.symbol !== 'tBTCUSD' || sub.channel !== 'trades') return;
          socket.send(JSON.stringify({ event: 'subscribed', channel: 'trades', symbol: sub.symbol, chanId: 7 }));
          socket.send(JSON.stringify([7, bitfinexTrades]));
        });
      });
      await page.addInitScript(() => {
        window.lab = { lcp: null, cls: 0 };
        new PerformanceObserver(list => {
          window.lab.lcp = list.getEntries().at(-1)?.startTime ?? null;
        }).observe({ type: 'largest-contentful-paint', buffered: true });
        new PerformanceObserver(list => {
          for (const e of list.getEntries()) if (!e.hadRecentInput) window.lab.cls += e.value;
        }).observe({ type: 'layout-shift', buffered: true });
      });
      await page.addInitScript(() => {
        if (!localStorage.getItem('cryptoscope-theme-v1')) localStorage.setItem('cryptoscope-theme-v1', innerWidth > 500 ? 'amber' : 'graphite');
      });
      await page.route('https://api.alternative.me/fng/**', route => {
        assert.equal(new URL(route.request().url()).searchParams.get('limit'), '2');
        return route.fulfill(width === 320 ? { status: 503 } : { json: {
          data: [
            { value: width === 430 ? '72' : '12', value_classification: width === 430 ? 'Greed' : 'Extreme Fear',
              timestamp: String(Math.floor(now / 1000)) },
            { value: '14', value_classification: 'Extreme Fear',
              timestamp: String(Math.floor(now / 1000) - (width === 375 ? 3600 : 86400)) },
          ],
          metadata: { error: null },
        } });
      });
      const firstCandlesRequest = page.waitForRequest(request =>
        new URL(request.url()).pathname === '/api/v5/market/candles');
      await page.goto(origin + '/');
      await firstCandlesRequest;
      const chartFrame = page.locator('#instrument-chart');
      const awaitingCandles = await chartFrame.evaluate(node => node.clientHeight);
      const verifyRankingUpdate = width === 390 || width === 1920;
      const btcRanked = page.locator('#instrument-results [data-market-key="BTC"]');
      if (verifyRankingUpdate) {
        await page.locator('#instrument-gainers').click();
        assert.equal(await btcRanked.count(), 0);
      }
      releaseCandles();
      assert.ok(awaitingCandles >= 224, 'reserve the price chart while waiting for candles');
      await chartFrame.locator('canvas').first().waitFor();
      if (verifyRankingUpdate) {
        await btcRanked.waitFor({ timeout: 5000 });
        assert.match(await btcRanked.locator('.asset-quote').innerText(), /24ч [\d,]+%/);
        await page.locator('#instrument-all').click();
      }
      assert.equal(await chartFrame.evaluate(node => node.clientHeight), awaitingCandles);
      const sentiment = page.locator('#fear-and-greed');
      assert.equal(await sentiment.count(), 1, 'ring and value belong to the same sentiment card');
      await page.waitForFunction(() => !document.querySelector('#instrument-fear-greed-status').textContent.includes('Загрузка'));
      assert.equal(await page.locator('#instrument-fear-greed').innerText(), width === 320 ? '—' : width === 430 ? '72' : '12');
      const expectedDelta = width === 320 || width === 375 ? '—' : width === 430 ? '▲ +58' : '▼ −2';
      await page.waitForFunction(expected => document.querySelector('#instrument-fear-greed-delta').textContent === expected,
        expectedDelta, { timeout: 5000 });
      assert.equal(await page.locator('#instrument-fear-greed-needle').isVisible(), width !== 320);
      assert.equal(await page.locator('#instrument-fear-greed-sector').isVisible(), width !== 320);
      if (width === 320) {
        assert.match(await page.locator('#instrument-fear-greed-status').innerText(), /недоступен/);
      } else {
        assert.equal(await page.locator('#instrument-fear-greed-status').innerText(),
          width === 430 ? 'Жадность' : 'Крайний страх');
        assert.equal(await page.locator('#instrument-fear-greed-time').getAttribute('datetime'),
          new Date(Math.floor(now / 1000) * 1000).toISOString());
      }
      const gaugeBounds = await page.locator('.sentiment-gauge').boundingBox();
      const cardBounds = await sentiment.boundingBox();
      assert.ok(gaugeBounds.x + gaugeBounds.width <= cardBounds.x + cardBounds.width);
      assert.equal(await sentiment.locator('a').getAttribute('href'),
        'https://alternative.me/crypto/fear-and-greed-index/');
      if (width <= 430) {
        const mobile = await page.evaluate(() => {
          const bounds = selector => document.querySelector(selector).getBoundingClientRect();
          return {
            titleAboveGauge: bounds('#instrument-fear-greed-title').bottom <= bounds('.sentiment-gauge').top,
            gaugeWidth: bounds('.sentiment-gauge').width,
            heroTitleAboveSphere: bounds('.market-hero-copy').bottom <= bounds('.instrument-sphere').top,
            intervalsWidth: bounds('.timeframes').width,
            chartPanelWidth: document.querySelector('.timeframes').closest('.instrument-panel').clientWidth,
            inputFont: parseFloat(getComputedStyle(document.querySelector('#instrument-search')).fontSize),
            navTouch: Math.min(...[...document.querySelectorAll('.workspace-links a')].map(a => a.offsetHeight)),
          };
        });
        assert.ok(mobile.titleAboveGauge, 'mobile sentiment heading uses a separate row');
        assert.ok(mobile.gaugeWidth >= 136, 'mobile gauge remains readable at 320 px');
        assert.ok(mobile.heroTitleAboveSphere, 'mobile title leaves the sphere artwork unobstructed');
        assert.ok(mobile.intervalsWidth >= mobile.chartPanelWidth - 24, 'mobile intervals fill the available row');
        assert.ok(mobile.inputFont >= 16, 'mobile search input uses at least 16 px');
        assert.ok(mobile.navTouch >= 44, 'mobile navigation has 44 px tap targets');
      }
      if (process.env.PREVIEW_SCREENSHOTS) {
        await sentiment.screenshot({ path: path.join(process.env.PREVIEW_SCREENSHOTS, 'sentiment-' + width + '.png') });
      }
      await page.waitForFunction(() => document.querySelector('#instrument-source').textContent.includes('смена источника') &&
        document.querySelector('#instrument-cvd-status').textContent.includes('частичная сумма +20 USD'));
      assert.equal(await page.locator('html').getAttribute('data-theme'), 'lilac');
      const themeButton = page.getByRole('button', { name: /Сменить тему/ });
      assert.equal(await themeButton.count(), 1);
      assert.equal(await themeButton.innerText(), '');
      assert.equal(await page.evaluate(() => localStorage.getItem('cryptoscope-theme-v1')), 'lilac');
      await themeButton.focus();
      await themeButton.press('Enter');
      assert.equal(await page.locator('html').getAttribute('data-theme'), 'green');
      await themeButton.press('Space');
      assert.equal(await page.locator('html').getAttribute('data-theme'), 'blue');
      assert.equal(await page.evaluate(() => localStorage.getItem('cryptoscope-theme-v1')), 'blue');
      await themeButton.click();
      assert.equal(await page.locator('html').getAttribute('data-theme'), 'lilac');
      await themeButton.click();
      assert.match(await page.locator('#instrument-category-note').innerText(), /капитализаци/);
      assert.equal(await page.getByRole('navigation').getByRole('link').count(), 7);
      assert.deepEqual(requests.slice(0, 2), ['Bybit', 'OKX']);
      assert.match(await page.locator('#instrument-source').innerText(), /смена источника/);
      assert.equal(await page.locator('#instrument-venue, select[aria-label="Биржа"]').count(), 0);
      const search = page.locator('#instrument-search');
      const keys = await page.locator('#instrument-results button').evaluateAll(rows => rows.map(row => row.dataset.marketKey));
      assert.ok(keys.length > 0);
      assert.equal(keys.length, new Set(keys).size);

      await search.fill('биткоин');
      assert.equal(await page.locator('#instrument-results button').count(), 1);
      await page.waitForFunction(() => /24ч.+%.*Спот/.test(document.querySelector('.asset-quote')?.textContent));
      assert.equal(await page.locator('#instrument-cvd-chart').count(), 0);
      assert.equal(await page.locator('#instrument-cvd-period option:not([value="auto"])').count(), 8);
      const cvdStatus = page.locator('#instrument-cvd-status');
      const cvdValue = page.locator('#instrument-cvd-value');
      const waitFifteenSum = () => page.waitForFunction(shouldBePartial => {
        const value = document.querySelector('#instrument-cvd-value').textContent;
        const status = document.querySelector('#instrument-cvd-status').textContent;
        return shouldBePartial ? value === '—' && status.includes('частичная сумма -10 USD') : value === '-10 USD';
      }, width === 390);
      assert.match(await cvdStatus.innerText(), /5m.*Накопление данных.*полных: 0/);
      assert.equal(await cvdValue.getAttribute('data-coverage'), 'partial');
      assert.equal(await cvdValue.innerText(), '—');
      const tradeFlow = page.locator('#instrument-trade-flow');
      for (const id of ['instrument-btc', 'instrument-long-short', 'instrument-liquidation', 'instrument-trade-flow']) {
        const card = page.locator('#' + id).locator('xpath=ancestor::article[1]');
        assert.equal(await card.count(), 1, id);
        assert.equal(await card.isVisible(), false, id + ' must remain hidden');
      }
      for (const id of ['market-calendar', 'news']) {
        const width = await page.locator('#' + id).evaluate(node => ({
          card: node.getBoundingClientRect().width,
          parent: node.parentElement.getBoundingClientRect().width,
        }));
        assert.ok(Math.abs(width.card - width.parent) < 2, id + ' must fill its section');
      }
      const tradeFlowSource = page.locator('#instrument-trade-flow-source');
      assert.equal(await tradeFlow.innerText(), '—');
      assert.equal(await tradeFlowSource.innerText(), 'Окно CVD покрыто частично',
        'The trade flow must identify partial CVD coverage');
      for (const [seconds, label] of [[900, '15m'], [1800, '30m'], [3600, '1h'], [14400, '4h'],
        [21600, '6h'], [86400, '1d'], [604800, '1w']]) {
        await page.locator('#instrument-cvd-period').selectOption(String(seconds));
        await waitFifteenSum();
        assert.match(await cvdStatus.innerText(), new RegExp('^' + label));
        assert.equal(await cvdValue.getAttribute('data-coverage'), width === 390 ? 'partial' : 'complete');
        if (width === 390) {
          assert.equal(await tradeFlow.innerText(), '—');
          assert.equal(await tradeFlowSource.innerText(), 'Окно CVD покрыто частично');
        } else {
          assert.equal(await tradeFlow.innerText(), '-10 USD');
          assert.match(await tradeFlowSource.innerText(), /Дельта сделок/);
        }
      }
      await page.locator('#instrument-cvd-period').selectOption('900');
      await waitFifteenSum();
      if (width === 1920) {
        const chart = page.locator('#instrument-chart');
        await chart.scrollIntoViewIfNeeded();
        const bounds = await chart.boundingBox();
        await page.mouse.move(bounds.x + bounds.width * .35, bounds.y + 80);
        const olderCandles = page.waitForRequest(request => {
          const url = new URL(request.url());
          return url.pathname === '/api/v5/market/history-candles' && url.searchParams.get('instId') === 'BTC-USDT';
        });
        // The fixture freezes Date.now(); cross the chart's pagination cooldown explicitly.
        await page.clock.setFixedTime(new Date(now + 1000));
        await page.mouse.wheel(-3500, 0);
        await olderCandles;
      }
      await page.getByRole('button', { name: '15м', exact: true }).click();
      await page.waitForFunction(() => document.querySelector('#instrument-chart').dataset.interval === '15' &&
        Number(document.querySelector('#instrument-chart').dataset.count) === 30);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      const layout = await page.evaluate(() => {
        const nav = document.querySelector('.workspace-links');
        const selectors = '.workspace-links, .workspace-links a, .instrument-panel, .instrument-results, .market-cards article, #instrument-chart canvas';
        return { navColumns: getComputedStyle(nav).gridTemplateColumns,
          clipped: [...document.querySelectorAll(selectors)].some(node => {
            const bounds = node.getBoundingClientRect();
            return bounds.width > 0 && (bounds.left < -1 || bounds.right > innerWidth + 1);
          }) };
      });
      assert.equal(layout.clipped, false);
      if (width <= 430) assert.equal(layout.navColumns.split(' ').length, 3);
      if (process.env.EVIDENCE) {
        await page.evaluate(() => scrollTo(0, 0));
        await page.screenshot({ path: path.join(process.env.EVIDENCE, 'green-' + width + '.png'), fullPage: width === 390 });
      }
      await search.fill('Ethereum');
      await page.locator('#instrument-results button').first().click();
      await page.waitForFunction(() => /ETH/.test(document.querySelector('#instrument-title').textContent));
      await search.fill('ALKN');
      assert.equal(await page.locator('#instrument-results button').count(), 0);
      await search.fill('BVIV');
      assert.equal(await page.locator('#instrument-results button').count(), 0);
      await search.fill('биткоин');
      assert.equal(await page.locator('#instrument-results button').count(), 1);
      assert.match(await page.locator('#instrument-results button').innerText(), /Спот.*Бессрочный фьючерс/);
      assert.equal(await page.locator('#instrument-results button img').evaluate(img => img.complete && img.naturalWidth > 0), true);
      assert.doesNotMatch(await page.locator('#instrument-results').innerText(), /Bybit|OKX|Hyperliquid|Bitfinex|MEXC/i);
      assert.deepEqual(errors, []);
      await page.evaluate(() => scrollTo(0, 0));
      await page.locator('#instrument-sphere[data-animated]').waitFor();
      const lab = await page.evaluate(() => new Promise(resolve => {
        let n = 0, start;
        function frame(t) {
          start ??= t;
          if (t - start >= 1200) resolve({ ...window.lab, fps: n * 1000 / (t - start) });
          else { n++; requestAnimationFrame(frame); }
        }
        requestAnimationFrame(frame);
      }));
      console.log('LAB', width, JSON.stringify(lab));
      assert.ok(lab.cls <= 0.1, 'layout shift at ' + width + ' px was ' + lab.cls);
      console.log(width, 'PASS: assets, Bybit → OKX fallback, 24h, numeric CVD and price 15m, ETH selection');
      await search.fill('Ethereum');
      await page.waitForFunction(() => /24ч -/.test(document.querySelector('.asset-quote')?.textContent));
      await search.fill('');
      await page.locator('#instrument-gainers').click();
      await page.locator('[data-market-key="BTC"]').click();
      const sphereLogo = page.locator('#instrument-sphere-logo');
      await page.waitForFunction(() => document.querySelector('#instrument-sphere-logo').dataset.logo === 'bitcoin');
      const btcMark = sphereLogo.locator('.sphere-emblem');
      await btcMark.waitFor();
      assert.match(await btcMark.locator('img').getAttribute('src'), /bitcoin-emblem\.svg$/);
      const motion = await btcMark.evaluate(mark => {
        const animations = mark.getAnimations();
        const [rise] = animations;
        const { duration } = rise.effect.getTiming();
        const elapsed = animations.map(animation => animation.currentTime);
        animations.forEach(animation => animation.pause());
        const frames = [0, .25, .5, .75, .9, 1].map(progress => {
          animations.forEach(animation => { animation.currentTime = duration * progress; });
          const style = getComputedStyle(mark);
          const matrix = new DOMMatrixReadOnly(style.transform);
          return { opacity: Number(style.opacity), scale: matrix.a, depth: matrix.f / mark.offsetHeight,
            blur: Number(style.filter.match(/blur\(([\d.]+)px\)/)?.[1] ?? 0) };
        });
        animations.forEach((animation, index) => {
          animation.currentTime = elapsed[index];
          animation.play();
        });
        return { duration, frames };
      });
      const [inDepth, soft, halfway, nearCenter, landing, settled] = motion.frames;
      assert.equal(inDepth.opacity, 0);
      assert.ok(inDepth.depth >= .2 && inDepth.blur >= 3);
      assert.ok(soft.opacity > .04 && soft.opacity < .24 && soft.depth > .14);
      assert.ok(halfway.blur < 1, 'bring the emblem into focus gradually before it reaches the centre');
      assert.ok(motion.duration >= 1500, 'leave time for a gradual rise and landing');
      assert.ok(halfway.opacity > .35 && halfway.opacity < .65 && halfway.depth > .08);
      assert.ok(nearCenter.opacity > halfway.opacity && nearCenter.scale > halfway.scale && nearCenter.depth > .015);
      assert.ok(landing.opacity > .95 && landing.depth < .008 && landing.blur < .1);
      assert.deepEqual(settled, { opacity: 1, scale: 1, depth: 0, blur: 0 });
      if (process.env.EVIDENCE && [390, 1920].includes(width)) {
        if (width === 390) {
          for (const [label, progress] of [['depth', .25], ['rising', .5], ['focus', .75], ['landing', .9]]) {
            await btcMark.evaluate((mark, progress) => {
              for (const animation of mark.getAnimations()) {
                animation.pause();
                animation.currentTime = animation.effect.getTiming().duration * progress;
              }
            }, progress);
            await page.locator('#instrument-sphere').screenshot({ path: path.join(process.env.EVIDENCE, 'sphere-btc-' + label + '-390.png') });
          }
          await btcMark.evaluate(mark => mark.getAnimations().forEach(animation => animation.play()));
        }
        await btcMark.evaluate(mark => Promise.all(mark.getAnimations().map(animation => animation.finished)));
        await page.locator('#instrument-sphere').screenshot({ path: path.join(process.env.EVIDENCE, 'sphere-btc-' + width + '.png') });
      }
      await page.locator('#instrument-favorite').click();
      await page.locator('#instrument-losers').click();
      await page.locator('[data-market-key="ETH"]').click();
      await page.waitForFunction(() => document.querySelector('#instrument-sphere-logo').dataset.logo === 'ethereum');
      await page.locator('#instrument-favorites').click();
      await page.locator('[data-market-key="BTC"]').click();
      await page.locator('#instrument-all').click();
      await search.fill('ADA');
      await page.waitForFunction(() => {
        const logo = document.querySelector('#instrument-sphere-logo');
        return logo.dataset.logo === 'cardano' && logo.querySelector('img')?.naturalWidth > 0;
      });
      await search.fill('AAVE');
      await page.locator('[data-market-key="aave"]').click();
      await page.waitForFunction(() => {
        const logo = document.querySelector('#instrument-sphere-logo');
        return logo.dataset.logo === 'aave' && logo.querySelector('img')?.naturalWidth > 0;
      });
      await search.fill('BEAM');
      await page.locator('[data-market-key="beam-2"]').click();
      await page.waitForFunction(() => {
        const logo = document.querySelector('#instrument-sphere-logo');
        return logo.dataset.logo === 'beam-2' && logo.querySelector('img')?.naturalWidth > 0;
      });
      await search.fill('NEO');
      await page.locator('[data-market-key="neo"]').click();
      await page.waitForFunction(() => {
        const logo = document.querySelector('#instrument-sphere-logo');
        return logo.dataset.logo === 'neo' && logo.querySelector('img')?.naturalWidth > 0;
      });
      await search.fill('Optimism');
      await page.locator('[data-market-key="optimism"]').click();
      await page.waitForFunction(() => {
        const logo = document.querySelector('#instrument-sphere-logo');
        return logo.dataset.logo === 'optimism' && logo.querySelector('img')?.naturalWidth > 0;
      });
      await search.fill('Numeraire');
      await page.locator('[data-market-key="numeraire"]').click();
      await page.waitForFunction(() => {
        const logo = document.querySelector('#instrument-sphere-logo');
        return logo.dataset.logo === 'numeraire' && logo.querySelector('img')?.naturalWidth > 0;
      });
      await page.waitForFunction(() => /частичная сумма [^·]+ USDT/.test(document.querySelector('#instrument-cvd-status').textContent));
      assert.equal(await page.locator('#instrument-cvd-value').getAttribute('data-coverage'), 'partial');
      const eurcRequest = page.waitForRequest(request => {
        const url = new URL(request.url());
        return url.pathname.endsWith('/history-trades') && url.searchParams.get('instId') === 'EURC-USDC';
      });
      await search.fill('EURC');
      await page.locator('[data-market-key="euro-coin"]').click();
      await page.waitForFunction(() => {
        const logo = document.querySelector('#instrument-sphere-logo');
        return logo.dataset.logo === 'euro-coin' && logo.querySelector('img')?.naturalWidth > 0;
      });
      await page.waitForFunction(() => document.querySelector('#instrument-cvd-value').dataset.coverage === 'unavailable');
      assert.equal(await page.locator('#instrument-cvd-value').innerText(), '—');
      await eurcRequest;
      assert.equal(await tradeFlowSource.innerText(), 'Ожидание подтверждённого окна');
      releaseEurcTrades();
      await tradeFlowSource.getByText('Нет данных CVD для выбранного окна', { exact: true }).waitFor({ state: 'attached', timeout: 4000 })
        .catch(error => { throw new Error('The trade summary must leave loading after unavailable CVD', { cause: error }); });
      assert.ok(Number(await cvdValue.getAttribute('data-candidate-sources')) > 0);
      assert.equal(await tradeFlow.innerText(), '—');
      if (width === 390) {
        for (const [ticker, id] of [['BNB', 'binancecoin'], ['USDC', 'usd-coin'], ['1INCH', '1inch'], ['IOTA', 'iota']]) {
          await search.fill(ticker);
          const button = page.locator('[data-market-key="' + id + '"]');
          await button.click();
          await page.waitForFunction(expected => {
            const logo = document.querySelector('#instrument-sphere-logo');
            return logo.dataset.logo === expected && logo.querySelector('img')?.naturalWidth > 0;
          }, id);
          assert.match(await button.locator('img').getAttribute('src'), new RegExp('/' + id + '\\.svg$'));
          assert.match(await sphereLogo.locator('img').getAttribute('src'), new RegExp('/' + id + '-emblem\\.svg$'));
        }
      }
      if (width === 390 || width === 1920) {
        const registry = {
          ...require('../docs/evidence/issue-109/registry-pilot/manifest.json'),
          ...require('../docs/evidence/issue-109/sprint-pilot/manifest.json'),
          ...require('../docs/evidence/issue-109/raster-pilot/manifest.json'),
          ...require('../docs/evidence/issue-109/cross-chain/manifest.json'),
          ...require('../docs/evidence/issue-109/issuer-batch/manifest.json'),
          ...require('../docs/evidence/issue-109/format-followup/manifest.json'),
        };
        const samples = width === 390 ? Object.keys(registry) : ['euro-coin', 'falcon-finance', 'saga-2', 'staked-ether', 'starknet', 'usds', 'connect-token-wct'];
        for (const [ticker, id] of [['NEAR', 'near'], ['SHIB', 'shiba-inu'], ['SAFE', 'safe'],
          ...samples.filter(id => !exclusions.includes(id)).map(id => [registry[id].identity.name, id])]) {
          await search.fill(ticker);
          const button = page.locator('[data-market-key="' + id + '"]');
          await button.click();
          await page.waitForFunction(expected => {
            const logo = document.querySelector('#instrument-sphere-logo');
            return logo.dataset.logo === expected && logo.querySelector('img')?.naturalWidth > 0;
          }, id);
          const extension = registry[id]?.files.file.file.endsWith('.png') ? '.png' : '.svg';
          assert.equal(new URL(await button.locator('img').getAttribute('src'), origin).pathname,
            '/assets/market-logos/' + id + extension);
          assert.equal(new URL(await sphereLogo.locator('img').getAttribute('src'), origin).pathname,
            '/assets/market-logos/' + id + '-emblem.svg');
        }
      }
      await search.fill('XRP');
      await page.waitForFunction(() => document.querySelector('#instrument-sphere-logo').dataset.logo === 'xrp-xrp');
      const themeRgb = new Set(), emblemGradients = new Set();
      for (const theme of ['blue', 'lilac', 'green']) {
        await themeButton.click();
        assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
        themeRgb.add(await sphereLogo.evaluate(logo => getComputedStyle(logo).getPropertyValue('--sphere-rgb')));
        assert.equal(await sphereLogo.locator('img').isVisible(), true);
        const treatment = await sphereLogo.locator('.sphere-emblem').evaluate(mark => {
          const texture = getComputedStyle(mark, '::after');
          return { mask: texture.maskImage, gradient: texture.backgroundImage };
        });
        assert.match(treatment.mask, /market-logos\/xrp-xrp-emblem\.svg/);
        assert.match(treatment.gradient, /radial-gradient.*repeating-linear-gradient/);
        emblemGradients.add(treatment.gradient);
        if (process.env.EVIDENCE && [390, 1920].includes(width)) {
          await sphereLogo.screenshot({ path: path.join(process.env.EVIDENCE, 'sphere-xrp-' + theme + '-' + width + '.png') });
        }
      }
      assert.equal(themeRgb.size, 3);
      assert.equal(emblemGradients.size, 3);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await search.fill('ATOM');
      await page.waitForFunction(() => document.querySelector('#instrument-sphere-logo').dataset.logo === 'atom-cosmos');
      assert.equal(await sphereLogo.locator('.sphere-emblem').evaluate(mark => getComputedStyle(mark).animationName), 'none');
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      await search.fill('APT');
      await page.waitForFunction(() => document.querySelector('#instrument-sphere-logo').dataset.logo === 'apt-aptos');
      await search.fill('Canton');
      await page.locator('[data-market-key="canton-network"]').click();
      assert.equal(await sphereLogo.innerText(), 'CC');
      assert.equal(await sphereLogo.locator('img').count(), 0);
      const fallback = await sphereLogo.evaluate(logo => {
        const style = getComputedStyle(logo);
        return [style.borderRadius, style.borderTopWidth, style.backgroundColor];
      });
      assert.deepEqual(fallback, ['0px', '0px', 'rgba(0, 0, 0, 0)']);
      if (width === 390 || width === 1920) {
        await search.fill('');
        const count = page.locator('#instrument-count');
        const next = page.locator('#instrument-next');
        const prev = page.locator('#instrument-prev');
        const rows = page.locator('#instrument-results button');
        const keys = new Set();
        assert.equal(await prev.isDisabled(), true);
        for (let offset = 0; offset < expectedTotal; offset += 50) {
          const end = Math.min(expectedTotal, offset + 50);
          assert.equal(await count.innerText(), 'Активов: ' + expectedTotal + ' · ' + (offset + 1) + '–' + end);
          const pageKeys = await rows.evaluateAll(items => items.map(item => item.dataset.marketKey));
          assert.equal(pageKeys.length, end - offset);
          pageKeys.forEach(key => keys.add(key));
          if (end < expectedTotal) await next.press('Enter');
        }
        assert.equal(keys.size, expectedTotal);
        for (const id of exclusions) assert.ok(!keys.has(id), id + ' must be absent from the catalogue');
        assert.equal(await next.isDisabled(), true);
        assert.equal(await page.evaluate(() => document.activeElement.id), 'instrument-prev',
          'Keyboard focus must move to the Previous button on the last page');
        const last = await rows.last().evaluate(row => ({ key: row.dataset.marketKey, ticker: row.querySelector('strong').textContent }));
        await prev.click();
        const penultimate = (Math.ceil(expectedTotal / 50) - 2) * 50;
        assert.equal(await count.innerText(), 'Активов: ' + expectedTotal + ' · ' + (penultimate + 1) + '–' + (penultimate + 50));
        while (await prev.isEnabled()) await prev.press('Enter');
        assert.equal(await page.evaluate(() => document.activeElement.id), 'instrument-next',
          'Keyboard focus must move to the Next button on the first page');
        await search.fill(last.ticker);
        assert.equal(await prev.isDisabled(), true);
        const result = page.locator('#instrument-results button[data-market-key=' + JSON.stringify(last.key) + ']');
        while (!await result.count() && !await next.isDisabled()) await next.click();
        assert.equal(await result.count(), 1, 'search includes assets on the last page');
        for (const id of exclusions) {
          const ticker = spotChartExclusions[id][0].replace(/USDT$/, '');
          await search.fill(ticker);
          assert.equal(await page.locator('#instrument-results button[data-market-key=' + JSON.stringify(id) + ']').count(), 0);
        }
        await search.fill('');
        assert.equal(await count.innerText(), 'Активов: ' + expectedTotal + ' · 1–50');
        console.log(width, 'PASS: ' + expectedTotal + ' unique assets, both directions, search and exclusions');
      }
      assert.deepEqual(remoteImages, []);
      assert.deepEqual(errors, []);
      console.log(width, 'PASS: sphere logos in four catalogue tabs, three themes, reduced motion and local-only images');
      await page.close();
    }
  } finally { await browser.close(); server.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
