import ownerRegistry from './owner-cap-identities.json' with { type: 'json' };

const aliases = new Map([
  ['xrp-xrp', 'ripple'], ['apt-aptos', 'aptos'], ['atom-cosmos', 'cosmos'],
  ['dgb-digibyte', 'digibyte'], ['hive-hive', 'hive'],
]);

export const valuationId = canonicalId => aliases.get(canonicalId) ?? canonicalId;


// Native spot-pair identity for display metadata only. Never use these
// third-party valuation matches to merge native order flow or market IDs.
export function ownerMarketValuationId(m, identities = ownerRegistry.markets) {
  if (m.type !== 'spot' || m.active !== true) return null;
  const record = Object.hasOwn(identities, m.venue) && Object.hasOwn(identities[m.venue], m.id)
    ? identities[m.venue][m.id] : null;
  // From the independently matched official Binance listing and Aster
  // contract metadata, not the dated CoinGecko exchange-ticker registry.
  // Never replace a conflicting existing mapping.
  if (!record && ['binance', 'aster'].includes(m.venue) && m.id === 'UUSDT' &&
      m.base === 'U' && m.quote === 'USDT' && m.assetIds == null) return 'united-stables';
  if (!record || record.base !== m.base || record.quote !== m.quote ||
      JSON.stringify(record.assetIds ?? null) !== JSON.stringify(m.assetIds ?? null)) return null;
  return /^[a-z0-9][a-z0-9-]{0,127}$/.test(record.coinId) ? record.coinId : null;
}

export function ownerMarketName(m, canonicalId, identities = ownerRegistry.markets, names = ownerRegistry.names ?? {}) {
  const id = canonicalId ? valuationId(canonicalId) : ownerMarketValuationId(m, identities);
  return id && Object.hasOwn(names, id) ? names[id] : id === 'united-stables' ? 'United Stables' : null;
}
