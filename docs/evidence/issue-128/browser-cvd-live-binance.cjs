'use strict';

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require('playwright');

const minute = 60_000;
const origin = 'https://cryptoscope.test';
const root = path.resolve(process.env.PREVIEW_ROOT || '.');
const periods = [5, 15, 30];
const end = Math.floor((Date.now() - 15_000) / minute) * minute;
const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml' };

function readPublicMarket(symbol) {
  const script = `
import json
import sys
from decimal import Decimal
from urllib.parse import urlencode
from urllib.request import Request, urlopen
symbol, end = sys.argv[1], int(sys.argv[2])
start = end - 30 * 60000
url = 'https://data-api.binance.vision/api/v3/klines?' + urlencode(dict(
    symbol=symbol, interval='1m', startTime=start, endTime=end-1, limit=30))
with urlopen(Request(url, headers={'Origin': 'https://cryptoscope.test'}), timeout=12) as response:
    payload = response.read(65000)
    assert response.headers.get('Access-Control-Allow-Origin') == '*'
rows = json.loads(payload)
assert len(rows) == 30
assert all(row[0] == start + i * 60000 and row[6] == row[0] + 59999 for i, row in enumerate(rows))
result = {}
for period in (5, 15, 30):
    selected = rows[-period:]
    buy = sum(Decimal(row[10]) for row in selected)
    sell = sum(Decimal(row[7]) - Decimal(row[10]) for row in selected)
    result[period] = [str(x) for x in (buy, sell, buy-sell, sum(row[8] for row in selected))]
print(json.dumps(dict(rows=rows, reference=result)))
`;
  return JSON.parse(execFileSync('python', ['-c', script, symbol, String(end)], { encoding: 'utf8' }));
}

async function main() {
  const samples = Object.fromEntries(['BTCUSDT', 'ETHUSDT'].map(symbol => [symbol, readPublicMarket(symbol)]));
  const { catalogue } = JSON.parse(await fs.readFile(path.join(root, 'assets/venue-catalogue.json')));
  for (const scopes of Object.values(catalogue)) for (const scope of scopes) {
    for (const market of scope.markets) market.active = market.venue === 'bitfinex' && market.type === 'spot' &&
      ['BTCUSD', 'ETHUSD'].includes(market.id);
  }
  const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN || '/usr/bin/chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  try {
    for (const width of [390, 1920]) {
      const page = await browser.newPage({ viewport: { width, height: 844 }, isMobile: width === 390 });
      await page.clock.setFixedTime(new Date(end + 10_000));
      await page.routeWebSocket('**/*', () => {});
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin === origin) {
          if (url.pathname === '/assets/venue-catalogue.json') return route.fulfill({ json: { catalogue } });
          const file = path.join(root, url.pathname);
          let body = await fs.readFile(file);
          if (url.pathname === '/instruments.html') body = body.toString().replace('<body>', '<body data-binance-cvd-review>');
          return route.fulfill({ contentType: types[path.extname(file)], body });
        }
        if (url.hostname === 'data-api.binance.vision' && url.pathname === '/api/v3/klines') {
          const params = url.searchParams;
          const rows = samples[params.get('symbol')].rows.filter(row =>
            row[0] >= Number(params.get('startTime')) && row[6] <= Number(params.get('endTime')));
          return route.fulfill({ json: rows });
        }
        // Only Binance data is exercised by this live-data replay.
        return route.fulfill({ status: 403 });
      });
      const checked = {};
      await page.goto(origin + '/instruments.html');
      for (const asset of ['BTC', 'ETH']) {
        await page.locator('[data-market-key="' + asset + '"]').click();
        checked[asset] = [];
        for (const period of periods) {
          await page.locator('#instrument-cvd-period').selectOption(String(period * 60));
          const sample = samples[asset + 'USDT'].reference[period];
          const buy = Number(sample[0]).toLocaleString('ru-RU', { maximumSignificantDigits: 7 }) + ' USDT';
          const sell = Number(sample[1]).toLocaleString('ru-RU', { maximumSignificantDigits: 7 }) + ' USDT';
          const delta = Number(sample[2]).toLocaleString('ru-RU', { maximumSignificantDigits: 7, signDisplay: 'exceptZero' }) + ' USDT';
          await page.waitForFunction(({ delta, period, end, trades }) => {
            const field = document.querySelector('#instrument-cvd-additional [data-cvd-value]');
            return field?.dataset.windowStart === String(end - period * 60_000) && field.dataset.windowEnd === String(end) &&
              field.dataset.trades === trades && field.dataset.coverage === 'complete' && field.textContent === delta;
          }, { delta, period, end, trades: sample[3] }, { timeout: 8000 });
          assert.equal(await page.locator('#instrument-cvd-additional [data-cvd-buy]').innerText(), buy);
          assert.equal(await page.locator('#instrument-cvd-additional [data-cvd-sell]').innerText(), sell);
          const diagnostic = JSON.parse(await page.locator('#instrument-cvd-primary').getAttribute('data-source-diagnostics'));
          assert.equal(diagnostic.length, 6);
          assert.equal(diagnostic.find(item => item.source === 'binance').observations[0].status, 'healthy');
          assert.equal(diagnostic.filter(item => item.observations.some(observation => observation.status === 'healthy')).length, 1);
          checked[asset].push({ period, tradeCount: Number(sample[3]), decimalMatch: true });
        }
      }
      console.log(JSON.stringify({ kind: 'real-binance-rest-replayed-in-memory', endUTC: new Date(end).toISOString(),
        browser: browser.version(), width, checked }));
      await page.close();
    }
  } finally { await browser.close(); }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
