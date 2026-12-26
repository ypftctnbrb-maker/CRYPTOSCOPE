#!/usr/bin/env node
'use strict';

const { execFileSync } = require('node:child_process');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { setTimeout: wait } = require('node:timers/promises');
const localLogos = require('../assets/market-logo-index.json');

// Crosswalk between reviewed CoinGecko identities and the local logo registry.
const reviewedSpotAssets = require('../assets/reviewed-spot-logo-assets.json');
const canonicalIds = {
  ...Object.fromEntries(Object.values(reviewedSpotAssets).map(({ id }) => [id, id])),
  bitcoin: 'bitcoin',
  ethereum: 'ethereum',
  solana: 'solana',
  ripple: 'xrp-xrp',
  cosmos: 'atom-cosmos',
  digibyte: 'dgb-digibyte',
};

async function fetchCoins(minCap) {
  const key = process.env.COINGECKO_API_KEY;
  const headers = key ? { 'x-cg-demo-api-key': key } : {};
  const coins = [];
  for (let page = 1; page <= 60; page++) {
    const url = new URL('https://api.coingecko.com/api/v3/coins/markets');
    url.search = new URLSearchParams({
      vs_currency: 'usd', order: 'market_cap_desc', per_page: '250', page: String(page),
    });
    let response;
    for (let attempt = 0; attempt < 3; attempt++) {
      response = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
      if (response.ok || (response.status !== 429 && response.status < 500)) break;
      if (attempt < 2) {
        const retryAfter = response.headers.get('retry-after');
        const seconds = retryAfter === null ? 0 : Number(retryAfter);
        if (seconds > 60) throw Error('CoinGecko requested a retry delay over 60 seconds');
        await wait(Math.max((attempt + 1) * 10000, (seconds || 0) * 1000));
      }
    }
    if (!response.ok) throw Error('CoinGecko HTTP ' + response.status + ' on page ' + page);
    const rows = await response.json();
    validateRows(rows);
    coins.push(...rows);
    const lastCap = rows.at(-1)?.market_cap;
    if (rows.length === 0 || (Number.isFinite(lastCap) && lastCap < minCap)) return coins;
    await wait(2500);
  }
  throw Error('CoinGecko scan reached the page limit before the capitalization cutoff');
}

function validateRows(rows) {
  if (!Array.isArray(rows) || rows.some(row => !row ||
      ![row.id, row.name, row.symbol].every(value => typeof value === 'string' && value.trim()) ||
      (row.market_cap !== null && (!Number.isFinite(row.market_cap) || row.market_cap < 0)))) {
    throw Error('Invalid CoinGecko market data');
  }
}

function csvCell(value) {
  const cell = String(value);
  const safe = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(cell) ? "'" + cell : cell;
  return '"' + safe.replaceAll('"', '""') + '"';
}

function writeArchive(out, meta, coins) {
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'cryptoscope-10m-'));
  try {
    const logos = path.join(staging, 'logos');
    fs.mkdirSync(logos);
    const entries = coins.map(coin => {
      const entry = coin.logo ? localLogos[canonicalIds[coin.id]] : null;
      if (!entry) return coin;
      const filename = coin.id + '.svg';
      fs.copyFileSync(path.join(__dirname, '../assets/market-logos', entry.file), path.join(logos, filename));
      return { ...coin, logo: 'logos/' + filename,
        logoSource: entry.source, logoVersion: entry.version, logoLicense: entry.license };
    });
    fs.writeFileSync(path.join(staging, 'coins-10m.json'), JSON.stringify({ meta, coins: entries }, null, 2) + '\n');
    const csv = ['id;name;ticker;market_cap_usd;logo;logo_source;logo_version;logo_license',
      ...entries.map(coin => [coin.id, coin.name, coin.ticker, coin.marketCapUsd, coin.logo ?? '',
        coin.logoSource ?? '', coin.logoVersion ?? '', coin.logoLicense ?? ''].map(csvCell).join(';'))];
    fs.writeFileSync(path.join(staging, 'coins-10m.csv'), '\uFEFF' + csv.join('\r\n') + '\r\n');
    const zipFile = path.join(staging, 'crypto_10m_plus.zip');
    execFileSync('zip', ['-qr', zipFile, 'coins-10m.csv', 'coins-10m.json', 'logos'], { cwd: staging });
    const temporaryOutput = path.join(out, '.crypto_10m_plus-' + process.pid + '.zip');
    try {
      fs.copyFileSync(zipFile, temporaryOutput, fs.constants.COPYFILE_EXCL);
      fs.renameSync(temporaryOutput, path.join(out, 'crypto_10m_plus.zip'));
    } finally {
      fs.rmSync(temporaryOutput, { force: true });
    }
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    'min-cap': { type: 'string' },
    'archive-10m': { type: 'boolean' },
    out: { type: 'string', default: 'data' },
    fixture: { type: 'string' },
  } });
  const archive = values['archive-10m'];
  if (archive && values['min-cap'] !== undefined) throw Error('--archive-10m uses a fixed $10M cutoff');
  const minCapUsd = archive ? 10_000_000 : Number(values['min-cap'] ?? 1_000_000);
  if (!Number.isFinite(minCapUsd) || minCapUsd <= 0) throw Error('--min-cap must be a positive number');
  const rows = values.fixture ? JSON.parse(fs.readFileSync(values.fixture, 'utf8')) : await fetchCoins(minCapUsd);
  validateRows(rows);
  const byId = new Map();
  for (const row of rows) if (!byId.has(row.id)) byId.set(row.id, row);
  const coins = [...byId.values()].filter(coin => Number.isFinite(coin.market_cap) && coin.market_cap >= minCapUsd)
    .sort((a, b) => b.market_cap - a.market_cap || a.id.localeCompare(b.id))
    .map(coin => {
      const ticker = coin.symbol.toUpperCase();
      const canonicalId = Object.hasOwn(canonicalIds, coin.id) ? canonicalIds[coin.id] : null;
      const entry = canonicalId ? localLogos[canonicalId] : null;
      return { id: coin.id, name: coin.name, ticker, marketCapUsd: coin.market_cap,
        logo: entry?.symbol === ticker ? entry.file : null };
    });
  const meta = { generatedAt: new Date().toISOString(), minCapUsd,
    capSource: values.fixture ? 'CoinGecko /coins/markets fixture' : 'CoinGecko /coins/markets',
    logoSource: 'cryptocurrency-icons@0.18.1 (CC0-1.0)', total: coins.length,
    withLogo: coins.filter(coin => coin.logo).length };
  fs.mkdirSync(values.out, { recursive: true });
  if (archive) {
    writeArchive(values.out, meta, coins);
    console.log(JSON.stringify(meta));
    return;
  }
  fs.writeFileSync(path.join(values.out, 'coins-1m.json'), JSON.stringify({ meta, coins }, null, 2) + '\n');
  const csv = ['id,name,ticker,market_cap_usd,logo', ...coins.map(coin =>
    [coin.id, coin.name, coin.ticker, coin.marketCapUsd, coin.logo ?? ''].map(csvCell).join(','))];
  fs.writeFileSync(path.join(values.out, 'coins-1m.csv'), csv.join('\n') + '\n');
  console.log(JSON.stringify(meta));
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
