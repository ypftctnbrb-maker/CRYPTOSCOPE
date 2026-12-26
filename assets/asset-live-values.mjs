import { finite, rest, validMarketTimestamp } from './public-market.mjs?v=74c8190b923c';
import { isCatalogueValuation, rankAssetSources } from './venue-catalogue.mjs';
import { valuationId } from './asset-valuation-ids.mjs';

const geckoHost = 'https://api.coingecko.com/api/v3/simple/price';
const fxIds = { USDT: 'tether', USDC: 'usd-coin', BTC: 'bitcoin', ETH: 'ethereum' };
const quotePeriod = 12000;
const capPeriod = 60000;
const quoteTtl = 60000;
const capTtl = 300000;
const clockSkew = 30000;
const currency = /^[A-Z0-9]{2,12}$/;
// Bitfinex uses UST in native pair symbols for Tether USDt.
const marketCurrency = market => market.venue === 'bitfinex' && market.quote === 'UST' ? 'USDT' : market.quote;
const geckoId = /^[a-z0-9][a-z0-9-]{0,127}$/;

function sample(value, at, now) {
  value = finite(value);
  at = finite(at);
  return value > 0 && at > 0 && at <= now + clockSkew ? { value, at } : null;
}

export function readAssetValuations(data, id, now = Date.now()) {
  const read = (key, field) => {
    const row = Object.hasOwn(data ?? {}, key) ? data[key] : null;
    return sample(row?.[field], finite(row?.last_updated_at) * 1000, now);
  };
  return {
    cap: id ? read(id, 'usd_market_cap') : null,
    rates: Object.fromEntries(Object.entries(fxIds).flatMap(([unit, key]) => {
      const rate = read(key, 'usd');
      return rate ? [[unit, rate]] : [];
    })),
  };
}

// Catalogue admission uses one dated USD observation for both values.
export async function loadCatalogueValuations(assets, signal, load = catalogueValuationRequest) {
  const entries = assets.map(asset => [asset.canonicalId, valuationId(asset.canonicalId)]);
  const ids = [...new Set(entries.map(([, id]) => id))];
  const query = new URLSearchParams({ ids: ids.join(','), vs_currencies: 'usd',
    include_market_cap: 'true', include_last_updated_at: 'true' });
  const data = await load(geckoHost + '?' + query, signal);
  const now = Date.now();
  return Object.fromEntries(entries.flatMap(([key, id]) => {
    const row = Object.hasOwn(data ?? {}, id) ? data[id] : null;
    const at = (finite(row?.last_updated_at) ?? 0) * 1000;
    const price = sample(row?.usd, at, now);
    const cap = sample(row?.usd_market_cap, at, now);
    return price && cap ? [[key, { usd: cap.value, priceUsd: price.value, at: new Date(at).toISOString() }]] : [];
  }));
}

const catalogueValuationRequest = rest();

export function mergeCatalogueValuations(stored, observed, now = Date.now()) {
  for (const [id, value] of Object.entries(observed)) {
    const previous = stored[id];
    if (!isCatalogueValuation(previous, now) || Date.parse(value.at) >= Date.parse(previous.at)) stored[id] = value;
  }
}

function newest(previous, next) {
  return next && (!previous || next.at >= previous.at) ? next : previous;
}

export function presentedQuote(raw, rates, now = Date.now()) {
  if (!raw) return null;
  const rate = Object.hasOwn(rates, raw.unit) ? rates[raw.unit] : null;
  const usd = raw.unit !== 'USD' && rate && now - rate.at <= capTtl ? raw.value * rate.value : null;
  const approximate = Number.isFinite(usd) && usd > 0;
  return {
    ...raw, value: approximate ? usd : raw.value,
    unit: approximate ? 'USD' : raw.unit,
    approximate,
    fxAt: approximate ? rate.at : null,
    stale: now - raw.at > quoteTtl,
  };
}

export function liveSpotMarkets(asset) {
  const markets = rankAssetSources(asset, 'spot').filter(market => currency.test(market.quote ?? ''));
  // Within one quote currency prefer exchanges with browser REST. Browser-only
  // fallbacks are still tried, and native USD is preferred when available.
  const quality = market => {
    const unit = marketCurrency(market);
    const browserFallback = market.venue === 'bitfinex' || market.venue === 'mexc' ? 1 : 0;
    return (unit === 'USD' ? 0 : Object.hasOwn(fxIds, unit) ? 2 : 4) + browserFallback;
  };
  markets.sort((a, b) => Number(Boolean(a.stale)) - Number(Boolean(b.stale)) || quality(a) - quality(b));
  const seen = new Set();
  return markets.filter(market => {
    if (seen.has(market.venue)) return false;
    seen.add(market.venue);
    return true;
  });
}

export function takeLiveQuote(subscribe, signal) {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
  deadline.throwIfAborted();
  return new Promise((resolve, reject) => {
    let close, finished = false;
    const finish = (settle, value) => {
      if (finished) return;
      finished = true;
      deadline.removeEventListener('abort', aborted);
      close?.();
      settle(value);
    };
    const aborted = () => finish(reject, deadline.reason);
    deadline.addEventListener('abort', aborted, { once: true });
    try {
      close = subscribe(quote => finish(resolve, quote), () => finish(reject, Error('Spot stream unavailable')));
    } catch (error) { finish(reject, error); }
    if (finished) close?.();
  });
}

export function createAssetValues({ loadQuote, render, loadCap = rest(), loadCapFallback }) {
  const cache = new Map();
  const venueRetry = new Map();
  const valuationRetry = new Map();
  let current, rates = {}, nextPriceAt = 0, nextCapAt = 0, valuationHold = 0;

  function stop() {
    current?.controller.abort();
    current = null;
  }

  function select(asset) {
    const state = cache.get(asset.key) ?? {};
    const saved = sample(asset.marketCap?.usd, Date.parse(asset.marketCap?.at), Date.now());
    const hasNewSnapshot = saved && (!state.cap || saved.at > state.cap.at);
    if (hasNewSnapshot) state.cap = { ...saved, source: 'CoinGecko · snapshot' };
    if (current?.key === asset.key) {
      if (hasNewSnapshot) current.paint();
      return;
    }
    stop();
    const controller = new AbortController();
    const { signal } = controller;
    const canonicalId = asset.verified && geckoId.test(asset.canonicalId ?? '') ? asset.canonicalId : null;
    const id = valuationId(canonicalId);
    const markets = liveSpotMarkets(asset);
    if (state.quote && !asset.markets.some(market => market.active === true && market.type === 'spot' &&
        market.venue === state.quote.venue && market.id === state.quote.pair)) {
      delete state.quote;
      delete state.venue;
      delete state.quoteReceivedAt;
    }
    cache.delete(asset.key);
    cache.set(asset.key, state);
    if (cache.size > 64) cache.delete(cache.keys().next().value);
    current = { key: asset.key, controller, paint };
    let quoteTimer, capTimer, statusTimer, checkingQuote = Boolean(markets.length), checkingCap = Boolean(id);

    function paint() {
      if (signal.aborted) return;
      const now = Date.now();
      const cap = state.cap && { ...state.cap, stale: now - state.cap.at > capTtl };
      render({ key: asset.key, quote: presentedQuote(state.quote, rates, now), cap, checkingQuote, checkingCap });
      clearTimeout(statusTimer);
      const staleAt = [
        state.quote?.at + quoteTtl, state.cap?.at + capTtl, rates[state.quote?.unit]?.at + capTtl,
      ].filter(at => at >= now);
      if (staleAt.length) statusTimer = setTimeout(paint, Math.min(...staleAt) - now + 1);
    }

    function scheduleQuote(at) {
      quoteTimer = setTimeout(refreshQuote, Math.max(0, at - Date.now()));
    }

    async function refreshQuote() {
      const now = Date.now();
      if (now < nextPriceAt) return scheduleQuote(nextPriceAt);
      const order = state.venue ? [...markets.filter(market => market.venue === state.venue),
        ...markets.filter(market => market.venue !== state.venue)] : markets;
      let updated = false;
      for (const market of order) {
        if (signal.aborted) return;
        if ((venueRetry.get(market.venue) ?? 0) > Date.now()) continue;
        nextPriceAt = Date.now() + 1200;
        try {
          const quote = await loadQuote(market, signal);
          if (signal.aborted) return;
          const receivedAt = Date.now();
          const value = finite(quote?.price), at = finite(quote?.timestamp);
          if (!(value > 0) || !validMarketTimestamp(at, receivedAt) || receivedAt - at > quoteTtl) continue;
          if (state.quote && at < state.quote.at) continue;
          state.quote = { value, at, unit: marketCurrency(market), source: quote.source, venue: market.venue, pair: market.id };
          state.venue = market.venue;
          state.quoteReceivedAt = receivedAt;
          updated = true;
          break;
        } catch (error) {
          if (signal.aborted) return;
          venueRetry.set(market.venue, Math.max(Date.now() + quotePeriod, error.retryAt ?? 0));
        }
      }
      if (signal.aborted) return;
      checkingQuote = false;
      paint();
      if (!updated) state.venue = undefined;
      scheduleQuote(Date.now() + quotePeriod);
    }

    async function refreshCap() {
      const now = Date.now();
      const readyAt = Math.max(valuationHold, nextCapAt);
      if (now < readyAt) {
        capTimer = setTimeout(refreshCap, Math.min(2147483647, readyAt - now));
        return;
      }
      nextCapAt = now + 3000;
      const ids = [...new Set([id, ...Object.values(fxIds)].filter(Boolean))];
      const query = new URLSearchParams({ ids: ids.join(','), vs_currencies: 'usd',
        include_market_cap: 'true', include_last_updated_at: 'true' });
      const direct = () => loadCap(geckoHost + '?' + query, signal);
      const relay = () => loadCapFallback(canonicalId, signal);
      const sources = [['direct', direct]];
      if (id && loadCapFallback) sources.push(['relay', relay]);
      if (state.capTransport === 'relay') sources.reverse();
      let fresh = false;
      for (const [transport, load] of sources) {
        if (signal.aborted) return;
        if ((valuationRetry.get(transport) ?? 0) > Date.now()) continue;
        try {
          const result = readAssetValuations(await load(), id);
          if (signal.aborted) return;
          if (result.cap) state.cap = newest(state.cap, { ...result.cap, source: 'CoinGecko', transport });
          for (const [quote, value] of Object.entries(result.rates)) rates[quote] = newest(rates[quote], value);
          fresh = id ? result.cap && Date.now() - result.cap.at <= capTtl
            : Object.values(result.rates).some(rate => Date.now() - rate.at <= capTtl);
          if (fresh) {
            state.capTransport = transport;
            state.capReceivedAt = Date.now();
            break;
          }
        } catch (error) {
          if (signal.aborted) return;
          valuationRetry.set(transport, Math.max(Date.now() + 20000, error.retryAt ?? 0));
          if ([403, 429, 451].includes(error.status)) {
            valuationHold = Math.max(Date.now() + 20000, error.retryAt ?? 0);
            break;
          }
        }
      }
      if (signal.aborted) return;
      checkingCap = false;
      paint();
      const retryAt = Math.min(...sources.map(([transport]) => valuationRetry.get(transport) ?? 0));
      const wait = fresh ? capPeriod : Math.max(20000, Math.max(valuationHold, retryAt) - Date.now());
      capTimer = setTimeout(refreshCap, Math.min(2147483647, wait));
    }

    signal.addEventListener('abort', () => {
      clearTimeout(quoteTimer);
      clearTimeout(capTimer);
      clearTimeout(statusTimer);
    }, { once: true });
    paint();
    if (markets.length) scheduleQuote(Math.max(Date.now() + 350, (state.quoteReceivedAt ?? 0) + quotePeriod));
    if (id || markets.some(market => Object.hasOwn(fxIds, marketCurrency(market)))) {
      capTimer = setTimeout(refreshCap, Math.max(450, (state.capReceivedAt ?? 0) + capPeriod - Date.now()));
    }
  }

  return { select, stop };
}
