const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { pathToFileURL } = require('node:url');
const { chromium, webkit } = require('playwright');

async function main() {
  const [workerFile, seedFile, engine = 'chromium'] = process.argv.slice(2);
  const origin = 'https://cryptoscope-profile.test';
  const { default: worker } = await import(pathToFileURL(workerFile).href);

  let cacheReads = 0;
  globalThis.caches = { default: { match: async () => {
    cacheReads++;
    return Response.json({ oldMarketData: true });
  } } };
  const restricted = [
    '/market-data/mexc/klines?symbol=BTCUSDT&interval=5m&limit=120',
    '/market-data/bitfinex/klines?symbol=BTCUSD&interval=5m&limit=120',
    '/market-data/valuation?asset=bitcoin',
    '/assets/venue-catalogue.json',
    '/assets/market-cap-snapshot.json',
  ];
  for (const path of restricted) {
    const response = await worker.fetch(new Request(origin + path));
    assert.equal(response.status, 404, path);
    assert.equal(response.headers.get('cache-control'), 'no-store', path);
  }
  assert.equal(cacheReads, 0);
  const pageResponse = await worker.fetch(new Request(origin + '/'));
  assert.equal(pageResponse.headers.get('content-security-policy'), "connect-src 'self'");
  assert.equal(pageResponse.headers.get('cache-control'), 'no-store');

  const catalogue = JSON.stringify(JSON.parse(readFileSync(seedFile, 'utf8')).catalogue);
  const browser = engine === 'webkit' ? await webkit.launch() : await chromium.launch({
    executablePath: '/usr/bin/chromium', args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    for (const width of [390, 1920]) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: width < 500 });
      const requests = [];
      const sockets = [];
      const errors = [];
      const consoleErrors = [];
      page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
      page.on('request', request => requests.push(request.url()));
      page.on('websocket', socket => sockets.push(socket.url()));
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(seed => localStorage.setItem('cryptoscope-venue-catalogue-v1', seed), catalogue);
      await page.route('**/*', async route => {
        const url = route.request().url();
        if (!url.startsWith(origin + '/')) return route.abort();
        const response = await worker.fetch(new Request(url));
        await route.fulfill({
          status: response.status, headers: Object.fromEntries(response.headers),
          body: Buffer.from(await response.arrayBuffer()),
        });
      });
      await page.goto(origin + '/');
      await page.waitForFunction(() =>
        document.querySelector('#instrument-status')?.textContent === 'Рыночные данные недоступны в этой сборке',
      undefined, { timeout: 8000 }).catch(error => {
        console.error({ errors, consoleErrors, requests });
        throw error;
      });
      assert.equal(await page.locator('#instrument-results button').count(), 0);
      assert.match(await page.locator('#instrument-count').innerText(), /Активов: 0/);
      assert.ok(await page.locator('#instrument-refresh').isDisabled());
      assert.deepEqual(requests.filter(url => !url.startsWith(origin + '/') ||
        restricted.some(path => url === origin + path)), []);
      assert.deepEqual(sockets, []);
      assert.deepEqual(errors, []);
      console.log(JSON.stringify({ engine, version: browser.version(), width, staleCatalogueIgnored: true,
        worker404: restricted.length, workerCacheReads: cacheReads, marketRequests: 0, sockets: 0 }));
      await page.close();
    }
  } finally { await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
