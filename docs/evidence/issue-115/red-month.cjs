const { chromium } = require('playwright');
const assert = require('node:assert/strict');
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await page.goto('https://cryptoscope-preview-99.wr76j56yrh.chatgpt.site/#catalogue');
    await page.locator('#instrument-results button[data-market-key="BTC"]').waitFor();
    for (const [ticker, key] of [['BTC', 'BTC'], ['Ethereum', 'ETH'], ['PEPE', 'pepe']]) {
      await page.locator('#instrument-search').fill(ticker);
      await page.locator('#instrument-results button[data-market-key="' + key + '"]').click();
      const month = page.getByRole('button', { name: '1М', exact: true });
      assert.equal(await month.isDisabled(), true);
      assert.equal(await month.getAttribute('data-minutes'), null);
      const indicator = await page.getByRole('button', { name: /индикаторы|инструменты графика/i }).count();
      console.log(JSON.stringify({ ticker, disabled: true, title: await month.getAttribute('title'), indicatorToolControls: indicator,
        source: await page.locator('aside[aria-label="Тестовая сборка"]').innerText() }));
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
