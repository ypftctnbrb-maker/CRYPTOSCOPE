import { loadCatalogueValuations } from './asset-live-values.mjs';
import { valuationId, ownerMarketValuationId } from './asset-valuation-ids.mjs?v=49a6d27efcaf';
import registry from './owner-cap-identities.json' with { type: 'json' };

// Capitalization is display metadata only: it never changes the native
// instrument, price source, or CVD identity. Display-only deduplication
// uses the same verified valuation IDs but leaves native groups separate.
export function ownerValuationIds(assets, identities = registry.markets) {
  return new Map(assets.flatMap(asset => {
    if (asset.canonicalId) return [[asset.key, valuationId(asset.canonicalId)]];
    const matches = new Set(asset.markets.map(m => ownerMarketValuationId(m, identities)).filter(Boolean));
    return matches.size === 1 ? [[asset.key, [...matches][0]]] : [];
  }));
}

export async function loadOwnerCapitalizations(assets, signal, load = loadCatalogueValuations, identities) {
  const keys = ownerValuationIds(assets, identities);
  const ids = [...new Set(keys.values())];
  const values = {};
  // Bounded URL length; no request per coin, no provider retry loop.
  for (let i = 0; i < ids.length && !signal?.aborted; i += 200) {
    try {
      const observed = await load(ids.slice(i, i + 200).map(canonicalId => ({ canonicalId })), signal);
      Object.assign(values, observed);
    } catch (error) {
      if ([403, 429, 451].includes(error?.status) || error?.retryAt || signal?.aborted) break;
    }
  }
  return Object.fromEntries([...keys].flatMap(([key,id]) => Object.hasOwn(values,id) ? [[key,values[id]]] : []));
}
