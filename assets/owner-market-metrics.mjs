import { ownerMarketValuationId } from './asset-valuation-ids.mjs';

const nativeKey = market => JSON.stringify([market.venue,market.type,market.id]);
const available = market => market.active === true && !market.stale;
const nativePerp = market => available(market) && market.type === 'perp' && market.linear === true &&
  ['hyperliquid','aster'].includes(market.venue);

// Derivative observations are a separate panel. No change to spot charts or
// CVD grouping. Use reviewed families and exact native spot/perp IDs only.
export function ownerDerivativeMarkets(asset, catalogue, chartMarket) {
  const results = new Map();
  const add = market => { if (nativePerp(market)) results.set(nativeKey(market), market); };
  if (chartMarket.type === 'perp') add(chartMarket);
  for (const market of asset.markets) add(market);
  const keys = new Set([asset.key, ...(asset.displayKeys ?? []), ...asset.markets.map(nativeKey)]);
  const native = venue => (catalogue[venue] ?? []).flatMap(scope => scope.markets).filter(available);
  const aster = native('aster');
  for (const spot of aster.filter(m => m.type === 'spot' && keys.has(nativeKey(m)))) {
    for (const perp of aster.filter(m => m.type === 'perp' && m.id === spot.id && m.base === spot.base && m.quote === spot.quote)) add(perp);
  }
  // HYPE has an explicitly documented native spot token / perpetual identity.
  const hype = native('hyperliquid').some(m => m.type === 'spot' && m.id === '@107' &&
    keys.has(nativeKey(m)) && ownerMarketValuationId(m) === 'hyperliquid');
  if (hype) for (const perp of native('hyperliquid').filter(m => m.id === 'HYPE' && m.base === 'HYPE')) add(perp);
  return [...results.values()].sort((a,b) => Number(nativeKey(b) === nativeKey(chartMarket)) - Number(nativeKey(a) === nativeKey(chartMarket)) ||
    Number(b.venue === 'hyperliquid') - Number(a.venue === 'hyperliquid') || nativeKey(a).localeCompare(nativeKey(b)));
}

export function dominanceObservation(spec, payload) {
  const value = payload?.data?.market_cap_percentage?.btc;
  const asOf = payload?.data?.updated_at * 1000;
  if (!Number.isFinite(value) || value < 0 || value > 100 || !Number.isSafeInteger(asOf) ||
      asOf <= 0 || asOf > spec.windowEnd) throw Error('Invalid BTC dominance observation');
  return { asOf, value, unit:'%', resolution:1, coverageIntervals:[], reportedSource:'CoinGecko' };
}

// Aster forceOrder is a snapshot of a forced close, not market-wide volume.
// SELL closes a long, BUY closes a short. Only filled quantity is counted.
export function asterLiquidationObservation(frame, market, now, after = 0) {
  const order = frame?.o;
  const decimal = value => typeof value === 'string' && /^\d{1,30}(?:\.\d{1,20})?$/.test(value) && /[1-9]/.test(value);
  if (!nativePerp(market) || market.venue !== 'aster' || frame?.e !== 'forceOrder' || order?.s !== market.id ||
      !['SELL','BUY'].includes(order.S) || !['FILLED','PARTIALLY_FILLED'].includes(order.X) ||
      !decimal(order.z) || !decimal(order.ap) || !Number.isSafeInteger(order.T) || order.T <= after ||
      order.T > now || now - order.T > 300000) return null;
  return { asOf:order.T, position:order.S === 'SELL' ? 'Лонг' : 'Шорт', quantity:order.z, price:order.ap, unit:market.base, quote:market.quote };
}
