import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { rankAssetSources, searchAssets } from '../assets/venue-catalogue.mjs';
import { spotChartExclusions } from '../assets/spot-chart-exclusions.mjs';
import { valuationId } from '../assets/asset-valuation-ids.mjs';
import { marketSnapshotPaths, isolatedConnectPolicy, ownerCvdConnectPolicy } from './preview-market-worker.mjs';

const [directory, output, profile, ...extra] = process.argv.slice(2);
if (!directory || !output || (profile && !['--no-market-data', '--demo', '--owner-cvd'].includes(profile)) || extra.length) {
  throw Error('Usage: prepare-preview-worker.mjs <static files directory> <worker output file> [--no-market-data|--demo|--owner-cvd]');
}
const demo = profile === '--demo';
const ownerCvd = profile === '--owner-cvd';
const noMarketData = demo || ownerCvd || profile === '--no-market-data';
const dir = resolve(directory);
const file = name => readFileSync(join(dir, name));
const sha = data => createHash('sha256').update(data).digest('hex');
if (demo) file('assets/preview-demo.mjs');
else rmSync(join(dir, 'assets/preview-demo.mjs'), { force: true });
if (noMarketData) {
  if (!file('index.html').toString('utf8').includes('<body data-default-market>')) {
    throw Error('--no-market-data requires a fresh --dashboard build');
  }
  for (const name of marketSnapshotPaths) {
    rmSync(join(dir, name.slice(1)));
  }
  if (ownerCvd) {
    // Restore the existing licensed artwork. Keep only exact Hyperliquid
    // identity reviews; removed venues are not active data sources.
    const reviews = JSON.parse(file('assets/reviewed-spot-logo-assets.json'));
    const nativeReviews = Object.fromEntries(Object.entries(reviews).flatMap(([ticker, entry]) => {
      const markets = (entry.markets ?? []).filter(id => id.startsWith('hyperliquid:spot:'));
      if (!markets.length) return [];
      const pick = map => Object.fromEntries(markets.filter(id => map && Object.hasOwn(map,id)).map(id => [id,map[id]]));
      return [[ticker, { id: entry.id, name: entry.name, markets,
        marketAssetIds: pick(entry.marketAssetIds), evidence: pick(entry.evidence) }]];
    }));
    writeFileSync(join(dir, 'assets/reviewed-spot-logo-assets.json'), JSON.stringify(nativeReviews) + '\n');
  } else writeFileSync(join(dir, 'assets/reviewed-spot-logo-assets.json'), '{}\n');
}
if (demo) {
  const index = JSON.parse(file('assets/market-logo-index.json'));
  const demoLogos = Object.fromEntries(['bitcoin', 'ethereum'].map(id => {
    const entry = index[id];
    if (entry?.license !== 'CC0-1.0' || entry.source !== 'cryptocurrency-icons' ||
        entry.file !== id + '.svg' || entry.emblem !== id + '-emblem.svg') {
      throw Error('No approved demo artwork for ' + id);
    }
    return [id, entry];
  }));
  const logoDir = join(dir, 'assets/market-logos');
  const allowedFiles = new Set(Object.values(demoLogos).flatMap(({ file, emblem }) => [file, emblem]));
  for (const name of allowedFiles) file('assets/market-logos/' + name);
  for (const name of readdirSync(logoDir)) {
    if (!allowedFiles.has(name)) rmSync(join(logoDir, name), { recursive: true });
  }
  rmSync(join(dir, 'assets/graphics-logo-index.json'));
  writeFileSync(join(dir, 'assets/market-logo-index.json'), JSON.stringify(demoLogos) + '\n');
}
const ownerSeed = join(dir, 'assets/owner-market-seed.json.gz');
if (existsSync(ownerSeed)) {
  if (ownerCvd) writeFileSync(join(dir, 'assets/owner-market-seed.json'), gunzipSync(readFileSync(ownerSeed)));
  rmSync(ownerSeed);
}
const paths = readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter(entry => entry.isFile())
  .map(entry => join(entry.parentPath, entry.name).slice(dir.length + 1))
  .filter(name => !name.startsWith('server/') && (name === '.nojekyll' || !name.startsWith('.'))).sort();
for (const name of ['index.html', 'instruments.html']) {
  const mode = demo ? '<body data-no-market-data data-synthetic-demo' :
    ownerCvd ? '<body data-no-market-data data-owner-cvd' :
    noMarketData ? '<body data-no-market-data' : '<body data-candle-history-relay';
  let html = file(name).toString('utf8').replace(/<body(?=[\s>])/, mode);
  if (ownerCvd) {
    html = html.replace(/<aside id="analysis"[\s\S]*?<\/aside>/, '')
      .replace('<a href="#analysis">Аналитика</a>', '')
      .replace('Тестовая сборка ·', 'CVD · Реальные сделки ·')
      .replace(/(<p id="instrument-category-note"[^>]*>)[\s\S]*?(<\/p>)/, '$1Реальные котировки, свечи и CVD$2');
  }
  if (demo) {
    html = html.replace('Тестовая сборка ·', 'Демо · Синтетические данные BTC и ETH ·')
      .replace(/(<p id="instrument-category-note"[^>]*>)[\s\S]*?(<\/p>)/,
        '$1Синтетические цены и капитализация BTC и ETH$2')
      .replace(/(<span id="instrument-fear-greed-status">)[^<]*(<\/span>)/,
        '$1Индекс отсутствует в демо$2')
      .replace(/(<small class="sentiment-source">)[\s\S]*?(<\/small>)/,
        '$1Синтетический профиль$2');
  }
  writeFileSync(join(dir, name), html);
}
if (noMarketData) {
  for (const name of paths.filter(path => extname(path).toLowerCase() === '.html')) {
    const html = file(name).toString('utf8').replace(/connect-src [^;"]+/g, ownerCvd ? ownerCvdConnectPolicy : isolatedConnectPolicy);
    writeFileSync(join(dir, name), html);
  }
}
writeFileSync(join(dir, 'preview-sha256.txt'), paths.filter(name => name !== 'preview-sha256.txt')
  .map(name => sha(file(name)) + '  ./' + name + '\n').join(''));

const mime = {
  '.mjs': 'text/javascript', '.js': 'text/javascript', '.html': 'text/html; charset=utf-8',
  '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.txt': 'text/plain; charset=utf-8',
};
const payload = Object.fromEntries(paths.map(name => {
  const blob = file(name);
  const gzipped = gzipSync(blob, { level: 9 });
  const useGzip = gzipped.length < blob.length;
  return [name, [mime[extname(name).toLowerCase()] ?? 'application/octet-stream', useGzip,
    (useGzip ? gzipped : blob).toString('base64'), '"' + sha(blob) + '"']];
}));
function allowedMarkets() {
  if (noMarketData) return {};
  const { catalogue } = JSON.parse(file('assets/venue-catalogue.json'));
  const { assets: caps, verifiedAt } = JSON.parse(file('assets/market-cap-snapshot.json'));
  const { assets } = searchAssets(catalogue, '', {
    caps, valuedAt: Date.parse(verifiedAt), limit: Infinity, excluded: new Set(Object.keys(spotChartExclusions)),
  });
  const markets = Object.fromEntries(['mexc', 'bitfinex'].map(venue => [venue,
    [...new Set(assets.flatMap(asset => rankAssetSources(asset, 'spot')
      .filter(market => market.venue === venue).map(market => market.id)))].sort()]));
  markets.coingecko = assets.map(({ canonicalId }) => [canonicalId, valuationId(canonicalId)]).sort();
  return markets;
}
const markets = allowedMarkets();
const runtime = readFileSync(new URL('../assets/market-brief-data.mjs', import.meta.url), 'utf8') + '\n' +
  readFileSync(new URL('./preview-market-worker.mjs', import.meta.url), 'utf8').replace(/^import .*market-brief-data\.mjs';\n/, '');
mkdirSync(resolve(output, '..'), { recursive: true });
writeFileSync(output, runtime + '\nexport default createPreviewWorker(' + JSON.stringify(payload) + ', ' +
  JSON.stringify(markets) + ', undefined, ' + JSON.stringify({ noMarketData, ...(ownerCvd && { ownerCvd }) }) + ');\n');
console.log(JSON.stringify({ files: paths.length, markets: Object.fromEntries(Object.entries(markets).map(([venue, ids]) => [venue, ids.length])) }));
