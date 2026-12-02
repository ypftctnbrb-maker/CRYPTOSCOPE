'use strict';
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const packageDir = process.argv[2];
if (!packageDir) throw Error('Usage: node scripts/build-logo-index.cjs /path/to/cryptocurrency-icons');
const { name, version, license } = require(path.resolve(packageDir, 'package.json'));
if (name !== 'cryptocurrency-icons' || version !== '0.18.1' || license !== 'CC0-1.0') {
  throw Error('Expected cryptocurrency-icons@0.18.1 (CC0-1.0)');
}

const { catalogue } = require('../assets/venue-catalogue.json');
const tickers = new Set(Object.values(catalogue).flatMap(scopes => scopes.flatMap(scope =>
  [...scope.markets, ...(scope.unknownMarkets ?? [])].map(market => market.base))));
// Only reviewed canonical identities from logo-resolver.mjs. Matching a ticker
// in the npm package alone cannot establish that a market trades that asset.
const reviewedSpotAssets = require('../assets/reviewed-spot-logo-assets.json');
const reviewedPackageNames = require('./reviewed-package-logo-identities.json');
function identityFor(id, symbol) {
  const identity = Object.hasOwn(reviewedPackageNames, id) ? reviewedPackageNames[id] : null;
  return identity?.symbol === symbol ? identity : null;
}
const ids = {
  ...Object.fromEntries(Object.entries(reviewedSpotAssets)
    .filter(([symbol, entry]) => !entry.evidence || entry.logoSymbol === (identityFor(entry.id, symbol)?.packageSymbol ?? symbol))
    .map(([symbol, entry]) => [symbol, entry.id])),
  APT: 'apt-aptos', ATOM: 'atom-cosmos', BTC: 'bitcoin', DGB: 'dgb-digibyte',
  ETH: 'ethereum', HIVE: 'hive-hive', SOL: 'solana', XRP: 'xrp-xrp',
};
const logos = [];
for (const [symbol, id] of Object.entries(ids)) {
  if (!tickers.has(symbol)) continue;
  const identity = identityFor(id, symbol);
  const packageSymbol = identity?.packageSymbol ?? symbol;
  const input = path.join(packageDir, 'svg', 'color', packageSymbol.toLowerCase() + '.svg');
  if (!fs.existsSync(input)) continue;
  const svg = fs.readFileSync(input, 'utf8');
  // The pinned color set needs basic drawing elements, shadow filters and local
  // references only. Reject executable, linked or embedded resources.
  if (!/^<svg\s/i.test(svg) ||
      [...svg.matchAll(/<\/?([\w:-]+)\b/g)].some(([, tag]) =>
        !/^(svg|g|path|circle|ellipse|rect|polygon|polyline|line|defs|linearGradient|radialGradient|stop|use|mask|clipPath|filter|feOffset|feGaussianBlur|feColorMatrix|title|desc)$/.test(tag)) ||
      /<!|<\?|\s(?:[\w-]+:)?on[\w-]+\s*=|\sstyle\s*=|@import|&#/i.test(svg) ||
      [...svg.matchAll(/(?:\bhref\s*=\s*["']([^"']*)|\burl\(\s*["']?([^"'\s)]*))/gi)]
        .some(([, href, url]) => !/^#[\w.-]+$/.test(href ?? url))) {
    throw Error('Unsafe SVG: ' + symbol);
  }
  // The color artwork has one full-viewBox backing disc. Keep all other
  // geometry, including the small circles that belong to a coin's mark.
  let removed = 0;
  const emblem = svg.replace(/<circle\b[^<>]*\/>/g, circle => {
    if (!['cx', 'cy', 'r'].every(key => new RegExp('\\s' + key + '="16"').test(circle))) return circle;
    removed++;
    return '';
  });
  if (removed !== 1) throw Error('Expected one logo background disc: ' + symbol);
  logos.push({ id, svg, emblem, entry: { symbol, file: id + '.svg', emblem: id + '-emblem.svg',
    source: name, license, version,
    ...(identity && { identitySource: identity.identitySource }),
    ...(packageSymbol !== symbol && { packageSymbol }) } });
}

const destination = path.join(root, 'assets', 'market-logos');
fs.mkdirSync(destination, { recursive: true });
for (const { svg, emblem, entry } of logos) {
  fs.writeFileSync(path.join(destination, entry.file), svg);
  fs.writeFileSync(path.join(destination, entry.emblem), emblem);
}
fs.writeFileSync(path.join(root, 'assets', 'market-logo-index.json'),
  JSON.stringify(Object.fromEntries(logos.map(({ id, entry }) => [id, entry])), null, 2) + '\n');
