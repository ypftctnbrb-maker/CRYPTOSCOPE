'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const vm = require('node:vm');
const { createHash } = require('node:crypto');

const logoIndex = require('../assets/market-logo-index.json');
const pages = ['index.html', 'about.html', 'methodology.html', 'disclaimer.html'];
const expectedFiles = [...pages, 'where-to-trade.html', 'assets/app.js', 'assets/lightweight-charts-4.2.3.js', 'assets/lightweight-charts-LICENSE.txt', 'assets/lightweight-charts-5.3.0.js', 'assets/lightweight-charts-5.3.0-LICENSE.txt', 'assets/lightweight-charts-5.3.0-NOTICE.txt', 'assets/styles.css', 'assets/information.css', 'assets/config.js', 'assets/referrals.js', 'assets/referrals.css', 'assets/referral-market.js', 'instruments.html', 'assets/venue-catalogue.json', 'assets/graphics-logo-index.json', 'assets/market-cap-snapshot.json', 'assets/logo-resolver.mjs', 'assets/logo-engine.mjs', 'assets/venue-catalogue.mjs', 'assets/spot-chart-exclusions.mjs', 'assets/bybit-market.mjs', 'assets/okx-market.mjs', 'assets/public-market.mjs', 'assets/hyperliquid-market.mjs', 'assets/bitfinex-market.mjs', 'assets/mexc-market.mjs', 'assets/mexc-protobuf.mjs', 'assets/market-sphere.mjs', 'assets/market-logo-index.json',
  ...Object.values(logoIndex).flatMap(({ file, emblem }) => [file, emblem].map(name => 'assets/market-logos/' + name)),
  'assets/market-logos/LICENSE.web3icons', 'assets/market-logos/LICENSE.chain-registry',
  'assets/market-logos/LICENSE.metamask', 'assets/market-logos/LICENSE.smol', 'assets/market-logos/LICENSE.token-icons', 'assets/market-logos/LICENSE.balancer',
  'assets/market-logos/LICENSE.aleo', 'assets/market-logos/LICENSE.aleph-cloud', 'assets/reviewed-spot-logo-assets.json', 'assets/instruments.mjs', 'assets/numeric-cvd.mjs', 'assets/binance-cvd.mjs', 'assets/market-source-controller.mjs', 'assets/market-flow-normalization.mjs', 'assets/workspace-theme.mjs', 'assets/instrument-trades.mjs', 'assets/instrument-charts.mjs', 'assets/candle-history.mjs', 'assets/technical-indicators.mjs', 'assets/chart-tools.mjs', 'assets/asset-live-values.mjs', 'assets/owner-native-prices.mjs', 'assets/owner-capitalization.mjs', 'assets/owner-catalogue-cache.mjs', 'assets/owner-cap-identities.json', 'assets/asset-valuation-ids.mjs', 'assets/instruments.css', 'assets/market-brief.mjs', 'assets/coin-profiles.mjs', 'assets/coin-profile-snapshot.json', 'assets/coin-profile-identities.json', 'assets/coin-unlocks.mjs', 'assets/coin-unlock-snapshot.json', 'assets/coin-onchain.mjs', 'assets/coin-onchain-snapshot.json', 'assets/market-brief-data.mjs', 'assets/market-brief-snapshot.json', 'assets/venue-discovery.mjs', 'assets/venue-discovery-sources.mjs', '.nojekyll'].sort();
const sourceNotices = {
  'LICENSE.aleph-cloud': ['MIT', 'https://raw.githubusercontent.com/aleph-im/aleph-cloud-docs/', 'LICENSE'],
  'LICENSE.aleo': ['CC0-1.0', 'https://raw.githubusercontent.com/AleoNet/open-source-assets/', 'LICENSE'],
  'LICENSE.web3icons': ['MIT', 'https://github.com/0xa3k5/web3icons', 'LICENCE'],
  'LICENSE.metamask': ['ISC', 'https://raw.githubusercontent.com/MetaMask/contract-metadata/', 'LICENSE'],
  'LICENSE.chain-registry': ['CC-BY-4.0', 'https://raw.githubusercontent.com/cosmos/chain-registry/', 'LICENSE'],
  'LICENSE.smol': ['MIT', 'https://raw.githubusercontent.com/SmolDapp/tokenAssets/', 'LICENSE'],
  'LICENSE.token-icons': ['MIT', 'https://raw.githubusercontent.com/incidunt/token-icons/', 'LICENCE'],
  'LICENSE.balancer': ['MIT', 'https://raw.githubusercontent.com/balancer/tokenlists/', 'LICENSE.md'],
};
const read = file => fs.readFileSync(file, 'utf8');
const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
  entry.isDirectory() ? walk(path.join(dir, entry.name)).map(file => entry.name + '/' + file) : [entry.name]);

test('Pages artifact contains all information pages and only public allowlisted files', t => {
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'cryptoscope-public-'));
  t.after(() => fs.rmSync(output, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, ['scripts/prepare-public.cjs', output], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  for (const [id, entry] of Object.entries(logoIndex)) {
    assert.match(id, /^[a-z0-9][a-z0-9-]*$/);
    const extension = path.extname(entry.file);
    assert.ok(['.svg', '.png'].includes(extension), id);
    assert.equal(entry.file, id + extension);
    assert.equal(entry.emblem, id + '-emblem.svg');
    const bytes = fs.readFileSync('assets/market-logos/' + entry.file);
    if (extension === '.png') assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', id);
    const emblem = read('assets/market-logos/' + entry.emblem);
    if (Object.hasOwn(sourceNotices, entry.notice)) {
      const [license, source, filename] = sourceNotices[entry.notice];
      assert.equal(entry.license, license);
      if (entry.notice === 'LICENSE.web3icons') assert.equal(entry.source, source);
      else {
        assert.ok(entry.source.startsWith(source + entry.version + '/'), id);
        assert.match(entry.version, /^[0-9a-f]{40}$/);
        assert.ok(entry.licenseSource.endsWith('/' + entry.version + '/' + filename), id);
        assert.ok(entry.attribution && entry.changes, id);
      }
      assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.fileSha256, id);
      assert.equal(createHash('sha256').update(emblem).digest('hex'), entry.emblemSha256, id);
      continue;
    }
    const svg = bytes.toString('utf8');
    const background = [...svg.matchAll(/<circle\b[^<>]*\/>/g)].map(match => match[0])
      .filter(tag => ['cx="16"', 'cy="16"', 'r="16"'].every(attr => tag.includes(' ' + attr)));
    assert.equal(background.length, 1, id + ' has one backing disc');
    assert.equal(emblem, svg.replace(background[0], ''), id + ' retains the original mark');
    assert.equal(entry.source, 'cryptocurrency-icons');
    assert.equal(entry.license, 'CC0-1.0');
    assert.equal(entry.version, '0.18.1');
  }
  assert.equal(logoIndex.aleo.sourceMember, 'aleo-logos/SVG/secondary-icon-light.svg');
  assert.deepEqual(walk(output).sort(), expectedFiles);
  for (const file of expectedFiles.filter(file => file !== '.nojekyll')) {
    assert.deepEqual(fs.readFileSync(path.join(output, file)), fs.readFileSync(file), file + ' must match source');
  }
});

test('every page has the exact risk disclosure and working local navigation and assets', () => {
  for (const file of pages) {
    const html = read(file);
    assert.match(html, /Не является инвестиционной рекомендацией/, file);
    for (const target of pages.filter(target => target !== file)) {
      assert.ok(html.includes('href="./' + target + '"'), file + ' must link to ' + target);
    }
    for (const match of html.matchAll(/(?:href|src)="([^"#]+)"/g)) {
      if (/^https?:/.test(match[1])) continue;
      const target = match[1].split(/[?#]/)[0];
      assert.ok(fs.statSync(path.resolve(path.dirname(file), target)).isFile(), file + ': ' + target);
    }
  }
});

test('information pages are Russian, readable without JavaScript and have distinct metadata', () => {
  const titles = new Set(), descriptions = new Set();
  for (const file of pages.slice(1)) {
    const html = read(file);
    assert.match(html, /<html lang="ru">/);
    assert.match(html, /name="viewport"/);
    assert.match(html, /Content-Security-Policy/);
    assert.match(html, /<h1>[^<]+<\/h1>/);
    assert.doesNotMatch(html, /<iframe\b|\son\w+=/i);
    const scripts = [...html.matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)];
    assert.ok(scripts.every(m => /src="\.\/assets\/(config|referrals)\.js(?:\?[^"]*)?"/.test(m[1]) && !m[2].trim()));
    titles.add(html.match(/<title>([^<]+)<\/title>/)[1]);
    descriptions.add(html.match(/name="description" content="([^"]+)"/)[1]);
  }
  assert.equal(titles.size, 3);
  assert.equal(descriptions.size, 3);
});

test('runtime translation preserves the exact homepage disclosure', () => {
  const html = read('index.html'), source = read('assets/app.js');
  const match = html.match(/<div id="investmentDisclaimer"([^>]*)>([^<]+)<\/div>/);
  assert.ok(match, 'disclosure must have a stable element');
  const node = { textContent: match[2], dataset: {} };
  const key = match[1].match(/data-i="([^"]+)"/);
  if (key) node.dataset.i = key[1];
  const start = source.indexOf('const dict='), end = source.indexOf('function row(c)');
  assert.ok(start >= 0 && end > start, 'translation source must be found');
  const document = { documentElement: {}, querySelectorAll: () => key ? [node] : [] };
  vm.runInNewContext(source.slice(start, end) + ';translate();', { document, render() {} });
  assert.match(node.textContent, /Не является инвестиционной рекомендацией/);
});

test('methodology distinguishes spot trade-window CVD and futures snapshots with primary sources', () => {
  const html = read('methodology.html').replace(/\s+/g, ' ');
  for (const text of ['/api/v3/aggTrades', '/fapi/v1/openInterest', '/fapi/v1/premiumIndex',
    'm=false', 'm=true', 'lastFundingRate', 'не фиксированные 24 часа', 'не годовая доходность']) {
    assert.ok(html.includes(text), text);
  }
  assert.match(html, /https:\/\/github\.com\/binance\/binance-spot-api-docs/);
  assert.match(html, /https:\/\/developers\.binance\.com\//);
  assert.match(html, /https:\/\/docs\.coingecko\.com\/reference\/coins-markets/);
});

test('packaging rejects missing source files before copying any artifact', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cryptoscope-source-'));
  const output = fs.mkdtempSync(path.join(os.tmpdir(), 'cryptoscope-output-'));
  t.after(() => [root, output].forEach(dir => fs.rmSync(dir, { recursive: true, force: true })));
  fs.writeFileSync(path.join(root, 'index.html'), '<html></html>');
  const { preparePublic } = require('../scripts/prepare-public.cjs');
  assert.throws(() => preparePublic(root, output), /Missing public source/);
  assert.deepEqual(fs.readdirSync(output), []);
});

test('owner-marked market cards are hidden without discarding bindings, news is full-width', () => {
  const html = read('instruments.html'), css = read('assets/instruments.css');
  for (const id of ['instrument-btc', 'instrument-long-short', 'instrument-liquidation', 'instrument-trade-flow']) {
    assert.match(html, new RegExp('<article hidden><h2>[^<]+</h2><p id="' + id + '">'));
  }
  assert.match(css, /market-cards > article\[hidden\] \{ display: none; \}/);
  assert.match(css, /:is\(#fear-and-greed, #market-calendar, #news\) \{ grid-column: 1 \/ -1; \}/);
  assert.match(html, /<article id="market-calendar">/);
  assert.match(html, /<article id="news">/);
  assert.doesNotMatch(html, /(?:id|href)="(?:#)?(?:signals|onchain)"/);
});
