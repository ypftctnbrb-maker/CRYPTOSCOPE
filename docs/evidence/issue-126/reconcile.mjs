import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { readFileSync } from 'node:fs';
import { venues } from '../../../assets/venue-discovery-sources.mjs';
import { rankAssetSources, searchAssets } from '../../../assets/venue-catalogue.mjs';

const curl = promisify(execFile);
const files = new URL('../../../assets/', import.meta.url);
const load = name => JSON.parse(readFileSync(new URL(name, files)));
const { catalogue } = load('venue-catalogue.json');
const { assets: caps } = load('market-cap-snapshot.json');
const options = { caps, minCapUsd: 1_000_000, limit: Infinity };
const initial = searchAssets(catalogue, '', options).assets;
const permitted = {
  bybit: url => url.searchParams.get('category') === 'spot',
  okx: url => url.searchParams.get('instType') === 'SPOT',
  bitfinex: url => url.pathname.endsWith(':exchange'),
  hyperliquid: (url, body) => body?.type === 'spotMeta',
  mexc: url => url.pathname === '/api/v3/exchangeInfo',
};

const received = Object.fromEntries(await Promise.all(Object.entries(venues).map(async ([venue, discover]) => {
  const requests = [];
  const scopes = await discover(async (url, body) => {
    if (!permitted[venue](new URL(url), body)) throw Error('Out of spot census scope');
    const at = new Date().toISOString();
    const args = ['-4', '--proto', '=https', '-sS', '--max-time', '20', '-w', '\n%{http_code}',
      ...(body ? ['-H', 'Content-Type: application/json', '--data-binary', JSON.stringify(body)] : []), url];
    const { stdout } = await curl('curl', args, { maxBuffer: 12 * 1024 * 1024 });
    const split = stdout.lastIndexOf('\n');
    const payload = stdout.slice(0, split);
    const http = Number(stdout.slice(split + 1));
    requests.push({ url, body, at, http, sha256: createHash('sha256').update(payload).digest('hex') });
    if (http !== 200) throw Error('HTTP ' + http);
    return JSON.parse(payload);
  });
  const scope = scopes.find(scope => scope.scope === 'spot');
  const fresh = { ...scope, retrievedAt: requests.at(-1)?.at };
  console.error(JSON.stringify({ venue, state: scope?.status, active: scope?.markets.length, error: scope?.error, requests }));
  return [venue, [fresh]];
})));
const rediscovered = new Map(searchAssets(received, '', options).assets.map(asset => [asset.canonicalId, asset]));
const censusComplete = Object.values(received).every(([scope]) => scope.status === 'complete');
for (const asset of initial) {
  const old = rankAssetSources(asset, 'spot');
  const fresh = rediscovered.get(asset.canonicalId);
  const current = fresh ? rankAssetSources(fresh, 'spot') : [];
  console.log(JSON.stringify({ asset: asset.canonicalId, ticker: asset.ticker, capUsd: asset.marketCap.usd,
    venues: Object.fromEntries(Object.entries(received).map(([venue, [scope]]) => [venue, {
      status: current.some(market => market.venue === venue) ? 'confirmed' : scope.status === 'complete' ? 'no_confirmed_binding' : 'unverified',
      active: current.filter(market => market.venue === venue).map(({ id, base, quote }) => ({ id, base, quote })),
      matchingTicker: scope.markets.filter(market => market.base?.toUpperCase() === asset.ticker.toUpperCase()).map(market => market.id),
      prior: old.filter(market => market.venue === venue).map(market => market.id),
    }])), decision: current.length ? 'retain' : censusComplete ? 'review_existing_identity' : 'retain_unverified' }));
}
