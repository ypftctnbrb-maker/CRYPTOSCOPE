'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const project = path.resolve(__dirname, '..');

async function main() {
  const stage = path.resolve(process.env.LOGO_STAGE);
  const manifest = JSON.parse(await fs.readFile(path.join(stage, 'manifest.json'), 'utf8'));
  const glyphs = Object.entries(manifest).filter(([, info]) => info.status === 'staged');
  assert.ok(glyphs.length > 0);
  const assets = new Set(glyphs.flatMap(([, info]) => Object.values(info.files).map(file => file.file)));
  const byEmblem = new Map(glyphs.map(([id, info]) => ['/' + id + '-emblem.svg', info.files.emblem.file]));
  const sourceFiles = new Map([
    ['/assets/logo-engine.mjs', 'text/javascript'],
    ['/assets/instruments.css', 'text/css'],
  ]);
  const fixture = `<!doctype html><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <link rel="stylesheet" href="/assets/instruments.css">
    <main id="stage"><div class="instrument-sphere-logo" id="instrument-sphere-logo"></div><span id="status"></span></main>
    <script type="module">
      import { createLogoEngine } from '/assets/logo-engine.mjs';
      window.pick = createLogoEngine(document.querySelector('#instrument-sphere-logo'), document.querySelector('#status'));
    </script>`;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://local');
    const target = url.pathname;
    try {
      if (target === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html' }).end(fixture);
      } else if (sourceFiles.has(target)) {
        res.writeHead(200, { 'Content-Type': sourceFiles.get(target) }).end(await fs.readFile(path.join(project, target)));
      } else {
        const fixed = byEmblem.get(target.replace('/assets/market-logos', '')) ?? target.slice(1);
        if (!assets.has(fixed)) throw Error('unapproved path');
        res.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end(await fs.readFile(path.join(stage, 'logos', fixed)));
      }
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const errors = [];
  try {
    for (const width of [390, 1920]) {
      const page = await browser.newPage({ viewport: { width, height: width === 390 ? 844 : 1080 }, reducedMotion: 'reduce' });
      await page.route('**/*', route => {
        if (route.request().url().startsWith(origin + '/')) return route.continue();
        errors.push(route.request().url());
        return route.abort();
      });
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(origin);
      await page.waitForFunction(() => typeof window.pick === 'function');
      if (width === 390) {
        const invalid = await page.evaluate(async files => {
          const invalid = [];
          for (let offset = 0; offset < files.length; offset += 8) {
            await Promise.all(files.slice(offset, offset + 8).map(async file => {
              const image = new Image();
              image.src = '/' + file;
              try {
                await image.decode();
                const canvas = document.createElement('canvas');
                canvas.width = canvas.height = 48;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(image, 0, 0, 48, 48);
                const rgba = ctx.getImageData(0, 0, 48, 48).data;
                let visible = 0;
                for (let i = 3; i < rgba.length; i += 4) if (rgba[i] > 4) visible++;
                if (visible < 5) invalid.push(file + ' empty');
              } catch (error) {
                invalid.push(file + ' ' + error.message);
              }
            }));
          }
          return invalid;
        }, [...assets]);
        assert.deepEqual(invalid, []);
        console.log('Decoded with visible geometry:', assets.size);
      }
      const samples = ['near', 'shiba-inu', 'gmx'].map(id => glyphs.find(([key]) => key === id));
      assert.ok(samples.every(Boolean));
      for (const [id, info] of samples) {
        const state = await page.evaluate(async ({ id, symbol }) => {
          await window.pick({ id, license: 'MIT', emblem: id + '-emblem.svg' }, symbol);
          const host = document.querySelector('#instrument-sphere-logo');
          const emblem = host.querySelector('.sphere-emblem');
          return { id: host.dataset.logo, image: emblem?.querySelector('img')?.naturalWidth,
            animation: emblem && getComputedStyle(emblem).animationName, width: host.getBoundingClientRect().width };
        }, { id, symbol: info.identity.symbol });
        assert.equal(state.id, id);
        assert.ok(state.image > 0 && state.width >= 72);
        assert.equal(state.animation, 'none');
        if (process.env.EVIDENCE) {
          await page.locator('#instrument-sphere-logo').screenshot({ path: path.join(process.env.EVIDENCE, id + '-' + width + '.png') });
        }
      }
      console.log(width, 'PASS: existing SVG renderer, theme mask and reduced motion');
      await page.close();
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
