#!/usr/bin/env node
'use strict';

const { readFileSync, readdirSync, mkdirSync, writeFileSync, existsSync } = require('node:fs');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { catalogue } = require('../assets/venue-catalogue.json');
const registry = require('../assets/reviewed-spot-logo-assets.json');
const snapshot = require('../assets/market-cap-snapshot.json');
const reviewedPackageNames = require('./reviewed-package-logo-identities.json');

// Inputs are saved JSON responses from these public endpoints. Keep the raw
// responses outside the public artefact so reruns can use the same evidence.
const official = {
  bybit: ['https://api.bybit.com/v5/market/instruments-info?category=spot&limit=1000',
    data => data.retCode === 0 && !data.result?.nextPageCursor &&
      data.result?.list.filter(row => row.status === 'Trading').map(row => row.symbol)],
  okx: ['https://www.okx.com/api/v5/public/instruments?instType=SPOT',
    data => data.code === '0' && data.data.filter(row => row.state === 'live').map(row => row.instId)],
  bitfinex: ['https://api-pub.bitfinex.com/v2/conf/pub:list:pair:exchange', data => data[0]],
  mexc: ['https://api.mexc.com/api/v3/exchangeInfo',
    data => data.symbols?.filter(row => String(row.status) === '1' && row.isSpotTradingAllowed === true).map(row => row.symbol)],
};
const exchanges = { bybit: 'bybit_spot', okx: 'okex', bitfinex: 'bitfinex', mexc: 'mxc' };
const hyperliquid = 'https://api.hyperliquid.xyz/info';
const marketsUrl = 'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&order=market_cap_desc&per_page=250&page=';
const tickersUrl = id => 'https://api.coingecko.com/api/v3/exchanges/' + id + '/tickers?page=';
const coinsListUrl = 'https://api.coingecko.com/api/v3/coins/list';
const cutoff = 1_000_000;
const day = 86_400_000;
const establishedIds = new Map(Object.entries({
  BTC: 'bitcoin', ETH: 'ethereum', SOL: 'solana', XRP: 'xrp-xrp', APT: 'apt-aptos',
  ATOM: 'atom-cosmos', DGB: 'dgb-digibyte', HIVE: 'hive-hive',
}));
const aliases = new Map(Object.entries({
  'xrp-xrp': 'ripple', 'apt-aptos': 'aptos', 'atom-cosmos': 'cosmos',
  'dgb-digibyte': 'digibyte', 'hive-hive': 'hive',
}));
const normalizeName = name => name.toLowerCase().replace(/[^a-z0-9]/g, '');
const pair = (base, quote) => base + ':' + quote;
const fresh = (time, now) => Number.isFinite(Date.parse(time)) && now - Date.parse(time) <= 2 * day &&
  Date.parse(time) - now <= 5 * 60_000;

function main() {
  const { values } = parseArgs({ options: {
    inputs: { type: 'string' }, icons: { type: 'string' }, out: { type: 'string' },
    at: { type: 'string' }, target: { type: 'string', default: '100' }, audit: { type: 'boolean' }, endpoints: { type: 'boolean' },
  } });
  if (values.endpoints) {
    for (const [venue, [url]] of Object.entries(official)) console.log('official.' + venue + '.json', url);
    for (const id of Object.values(exchanges)) console.log(id + '.1.json', tickersUrl(id) + '1');
    console.log('cap.1.json', marketsUrl + '1');
    console.log('coins-list.json', coinsListUrl);
    return;
  }
  const { inputs, icons, out, at } = values;
  const target = Number(values.target);
  const now = Date.parse(at);
  if (!inputs || !icons || !out || !Number.isFinite(now) || !Number.isSafeInteger(target) || target < 100) {
    throw Error('Usage: --inputs DIR --icons PACKAGE --out DIR --at ISO_TIMESTAMP [--target 100]');
  }
  const readJson = file => JSON.parse(readFileSync(file, 'utf8'));
  const inputFiles = readdirSync(inputs).sort();
  const inputsFor = prefix => inputFiles.filter(file => file.startsWith(prefix + '.') && /^\d+\.json$/.test(file.slice(prefix.length + 1)));
  const identities = readJson(path.join(inputs, 'coins-list.json'));
  if (!Array.isArray(identities) || identities.length === 0) throw Error('Invalid CoinGecko coin list');
  const idsByNameAndTicker = new Map();
  for (const coin of identities) {
    if (typeof coin?.name !== 'string' || typeof coin.symbol !== 'string' || typeof coin.id !== 'string') continue;
    const key = pair(coin.symbol.toUpperCase(), normalizeName(coin.name));
    const ids = idsByNameAndTicker.get(key) ?? new Set();
    ids.add(coin.id);
    idsByNameAndTicker.set(key, ids);
  }
  const caps = new Map();
  const skipped = { badResponses: [], noActivePair: 0, invalidTicker: 0, idConflict: 0, noCap: 0, noLicensedMatch: 0 };
  const inputPages = [];
  for (const file of inputsFor('cap')) {
    const data = readJson(path.join(inputs, file));
    if (!Array.isArray(data)) { skipped.badResponses.push(file); continue; }
    inputPages.push(file);
    for (const row of data) {
      if (!row || typeof row.id !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(row.id) ||
          typeof row.name !== 'string' || !row.name.trim() || typeof row.symbol !== 'string' ||
          !Number.isFinite(row.market_cap) || row.market_cap < cutoff || !fresh(row.last_updated, now)) continue;
      const last = caps.get(row.id);
      if (!last || Date.parse(row.last_updated) > Date.parse(last.last_updated)) caps.set(row.id, row);
    }
  }

  const byMarket = new Map();
  const hyperliquidAssets = new Map();
  const idsByTicker = new Map();
  const spotSources = { ...exchanges };
  const instrumentSources = Object.fromEntries(Object.entries(official).map(([venue, [url]]) => [venue, url]));
  if (inputsFor('hyperliquid-spot').length) {
    spotSources.hyperliquid = 'hyperliquid-spot';
    instrumentSources.hyperliquid = hyperliquid;
  }
  let independentlyNamedMarkets = 0;
  for (const [venue, id] of Object.entries(spotSources)) {
    const names = inputsFor(id);
    if (names.length === 0) continue;
    const officialFile = 'official.' + venue + '.json';
    const response = readJson(path.join(inputs, officialFile));
    let isLive;
    if (venue === 'hyperliquid') {
      if (!Array.isArray(response.tokens) || !Array.isArray(response.universe) || !response.universe.length) {
        throw Error('Invalid official spot response: ' + hyperliquid);
      }
      const tokens = new Map(response.tokens.map(token => [token.index, token]));
      const pairTokens = new Map(response.universe.map(market => [market.name, market.tokens.map(index => tokens.get(index))]));
      isLive = market => {
        const [base, quote] = pairTokens.get(market.id) ?? [];
        return base?.name === market.base && quote?.name === market.quote &&
          market.assetIds?.length === 2 && market.assetIds[0] === base.tokenId && market.assetIds[1] === quote.tokenId;
      };
    } else {
      const [url, liveIds] = official[venue];
      const live = liveIds(response);
      if (!Array.isArray(live) || live.length === 0) throw Error('Invalid official spot response: ' + url);
      const liveSet = new Set(live);
      isLive = market => liveSet.has(market.id);
    }
    const byPair = new Map();
    for (const scope of catalogue[venue].filter(scope => scope.scope === 'spot' && scope.status === 'complete')) {
      for (const market of scope.markets) {
        if (!market.active || !market.base || !market.quote || market.network || market.contract || !isLive(market)) continue;
        // Bitfinex's official pair code for Tether is UST.
        const quote = venue === 'bitfinex' && market.quote === 'UST' ? 'USDT' : market.quote;
        const key = pair(market.base, quote);
        const matches = byPair.get(key) ?? [];
        matches.push(market);
        byPair.set(key, matches);
      }
    }
    for (const file of names) {
      const data = readJson(path.join(inputs, file));
      if (!Array.isArray(data.tickers)) { skipped.badResponses.push(file); continue; }
      inputPages.push(file);
      for (const ticker of data.tickers) {
        const { base, target: quote, coin_id: coinId } = ticker ?? {};
        if (ticker?.market?.identifier !== id || ticker.is_stale !== false || ticker.is_anomaly !== false ||
            !fresh(ticker.last_traded_at, now) || typeof base !== 'string' ||
            !/^[A-Z0-9]{1,24}$/.test(base) || !/^[a-z0-9][a-z0-9-]*$/.test(coinId ?? '')) {
          skipped.invalidTicker++;
          continue;
        }
        const normalizedQuote = venue === 'bitfinex' && quote === 'UST' && ticker.target_coin_id === 'tether' ? 'USDT' : quote;
        const matches = byPair.get(pair(base, normalizedQuote));
        if (matches?.length !== 1) { skipped.noActivePair++; continue; }
        const [market] = matches;
        const key = venue + ':spot:' + market.id;
        if (venue === 'hyperliquid') {
          hyperliquidAssets.set(key, market.assetIds);
          observe(key, base, coinId, file, officialFile);
        } else {
          observe(key, base, coinId, file);
        }
      }
    }
  }

  function observe(market, base, id, ...files) {
    const observed = byMarket.get(market) ?? { base, ids: new Set(), pages: new Set() };
    observed.ids.add(id);
    for (const file of files) observed.pages.add(file);
    byMarket.set(market, observed);
    const ids = idsByTicker.get(base) ?? new Set();
    ids.add(id);
    idsByTicker.set(base, ids);
  }

  // Fall back to the official full project name for MEXC pairs absent from
  // CoinGecko's ticker pages. Reject ambiguity before recording any identity.
  const mexcFile = 'official.mexc.json';
  if (inputFiles.includes(mexcFile)) {
    const marketById = new Map(catalogue.mexc.filter(scope => scope.scope === 'spot' && scope.status === 'complete')
      .flatMap(scope => scope.markets.filter(market => market.active && !market.network && !market.contract))
      .map(market => [market.id, market]));
    const mexc = readJson(path.join(inputs, mexcFile));
    const namedMarkets = new Map();
    const namedIdsByTicker = new Map();
    const observedAt = new Date(mexc.serverTime);
    if (Number.isFinite(observedAt.getTime()) && fresh(observedAt.toISOString(), now)) {
      for (const listing of mexc.symbols) {
        const market = marketById.get(listing.symbol);
        if (!market || listing.isSpotTradingAllowed !== true || String(listing.status) !== '1' ||
            !/^[A-Z0-9]{1,24}$/.test(market.base) || listing.baseAsset !== market.base ||
            listing.quoteAsset !== market.quote || typeof listing.fullName !== 'string') continue;
        const name = normalizeName(listing.fullName);
        const ids = name && idsByNameAndTicker.get(pair(market.base, name));
        if (ids?.size !== 1) continue;
        const [id] = ids;
        const marketKey = 'mexc:spot:' + market.id;
        if (namedMarkets.has(marketKey)) throw Error('Duplicate MEXC listing: ' + market.id);
        namedMarkets.set(marketKey, { base: market.base, id, name });
        const namedIds = namedIdsByTicker.get(market.base) ?? new Set();
        namedIds.add(id);
        namedIdsByTicker.set(market.base, namedIds);
      }
    }
    for (const [market, { base, id, name }] of namedMarkets) {
      const data = caps.get(id);
      const knownIds = idsByTicker.get(base);
      if (byMarket.has(market) || namedIdsByTicker.get(base).size !== 1 ||
          knownIds && (knownIds.size !== 1 || !knownIds.has(id)) ||
          !data || data.symbol.toUpperCase() !== base || normalizeName(data.name) !== name) continue;
      observe(market, base, id, mexcFile, 'coins-list.json');
      independentlyNamedMarkets++;
    }
  }

  const candidates = new Map();
  const missingCaps = new Set();
  const symbolMismatches = new Set();
  for (const [market, { base, ids }] of byMarket) {
    if (ids.size !== 1 || idsByTicker.get(base).size !== 1) { skipped.idConflict++; continue; }
    const [id] = ids;
    if (establishedIds.has(base) || Object.hasOwn(registry, base) && !registry[base].evidence) continue;
    const data = caps.get(id);
    if (!data || data.symbol.toUpperCase() !== base) {
      skipped.noCap++;
      (data ? symbolMismatches : missingCaps).add(id);
      continue;
    }
    const candidate = candidates.get(id) ?? { id, base, data, markets: [] };
    candidate.markets.push(market);
    candidates.set(id, candidate);
  }

  const manualRegistry = Object.fromEntries(Object.entries(registry).filter(([, entry]) => !entry.evidence));
  for (const [base, entry] of Object.entries(manualRegistry)) establishedIds.set(base, entry.id);
  const reservedIds = new Set(establishedIds.values());
  const eligible = [...candidates.values()].filter(candidate => !reservedIds.has(candidate.id))
    .sort((a, b) => b.data.market_cap - a.data.market_cap || a.id.localeCompare(b.id));
  const eligibleIds = new Set(eligible.map(candidate => candidate.id));
  const retained = new Set(Object.values(registry).filter(entry => entry.evidence && eligibleIds.has(entry.id)).map(entry => entry.id));
  const report = { target, existing: establishedIds.size, candidates: eligible.length, retained: retained.size,
    maximum: establishedIds.size + eligible.length, inputPages, matchedSpotMarkets: byMarket.size, independentlyNamedMarkets,
    missingCaps: [...missingCaps].sort(), symbolMismatches: [...symbolMismatches].sort(), skipped };
  if (values.audit) {
    console.log(JSON.stringify(report));
    return;
  }
  const available = target - establishedIds.size;
  if (report.maximum < target || retained.size > available) throw Error(JSON.stringify(report));
  const selected = new Set(eligible.filter(candidate => !retained.has(candidate.id))
    .slice(0, available - retained.size).map(candidate => candidate.id));
  const chosen = eligible.filter(candidate => retained.has(candidate.id) || selected.has(candidate.id));

  const pkg = readJson(path.join(icons, 'package.json'));
  if (pkg.name !== 'cryptocurrency-icons' || pkg.version !== '0.18.1' || pkg.license !== 'CC0-1.0') {
    throw Error('Expected cryptocurrency-icons@0.18.1 (CC0-1.0)');
  }
  const manifest = readJson(path.join(icons, 'manifest.json'));
  const nextRegistry = { ...manualRegistry };
  const capFor = row => ({ usd: row.market_cap, at: new Date(row.last_updated).toISOString() });
  const nextCaps = Object.fromEntries([...establishedIds.values()].map(id => {
    const current = caps.get(aliases.get(id) ?? id);
    const stored = snapshot.assets[id];
    const cap = current ? capFor(current) : stored;
    if (!cap || cap.usd < cutoff || !Number.isFinite(Date.parse(cap.at))) throw Error('Missing capitalization: ' + id);
    return [id, cap];
  }));
  for (const { id, base, data, markets } of chosen) {
    const name = normalizeName(data.name);
    const alias = Object.hasOwn(reviewedPackageNames, id) ? reviewedPackageNames[id] : null;
    const reviewedAlias = alias?.symbol === base && alias.catalogueName === data.name ? alias : null;
    const packageSymbol = reviewedAlias?.packageSymbol ?? base;
    const packageName = reviewedAlias ? normalizeName(reviewedAlias.packageName) : name;
    const matchingIcons = manifest.filter(icon => icon.symbol === packageSymbol && packageName && normalizeName(icon.name) === packageName);
    const nameMatches = idsByNameAndTicker.get(pair(base, name));
    const logoSymbol = matchingIcons.length === 1 && nameMatches?.size === 1 && nameMatches.has(id) &&
      existsSync(path.join(icons, 'svg/color', packageSymbol.toLowerCase() + '.svg')) ? packageSymbol : null;
    if (!logoSymbol) skipped.noLicensedMatch++;
    const evidence = Object.fromEntries(markets.sort().map(market => [market, [...byMarket.get(market).pages].sort()]));
    const marketAssetIds = Object.fromEntries(markets.filter(market => hyperliquidAssets.has(market))
      .map(market => [market, hyperliquidAssets.get(market)]));
    nextRegistry[base] = { id, name: data.name, markets, ...(logoSymbol && { logoSymbol }),
      ...(Object.keys(marketAssetIds).length && { marketAssetIds }), evidence };
    nextCaps[id] = capFor(data);
  }
  const nextSnapshot = {
    source: 'CoinGecko', currency: 'USD', verifiedAt: new Date(now).toISOString(),
    marketSources: { identity: coinsListUrl, spot: spotSources, instruments: instrumentSources },
    assets: nextCaps,
  };
  mkdirSync(out, { recursive: true });
  const write = (file, data) => writeFileSync(path.join(out, file), JSON.stringify(data, null, 2) + '\n');
  write('reviewed-spot-logo-assets.json', nextRegistry);
  write('market-cap-snapshot.json', nextSnapshot);
  write('catalogue-report.json', { ...report, accepted: chosen.length });
  console.log(JSON.stringify({ target, maximum: report.maximum, accepted: chosen.length, retained: retained.size,
    missingCapIds: missingCaps.size, symbolMismatchIds: symbolMismatches.size, skipped }));
}

try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
