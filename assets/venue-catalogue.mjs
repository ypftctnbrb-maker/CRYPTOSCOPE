import { request } from './venue-discovery.mjs';
import { venues } from './venue-discovery-sources.mjs';

export const venueNames = { bybit: 'Bybit', hyperliquid: 'Hyperliquid', okx: 'OKX', bitfinex: 'Bitfinex', mexc: 'MEXC' };
const identity = market => JSON.stringify([market.venue, market.type, market.id]);

export function reconcileScopes(previous, received, retrievedAt) {
  const scopes = new Map(previous.map(scope => [scope.scope, scope]));
  if (received.some(scope => scope.scope === 'perp') && !received.some(scope => scope.scope === 'perp-dex-list')) {
    const observed = new Set(received.map(scope => scope.scope));
    for (const name of scopes.keys()) {
      if (name.startsWith('perp:') && !observed.has(name)) scopes.delete(name);
    }
    scopes.delete('perp-dex-list');
  }
  for (const next of received) {
    const prior = scopes.get(next.scope);
    if (next.status === 'complete') {
      scopes.set(next.scope, { ...next, retrievedAt });
      continue;
    }
    const markets = new Map();
    for (const market of [...(prior?.markets ?? []), ...(prior?.unknownMarkets ?? [])]) {
      markets.set(identity(market), { ...market, stale: true, observedAt: market.observedAt ?? prior.retrievedAt });
    }
    for (const market of [...(next.markets ?? []), ...(next.unknownMarkets ?? [])]) {
      markets.set(identity(market), { ...market, observedAt: retrievedAt });
    }
    scopes.set(next.scope, { ...next, markets: [...markets.values()], unknownMarkets: [],
      retrievedAt: prior?.retrievedAt ?? retrievedAt, attemptedAt: retrievedAt });
  }
  return [...scopes.values()];
}

export function searchCatalogue(catalogue, query, { venue = '', type = '', offset = 0, limit = 50 } = {}) {
  const terms = query.trim().toLowerCase().split(/\s+/);
  const matches = new Map();
  for (const [name, scopes] of Object.entries(catalogue)) {
    if (venue && venue !== name) continue;
    for (const scope of scopes) {
      for (const market of [...scope.markets, ...(scope.unknownMarkets ?? [])]) {
        if (type && type !== market.type) continue;
        const haystack = [market.id, market.base, market.quote, market.settle, name, market.type].join(' ').toLowerCase();
        if (terms.every(term => haystack.includes(term))) {
          matches.set(identity(market), { ...market, observedAt: market.observedAt ?? scope.retrievedAt });
        }
      }
    }
  }
  return { total: matches.size, markets: [...matches.values()].slice(offset, offset + limit) };
}

export async function refreshCatalogue(onVenue) {
  const json = request([]);
  const names = Object.keys(venues);
  for (let offset = 0; offset < names.length; offset += 2) {
    await Promise.all(names.slice(offset, offset + 2).map(async name => {
      let scopes;
      try {
        scopes = await venues[name](json);
      } catch (error) {
        scopes = [{ scope: 'venue', status: 'unavailable', markets: [], error: error.message }];
      }
      onVenue(name, scopes, new Date().toISOString());
    }));
  }
}

// Only these exact native market families have a reviewed cross-venue base.
const verifiedAssets = {
  BTC: ['Bitcoin · Биткоин', 'bitcoin'],
  ETH: ['Ethereum · Эфириум', 'ethereum'],
  SOL: ['Solana · Солана', 'solana'],
};
function verifiedMarket(market) {
  const { venue, id, base, type } = market;
  if (!Object.hasOwn(verifiedAssets, base) || !['spot', 'perp'].includes(type)) return false;
  const keys = {
    bybit: type === 'spot' ? [base + 'USDT', base + 'USDC'] : [base + 'USDT'],
    okx: type === 'spot' ? [base + '-USDT', base + '-USDC'] : [base + '-USDT-SWAP'],
    bitfinex: type === 'spot' ? [base + 'USD', base + 'UST'] : [base + 'F0:USTF0'],
    hyperliquid: type === 'perp' ? [base] : [],
    mexc: [base + (type === 'spot' ? 'USDT' : '_USDT')],
  };
  return keys[venue]?.includes(id) ?? false;
}

export function searchAssets(catalogue, query, { offset = 0, limit = 50, only } = {}) {
  const { markets } = searchCatalogue(catalogue, '', { limit: Infinity });
  const groups = new Map();
  for (const market of markets) {
    const verified = verifiedMarket(market);
    const key = verified ? market.base : identity(market);
    if (only && !only.has(key)) continue;
    if (!groups.has(key)) groups.set(key, {
      key, ticker: market.base || market.id, verified,
      name: verified ? verifiedAssets[market.base][0] : 'Название не подтверждено',
      logo: verified ? verifiedAssets[market.base][1] : null, markets: [],
    });
    groups.get(key).markets.push(market);
  }
  const terms = query.toLowerCase().trim().split(/\s+/);
  const assets = [...groups.values()].filter(asset => {
    const haystack = [asset.ticker, asset.name, ...asset.markets.map(m => m.id)].join(' ').toLowerCase();
    return terms.every(term => haystack.includes(term));
  }).sort((a, b) => Number(b.verified) - Number(a.verified) || a.ticker.localeCompare(b.ticker) || a.key.localeCompare(b.key));
  return { total: assets.length, assets: assets.slice(offset, offset + limit) };
}

export function rankAssetSources(asset, type = '') {
  const priority = { bybit: 0, okx: 1, bitfinex: 2, hyperliquid: 3, mexc: 4 };
  return asset.markets.filter(m => m.active === true && (!type || m.type === type)).sort((a, b) =>
    Number(Boolean(a.stale)) - Number(Boolean(b.stale)) ||
    Number(b.type === 'spot') - Number(a.type === 'spot') ||
    Number(b.quote === 'USDT') - Number(a.quote === 'USDT') ||
    (Date.parse(b.observedAt) || 0) - (Date.parse(a.observedAt) || 0) ||
    priority[a.venue] - priority[b.venue] || a.id.localeCompare(b.id));
}
