const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const origin = 'https://cryptoscope-preview-99.wr76j56yrh.chatgpt.site';
const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.css': 'text/css' };
(async () => {
  const candidate = process.env.PREVIEW_ROOT;
  const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    if (candidate) await page.route(origin + '/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      const file = path.join(candidate, pathname === '/' ? 'index.html' : pathname);
      return route.fulfill({ contentType: types[path.extname(file)], body: await fs.readFile(file) });
    });
    const events = [];
    page.on('requestfailed', request => {
      if (request.resourceType() === 'fetch') events.push({ url: request.url(), error: request.failure().errorText });
    });
    page.on('response', response => {
      if (response.request().resourceType() === 'fetch') events.push({ url: response.url(), status: response.status() });
    });
    page.on('pageerror', error => events.push({ error: error.message }));
    try {
      const res = await page.goto(origin + '/#catalogue', { waitUntil: 'domcontentloaded', timeout: 15000 });
      assert.equal(res.status(), 200);
      for (const [asset, key] of [['Bitcoin', 'BTC'], ['PEPE', 'pepe']]) {
        if (key !== 'BTC') await page.locator('#instrument-search').fill(asset);
        await page.waitForFunction(key => [document.querySelector('#instrument-live-price'), document.querySelector('#instrument-live-cap')]
          .every(node => node.dataset.asset === key && node.dataset.state === 'fresh'), key, { timeout: 25000 });
        const values = await page.evaluate(() => {
          const quote = document.querySelector('#instrument-live-price');
          const cap = document.querySelector('#instrument-live-cap');
          return [...[quote, cap].map(node => ({ value: node.textContent, ...node.dataset })),
            document.documentElement.scrollWidth, innerWidth];
        });
        assert.equal(values[2], values[3]);
        assert.match(values[0].value, /USD$/);
        assert.match(values[1].value, /USD$/);
        await page.locator('.asset-live-values').screenshot({ path: 'screens/live-' + key + '-390.png' });
        console.log(JSON.stringify({ url: page.url(), candidate: Boolean(candidate), values }));
      }
    } finally { console.log(JSON.stringify(events)); }
  } finally { await browser.close(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
