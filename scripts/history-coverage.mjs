import { readFileSync } from 'node:fs';
import { chartTimeframes, candlePlan } from '../assets/candle-history.mjs';
import { rankAssetSources, searchAssets } from '../assets/venue-catalogue.mjs';

const readAsset = name => JSON.parse(readFileSync(new URL('../assets/' + name, import.meta.url)));
const { catalogue } = readAsset('venue-catalogue.json');
const { assets: caps } = readAsset('market-cap-snapshot.json');
const { total, assets } = searchAssets(catalogue, '', { minCapUsd: 1_000_000, caps, limit: Infinity });
if (total !== 1000) throw Error('Expected 1000 catalogue assets, got ' + total);

const header = ['asset', 'ticker', 'minutes', 'primary_spot', 'other_spot', 'catalogue_observed_utc'];
process.stdout.write(header.join('\t') + '\n');
for (const asset of assets) {
  const ranked = rankAssetSources(asset, 'spot');
  for (const minutes of chartTimeframes) {
    const bindings = ranked.flatMap(market => {
      const plan = candlePlan(market.venue, 'spot', minutes);
      if (!plan) return [];
      const method = plan.minutes === minutes ? 'native' : 'derived';
      return [[market.venue, market.id, plan.interval, method, market.stale ? 'stale' : 'bound'].join('/')];
    });
    const fields = [asset.canonicalId, asset.ticker, minutes, bindings[0] ?? 'unavailable',
      bindings.slice(1).join(' '), ranked[0]?.observedAt ?? ''];
    process.stdout.write(fields.join('\t') + '\n');
  }
}
