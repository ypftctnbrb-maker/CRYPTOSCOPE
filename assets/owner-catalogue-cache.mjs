import { isCatalogueValuation } from './venue-catalogue.mjs';
import { ownerValuationIds } from './owner-capitalization.mjs';

const venues = ['binance','aster','hyperliquid'];
const maxAge = 7 * 86400000;
const validTime = (at, now) => Number.isFinite(Date.parse(at)) && Date.parse(at) <= now + 30000 && Date.parse(at) >= now - maxAge;
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const symbol = value => typeof value === 'string' && value.length > 0 && value.length <= 64;

// A saved listing is never a live observation. Keep its original time and
// mark its native markets stale until that exchange confirms them again.
export function readOwnerSnapshot(snapshot, now = Date.now()) {
  const catalogue = {}, caps = {};
  if (snapshot?.schema !== 1 || !validTime(snapshot.at, now)) return { catalogue, caps };
  for (const venue of venues) {
    const scopes = snapshot.catalogue?.[venue];
    if (!Array.isArray(scopes)) continue;
    const usable = scopes.flatMap(scope => {
      if (!object(scope) || !['spot','perp'].includes(scope.scope) || venue === 'binance' && scope.scope !== 'spot' ||
          !validTime(scope.retrievedAt, now) || !Array.isArray(scope.markets) || scope.markets.length > 4000) return [];
      const markets = scope.markets.filter(m => object(m) && m.venue === venue && m.type === scope.scope &&
        m.active === true && [m.id,m.base,m.quote].every(symbol) &&
        (venue !== 'hyperliquid' || m.type !== 'spot' || Array.isArray(m.assetIds) && m.assetIds.length === 2)).map(m => ({
          ...m, observedAt: validTime(m.observedAt, now) ? m.observedAt : scope.retrievedAt, stale: true,
        }));
      // Preserve an authoritative empty complete scope (e.g. delisting),
      // not a failed empty response that could erase a valid fallback.
      if (!markets.length && scope.status !== 'complete' && scope.confirmedEmpty !== true) return [];
      return [{ ...scope, status: 'partial', markets, unknownMarkets: [], confirmedEmpty: !markets.length, error: 'Сохранённый каталог' }];
    });
    if (usable.length) catalogue[venue] = usable;
  }
  for (const [id, value] of Object.entries(object(snapshot.caps) ? snapshot.caps : {})) {
    if (/^[a-z0-9][a-z0-9-]{0,127}$/.test(id) && validTime(value?.at, now) && isCatalogueValuation(value, now)) caps[id] = value;
  }
  return { catalogue, caps };
}

// Merge by scope observation time, never by order of network completion.
export function mergeOwnerSnapshots(previous, next) {
  const catalogue = { ...previous.catalogue };
  for (const [venue, scopes] of Object.entries(next.catalogue)) {
    const combined = new Map((catalogue[venue] ?? []).map(scope => [scope.scope,scope]));
    for (const scope of scopes) {
      const prior = combined.get(scope.scope);
      if (!prior || Date.parse(scope.retrievedAt) > Date.parse(prior.retrievedAt)) combined.set(scope.scope,scope);
    }
    catalogue[venue] = [...combined.values()];
  }
  const caps = { ...previous.caps };
  for (const [id,value] of Object.entries(next.caps)) if (!caps[id] || Date.parse(value.at) >= Date.parse(caps[id].at)) caps[id] = value;
  return { catalogue, caps };
}

// Display caps by the verified provider ID, even if a duplicate card's
// representative market changes. This never changes types or CVD markets.
export function ownerCapsForAssets(assets, byId) {
  return Object.fromEntries([...ownerValuationIds(assets)].flatMap(([key,id]) => Object.hasOwn(byId,id) ? [[key,byId[id]]] : []));
}
