'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium, webkit } = require('playwright');
const origin = process.env.ORIGIN || 'https://cryptoscope-preview-99.wr76j56yrh.chatgpt.site';
const engine = process.env.ENGINE || 'chromium';
const expected = process.env.EXPECTED_SHA;
const frames = (process.env.FRAMES || '5,15,30,60,240,360,1440,10080,43200').split(',').map(Number);
const assetNames = (process.env.ASSETS || 'BTW,BTC').split(',');
const widths = (process.env.WIDTHS || '390,1920').split(',').map(Number);
const nativeSymbol = { HFUN: '@1' };

async function main() {
  const browser = await (engine === 'webkit' ? webkit.launch() :
    chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/chromium', args: ['--no-sandbox'] }));
  let failed = false;
  try {
    for (const width of widths) {
      const context = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 1080 },
        isMobile: width < 500, hasTouch: width < 500, reducedMotion: 'reduce' });
      const page = await context.newPage();
      const network = [], errors = [];
      page.on('requestfailed', req => {
        if (/kline|candles|\/info$/.test(req.url())) network.push([req.url(), req.failure()?.errorText]);
      });
      page.on('response', response => {
        if (/kline|candles|\/info$/.test(response.url())) network.push([response.url(), response.status()]);
      });
      page.on('pageerror', e => errors.push(e.message));
      const response = await page.goto(origin + '/#catalogue', { waitUntil: 'domcontentloaded', timeout: 25000 });
      assert.equal(response.status(), 200);
      if (expected) assert.ok((await page.locator('aside[aria-label="Тестовая сборка"]').innerText()).includes(expected.slice(0, 12)));
      const hit = control => width < 500 ? control.tap() : control.click();
      for (const ticker of assetNames) {
        await page.locator('#instrument-search').fill(ticker);
        const button = page.locator('#instrument-results button').filter({ has: page.locator('strong').filter({ hasText: new RegExp('^' + ticker + '$') }) }).first();
        await hit(button);
        for (const frame of frames) {
          await hit(page.locator('[data-minutes="' + frame + '"]'));
          let issue = null;
          try {
            await page.waitForFunction(({ frame, symbol }) => {
              const chart = document.getElementById('instrument-chart');
              return chart.dataset.interval === String(frame) && chart.dataset.source?.includes(symbol) &&
                Number(chart.dataset.count) >= (frame >= 43200 ? 1 : 2) && chart.dataset.coverage === 'rest';
            }, { frame, symbol: nativeSymbol[ticker] ?? ticker }, { timeout: 14000 });
          } catch (error) { issue = error.message; failed = true; }
          const chart = await page.locator('#instrument-chart').evaluate(e => ({ ...e.dataset }));
          const status = await page.locator('#instrument-chart-status').innerText();
          console.log(JSON.stringify({ engine, version: browser.version(), width, ticker, frame, chart, status,
            error: issue, network: network.splice(0), browserErrors: errors.splice(0) }));
          if (process.env.EVIDENCE && frame === frames[0]) {
            const detail = page.locator('#instrument-detail');
            await detail.screenshot({ path: path.join(process.env.EVIDENCE, engine + '-' + width + '-' + ticker + '.png'), timeout: 15000 });
          }
        }
      }
      await context.close();
    }
  } finally { await browser.close(); }
  if (failed) process.exitCode = 1;
}
main().catch(error => { console.error(error); process.exitCode = 1; });
