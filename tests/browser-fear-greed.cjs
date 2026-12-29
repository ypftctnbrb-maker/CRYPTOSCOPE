'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium, webkit } = require('playwright');

const preview = 'https://cryptoscope-preview-99.wr76j56yrh.chatgpt.site';
const root = process.env.PREVIEW_ROOT;
const evidence = process.env.EVIDENCE;
const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };

// Alternative.me daily observations at the edges of its classification bands.
const cases = [
  [25, 'Extreme Fear', 'Крайний страх', '2026-11-07', 0, 25.5],
  [26, 'Fear', 'Страх', '2026-11-03', 25.5, 46.5],
  [46, 'Fear', 'Страх', '2026-08-19', 25.5, 46.5],
  [47, 'Neutral', 'Нейтрально', '2026-05-10', 46.5, 54.5],
  [54, 'Neutral', 'Нейтрально', '2026-10-25', 46.5, 54.5],
  [55, 'Greed', 'Жадность', '2026-10-20', 54.5, 75.5],
  [75, 'Greed', 'Жадность', '2025-08-14', 54.5, 75.5],
  [76, 'Extreme Greed', 'Крайняя жадность', '2025-01-31', 75.5, 100],
];

async function render(browser, engine, width, sample) {
  const page = await browser.newPage({ viewport: { width, height: width < 500 ? 844 : 1080 }, isMobile: width < 500, hasTouch: width < 500 });
  const [value, classification, label, date, min, max] = sample;
  const time = Date.parse(date + 'T00:00:00Z');
  try {
    await page.clock.setFixedTime(new Date(time + 12 * 3600000));
    if (root) {
      await page.route('**/*', route => route.abort());
      await page.routeWebSocket('**/*', () => {});
      await page.route(preview + '/**', async route => {
        const url = new URL(route.request().url());
        const name = url.pathname === '/' ? 'index.html' : url.pathname;
        const file = path.join(root, name);
        await route.fulfill({ contentType: mime[path.extname(file)], body: await fs.readFile(file) });
      });
    }
    await page.route('https://api.alternative.me/fng/**', route => route.fulfill({ json: {
      data: [{ value: '0', value_classification: 'Extreme Fear', timestamp: 'unknown' },
        { value: String(value), value_classification: classification, timestamp: String(time / 1000) }],
      metadata: { error: null },
    } }));
    await page.goto(preview + '/#catalogue', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.getElementById('instrument-fear-greed').textContent !== '—');
    const data = await page.locator('#fear-and-greed').evaluate(e => {
      const element = id => document.getElementById('instrument-fear-greed' + id);
      const pointer = element('-needle'), sector = element('-sector');
      const angle = node => Number(node.getAttribute('transform')?.match(/^rotate\(([-.\d]+)/)?.[1]);
      return { value: element('').textContent, label: element('-status').textContent, delta: element('-delta').textContent,
        cursor: angle(pointer) - 90, start: angle(sector),
        size: Number(sector.getAttribute('stroke-dasharray').split(/\s+/)[0]) * 3.6,
        shown: !pointer.hasAttribute('hidden') && !sector.hasAttribute('hidden'),
        build: document.querySelector('aside[aria-label="Тестовая сборка"]')?.textContent };
    }, null, { timeout: 15000 });
    if (evidence && (value === 25 || value === 55)) {
      await page.locator('#fear-and-greed').screenshot({ path: path.join(evidence, engine + '-' + width + '-' + value + '.png') });
    }
    const expected = { from: 135 + min * 2.7, to: 135 + max * 2.7 };
    const correct = data.value === String(value) && data.label === label && data.delta === '—' && data.shown &&
      Math.abs(data.cursor - (135 + value * 2.7)) < 0.01 &&
      data.cursor >= data.start && data.cursor <= data.start + data.size &&
      Math.abs(data.start - expected.from) <= 0.8 && Math.abs(data.start + data.size - expected.to) <= 0.8 &&
      (!process.env.EXPECTED_SHA || data.build?.includes(process.env.EXPECTED_SHA.slice(0, 12)));
    console.log(JSON.stringify({ engine, version: browser.version(), width, value, classification, date, expected, data, correct }));
    return correct;
  } finally { await page.close(); }
}

async function main() {
  const engine = process.env.ENGINE || 'chromium';
  const browser = engine === 'webkit' ? await webkit.launch() :
    await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/chromium', args: ['--no-sandbox'] });
  const results = [];
  try {
    for (const width of (process.env.WIDTHS || '390,1920').split(',').map(Number)) {
      for (const item of cases) results.push(await render(browser, engine, width, item));
    }
  } finally { await browser.close(); }
  assert.ok(results.every(Boolean), 'highlighted gauge segments must use the source classification boundaries');
}

main().catch(e => { console.error(e); process.exitCode = 1; });
