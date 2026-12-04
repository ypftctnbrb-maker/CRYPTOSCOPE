const { chromium } = require('playwright');
(async () => {
  const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--no-sandbox'] });
  try {
    for (const width of [390, 1920]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, isMobile: width < 500, hasTouch: width < 500 });
      const urls = [];
      page.on('request', request => { if (/ticker|simple\/price|market-cap/.test(request.url())) urls.push(request.url()); });
      await page.goto('https://cryptoscope-preview-99.wr76j56yrh.chatgpt.site/', { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => document.querySelector('#instrument-chart').dataset.count > 0);
      const state = await page.evaluate(() => {
        const get = selector => document.querySelector(selector);
        const box = get('#instrument-detail').getBoundingClientRect();
        const cap = get('#instrument-results button small');
        return {
          sourceSha: get('aside[aria-label="Тестовая сборка"]').textContent.trim(),
          header: get('.market-header').innerText,
          detailHasCap: /капитализация|кап./i.test(get('#instrument-detail').innerText),
          detailHasLivePrice: Boolean(get('#instrument-live-price')),
          catalogCapText: cap.textContent, catalogCapTitle: cap.title,
          detail: { width: box.width, top: box.top },
        };
      });
      console.log(JSON.stringify({ width, state, urls }));
      await page.close();
    }
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
