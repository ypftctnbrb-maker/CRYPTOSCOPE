import { ownerMarketName } from './asset-valuation-ids.mjs';
import { resolveLogo, resolveGraphicLogo } from './logo-resolver.mjs';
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
    const { inactiveMarkets = [], ...snapshot } = next;
    for (const market of inactiveMarkets) markets.delete(identity(market));
    for (const market of [...(next.markets ?? []), ...(next.unknownMarkets ?? [])]) {
      markets.set(identity(market), { ...market, observedAt: retrievedAt });
    }
    scopes.set(next.scope, { ...snapshot, markets: [...markets.values()], unknownMarkets: [],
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
function verifiedMarket(market, demo) {
  const { venue, id, base, type } = market;
  if (!Object.hasOwn(verifiedAssets, base) || !['spot', 'perp'].includes(type)) return false;
  if (demo) return venue === 'demo' && ['BTC', 'ETH'].includes(base) && id === base + 'USD';
  const keys = {
    bybit: type === 'spot' ? [base + 'USDT', base + 'USDC'] : [base + 'USDT'],
    okx: type === 'spot' ? [base + '-USDT', base + '-USDC'] : [base + '-USDT-SWAP'],
    bitfinex: type === 'spot' ? [base + 'USD', base + 'UST'] : [base + 'F0:USTF0'],
    hyperliquid: type === 'perp' ? [base] : [],
    mexc: [base + (type === 'spot' ? 'USDT' : '_USDT')],
    binance: type === 'spot' && ['BTC', 'ETH'].includes(base) ? [base + 'USDT'] : [],
    aster: ['BTC', 'ETH'].includes(base) ? [base + 'USDT'] : [],
  };
  return keys[venue]?.includes(id) ?? false;
}

export function isCatalogueValuation(value, now) {
  const observedAt = Date.parse(value?.at);
  return Number.isFinite(value?.usd) && value.usd > 0 &&
    Number.isFinite(value.priceUsd) && value.priceUsd > 0 &&
    observedAt > 0 && observedAt <= now + 30000;
}

export function searchAssets(catalogue, query, { offset = 0, limit = 50, only, excluded, caps = {}, minCapUsd, valuedAt, demo = false, owner = false } = {}) {
  const { markets } = searchCatalogue(catalogue, '', { limit: Infinity });
  const groups = new Map();
  let hiddenUnverified = 0;
  for (const market of markets) {
    const native = verifiedMarket(market, demo) ? verifiedAssets[market.base] : null;
    const entry = resolveLogo({ market, nativeLogo: native?.[1],
      network: market.network, contract: market.contract });
    const canonicalId = entry?.id ?? null;
    if (canonicalId && excluded?.has(canonicalId)) continue;
    const nativeKey = Object.keys(verifiedAssets).find(base => verifiedAssets[base][1] === canonicalId);
    const key = nativeKey ?? canonicalId ?? identity(market);
    const capKey = owner ? key : canonicalId;
    const cap = capKey && Object.hasOwn(caps, capKey) ? caps[capKey] : null;
    const marketCap = Number.isFinite(cap?.usd) && cap.usd > 0 && Number.isFinite(Date.parse(cap.at)) ? cap : null;
    if (valuedAt !== undefined || minCapUsd !== undefined) {
      if (!canonicalId) { hiddenUnverified++; continue; }
      if (!marketCap || minCapUsd !== undefined && marketCap.usd < minCapUsd) continue;
      if (valuedAt !== undefined && !isCatalogueValuation(marketCap, valuedAt)) continue;
    }
    if (only && !only.has(key)) continue;
    const graphic = owner && !entry?.file ? resolveGraphicLogo(market.base) : null;
    const ownerName = owner ? ownerMarketName(market, canonicalId) : null;
    if (!groups.has(key)) groups.set(key, {
      key, canonicalId, ticker: market.base || market.id, verified: Boolean(entry),
      name: native?.[0] ?? entry?.name ?? ownerName ?? (entry?.ticker ?? (owner ? market.base || market.id : 'Название не подтверждено')),
      logo: entry?.file ?? graphic?.file ?? null, ...(owner && { graphicLogo: Boolean(graphic), graphicId: graphic?.id ?? null }), marketCap, markets: [], marketTypes: [],
    });
    const asset = groups.get(key);
    asset.markets.push(market);
    if (!asset.marketTypes.includes(market.type)) asset.marketTypes.push(market.type);
  }
  const terms = query.toLowerCase().trim().split(/\s+/);
  const assets = [...groups.values()].filter(asset => {
    const haystack = [asset.ticker, asset.name, ...asset.markets.map(m => m.id)].join(' ').toLowerCase();
    return (!owner && valuedAt === undefined || asset.markets.some(market => market.type === 'spot' && market.active === true)) &&
      terms.every(term => haystack.includes(term));
  }).sort((a, b) => (b.marketCap?.usd ?? -1) - (a.marketCap?.usd ?? -1) ||
    (owner ? a.ticker.localeCompare(b.ticker) : 0) || (a.canonicalId ?? a.key).localeCompare(b.canonicalId ?? b.key));
  return { hiddenUnverified, total: assets.length, assets: assets.slice(offset, offset + limit) };
}

export function rankAssetSources(asset, type = '') {
  const priority = { bybit: 0, okx: 1, bitfinex: 2, hyperliquid: 3, mexc: 4, binance: 5, aster: 6 };
  return asset.markets.filter(m => m.active === true && (!type || m.type === type)).sort((a, b) =>
    Number(Boolean(a.stale)) - Number(Boolean(b.stale)) ||
    Number(b.type === 'spot') - Number(a.type === 'spot') ||
    Number(b.quote === 'USDT') - Number(a.quote === 'USDT') ||
    (Date.parse(b.observedAt) || 0) - (Date.parse(a.observedAt) || 0) ||
    priority[a.venue] - priority[b.venue] || a.id.localeCompare(b.id));
}
