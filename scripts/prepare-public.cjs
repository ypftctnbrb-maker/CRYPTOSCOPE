'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');

const localLogos = require('../assets/market-logo-index.json');
const allowedLogoNotices = new Set(['LICENSE.web3icons', 'LICENSE.chain-registry', 'LICENSE.metamask',
  'LICENSE.smol', 'LICENSE.token-icons', 'LICENSE.balancer', 'LICENSE.aleo', 'LICENSE.aleph-cloud']);
const logoNotices = [...new Set(Object.values(localLogos).map(entry => entry.notice).filter(Boolean))].map(name => {
  if (!allowedLogoNotices.has(name)) throw Error('Unexpected catalogue logo notice: ' + name);
  return 'assets/market-logos/' + name;
});
const publicFiles = ['index.html', 'about.html', 'methodology.html', 'disclaimer.html', 'where-to-trade.html',
  'assets/app.js', 'assets/lightweight-charts-4.2.3.js', 'assets/lightweight-charts-LICENSE.txt', 'assets/lightweight-charts-5.3.0.js', 'assets/lightweight-charts-5.3.0-LICENSE.txt', 'assets/lightweight-charts-5.3.0-NOTICE.txt', 'assets/styles.css', 'assets/information.css',
  'assets/config.js', 'assets/referrals.js', 'assets/referrals.css', 'assets/referral-market.js',
  'instruments.html', 'assets/venue-catalogue.json', 'assets/graphics-logo-index.json', 'assets/market-cap-snapshot.json', 'assets/logo-resolver.mjs', 'assets/logo-engine.mjs', 'assets/venue-catalogue.mjs', 'assets/spot-chart-exclusions.mjs', 'assets/bybit-market.mjs', 'assets/okx-market.mjs', 'assets/public-market.mjs', 'assets/hyperliquid-market.mjs', 'assets/bitfinex-market.mjs', 'assets/mexc-market.mjs', 'assets/mexc-protobuf.mjs', 'assets/market-sphere.mjs', 'assets/market-logo-index.json', 'assets/reviewed-spot-logo-assets.json', ...Object.values(localLogos).flatMap(({ file, emblem }) => [file, emblem].map(name => 'assets/market-logos/' + name)), 'assets/instruments.mjs', 'assets/numeric-cvd.mjs', 'assets/binance-cvd.mjs', 'assets/market-source-controller.mjs', 'assets/market-flow-normalization.mjs', 'assets/workspace-theme.mjs', 'assets/instrument-trades.mjs', 'assets/instrument-charts.mjs', 'assets/candle-history.mjs', 'assets/technical-indicators.mjs', 'assets/chart-tools.mjs', 'assets/asset-live-values.mjs', 'assets/owner-native-prices.mjs', 'assets/owner-capitalization.mjs', 'assets/owner-catalogue-cache.mjs', 'assets/owner-cap-identities.json', 'assets/asset-valuation-ids.mjs', 'assets/instruments.css', 'assets/market-brief.mjs', 'assets/coin-profiles.mjs', 'assets/coin-profile-snapshot.json', 'assets/coin-profile-identities.json', 'assets/coin-unlocks.mjs', 'assets/coin-unlock-snapshot.json', 'assets/coin-onchain.mjs', 'assets/coin-onchain-snapshot.json', 'assets/market-brief-data.mjs', 'assets/market-brief-snapshot.json', 'assets/venue-discovery.mjs', 'assets/venue-discovery-sources.mjs'];

function preparePublic(source, destination) {
  const reports = path.join(source, 'reports');
  const reportFiles = fs.existsSync(reports) ? fs.readdirSync(reports, { withFileTypes: true })
    .filter(entry => entry.isFile() && /^\d{4}-\d{2}-\d{2}\.html$/.test(entry.name)).map(entry => 'reports/' + entry.name) : [];
  const files = [...publicFiles, ...logoNotices, ...reportFiles];
  // Validate everything first: a missing page must block publication.
  for (const file of files) {
    const absolute = path.join(source, file);
    if (!fs.existsSync(absolute) || !fs.statSync(absolute).isFile()) throw Error('Missing public source: ' + file);
  }
  const versions = new Map(reportFiles.length ? publicFiles.filter(file => file.startsWith('assets/')).map(file =>
    [file, createHash('sha256').update(fs.readFileSync(path.join(source, file))).digest('hex').slice(0, 12)]) : []);
  const refreshReportAssets = html => html.replace(/<(?:script|link)\b[^>]*>/gi, tag =>
    tag.replace(/(\s(?:src|href)\s*=\s*)(["'])(\.\.\/(assets\/[\w.-]+))(?:\?v=[\w-]+)?\2/gi,
      (match, attribute, quote, relative, file) => versions.has(file) ?
        attribute + quote + relative + '?v=' + versions.get(file) + quote : match));
  fs.mkdirSync(destination, { recursive: true });
  if (fs.readdirSync(destination).length) throw Error('Public destination must be empty');
  for (const file of files) {
    const target = path.join(destination, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (file.startsWith('reports/')) {
      // Latin-1 maps each byte one-to-one; only matched ASCII asset URLs may change.
      const bytes = fs.readFileSync(path.join(source, file));
      fs.writeFileSync(target, Buffer.from(refreshReportAssets(bytes.toString('latin1')), 'latin1'));
    } else fs.copyFileSync(path.join(source, file), target);
  }
  fs.writeFileSync(path.join(destination, '.nojekyll'), '');
}

if (require.main === module) {
  preparePublic(process.cwd(), path.resolve(process.argv[2] || 'public'));
  console.log('Public artifact prepared: ' + publicFiles.length + ' source files and .nojekyll');
}
module.exports = { preparePublic };
