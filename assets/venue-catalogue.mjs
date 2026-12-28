import { ownerMarketName, ownerMarketValuationId, valuationId } from './asset-valuation-ids.mjs?v=49a6d27efcaf';
import { resolveLogo, resolveGraphicLogo } from './logo-resolver.mjs';
import { request } from './venue-discovery.mjs';
import { isBinanceOwnerPerp, isBinanceOwnerSpot, isBinanceFuturesCandidate, isAsterOwnerMarket, isAsterFuturesCandidate } from './binance-cvd.mjs?v=9833388fe8ee';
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

// Independent official native identity evidence, not a ticker or valuation
// match. See CVD-OWNER-MATRIX.md for the matching token IDs and source URLs.
// Keep wrapped/reidentified assets and different market types out of these joins.
const reviewedOwnerSpotSymbols = Object.freeze({
  solana: 'SOL', 'aster-2': 'ASTER', binancecoin: 'BNB',
  'usd1-wlfi': 'USD1', 'giggle-fund': 'GIGGLE', allora: 'ALLO',
  'lorenzo-protocol': 'BANK', hemi: 'HEMI', brevis: 'BREV', 'openledger-2': 'OPEN',
  apro: 'AT', 'banana-for-scale-2': 'BANANAS31', biconomy: 'BICO', 'bio-protocol': 'BIO',
  bubblemaps: 'BMT', dexe: 'DEXE', four: 'FORM', 'kernel-2': 'KERNEL', 'momentum-3': 'MMT', tutorial: 'TUT', 'united-stables': 'U',
});
function reviewedOwnerSpotCvd(coinId, market) {
  if (market.active !== true || market.type !== 'spot') return false;
  if (coinId === 'hyperliquid' && market.base === 'HYPE') {
    if (market.venue === 'binance') return market.id === 'HYPEUSDT' && market.quote === 'USDT';
    return market.venue === 'hyperliquid' && market.id === '@107' && market.quote === 'USDC' &&
      Array.isArray(market.assetIds) && market.assetIds.length === 2 &&
      market.assetIds[0] === '0x0d01dc56dcaaca66ad901c959b4011ec' &&
      market.assetIds[1] === '0x6d1e7cde53ba9467b783cb7c530ce054';
  }
  const symbol = Object.hasOwn(reviewedOwnerSpotSymbols, coinId) && reviewedOwnerSpotSymbols[coinId];
  return !!symbol && ['binance', 'aster'].includes(market.venue) &&
    market.base === symbol && market.id === symbol + 'USDT' && market.quote === 'USDT';
}

function reviewedOwnerCvdMarkets(coinId, primary, group) {
  if (!primary.markets.some(market => reviewedOwnerSpotCvd(coinId, market))) return null;
  const approved = group.flatMap(asset => asset.markets).filter(market => reviewedOwnerSpotCvd(coinId, market));
  if (new Set(approved.map(market => market.venue)).size < 2) return null;
  return [...new Map([...primary.markets, ...approved].map(market => [identity(market), market])).values()];
}

// A valuation match alone is not permission to merge order flow. Preserve
// the representative for chart/price and attach only independently reviewed
// markets for CVD; suppress unidentified repeated tickers.
function ownerDisplayCards(candidates, identities) {
  const known = new Map(), unknown = new Map();
  const confirmedTickers = new Set();
  const ticker = asset => asset.ticker.toUpperCase();
  const prefer = (a, b) => Number(b.verified) - Number(a.verified) ||
    Number(b.markets.some(m => m.type === 'spot' && m.active && m.quote === 'USDT')) -
    Number(a.markets.some(m => m.type === 'spot' && m.active && m.quote === 'USDT')) ||
    a.key.localeCompare(b.key);
  for (const asset of candidates) {
    const ids = new Set(asset.markets.map(m => ownerMarketValuationId(m, identities)).filter(Boolean));
    const id = asset.canonicalId ? valuationId(asset.canonicalId) : ids.size === 1 ? [...ids][0] : null;
    if (id) {
      confirmedTickers.add(ticker(asset));
      if (!known.has(id)) known.set(id, []);
      known.get(id).push(asset);
    } else {
      const symbol = ticker(asset);
      if (!unknown.has(symbol)) unknown.set(symbol, []);
      unknown.get(symbol).push(asset);
    }
  }
  const cards = [...known].map(([coinId, group]) => {
    const [primary] = group.sort(prefer);
    // An independently reviewed market must not be discarded because its
    // exchange lacks a valuation mapping. Only explicitly reviewed exact
    // native markets qualify; other known IDs and unknown tickers stay apart.
    const symbol = Object.hasOwn(reviewedOwnerSpotSymbols, coinId) && reviewedOwnerSpotSymbols[coinId];
    const reviewedGroup = symbol ? [...group, ...(unknown.get(symbol) ?? [])] : group;
    const cvdMarkets = reviewedOwnerCvdMarkets(coinId, primary, reviewedGroup);
    return { ...primary, ...(cvdMarkets && { cvdMarkets }), displayKeys: group.map(asset => asset.key),
      displaySearch: group.flatMap(asset => [asset.ticker, asset.name, ...asset.markets.map(m => m.id)]) };
  });
  for (const [symbol, group] of unknown) {
    if (!confirmedTickers.has(symbol)) cards.push(group.sort(prefer)[0]);
  }
  return cards;
}

// Hyperliquid's official contract specifications identify these two native
// USDC-priced oracles. Token IDs disambiguate their matching spot cards.
const nativeUsdcPerps = {
  HYPE: ['@107', '0x0d01dc56dcaaca66ad901c959b4011ec'],
  PURR: ['PURR/USDC', '0xc1fb593aeffbeb02f85e0308e9956a90'],
};
function reviewedHyperliquidPerp(cvdMarkets, nativePerps) {
  const spot = cvdMarkets.find(m => {
    const binding = Object.hasOwn(nativeUsdcPerps, m.base) && nativeUsdcPerps[m.base];
    return binding && m.venue === 'hyperliquid' && m.active === true && m.type === 'spot' &&
      m.quote === 'USDC' && m.id === binding[0] && Array.isArray(m.assetIds) && m.assetIds.length === 2 &&
      m.assetIds[0] === binding[1] && m.assetIds[1] === '0x6d1e7cde53ba9467b783cb7c530ce054';
  });
  return spot && nativePerps.get(spot.base);
}

// Display-only classification: CoinGecko stablecoins category, all 313 IDs
// checked 2026-12-29 (250 + 63 + empty final page). Exact canonical exceptions.
// Supplemental identities: USDT0, bridged USDC and United Stables; native
// Hyperliquid BRLA, USDH and USDHL have documented issuer pegs and exact token IDs.
// Source: https://www.coingecko.com/en/categories/stablecoins
const hiddenStablecoinIds = new Set(["a7a5","aegis-yusd","aexys-dollar","agant-gbp","ageur","agora-dollar","aiusd","alchemix-alusdb","alchemix-usd","allunity-chf","allunity-eur","alto-dusd","anzen-usdz","anzens-usda","apxusd","argentine-peso","argon-2","arse-digital","astherus-usdf","atlantis-usd","ausd-seed-karura","aussie-dollar-token","autonomous-secure-dollar","avant-usd","axcnh","axis-usd","bai-stablecoin","basis-cash","bdollar","bfusd","bilira","binance-bridged-usdc-bnb-smart-chain","binance-peg-busd","binance-usd","bitcoin-usd-btcfi","blockchain-usd","blox-myrc","bob","bookusd","brazilian-real","bread-3","brix-emusd","brl1","brla-digital-brla","brz","bucket-protocol-buck-stablecoin","byusd","c1usd","cad-coin","cad-digital","cap-usd","cash-4","celo-british-pound","celo-canadian-dollar","celo-dollar","celo-euro","celo-kenyan-shilling","celo-real-creal","celo-south-african-rand","cghs","chain-key-usdt","chilean-peso","citrea-usd","classic-usd","colombian-peso","compliant-naira","convertible-jpy-token","crown-brlv","crvusd","curve-fi-frax-usdc","cygnus-finance-global-usd","dai","decentralized-usd","defi-money","dephaser-jpy","deutsche-mark","diversified-usd","djed","dola-usd","dollar-on-chain","dtrinity-usd","electronic-usd","enosys-loans-cdp","esui-dollar","ethena-usde","etherfuse-gilts","eurite","euro-coin","eusd-2","eusd-27a558b0-8b5b-4225-a614-63539da936f4","eusd-new","f-x-protocol-fxusd","falcon-finance","fathom-dollar","fei-usd","felix-feusd","fidelity-digital-dollar","first-digital-usd","flying-tulip-usd","forest-road-usdfr","forte-aud","frankencoin","frax","frax-usd","freedom-dollar","frontier-stable-token","fusd-by-the-fedz","gemini-dollar","gho","glo-dollar","global-dollar","good-game-us-dollar","grai","gusd","gyen","hedera-swiss-franc","helio-protocol-hay","hermetica-usdh","hex-dollar-coin","hex-trust-usdx","high-yield-usd-base","hive_dollar","honey-3","hydrated-dollar","hydt-protocol-hydt","hylo-usd","hyperstable","idrx","inter-stable-token","inverse-usd","iusd","jarvis-synthetic-euro","jpy-coin","jpyc","jpycoin","jpysc","jupusd","jusd","just-stablecoin","klaytn-dai","kolibri-usd","krw1","krwt","kyrgyz-som-stablecoin","last-usd","level-usd","leverup-usd","liquid-loans-usdl","liquity-bold-2","liquity-usd","lydia-coin","macropod","magic-internet-money","magic-internet-money-arbitrum","magic-internet-money-avalanche","magic-internet-money-fantom","main-street-usd","mantra-usd","megausd","meta-usd","metal-dollar","metamask-usd","metronome-synth-usd","mexican-peso","mezo-usd","mimatic","monerium-eur-money","monerium-eur-money-2","monetrix-usd","moola-celo-dollars","mountain-protocol-usdm","move-dollar","musd","mxnb","nectar","nest-alpha-vault-lp","newrails-euro","noon-usn","nora-brazil-real","nova-usd","novatti-australian-digital-dollar","nxusd","ondo-u-s-dollar-token","oned","open-usd","openeden-open-dollar","opus-cash","origin-dollar","overnight-fi-usd-arbitrum-one","overnight-fi-usd-base","own-eusd","par-stablecoin","parallel-usdp","pathusd","paxos-standard","paypal-usd","peruvian-sol","plume-usd","polymarket-usd","powercity-pxdc","precious-metals-usd","prisma-mkusd","puso","quantoz-eurq","quantoz-usdq","rai","re-protocol-reusd","real-mxn","real-usd","realfi-usdrf","reservoir-rusd","reservoir-srusd","resolv-usr","resupply-usd","rif-us-dollar","ring-usd","ripple-usd","rubx","rupiah-token","rzusd","satoshi-stablecoin","saturn-dollar","schuman-europ","shen","sigma-bnb-usd","silvertimes-token","societe-generale-forge-eurcv","sofiusd","solid-2","solomon-usdv","soulpeg-usd","spark-token","sperax-usd","stable-coin-2","stable-mint-usd","stablecoin","stablecorp-qcad","stablr-euro","standx-dusd","startale-usd","stasis-eurs","stbl-usst","stoneyield-usd","straitsx-xusd","superreturn-ssuperusd","tangent-usg","telcoin-mxn","terrausd","tether-eurt","thai-baht-truemoney","theo-usd","threshold-usd","token-teknoloji-a-s-euro","tokenised-gbp","tori-trusd","true-usd","twin-argt","twin-brat","twin-finance-bolivian-boliviano","twin-finance-chilean-peso","twin-finance-colombian-peso","twin-finance-mexican-peso","twin-finance-peruvian-sol","united-stables","unity-2","unity-usd","universal-usd","us-sonic-dollar","usa","usad","usd-2","usd-coinvertible","usd-dwin","usd-infra","usd1-wlfi","usda-3","usdd","usdf-global-fund-dollar","usdfc","usdgo","usdh-2","usdm-2","usdm1","usdpt-western-union","usds","usdsui","usdt0","usdtb","usdtez","usdtplus","usdx-2","usdx-3","usdx-money-usdx","usual-eur","usual-usd","usx","uxd-stablecoin","vai","vcred","vnx-british-pound","vnx-swiss-franc","web-3-dollar","wrapped-emusd","xdai","xsgd","ylds","ynusd-max","yusd-stablecoin","yuzu-usd","zar-supercoin","zar-universal","zarp-stablecoin","zephyr-protocol-stable-dollar"]);
const allowedStablecoinIds = new Set(['tether','usd-coin']);
const nativeStablecoinMarkets = {
  BRLA: ['@298','0x82790bc500d677101986a696d341a156'],
  USDH: ['@230','0x54e00a5988577cb0b0c9ab0cb6ef7f4b'],
  USDHL: ['@180','0xd289c79872a9eace15cc4cadb030661f'],
};
export function hideStablecoinCard(asset, identities) {
  const ids = new Set(asset.markets.map(m => ownerMarketValuationId(m, identities)).filter(Boolean));
  const canonical = asset.canonicalId ? valuationId(asset.canonicalId) : ids.size === 1 ? [...ids][0] : null;
  if (canonical && allowedStablecoinIds.has(canonical)) return false;
  if (canonical && hiddenStablecoinIds.has(canonical)) return true;
  return asset.markets.some(m => {
    const binding = Object.hasOwn(nativeStablecoinMarkets,m.base) && nativeStablecoinMarkets[m.base];
    return binding && m.venue==='hyperliquid' && m.type==='spot' && m.id===binding[0]
      && m.assetIds?.[0]===binding[1];
  });
}

export function searchAssets(catalogue, query, { offset = 0, limit = 50, only, excluded, caps = {}, minCapUsd, valuedAt, demo = false, owner = false, ownerIdentities, hideStablecoins = false } = {}) {
  const { markets } = searchCatalogue(catalogue, '', { limit: Infinity });
  const groups = new Map();
  let hiddenUnverified = 0;
  const futures = owner ? markets.filter(isBinanceOwnerPerp) : [];
  for (const market of markets) {
    if (owner && isBinanceOwnerPerp(market)) continue;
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
    if (!owner && only && !only.has(key)) continue;
    const graphic = owner && !entry?.file ? resolveGraphicLogo(market.base) : null;
    const ownerName = owner ? ownerMarketName(market, canonicalId, ownerIdentities) : null;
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
  const candidates = [...groups.values()].filter(asset => (!owner && valuedAt === undefined ||
    asset.markets.some(market => market.type === 'spot' && market.active === true)));
  const futuresById = new Map(futures.map(market => [market.id, market]));
  const asterPerps = new Map((owner ? markets : []).filter(m => isAsterOwnerMarket(m) && m.type === 'perp')
    .map(m => [m.id, m]));
  const nativePerps = new Map((owner ? markets : []).filter(m => m.venue === 'hyperliquid' && m.type === 'perp' &&
    m.active === true && m.quote === 'USDC' && m.settle === 'USDC' && m.linear === true &&
    m.inverse === false && m.id === m.base && Object.hasOwn(nativeUsdcPerps, m.base)).map(m => [m.id, m]));
  const cards = owner ? ownerDisplayCards(candidates, ownerIdentities).map(asset => {
    const cvdMarkets = asset.cvdMarkets ?? asset.markets;
    const spot = cvdMarkets.find(isBinanceOwnerSpot);
    const perp = spot && futuresById.get(spot.id);
    const asterSpot = spot ?? cvdMarkets.find(m => isAsterOwnerMarket(m) && m.type === 'spot');
    const aster = asterSpot && asterPerps.get(asterSpot.id);
    const native = reviewedHyperliquidPerp(cvdMarkets, nativePerps);
    const reviewed = spot && asset.verified && (asset.canonicalId === 'bitcoin' && spot.base === 'BTC' ||
      asset.canonicalId === 'ethereum' && spot.base === 'ETH');
    const approved = [...(reviewed && perp ? [perp] : []), ...(native ? [native] : [])];
    const linked = approved.length ? [...new Map([...cvdMarkets, ...approved].map(m => [identity(m), m])).values()] : null;
    // Not a CVD source until each adapter has confirmed the exact index link.
    return { ...asset, ...(linked && { cvdMarkets: linked }),
      ...(!reviewed && isBinanceFuturesCandidate(spot, perp) && { binanceFuturesCandidate: { market: perp, spot } }),
      ...(!cvdMarkets.some(m => isAsterOwnerMarket(m) && m.type === 'perp') &&
        isAsterFuturesCandidate(asterSpot, aster) && { asterFuturesCandidate: { market: aster, spot: asterSpot } }),
    };
  }) : candidates;
  const assets = cards.filter(asset => {
    if (hideStablecoins && hideStablecoinCard(asset, ownerIdentities)) return false;
    const haystack = [asset.ticker, asset.name, ...asset.markets.map(m => m.id), ...(asset.displaySearch ?? [])].join(' ').toLowerCase();
    return (!only || (asset.displayKeys ?? [asset.key]).some(key => only.has(key))) &&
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
