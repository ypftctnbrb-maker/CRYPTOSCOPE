import reviewedSpotAssets from './reviewed-spot-logo-assets.json' with { type: 'json' };
import localLogos from './market-logo-index.json' with { type: 'json' };

const native = Object.freeze({
  BTC: 'bitcoin', ETH: 'ethereum', SOL: 'solana',
});

const external = Object.freeze({
  ...reviewedSpotAssets,
  XRP: { name: 'XRP', id: 'xrp-xrp', markets: ['okx:spot:XRP-USDT', 'bybit:spot:XRPUSDT', 'mexc:spot:XRPUSDT'] },
  APT: { name: 'Aptos', id: 'apt-aptos', markets: ['okx:spot:APT-USDT', 'bybit:spot:APTUSDT', 'mexc:spot:APTUSDT'] },
  DGB: { name: 'DigiByte', id: 'dgb-digibyte', markets: ['okx:spot:DGB-USDT', 'okx:spot:DGB-USDC', 'okx:spot:DGB-EUR'] },
  ATOM: { name: 'Cosmos', id: 'atom-cosmos', markets: ['okx:spot:ATOM-USDT', 'bybit:spot:ATOMUSDT', 'mexc:spot:ATOMUSDT'] },
  HIVE: { name: 'Hive', id: 'hive-hive', markets: ['mexc:spot:HIVEUSDT', 'mexc:spot:HIVEUSDC', 'mexc:perp:HIVE_USDT', 'bybit:perp:HIVEUSDT'] },
});

const assets = new Map();
for (const [ticker, id] of Object.entries(native)) {
  assets.set(id, { ticker, id, ...localLogos[id] });
}
for (const [ticker, entry] of Object.entries(external)) {
  assets.set(entry.id, { ticker, ...entry, ...localLogos[entry.id] });
}

export function resolveLogo({ canonicalId, market, nativeLogo, network, contract } = {}) {
  // This registry currently contains only canonical native assets. A contract
  // must have an exact network/address registration before it can resolve.
  if (network || contract) return null;
  const id = canonicalId ?? (nativeLogo && Object.hasOwn(native, market?.base) ? native[market.base] : external[market?.base]?.id);
  const entry = assets.get(id);
  if (!entry) return null;
  if (market) {
    const key = [market.venue, market.type, market.id].join(':');
    if (market.base !== entry.ticker || (Object.hasOwn(native, entry.ticker) ? nativeLogo !== entry.id :
      !entry.markets.includes(key))) return null;
    const expectedIds = entry.marketAssetIds?.[key];
    if (expectedIds && (!Array.isArray(market.assetIds) || expectedIds.length !== market.assetIds.length ||
        !expectedIds.every((expected, index) => expected === market.assetIds[index]))) return null;
  }
  return entry;
}

export function canonicalLogoIdForPicker(ticker) {
  return Object.hasOwn(native, ticker) ? native[ticker] :
    Object.hasOwn(external, ticker) ? external[ticker].id : null;
}

// Graphic fallback is intentionally independent of asset identity and CVD
// joins. Only a unique, locally licensed symbol gets a decorative image.
const graphicSymbols = new Map();
for (const [id, entry] of Object.entries(localLogos)) {
  const symbol = entry.symbol;
  if (!symbol || !entry.license || !entry.file || !entry.emblem) continue;
  if (graphicSymbols.has(symbol)) graphicSymbols.set(symbol, null);
  else graphicSymbols.set(symbol, { id, ...entry });
}
export function resolveGraphicLogo(ticker) {
  return graphicSymbols.get(ticker) ?? null;
}
