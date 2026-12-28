import { createCoinProfileController, profileDescriptor, verifiedProfileIdentities } from './coin-profiles.mjs?v=40d200796f40';
import { mountThemeButton } from './workspace-theme.mjs';
import { resolveLogo, resolveGraphicLogo } from './logo-resolver.mjs';
import { createLogoEngine } from './logo-engine.mjs';
import { venueNames, reconcileScopes, searchAssets, rankAssetSources, refreshCatalogue } from './venue-catalogue.mjs?v=62a393db1296';
import { bybitAdapter } from './bybit-market.mjs?v=14aabd8e2b63';
import { okxAdapter, resolveOkxContract } from './okx-market.mjs?v=daa09e99d00d';
import { hyperliquidAdapter, createHyperliquidCvdLedger } from './hyperliquid-market.mjs?v=7194641da7d0';
import { bitfinexAdapter } from './bitfinex-market.mjs?v=0ae61e56885c';
import { mexcAdapter } from './mexc-market.mjs?v=0a553505c987';
import { createTradeWindowHistory, followTradeStream, keepTradeCheckpoint, openTradeCheckpoints } from './instrument-trades.mjs?v=b11531667f9d';
import { candleStyle, themedChartStyle, initialPriceRange, prependPriceBars, chartLocalization, chartPriceFormat, formatUtc } from './instrument-charts.mjs?v=cfe4602228a2';
import { acceptCandleUpdate, candleBucket, candleChangePercent, candleDistance, candleHistoryCapacity, candleLiveTimeoutMs,
  candlePlan, freshCandleEvent, mergeCandleHistory, normalizeHistory, priceHistory, rawCandleLimit, shiftCandle, validCandle } from './candle-history.mjs?v=5ec3483d5122';
import { createAssetValues, loadCatalogueValuations, mergeCatalogueValuations, takeLiveQuote } from './asset-live-values.mjs?v=7f20e61ee78f';
import { rest, sharedSnapshot, validMarketTimestamp } from './public-market.mjs?v=74c8190b923c';
import { mountChartTools, prepareChartTools } from './chart-tools.mjs?v=bed95bf9c1d4';
import { binanceCvdAdapter, binanceCvdMarket, binanceMinuteMs, isBinanceOwnerSpot, binanceOwnerCatalogue, createBinanceOwnerRequest, isBinanceOwnerPerp, binanceOwnerFuturesCatalogue, createBinanceFuturesRequest, binanceFuturesCvdAdapter, minuteCvdFeedKey, asterOwnerCatalogue, createAsterOwnerRequest, isAsterOwnerMarket, asterCvdAdapter, ownerKlineAdapter } from './binance-cvd.mjs?v=9833388fe8ee';
import { createMarketSourceController } from './market-source-controller.mjs?v=edc9d98626ba';
import { contextSpec, derivativeSpec, liquidationObservation, longShortObservation, marketDerivativeObservation,
  marketFlowSpec, marketPriceObservation, recentTradeObservation, sentimentObservation } from './market-flow-normalization.mjs?v=b2fd1a325809';
import { windowCvd, windowCvdMatrix, cvdTimeframes, cvdDayMs, cvdWeekMs } from './numeric-cvd.mjs?v=69f236729466';
import { hyperliquidNativeCvdCatalogue } from './venue-discovery-sources.mjs';
import { createOwnerPriceFeed, binanceSpotQuote, loadBinanceSpotPrices, asterQuote, loadAsterPrices } from './owner-native-prices.mjs?v=afe8f0d6d17c';
import { loadOwnerCapitalizations, ownerValuationIds } from './owner-capitalization.mjs?v=8acb32a59237';
import { readOwnerSnapshot, mergeOwnerSnapshots, ownerCapsForAssets } from './owner-catalogue-cache.mjs';
import { spotChartExclusions } from './spot-chart-exclusions.mjs?v=ecd00ac6e8f7';

const noMarketData = document.body.hasAttribute('data-no-market-data');
const ownerCvd = noMarketData && document.body.hasAttribute('data-owner-cvd');
const ownerBinanceRequest = ownerCvd ? createBinanceOwnerRequest() : null;
const ownerBinanceFuturesRequest = ownerCvd ? createBinanceFuturesRequest() : null;
const ownerAsterRequest = ownerCvd ? createAsterOwnerRequest() : null;
const demo = noMarketData && document.body.hasAttribute('data-synthetic-demo')
  ? await import('./preview-demo.mjs') : null;
const storagePrefix = demo ? 'cryptoscope-demo-v1:' : ownerCvd ? 'cryptoscope-owner-cvd-v1:' : '';
const element = id => document.getElementById('instrument-' + id);
const sentimentLabels = {
  'Extreme Fear': ['extreme-fear', 'Крайний страх', 'M9 16q3-4 6 0', 25.5],
  Fear: ['fear', 'Страх', 'M9 16q3-4 6 0', 46.5],
  Neutral: ['neutral', 'Нейтрально', 'M9 15h6', 54.5],
  Greed: ['greed', 'Жадность', 'M9 14q3 4 6 0', 75.5],
  'Extreme Greed': ['extreme-greed', 'Крайняя жадность', 'M9 14q3 4 6 0', 100],
};
const marketSources = createMarketSourceController();
const sentimentJson = rest();

// On the 270° scale, place each separator between two integer Alternative.me scores.
const arcLength = 75;
const halfGap = 0.2;
const sentimentSegments = new Map();
const trackDashes = [];
let boundary = 0;
for (const [classification, [, , , upperBound]] of Object.entries(sentimentLabels)) {
  const nextBoundary = upperBound * arcLength / 100;
  const start = boundary === 0 ? 0 : boundary + halfGap;
  const end = nextBoundary === arcLength ? arcLength : nextBoundary - halfGap;
  const length = end - start;
  sentimentSegments.set(classification, { start, length });
  trackDashes.push(length, nextBoundary === arcLength ? 100 - arcLength : 2 * halfGap);
  boundary = nextBoundary;
}
element('fear-greed-track').setAttribute('stroke-dasharray', trackDashes.map(dash => dash.toFixed(3)).join(' '));

function clearSentiment(status) {
  const card = document.getElementById('fear-and-greed');
  delete card.dataset.sentiment;
  element('fear-greed').textContent = element('fear-greed-delta').textContent = '—';
  delete element('fear-greed-delta').dataset.trend;
  element('fear-greed-status').textContent = status;
  element('fear-greed-mouth').setAttribute('d', 'M9 15h6');
  element('fear-greed-time').hidden = true;
  element('fear-greed-needle').setAttribute('hidden', 'hidden');
  element('fear-greed-sector').setAttribute('hidden', 'hidden');
}

async function loadFearGreed() {
  const spec = contextSpec({ venue: 'alternative.me', type: 'index', id: 'BTC' }, 'fear_greed', 'points', Date.now());
  let retryAt;
  try {
    const result = await marketSources.fetch({ spec, load: async signal => sentimentObservation(spec,
      await sentimentJson('https://api.alternative.me/fng/?limit=2', signal)) });
    const statusEl = element('fear-greed-status');
    statusEl.dataset.sourceDiagnostic = JSON.stringify(result);
    retryAt = result.retryAt;
    if (!result.value) {
      clearSentiment(result.status === 'stale' ? 'Индекс устарел' : 'Индекс недоступен');
      return;
    }
    const { score: value, classification, delta } = result.value;
    const time = result.asOf;

    const [sentiment, label, mouth] = sentimentLabels[classification];
    document.getElementById('fear-and-greed').dataset.sentiment = sentiment;
    element('fear-greed').textContent = String(value);
    statusEl.textContent = label;
    element('fear-greed-mouth').setAttribute('d', mouth);
    const timestamp = new Date(time).toISOString();
    const timeEl = element('fear-greed-time');
    timeEl.dateTime = timestamp;
    timeEl.textContent = 'Обновлено ' + formatUtc(time, 'minute');
    timeEl.hidden = false;

    const needle = element('fear-greed-needle');
    needle.setAttribute('transform', 'rotate(' + (225 + value * 2.7) + ' 124 124)');
    needle.removeAttribute('hidden');
    const sector = element('fear-greed-sector');
    const { start, length } = sentimentSegments.get(classification);
    sector.setAttribute('transform', 'rotate(' + (135 + start * 3.6) + ' 124 124)');
    sector.setAttribute('stroke-dasharray', length.toFixed(3) + ' ' + (100 - length).toFixed(3));
    sector.removeAttribute('hidden');

    const deltaEl = element('fear-greed-delta');
    delete deltaEl.dataset.trend;
    deltaEl.textContent = delta === null ? '—' : delta > 0 ? '▲ +' + delta : delta < 0 ? '▼ −' + Math.abs(delta) : '0';
    if (delta !== null) deltaEl.dataset.trend = delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
  } catch {
    clearSentiment('Индекс недоступен');
  } finally {
    setTimeout(loadFearGreed, Math.min(2147483647, Math.max(3_600_000, (retryAt ?? 0) - Date.now())));
  }
}

if (demo) {
  element('category-note').textContent = 'Синтетические цены и капитализация BTC и ETH в USD';
  document.querySelector('#fear-and-greed .sentiment-source').textContent = 'Синтетический профиль';
  clearSentiment('Индекс отсутствует в демо');
} else if (noMarketData && !ownerCvd) element('fear-greed-status').textContent = 'Индекс недоступен';
else void loadFearGreed();
mountThemeButton(element('theme'), storagePrefix);

const stage = element('sphere');
const sphereLogo = element('sphere-logo');
const showLogo = createLogoEngine(sphereLogo, element('logo-status'), undefined, { showTicker: !ownerCvd });
if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    observer.disconnect();
    const load = () => import('./market-sphere.mjs').then(({ mountMarketSphere }) => {
      const sphere = mountMarketSphere(stage, { referenceWaves: true });
      if (sphere.animated) stage.dataset.animated = 'true';
    }).catch(() => { /* CSS sphere and ticker remain visible. */ });
    if (window.requestIdleCallback) window.requestIdleCallback(load, { timeout: 1200 });
    else setTimeout(load, 0);
  });
  observer.observe(stage);
}
const storageKey = 'cryptoscope-venue-catalogue-v1';
const pageSize = 50;
const adapters = demo ? { demo: demo.demoAdapter } : ownerCvd ? { hyperliquid: hyperliquidAdapter } : { bybit: bybitAdapter, okx: okxAdapter, hyperliquid: hyperliquidAdapter,
  bitfinex: bitfinexAdapter, mexc: mexcAdapter };
const historyRelay = document.body.hasAttribute('data-candle-history-relay');
const nativeOwnerChart = market => ownerCvd && (isBinanceOwnerSpot(market) || isAsterOwnerMarket(market));
const canChartMarket = market => nativeOwnerChart(market) || Object.hasOwn(adapters, market.venue);
const marketAdapter = market => nativeOwnerChart(market)
  ? ownerKlineAdapter(market, market.venue === 'binance' ? ownerBinanceRequest : ownerAsterRequest)
  : adapters[market.venue](market, undefined, { candleRelay: historyRelay, batchQuotes: historyRelay });
const valuationRelay = rest();
const initialCandleCache = new Map();
const initialCandleTtl = 20000;
let catalogue = {}, offset = 0, selection, selectedKey, selectedAsset, timeframe = 5;
let category = 'all';
const favoritesKey = storagePrefix + 'cryptoscope-instrument-favorites-v1';
function readFavorites() {
  const saved = JSON.parse(localStorage.getItem(favoritesKey));
  return new Set(Array.isArray(saved) ? saved.filter(value => typeof value === 'string') : []);
}
let favorites = new Set();
try {
  favorites = readFavorites();
} catch { /* Favorites are session-only when storage is unavailable. */ }

const quotes = new Map();
const ownerCardAssets = new Map();
const text = (tag, content) => Object.assign(document.createElement(tag), { textContent: content });
const timestamp = formatUtc;
const statusLabels = { complete: 'полный', partial: 'частичный', unavailable: 'недоступен' };
const marketLabels = { spot: 'Спот', perp: 'Бессрочный фьючерс', futures: 'Фьючерс' };
const marketLabel = type => marketLabels[type] ?? 'Тип рынка не подтверждён';
const scopeLabels = { linear: 'Линейные деривативы', inverse: 'Обратные деривативы',
  swap: marketLabels.perp, 'perp-dex-list': 'Каталоги бессрочных фьючерсов', venue: 'Каталог' };
const marketNumber = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 9 });
const show = (value, unit = '') => value == null ? '—'
  : (typeof value === 'number' ? marketNumber.format(value) : value) + (unit ? ' ' + unit : '');

const coinProfileController = ownerCvd ? createCoinProfileController(element('results')) : null;
const catalogueOptions = () => ({ hideStablecoins: true, excluded: excludedAssets, caps: marketCaps, ...(ownerCvd ? { owner: true } : { valuedAt: Date.now() }), demo: Boolean(demo) });
const excludedAssets = new Set(Object.keys(spotChartExclusions));
let ownerCapChecking = false;
if (ownerCvd) {
  element('category-note').textContent = 'Капитализация ↓ · CoinGecko';
  element('category-note').title = 'Активы без подтверждённой капитализации в конце списка';
  element('coverage').before(element('status'));
}
const qualifiedNote = Array.from(element('category-note').childNodes);
const metricRows = Array.from(element('metrics')?.children ?? [], row => ({
  value: row.querySelector('span'), time: row.querySelector('small'),
}));
let marketCaps = {}, ownerCapsById = {};
const ownerSnapshotKey = 'cryptoscope-owner-catalogue-v1';
function mapOwnerCaps() {
  const { assets } = searchAssets(catalogue, '', { owner: true, excluded: excludedAssets, limit: Infinity });
  marketCaps = ownerCapsForAssets(assets, ownerCapsById);
}
function saveOwnerSnapshot() {
  try { localStorage.setItem(ownerSnapshotKey, JSON.stringify({ schema: 1, at: new Date().toISOString(), catalogue, caps: ownerCapsById })); }
  catch { /* Storage restrictions do not interrupt live catalogue. */ }
}
async function restoreOwnerCatalogue() {
  function restore(snapshot) {
    const merged = mergeOwnerSnapshots({ catalogue, caps: ownerCapsById }, readOwnerSnapshot(snapshot));
    catalogue = merged.catalogue; ownerCapsById = merged.caps; mapOwnerCaps();
    if (Object.values(catalogue).some(scopes => scopes.some(scope => scope.markets.length))) {
      element('status').textContent = 'Сохранённый каталог · проверка актуальности';
      render();
    }
  }
  try { restore(JSON.parse(localStorage.getItem(ownerSnapshotKey))); } catch { /* Packaged fallback follows. */ }
  try {
    const response = await fetch('./assets/owner-market-seed.json', { signal: AbortSignal.timeout(3000), cache: 'no-cache' });
    if (response.ok) restore(await response.json());
  } catch { /* Direct live catalogue still loads. */ }
}

const capFormat = new Intl.NumberFormat('ru-RU', {
  style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2,
});

function matchesCatalogueRanking(quote) {
  return category === 'gainers' && quote?.percent > 0 || category === 'losers' && quote?.percent < 0;
}

function catalogueTabFilter() {
  if (category === 'favorites') return favorites;
  if (category === 'promising') return new Set();
  if (category === 'gainers' || category === 'losers') {
    return new Set([...quotes].filter(([, quote]) => matchesCatalogueRanking(quote)).map(([key]) => key));
  }
}

function render() {
  const ranking = category === 'gainers' || category === 'losers';
  const note = element('category-note');
  if (category === 'all') {
    if (ownerCvd) note.textContent = ownerCapChecking
      ? 'Капитализация · CoinGecko · обновление'
      : 'Капитализация ↓ · CoinGecko' + (Object.values(catalogue).some(scopes => scopes.some(scope => scope.markets.some(m => m.stale))) ? ' · сохранённый каталог' : '');
    else note.replaceChildren(...qualifiedNote);
  }
  else if (category === 'promising') note.textContent = 'Экспериментальная оценка недоступна: нет проверенного покрытия.';
  else if (ranking) note.textContent = demo
    ? 'Изменение за 24 часа отсутствует в демо.'
    : 'Только просмотренные рынки с доступным изменением за 24ч.';
  else note.textContent = '';
  const query = element('search').value;
  const options = { limit: pageSize, only: catalogueTabFilter(), ...catalogueOptions() };
  let results = searchAssets(catalogue, query, { ...options, offset });
  if (offset > 0 && offset >= results.total) {
    offset = Math.max(0, Math.ceil(results.total / pageSize) - 1) * pageSize;
    results = searchAssets(catalogue, query, { ...options, offset });
  }
  const { total, assets, hiddenUnverified } = results;
  let countDetail = '';
  if (total) countDetail = (offset + 1) + '–' + Math.min(total, offset + pageSize);
  else if (category === 'favorites' && !favorites.size) countDetail = 'В избранном пока нет монет.';
  else if (query.trim() && (category === 'all' || category === 'favorites')) countDetail = 'По запросу ничего не найдено.';
  const count = element('count');
  count.title = 'Без подтверждённого ID: ' + hiddenUnverified + ' инструментов';
  count.textContent = 'Активов: ' + total + (countDetail ? ' · ' + countDetail : '');
  element('prev').disabled = offset === 0;
  element('next').disabled = offset + pageSize >= total;
  const list = element('results');
  const active = document.activeElement;
  const focusedKey = list.contains(active) ? active.dataset.marketKey : undefined;
  const focusedIndex = focusedKey === undefined ? -1 : Array.from(list.children).indexOf(active.parentElement);
  let focusedCard;
  const profileIdentities = ownerCvd ? verifiedProfileIdentities(assets, ownerValuationIds(assets)) : new Map();
  ownerCardAssets.clear();
  list.replaceChildren(...assets.map(asset => {
    if (ownerCvd) ownerCardAssets.set(asset.key, asset);
    const button = text('button', '');
    button.type = 'button';
    button.dataset.marketKey = asset.key;
    if (asset.key === focusedKey) focusedCard = button;
    button.setAttribute('aria-pressed', String(asset.key === selectedKey));
    const logoFallback = text('span', ownerCvd ? asset.ticker.slice(0, 3) : '◈');
    logoFallback.className = 'asset-logo asset-monogram';
    logoFallback.setAttribute('aria-hidden', 'true');
    const loadCardLogo = () => {
      const logo = document.createElement('img');
      logo.className = 'asset-logo';
      logo.alt = '';
      if (asset.graphicLogo) logo.title = 'Графическая иконка по тикеру · идентичность рынка не подтверждена';
      logo.addEventListener('error', () => logo.replaceWith(logoFallback), { once: true });
      logo.src = './assets/market-logos/' + asset.logo;
      return logo;
    };
    const description = text('span', asset.name);
    if (ownerCvd) {
      description.className = 'asset-name';
      description.textContent = asset.name.toUpperCase() === asset.ticker.toUpperCase() ? '' : asset.name.split(' · ')[0];
    } else {
      description.textContent += ' · ' + asset.marketTypes.map(marketLabel).join(' / ');
      if (!asset.verified) description.textContent += ' · ' + asset.markets[0].id;
    }
    const info = text('span', '');
    info.className = 'asset-info';
    const quote = text('small', '');
    quote.className = 'asset-quote';
    quote.dataset.snapshot = asset.marketCap ? liveNumber.format(asset.marketCap.priceUsd) + ' USD · ' + timestamp(Date.parse(asset.marketCap.at)) : '—';
    const capStale = ownerCvd && asset.marketCap && Date.now() - Date.parse(asset.marketCap.at) > 300000;
    const marketCap = text('small', asset.marketCap ? capFormat.format(asset.marketCap.usd) + (capStale ? ' · уст.' : '') : 'Нет данных');
    marketCap.className = 'asset-cap';
    marketCap.title = asset.marketCap ? 'Капитализация USD · ' + (demo?.source ?? 'CoinGecko') +
      ' · ' + timestamp(Date.parse(asset.marketCap.at)) : 'Капитализация USD';
    const ticker = text('strong', asset.ticker);
    ticker.className = 'asset-ticker';
    if (ownerCvd) {
      const title = text('span', '');
      title.className = 'asset-heading';
      title.append(ticker, description);
      info.append(title, quote, marketCap);
    } else info.append(ticker, description, marketCap, quote);
    button.append(asset.logo ? loadCardLogo() : logoFallback, info);
    const profile = coinProfileController ? profileDescriptor(asset,profileIdentities.get(asset.key)) : null;
    button.addEventListener('click', () => {
      if (asset.logo && logoFallback.parentElement === button) logoFallback.replaceWith(loadCardLogo());
      if(coinProfileController) coinProfileController.toggle(row,button,asset.key,profile,[...profileIdentities.values()]);
      selectCatalogueAsset(asset);
    });
    const row = document.createElement('li');
    row.append(button);
    if(coinProfileController) coinProfileController.attach(row,button,asset.key,profile);
    return row;
  }));
  coinProfileController?.reconcile();
  if (focusedIndex >= 0) {
    const neighbor = list.children[Math.min(focusedIndex, list.children.length - 1)]?.firstElementChild;
    (focusedCard ?? neighbor ?? element(category)).focus({ preventScroll: true });
  }
  renderQuotes();
  element('coverage').replaceChildren(...Object.keys(demo || ownerCvd ? catalogue : venueNames).flatMap((venue, index) => (catalogue[venue] ?? []).map(scope =>
    text('li', [demo?.source ?? 'Источник ' + (index + 1),
      scopeLabels[scope.scope] ?? marketLabel(scope.scope.split(':')[0]), statusLabels[scope.status], show(scope.count),
      timestamp(scope.retrievedAt), scope.attemptedAt && 'попытка ' + timestamp(scope.attemptedAt)].filter(Boolean).join(' · ')))));
}

function renderQuotes() {
  for (const button of element('results').querySelectorAll('button[data-market-key]')) {
    const field = button.querySelector('.asset-quote');
    if (ownerCvd) {
      const asset = ownerCardAssets.get(button.dataset.marketKey);
      const market = asset && ownerPriceMarket(asset);
      const feed = ownerPriceFeed(market);
      const sample = feed.quote(market);
      const label = sample ? liveNumber.format(sample.value) + ' ' + sample.unit + (sample.stale ? ' · уст.' : '')
        : feed.checking ? 'Загрузка…' : 'Нет цены';
      if (field.textContent !== label) field.textContent = label;
      field.title = sample ? sample.source + ' · ' + marketLabel(market.type) + ' · получено ' + timestamp(sample.at) : '';
      field.setAttribute('aria-label', label + (field.title ? ' · ' + field.title : ''));
      field.dataset.at = sample ? new Date(sample.at).toISOString() : '';
      field.dataset.source = sample?.source ?? '';
      field.dataset.state = sample?.stale ? 'stale' : sample ? 'fresh' : 'missing';
      continue;
    }
    const quote = quotes.get(button.dataset.marketKey);
    field.textContent = quote
      ? quote.price + ' · 24ч ' + quote.change + ' · ' + marketLabel(quote.type) + ' · ' + timestamp(quote.time)
      : button.querySelector('.asset-quote').dataset.snapshot + ' · 24ч —';
  }
}

function updateCatalogueQuote(key, quote) {
  const ranked = matchesCatalogueRanking(quotes.get(key));
  if (quote) quotes.set(key, quote);
  else quotes.delete(key);
  if (ranked !== matchesCatalogueRanking(quote)) render();
  else renderQuotes();
}

const cvdPeriod = element('cvd-period');
const cvdWindows = Array.from(cvdPeriod.options).filter(option => option.value !== 'auto')
  .sort((a, b) => Number(b.value) - Number(a.value));
const cvdAutomaticOption = cvdPeriod.querySelector('option[value="auto"]');
const automaticCvdWindow = () => cvdWindows.find(option => Number(option.value) <= timeframe * 60);
const effectiveCvdWindow = () => cvdPeriod.value === 'auto' ? automaticCvdWindow() : cvdPeriod.selectedOptions[0];
function updateCvdAutomaticLabel() {
  cvdAutomaticOption.textContent = 'Авто · ' + automaticCvdWindow().textContent;
}
updateCvdAutomaticLabel();
const cvdPrimary = element('cvd-primary');
const cvdAdditional = element('cvd-additional');
const cvdSeries = new Map();
const cvdMatrix = element('cvd-matrix');
const cvdMatrixTables = new Map();
let cvdMatrixSamples = [];
if (ownerCvd) cvdMatrix.hidden = false;
const binanceReviewHost = ['localhost', '127.0.0.1', 'cryptoscope.test'].includes(location.hostname);
const binanceCvdEnabled = ownerCvd || !noMarketData && binanceReviewHost && document.body.hasAttribute('data-binance-cvd-review');
const binanceCvdFeeds = new Map();
const cvdStatus = element('cvd-status');
const cvdHistory = new Map();
const recentTradesCache = new Map();

function recentTrades(market, adapter, signal) {
  const key = JSON.stringify([market.venue, market.type, market.id, market.quote, adapter.source, adapter.volumeUnit]);
  const read = recentTradesCache.get(key) ?? sharedSnapshot(s => adapter.getTrades(s), 1200);
  recentTradesCache.delete(key);
  recentTradesCache.set(key, read);
  if (recentTradesCache.size > 24) recentTradesCache.delete(recentTradesCache.keys().next().value);
  return read(signal);
}

const cvdVenues = demo ? ['demo'] : ownerCvd ? ['hyperliquid', 'binance', 'aster'] : ['binance', 'okx', 'bybit', 'bitfinex', 'hyperliquid', 'mexc'];
// Exchange retention rights are unresolved. The intercept-only QA profile uses
// its own reserved host and cannot turn on storage on the public origin.
const cvdCheckpoints = !noMarketData && location.hostname === 'cryptoscope.test' &&
  document.body.hasAttribute('data-cvd-fixtures') && globalThis.indexedDB
  ? openTradeCheckpoints(globalThis.indexedDB) : null;
let cvdController, cvdSample;
const cvdNoMarkets = 'Нет источников сделок для выбранного рынка';

function renderCvdSeries(panel, sample) {
  const valueField = panel.querySelector('[data-cvd-value]');
  const statusField = panel.querySelector('[data-cvd-status]');
  const buyField = panel.querySelector('[data-cvd-buy]');
  const sellField = panel.querySelector('[data-cvd-sell]');
  const shares = panel.querySelector('[data-cvd-shares]');
  const bar = panel.querySelector('[data-cvd-bar]');
  valueField.textContent = buyField.textContent = sellField.textContent = '—';
  delete valueField.dataset.direction;
  shares.hidden = bar.hidden = true;
  if (!sample) {
    statusField.textContent = effectiveCvdWindow().textContent + ' · ожидание сделок';
    statusField.removeAttribute('title');
    valueField.dataset.coverage = 'loading';
    delete valueField.dataset.windowStart;
    delete valueField.dataset.windowEnd;
    delete valueField.dataset.trades;
    delete valueField.dataset.completeSources;
    delete valueField.dataset.candidateSources;
    return { flow: null, partial: false };
  }
  const { type, quote, sources, markets, start, end, period, minuteAligned } = sample;
  const candidates = markets.length;
  const { value, buy, sell, buyShare, venues, complete, status, trades, sourceCoverage } =
    sample.result ?? windowCvd(sources, type, start, end, { candidates, quote, details: true, flows: true, progressive: true });
  const money = (number, signed = false) => number === null ? '—' : number.toLocaleString('ru-RU', {
    ...(signed && { signDisplay: 'exceptZero' }), maximumSignificantDigits: 7,
    ...(number !== 0 && Math.abs(number) < 0.01 && { notation: 'scientific' }),
  }) + ' ' + quote;
  const amount = money(value, true);
  const confirmed = status === 'complete' || status === 'confirmed';
  if (confirmed) {
    valueField.textContent = amount;
    buyField.textContent = money(buy);
    sellField.textContent = money(sell);
    if (value !== 0) valueField.dataset.direction = value > 0 ? 'buy' : 'sell';
    shares.hidden = false;
    if (buyShare === null) {
      shares.textContent = 'Доли объёма не определены · нет объёма сделок';
    } else {
      const percent = fraction => fraction.toLocaleString('ru-RU', { style: 'percent', maximumFractionDigits: 1 });
      const buyTenthsOfPercent = Math.round(buyShare * 1000);
      shares.textContent = 'Доли объёма · покупки ' + percent(buyTenthsOfPercent / 1000) +
        ' · продажи ' + percent((1000 - buyTenthsOfPercent) / 1000);
      bar.style.setProperty('--cvd-buy-share', (buyShare * 100) + '%');
      bar.hidden = false;
    }
  }
  const durationLabel = ms => {
    const seconds = Math.floor(ms / 1000);
    return seconds >= 60 ? Math.floor(seconds / 60) + ' мин ' + (seconds % 60) + ' с' : seconds + ' с';
  };
  const bestCoverage = Math.max(0, ...sourceCoverage.map(item => item.coveredMs));
  const label = market => (demo?.source ?? venueNames[market.venue] ?? (market.venue === 'aster' ? 'Aster' : 'Binance')) + ' ' + market.id;
  const confirmedLabels = ownerCvd ? [] : markets.filter(market =>
    sourceCoverage.some(item => item.venue === market.venue && item.complete)).map(label);
  const waiting = ownerCvd && sample.pending && !confirmed;
  let coverage = candidates ? 'Нет данных' : cvdNoMarkets;
  if (waiting) coverage = 'Загрузка данных';
  else if (confirmed) {
    const scope = status === 'complete' ? 'Окно подтверждено' : 'Окно подтверждено по части источников';
    coverage = ownerCvd ? (status === 'complete' ? 'Полный период' : 'Подтверждена часть источников') : scope + ' · учтены ' + confirmedLabels.join(', ');
  } else if (status === 'partial') coverage = ownerCvd ? 'Нет CVD за полный период · неполная история' :
    'Накопление данных' + (value === null ? '' : ' · частичная сумма ' + amount);
  else if (!sources.length && candidates) coverage += ' · источники сделок недоступны';
  if (!ownerCvd && status === 'partial' && buy !== null && sell !== null && value !== null)
    coverage += ' · частичные покупки ' + money(buy) + ' · частичные продажи ' + money(sell);
  if (ownerCvd) {
    statusField.textContent = [period, marketLabel(type), quote, coverage,
      confirmed ? timestamp(end) : null].filter(Boolean).join(' · ');
    statusField.title = timestamp(start) + ' — ' + timestamp(end);
  } else {
    statusField.textContent = [period, marketLabel(type), quote, coverage,
    ...(candidates ? [venues + ' из ' + candidates + ' источников · полных: ' + complete, 'сделок: ' + trades] : []),
    ...(status === 'partial' ? ['подтверждено до ' + durationLabel(bestCoverage) + ' из ' + durationLabel(end - start)] : []),
    ...(minuteAligned ? ['закрытые минуты UTC'] : []),
    timestamp(start) + ' — ' + timestamp(end)].filter(Boolean).join(' · ');
  statusField.title = markets.map(market => {
    const result = sourceCoverage.find(item => item.venue === market.venue);
    return label(market) + ' · ' + (result
      ? durationLabel(result.coveredMs) + ' из ' + durationLabel(end - start) + ' · сделок: ' + result.trades : 'нет данных');
  }).join(' · ');
  }
  Object.assign(valueField.dataset, { coverage: waiting ? 'loading' : status, windowStart: start, windowEnd: end, trades,
    completeSources: complete, candidateSources: candidates });
  const flow = confirmed ? { amount, period, type, end, sources: confirmedLabels, complete, candidates } : null;
  return { flow, partial: !waiting && status === 'partial' };
}

const matrixNumber = new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumSignificantDigits: 6 });
function matrixPeriod(minutes) {
  return minutes < 60 ? minutes + 'м' : minutes < 1440 ? minutes / 60 + 'ч' : minutes === 1440 ? '1д' : '1н';
}
function renderCvdMatrix() {
  const selectedMinutes = Number(effectiveCvdWindow().value) / 60;
  const groups = cvdMatrixSamples.length ? cvdMatrixSamples : [{
    quote: '', type: '', markets: [], rows: cvdTimeframes.map(minutes => ({ minutes })),
  }];
  const active = new Set(groups.map(group => group.quote));
  for (const [quote, view] of cvdMatrixTables) if (!active.has(quote)) {
    view.table.remove(); cvdMatrixTables.delete(quote);
  }
  for (const group of groups) {
    const { quote, type, markets, rows } = group;
    if (!cvdMatrixTables.has(quote)) {
      const table = document.createElement('table');
      table.className = 'cvd-matrix-table';
      const caption = table.createCaption();
      const head = table.createTHead().insertRow();
      for (const label of ['Период', 'Покупки', 'Продажи', 'CVD']) {
        const th = text('th', label); th.scope = 'col'; head.append(th);
      }
      const body = table.createTBody();
      const views = rows.map(({ minutes }) => {
        const tr = body.insertRow();
        tr.dataset.minutes = minutes;
        const th = text('th', matrixPeriod(minutes)); th.scope = 'row';
        const coverage = text('small', 'Загрузка'); th.append(coverage); tr.append(th);
        const cells = [tr.insertCell(), tr.insertCell(), tr.insertCell()];
        return { tr, coverage, cells };
      });
      cvdMatrixTables.set(quote, { table, caption, views });
      cvdMatrix.append(table);
    }
    const { caption, views } = cvdMatrixTables.get(quote);
    caption.textContent = rows[0]?.end ? [marketLabel(type), quote, 'на ' + timestamp(rows[0].end)].filter(Boolean).join(' · ') : 'CVD по всем периодам';
    for (const [index, sample] of rows.entries()) {
      const { tr, coverage, cells } = views[index];
      const result = sample.result;
      const complete = result?.status === 'complete' || result?.status === 'confirmed';
      const partial = result?.status === 'partial';
      const waiting = sample.pending && !complete;
      const values = complete ? [result.buy, result.sell, result.value] : [null, null, null];
      tr.dataset.selected = String(sample.minutes === selectedMinutes);
      tr.dataset.coverage = waiting ? 'loading' : result?.status ?? 'loading';
      tr.dataset.windowStart = sample.start ?? '';
      tr.dataset.windowEnd = sample.end ?? '';
      const state = !result || waiting ? 'Загрузка' : partial ? 'Нет полного окна' :
        complete ? (result.status === 'complete' ? 'Полный период' : 'Часть источников') : 'Нет данных';
      coverage.textContent = state;
      coverage.title = complete ? 'Расчёт только по источникам с полным покрытием периода' : 'Нет подтверждённого полного периода';
      cells.forEach((cell, i) => {
        const value = values[i];
        const shown = value === null ? '—' : (i === 2 && value > 0 ? '+' : '') + (value !== 0 && Math.abs(value) < .001 ? value.toExponential(3) : matrixNumber.format(value));
        if (cell.textContent !== shown) cell.textContent = shown;
        cell.title = value === null ? '' : String(value) + ' ' + quote;
        if (i === 2 && value !== null && value !== 0) cell.dataset.direction = value > 0 ? 'buy' : 'sell';
        else delete cell.dataset.direction;
      });
    }
  }
}

function renderCvd() {
  if (ownerCvd) {
    const minutes = Number(effectiveCvdWindow().value) / 60;
    cvdSample = cvdMatrixSamples.map(group => group.rows.find(row => row.minutes === minutes)).filter(Boolean);
    renderCvdMatrix();
  }
  const [first, ...rest] = cvdSample ?? [];
  let { flow, partial } = renderCvdSeries(cvdPrimary, first);
  const quotes = new Set(rest.map(sample => sample.quote));
  for (const [quote, panel] of cvdSeries) {
    if (!quotes.has(quote)) {
      panel.remove();
      cvdSeries.delete(quote);
    }
  }
  for (const sample of rest) {
    if (!cvdSeries.has(sample.quote)) {
      const panel = cvdPrimary.cloneNode(true);
      panel.removeAttribute('id');
      panel.querySelectorAll('[id]').forEach(node => node.removeAttribute('id'));
      cvdSeries.set(sample.quote, panel);
      cvdAdditional.append(panel);
    }
    const other = renderCvdSeries(cvdSeries.get(sample.quote), sample);
    flow ??= other.flow;
    partial ||= other.partial;
  }
  element('trade-flow').textContent = flow?.amount ?? '—';
  element('trade-flow-source').textContent = flow
    ? (ownerCvd ? ['Дельта сделок', flow.period, marketLabel(flow.type), timestamp(flow.end)]
      : ['Дельта сделок', flow.period, marketLabel(flow.type), flow.sources.join(', '),
        flow.complete + '/' + flow.candidates, timestamp(flow.end)]).join(' · ')
    : partial ? 'Окно CVD покрыто частично'
    : first?.markets.length === 0 ? cvdNoMarkets
    : first?.pending === false ? 'Нет данных CVD для выбранного окна' : 'Ожидание подтверждённого окна';
}

function stopCvd() {
  cvdController?.abort();
  delete cvdPrimary.dataset.sourceDiagnostics;
  cvdSample = null;
  cvdMatrixSamples = [];
}

function startCvd(asset, type) {
  stopCvd();
  renderCvd();
  const controller = new AbortController();
  cvdController = controller;
  const { signal } = controller;
  const windowOption = effectiveCvdWindow();
  const duration = Number(windowOption.value) * 1000;
  const period = windowOption.textContent;
  const cvdAsset = ownerCvd && asset.cvdMarkets ? { ...asset, markets: asset.cvdMarkets } : asset;
  const ranked = rankAssetSources(cvdAsset, type).filter(market =>
    /^[A-Z0-9]{2,12}$/.test(market.quote ?? '') && Object.hasOwn(adapters, market.venue) &&
    (demo || type === 'spot' || ownerCvd && market.venue === 'hyperliquid' && market.linear === true || market.venue === 'okx' || market.venue === 'bybit' && market.inverse !== true));
  const primaryQuote = ranked.find(market => market.quote === 'USD')?.quote ?? ranked[0]?.quote;
  const binanceMarket = ownerCvd
    ? type === 'spot' ? cvdAsset.markets.find(isBinanceOwnerSpot) : type === 'perp' ? cvdAsset.markets.find(isBinanceOwnerPerp) ?? asset.binanceFuturesCandidate?.market : null
    : binanceCvdEnabled ? binanceCvdMarket(asset, type) : null;
  const asterMarket = ownerCvd ? rankAssetSources(cvdAsset, type).find(isAsterOwnerMarket) ??
    (type === 'perp' ? asset.asterFuturesCandidate?.market : null) : null;
  const minuteMarkets = [binanceMarket, asterMarket].filter(Boolean);
  const minuteFeeds = [];
  const groups = new Map();
  // Prefer the quote with verified historical minute feeds in the owner
  // terminal; retain other currencies as independent CVD series.
  const defaultQuote = ownerCvd ? minuteMarkets[0]?.quote ?? primaryQuote : primaryQuote ?? minuteMarkets[0]?.quote;
  groups.set(defaultQuote, new Map());
  const venues = new Set();
  for (const market of [...ranked.filter(market => market.quote === defaultQuote), ...ranked]) {
    if (market.quote !== defaultQuote && !minuteMarkets.some(candidate => candidate.quote === market.quote) && venues.has(market.venue)) continue;
    if (!groups.has(market.quote)) groups.set(market.quote, new Map());
    const group = groups.get(market.quote);
    if (!group.has(market.venue)) group.set(market.venue, market);
    venues.add(market.venue);
  }
  if (binanceMarket) {
    if (!groups.has(binanceMarket.quote)) groups.set(binanceMarket.quote, new Map());
    groups.get(binanceMarket.quote).set(binanceMarket.venue, binanceMarket);
    const key = minuteCvdFeedKey(binanceMarket);
    if (!binanceCvdFeeds.has(key)) {
      const loadArchive = binanceMarket.type === 'spot' && document.body.hasAttribute('data-binance-cvd-local-archive') ? async (day, signal) => {
        const url = './binance-cvd-archive/' + binanceMarket.id + '-1m-' + day + '.json';
        const response = await fetch(url, {
          signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]), cache: 'no-store',
        });
        return response.ok ? response.json() : null;
      } : undefined;
      binanceCvdFeeds.set(key, binanceMarket.type === 'perp'
        ? binanceFuturesCvdAdapter(binanceMarket, ownerBinanceFuturesRequest, { referenceSpot: asset.binanceFuturesCandidate?.spot })
        : binanceCvdAdapter(binanceMarket, ownerBinanceRequest ?? undefined, loadArchive));
      if (binanceCvdFeeds.size > 12) binanceCvdFeeds.delete(binanceCvdFeeds.keys().next().value);
    }
    minuteFeeds.push({ market: binanceMarket, adapter: binanceCvdFeeds.get(key) });
  }
  if (asterMarket) {
    if (!groups.has(asterMarket.quote)) groups.set(asterMarket.quote, new Map());
    groups.get(asterMarket.quote).set('aster', asterMarket);
    const key = minuteCvdFeedKey(asterMarket);
    if (!binanceCvdFeeds.has(key)) {
      binanceCvdFeeds.set(key, asterCvdAdapter(asterMarket, ownerAsterRequest, { referenceSpot: asset.asterFuturesCandidate?.spot }));
      if (binanceCvdFeeds.size > 12) binanceCvdFeeds.delete(binanceCvdFeeds.keys().next().value);
    }
    minuteFeeds.push({ market: asterMarket, adapter: binanceCvdFeeds.get(key) });
  }
  const hasMinutes = markets => minuteMarkets.some(market => markets.has(market.venue));
  const allMarkets = [...groups.values()].flatMap(group => [...group.values()]);
  const marketSpec = (market, end, requestedDuration = duration) => {
    const windowEnd = ownerCvd || hasMinutes(groups.get(market.quote)) ? Math.floor(end / binanceMinuteMs) * binanceMinuteMs : end;
    return { source: market.venue, instrument: market.id, market: type, metric: 'cvd', unit: market.quote,
      window: requestedDuration, windowStart: windowEnd - requestedDuration, windowEnd,
      maxAge: ownerCvd || hasMinutes(groups.get(market.quote)) ? 90_000 : 60_000 };
  };

  function assess(market, snapshot, spec) {
    const { windowStart, windowEnd } = spec;
    const { sourceCoverage, value } = windowCvd([{ market, snapshot }], type, windowStart, windowEnd,
      { quote: market.quote, flows: true, progressive: true });
    const source = sourceCoverage[0];
    const bins = snapshot.minutes ?? [];
    const resolution = Math.max(1, ...bins.map(bin => bin.resolution ?? binanceMinuteMs));
    const intervals = bins.length ? bins.map(bin => [bin.time, bin.time + (bin.resolution ?? binanceMinuteMs)])
      : (snapshot.coverageRanges ?? (snapshot.coverage ? [snapshot.coverage] : [])).map(({ start, end }) => [start, end]);
    if (snapshot.error && !source?.complete &&
        (snapshot.revisionStatus !== 'stale' || [403, 429, 451].includes(snapshot.error.status))) throw snapshot.error;
    if (!source && !snapshot.trades?.length && !bins.length) throw { code: 'empty_observation' };
    const recent = snapshot.trades?.reduce((latest, trade) => Math.max(latest, trade.time), 0) ?? 0;
    const asOf = source?.complete ? windowEnd : Math.min(windowEnd, Math.max(recent, ...intervals.map(range => range[1]))) || windowEnd;
    return { asOf, resolution, unit: market.quote, coverageIntervals: source?.coveredMs ? intervals : [], value };
  }

  const minuteSnapshots = new Map();
  const sourceRecords = new Map();
  const pendingSources = new Set();
  const unsupportedMarkets = new Set();
  const marketKey = market => market.venue + ':' + market.id;
  const minuteKey = (market, length = duration) => marketKey(market) + ':' + length;
  let timer, liveTimer, ready = false, refreshing = false, repairRequested = false, lastRefreshAt = 0;
  const feeds = [];
  signal.addEventListener('abort', () => {
    clearTimeout(timer);
    clearTimeout(liveTimer);
    for (const { checkpoint } of feeds) void checkpoint.flush();
  }, { once: true });

  function publish(end) {
    if (signal.aborted) return;
    const samples = [...groups].map(([quote, markets]) => {
      const minuteAligned = ownerCvd || hasMinutes(markets);
      const windowEnd = minuteAligned ? Math.floor(end / binanceMinuteMs) * binanceMinuteMs : end;
      const start = windowEnd - (ownerCvd ? cvdWeekMs : duration);
      const tradeSources = feeds.flatMap(({ market, history, observed, ledger }) => {
        if (!markets.has(market.venue) || market.quote !== quote) return [];
        const snapshot = history.read(start, windowEnd);
        if (ledger) {
          // Verified minutes and the unverified raw sample are alternative
          // observations of one venue, never added to one another.
          snapshot.coverage = undefined;
          snapshot.coverageRanges = [];
        }
        const record = sourceRecords.get(marketKey(market));
        if (record && !['healthy', 'partial'].includes(record.status)) {
          snapshot.coverage = undefined;
          snapshot.coverageRanges = [];
          if (record.status === 'stale' || ownerCvd) return [];
        }
        if (ownerCvd && (!record || record.windowEnd !== windowEnd)) return [];
        const certified = ledger?.read(start, windowEnd);
        const sources = certified?.minutes.length ? [{ market, snapshot: certified }] : [];
        if (observed || snapshot.trades.length || snapshot.coverageRanges.length || snapshot.tradeConflictTimes.length)
          sources.push({ market, snapshot });
        return sources;
      });
      function sourcesFor(length) {
        const sources = [...tradeSources];
        for (const { market } of minuteFeeds) {
          if (market.quote !== quote || !markets.has(market.venue)) continue;
          const key = minuteKey(market, length);
          const snapshot = minuteSnapshots.get(key);
          const record = sourceRecords.get(key);
          if (snapshot && record && ['healthy', 'partial'].includes(record.status) &&
              (!ownerCvd || record.windowEnd === windowEnd)) sources.push({ market, snapshot });
        }
        return sources;
      }
      const base = { type, quote, markets: [...markets.values()], minuteAligned, pending: refreshing };
      if (ownerCvd) {
        const sources = sourcesFor(cvdDayMs), weeklySources = sourcesFor(cvdWeekMs);
        const rows = windowCvdMatrix(sources, weeklySources, type, windowEnd, { quote, candidates: markets.size })
          .map(row => {
            const length = row.minutes === 10080 ? cvdWeekMs : cvdDayMs;
            return { ...base, ...row, sources: length === cvdWeekMs ? weeklySources : sources,
              pending: [...markets.values()].some(market => pendingSources.has(marketKey(market)) ||
                pendingSources.has(minuteKey(market, length))) };
          });
        return { ...base, rows };
      }
      return { ...base, start, end: windowEnd, period, sources: sourcesFor(duration) };
    });
    if (ownerCvd) cvdMatrixSamples = samples;
    else cvdSample = samples;

    renderCvd();
    if (ownerCvd) {
      cvdPrimary.dataset.sourceDiagnostics = JSON.stringify(cvdVenues.map(source => ({
        source, observations: cvdMatrixSamples.flatMap(group => group.rows.flatMap(row =>
          group.markets.filter(market => market.venue === source).map(market => {
            const coverage = row.result.sourceCoverage.find(item => item.venue === source);
            return { source, market: type, instrument: market.id, unit: row.quote, metric: 'cvd',
              windowStart: row.start, windowEnd: row.end, coveredMs: coverage?.coveredMs ?? 0,
              trades: coverage?.trades ?? 0, status: coverage?.complete ? 'healthy' : coverage ? 'partial' : 'unavailable' };
          }))),
      })));
      return;
    }
    cvdPrimary.dataset.sourceDiagnostics = JSON.stringify(cvdVenues.map(source => {
      const markets = allMarkets.filter(market => market.venue === source);
      const observations = markets.map(market => {
        const observed = feeds.find(feed => feed.market === market)?.streamStatus;
        const record = { ...marketSources.state(marketSpec(market, end)), ...(observed && { streamStatus: observed }) };
        if (minuteSnapshots.get(minuteKey(market))?.revisionStatus === 'stale')
          return { ...record, revisionStatus: 'stale' };
        return unsupportedMarkets.has(marketKey(market))
          ? { ...record, status: 'unsupported', error: { code: 'unverified_volume_unit' } } : record;
      });
      if (observations.length) return { source, observations };
      return { source, observations: [{ source, market: type, instrument: asset.key, metric: 'cvd', unit: null,
        windowStart: end - duration, windowEnd: end, asOf: null, receivedAt: null, resolution: null,
        coverageIntervals: [], value: null, lastSuccessfulAt: null, retryAt: null,
        status: 'unsupported', error: { code: source === 'binance' && !binanceCvdEnabled ? 'data_rights_gate' : 'no_market' } }] };
    }));
  }

  function scheduleRepair() {
    if (signal.aborted) return;
    if (!ready || refreshing) { repairRequested = true; return; }
    clearTimeout(timer);
    timer = setTimeout(refreshCvd, Math.max(0, lastRefreshAt + 10000 - Date.now()));
  }

  async function refreshCvd() {
    if (signal.aborted || refreshing) return;
    refreshing = true;
    const end = Date.now();
    lastRefreshAt = end;
    pendingSources.clear();
    for (const { market } of feeds) pendingSources.add(marketKey(market));
    for (const { market } of minuteFeeds) for (const length of ownerCvd ? [cvdDayMs, cvdWeekMs] : [duration])
      pendingSources.add(minuteKey(market, length));
    const updates = feeds.map(async feed => {
      const { history, adapter, checkpoint, market } = feed;
      const spec = marketSpec(market, end, ownerCvd ? cvdWeekMs : duration);
      async function receive(request, requestSignal) {
        const snapshot = await request(requestSignal);
        requestSignal.throwIfAborted();
        feed.ledger?.observe(snapshot);
        history.append(snapshot, Date.now());
        checkpoint.save();
        feed.observed = true;
        let proof;
        if (feed.ledger && adapter.getTradeProof) {
          try {
            proof = await adapter.getTradeProof(spec.windowEnd, requestSignal);
          } catch (error) {
            if (requestSignal.aborted) throw error;
            // A transport failure cannot create a new covered minute.
          }
        }
        let sample = history.read(spec.windowStart, spec.windowEnd);
        if (feed.ledger) {
          if (proof) feed.ledger.reconcile(sample, proof);
          sample.coverage = undefined;
          sample.coverageRanges = [];
          const certified = feed.ledger.read(spec.windowStart, spec.windowEnd);
          const verifiedEnd = certified.minutes.at(-1)?.time + binanceMinuteMs;
          const observedEnd = sample.trades.reduce((latest, trade) => Math.max(latest, trade.time), 0);
          // Keep the source controller's clock accurate for both quiet,
          // certified zero minutes and newer incomplete actual executions.
          if (certified.minutes.length && verifiedEnd >= observedEnd) sample = certified;
        }
        if (snapshot.error) sample.error = snapshot.error;
        return assess(market, sample, spec);
      }
      const recent = requestSignal => receive(s => recentTrades(market, adapter, s), requestSignal);
      const bounded = adapter.getTradeHistory && (requestSignal => receive(s => adapter.getTradeHistory(
        history.backfillStart(spec.windowStart, spec.windowEnd), spec.windowEnd, s), requestSignal));
      try {
        const record = await marketSources.fetch({ spec, signal, load: bounded || recent, fallback: bounded ? recent : undefined });
        sourceRecords.set(marketKey(market), record);
      } finally {
        pendingSources.delete(marketKey(market));
        publish(end);
      }
    });
    for (const { market, adapter } of minuteFeeds) {
      // One day of minutes and one week of non-overlapping hour/minute
      // buckets; acquire sequentially per native market and reuse its cache.
      updates.push((async () => {
        for (const length of ownerCvd ? [cvdDayMs, cvdWeekMs] : [duration]) {
          const key = minuteKey(market, length);
          const spec = marketSpec(market, end, length);
          try {
            const record = await marketSources.fetch({ spec, signal, load: async requestSignal => {
              const snapshot = await adapter.getMinutes(spec.windowStart, spec.windowEnd, requestSignal);
              requestSignal.throwIfAborted();
              minuteSnapshots.set(key, snapshot);
              return assess(market, snapshot, spec);
            } });
            sourceRecords.set(key, record);
          } finally {
            // Publish confirmed short windows immediately, using the same cutoff
            // while the other source or weekly history is still being acquired.
            pendingSources.delete(key);
            publish(end);
          }
        }
      })());
    }
    if (!ownerCvd) publish(end);
    await Promise.allSettled(updates);
    pendingSources.clear();
    refreshing = false;
    if (signal.aborted) return;
    publish(end);
    if (repairRequested) {
      repairRequested = false;
      scheduleRepair();
    } else if (feeds.length || minuteFeeds.length) timer = setTimeout(refreshCvd, 30000);
  }

  async function connectMarket(market) {
    const instrument = market.venue === 'okx' && type === 'perp'
      ? await resolveOkxContract(market, signal) : market;
    if (signal.aborted) return;
    const adapter = adapters[market.venue](instrument);
    const { source, volumeUnit: unit } = adapter;
    if (unit !== market.base && unit !== market.quote) {
      unsupportedMarkets.add(marketKey(market));
      return;
    }
    const key = JSON.stringify([asset.key, market.venue, market.type, market.id, market.quote, source, unit,
      instrument.contractSize, instrument.contractSizeUnit,
      ...(market.venue === 'hyperliquid' ? ['block-time-coin-tid-v2'] : [])]);
    let cached = cvdHistory.get(key);
    if (!cached) {
      const history = createTradeWindowHistory(source, unit);
      cached = { history, checkpoint: keepTradeCheckpoint(cvdCheckpoints, key, history),
        ...(ownerCvd && market.venue === 'hyperliquid' && { ledger: createHyperliquidCvdLedger(market) }) };
    }
    cvdHistory.delete(key);
    cvdHistory.set(key, cached);
    if (cvdHistory.size > 12) cvdHistory.delete(cvdHistory.keys().next().value);
    const { history, checkpoint, ledger } = cached;
    if (cvdCheckpoints) await checkpoint.ready;
    if (signal.aborted) return;
    const feed = { market, history, adapter, checkpoint, ledger, streamStatus: adapter.streamTrades ? 'waiting' : undefined };
    feeds.push(feed);
    const close = followTradeStream(adapter, (trades, fresh) => {
      if (signal.aborted) return;
      if (fresh) feed.streamStatus = 'live';
      ledger?.observe({ source, unit, trades });
      history.append({ source, unit, trades }, Date.now());
      checkpoint.save();
      liveTimer ??= setTimeout(() => {
        liveTimer = undefined;
        if (!refreshing && lastRefreshAt) publish(lastRefreshAt);
      }, 1000);
    }, scheduleRepair, globalThis, () => {
      feed.streamStatus = 'stale';
      if (lastRefreshAt) publish(lastRefreshAt);
    });
    signal.addEventListener('abort', close, { once: true });
    if (ready && !lastRefreshAt) void refreshCvd();
    else if (ready) scheduleRepair();
  }

  const connecting = Promise.allSettled(allMarkets.filter(market => !minuteMarkets.includes(market)).map(connectMarket));
  ready = true;
  repairRequested = false;
  if (feeds.length || minuteFeeds.length) void refreshCvd();
  else void connecting.then(() => { if (!feeds.length) publish(Date.now()); });
}
cvdPeriod.addEventListener('change', () => {
  if (selectedAsset && !document.hidden) {
    if (ownerCvd) renderCvd();
    else startCvd(selectedAsset, selectedMarketType(selectedAsset));
  }
});

const liveNumber = new Intl.NumberFormat('ru-RU', { maximumSignificantDigits: 7 });
const liveCompact = new Intl.NumberFormat('ru-RU', { notation: 'compact', maximumSignificantDigits: 5 });
const liveSmall = new Intl.NumberFormat('ru-RU', { notation: 'scientific', maximumSignificantDigits: 5 });
const liveFields = Object.fromEntries(['price', 'cap'].map(name => {
  const value = element('live-' + name);
  const status = element('live-' + name + '-status');
  return [name, { value, status, text: value.firstChild, statusText: status.firstChild }];
}));

function writeLiveField(name, sample, checking, assetKey) {
  const { value, status, text, statusText } = liveFields[name];
  const number = sample?.value;
  const formatter = number < 0.0001 ? liveSmall : name === 'cap' || number >= 1e7 ? liveCompact : liveNumber;
  const next = sample ? (sample.approximate ? '≈ ' : '') + formatter.format(number) + ' ' + (sample.unit ?? 'USD') : '—';
  const iso = sample ? new Date(sample.at).toISOString() : '';
  const observedAt = sample ? timestamp(sample.at) : '';
  const statusLabel = sample?.stale ? 'Устарело · ' + observedAt
    : sample ? iso.slice(11, 19) + ' UTC' : checking ? 'Загрузка' : 'Нет данных';
  const label = sample?.transport === 'synthetic' ? sample.source + ' · ' + statusLabel
    : ['native-mid', 'native-ticker'].includes(sample?.transport) && !sample.stale ? 'Котировка · ' + statusLabel : statusLabel;
  if (text.nodeValue !== next) text.nodeValue = next;
  if (statusText.nodeValue !== label) statusText.nodeValue = label;
  const metadata = { asset: assetKey, source: sample?.source ?? '', pair: sample?.pair ?? '',
    transport: sample?.transport ?? '',
    at: iso, fxAt: sample?.fxAt ? new Date(sample.fxAt).toISOString() : '', state: sample?.stale ? 'stale' : sample ? 'fresh' : 'missing' };
  for (const [field, data] of Object.entries(metadata)) {
    if (value.dataset[field] !== data) value.dataset[field] = data;
  }
  if (status.title !== observedAt) status.title = observedAt;
  if (value.title !== next) value.title = next;
}

function ownerPriceMarket(asset) {
  return rankAssetSources(asset, selectedMarketType(asset))[0];
}
function paintOwnerPrice(asset) {
  const market = ownerPriceMarket(asset);
  const feed = ownerPriceFeed(market);
  writeLiveField('price', feed.quote(market), feed.checking, asset.key);
}
function refreshOwnerPrices() {
  renderQuotes();
  if (selectedAsset && !document.hidden) paintOwnerPrice(selectedAsset);
}
const ownerPrices = ownerCvd ? createOwnerPriceFeed({ onChange: refreshOwnerPrices }) : null;
const ownerBinancePrices = ownerCvd ? createOwnerPriceFeed({
  onChange: refreshOwnerPrices, readQuote: binanceSpotQuote,
  load: signal => loadBinanceSpotPrices(ownerBinanceRequest, signal),
}) : null;
const ownerAsterPrices = ownerCvd ? Object.fromEntries(['spot', 'perp'].map(type => [type, createOwnerPriceFeed({
  onChange: refreshOwnerPrices, readQuote: (snapshot, market, now) => market?.type === type ? asterQuote(snapshot, market, now) : null,
  load: signal => loadAsterPrices(ownerAsterRequest, type, signal),
})])) : {};
const ownerPriceFeed = market => market?.venue === 'binance' ? ownerBinancePrices :
  market?.venue === 'aster' ? ownerAsterPrices[market.type] : ownerPrices;
function startOwnerPrices() {
  if (catalogue.hyperliquid?.some(scope => scope.markets.length)) ownerPrices.start();
  if (catalogue.binance?.some(scope => scope.markets.length)) ownerBinancePrices.start();
  for (const [type, feed] of Object.entries(ownerAsterPrices))
    if (catalogue.aster?.some(scope => scope.scope === type && scope.markets.length)) feed.start();
}
function stopOwnerPrices() { ownerPrices?.stop(); ownerBinancePrices?.stop(); for (const feed of Object.values(ownerAsterPrices)) feed.stop(); }

function paintOwnerCap(asset) {
  const cap = marketCaps[asset.key];
  const at = Date.parse(cap?.at);
  const sample = cap && Number.isFinite(at) ? { value: cap.usd, at, unit: 'USD',
    source: 'CoinGecko', transport: 'rest', stale: Date.now() - at > 300000 } : null;
  writeLiveField('cap', sample, ownerCapChecking, asset.key);
}
let lastOwnerCapAttempt = 0;
async function refreshOwnerCapitalization() {
  if (ownerCapChecking || document.hidden || !Object.keys(catalogue).length) return;
  lastOwnerCapAttempt = Date.now();
  ownerCapChecking = true;
  render();
  if (selectedAsset) paintOwnerCap(selectedAsset);
  try {
    const { assets } = searchAssets(catalogue, '', { ...catalogueOptions(), hideStablecoins: false, limit: Infinity });
    const observed = await loadOwnerCapitalizations(assets, AbortSignal.timeout(60000));
    const ids = ownerValuationIds(assets);
    const byId = Object.fromEntries(Object.entries(observed).flatMap(([key,value]) => ids.has(key) ? [[ids.get(key),value]] : []));
    mergeCatalogueValuations(ownerCapsById, byId);
    mapOwnerCaps();
    saveOwnerSnapshot();
    if (selectedAsset) {
      selectedAsset = { ...selectedAsset, marketCap: marketCaps[selectedAsset.key] ?? null };
    }
  } finally {
    ownerCapChecking = false;
    render();
    if (selectedAsset) paintOwnerCap(selectedAsset);
  }
}
const liveValues = ownerCvd ? {
  select(asset) {
    paintOwnerPrice(asset);
    paintOwnerCap(asset);
  },
  stop() {},
} : demo ? {
  select(asset) {
    const { key, quote, cap } = demo.demoValues(asset);
    writeLiveField('price', quote, false, key);
    writeLiveField('cap', cap, false, key);
  },
  stop() {},
} : createAssetValues({
  loadCapFallback: historyRelay ? (id, signal) =>
    valuationRelay('./market-data/valuation?' + new URLSearchParams({ asset: id }), signal) : undefined,
  async loadQuote(market, signal) {
    const adapter = marketAdapter(market);
    const spec = marketFlowSpec(market, 'price', Date.now(), market.quote);
    async function read(requestSignal) {
      if (adapter.getQuote24) return adapter.getQuote24(requestSignal);
      if (adapter.getSpotQuote) return adapter.getSpotQuote(requestSignal);
      const history = await recentTrades(market, adapter, requestSignal);
      const recent = recentTradeObservation({ ...spec, unit: adapter.volumeUnit,
        windowStart: spec.windowEnd - 300_000, windowEnd: Date.now() + 1 },
        history, adapter.source);
      return { price: recent.value.lastPrice, timestamp: recent.asOf, source: adapter.source };
    }
    const load = async requestSignal => marketPriceObservation(spec, await read(requestSignal), adapter.source, Date.now());
    const fallback = adapter.getSpotQuote && (async requestSignal => marketPriceObservation(spec,
      await takeLiveQuote((receive, disconnect) => adapter.streamCandles((candle, timestamp) => {
        receive({ price: candle.close, timestamp, source: adapter.source + ' · WS' });
      }, disconnect), requestSignal), adapter.source, Date.now()));
    const result = await marketSources.fetch({ spec, signal, load, fallback });
    if (result.status === 'healthy') return { price: result.value, timestamp: result.asOf, source: result.reportedSource };
    throw Object.assign(Error('Market price ' + result.status), {
      status: result.error?.code, ...(result.retryAt !== null && { retryAt: result.retryAt }),
    });
  },
  render({ key, quote, cap, checkingQuote, checkingCap }) {
    writeLiveField('price', quote, checkingQuote, key);
    writeLiveField('cap', cap, checkingCap, key);
  },
});

function hasActiveMarket(asset, market) {
  return asset.markets.some(candidate => candidate.active === true && candidate.venue === market.venue &&
    candidate.type === market.type && candidate.id === market.id);
}

function updateSelectedLogo(asset) {
  const changedAsset = selectedAsset?.key !== asset.key;
  if (changedAsset || sphereLogo.dataset.logoState === 'unavailable') {
    const exactLogo = resolveLogo({ canonicalId: asset.canonicalId });
    const graphic = ownerCvd && !exactLogo?.emblem ? resolveGraphicLogo(asset.ticker) : null;
    const logo = graphic ?? exactLogo;
    sphereLogo.title = graphic ? 'Графическая иконка по тикеру · идентичность рынка не подтверждена' : '';
    if (changedAsset || logo?.emblem) void showLogo(logo, asset.ticker);
  }
}

function selectCatalogueAsset(asset) {
  const chartHost = element('chart');
  if (asset.key === selectedKey && !document.hidden && !chartHost.hidden &&
      Number(chartHost.dataset.count) > 0 && selection && hasActiveMarket(asset, selection.market)) {
    updateSelectedLogo(asset);
    liveValues.select(asset);
    return;
  }
  choose(asset);
}

function selectedMarketType(asset) {
  return element('type').value || (ownerCvd && !asset.markets.some(market => market.type === 'spot') ? 'perp' : 'spot');
}

function choose(asset, refreshTrades = true) {
  liveValues.select(asset);
  updateSelectedLogo(asset);
  selectedAsset = asset;
  selectedKey = asset.key;
  const type = selectedMarketType(asset);
  const browserFallback = market => Number(market.venue === 'bitfinex') + 2 * Number(market.venue === 'mexc');
  const ranked = rankAssetSources(asset, type).filter(canChartMarket).sort((a, b) => browserFallback(a) - browserFallback(b));
  const [market, ...alternatives] = ranked;
  if (refreshTrades) startCvd(asset, type);
  open(market ?? { ...asset.markets[0], type }, alternatives, false, !market);
}

let valuationOffset = 0;
async function refresh() {
  if (noMarketData) return;
  element('refresh').disabled = true;
  element('status').textContent = 'Обновление официальных REST-каталогов';
  try {
    await refreshCatalogue((venue, scopes, at) => {
      catalogue[venue] = reconcileScopes(catalogue[venue] ?? [], scopes, at);
      offset = 0;
      render();
    });
    const { assets } = searchAssets(catalogue, '', { limit: Infinity, excluded: excludedAssets, caps: marketCaps });
    if (selectedAsset) {
      const previous = selectedAsset;
      selectedAsset = assets.find(asset => asset.key === previous.key) ?? { ...previous, markets: [], marketTypes: [] };
      if (!document.hidden && previous.markets.some(market => market.active === true && !hasActiveMarket(selectedAsset, market))) {
        liveValues.stop();
        if (!selection || !hasActiveMarket(selectedAsset, selection.market)) choose(selectedAsset);
        else {
          liveValues.select(selectedAsset);
          startCvd(selectedAsset, element('type').value || 'spot');
        }
      }
    }
    const candidates = assets
      .filter(asset => asset.verified && rankAssetSources(asset, 'spot').length)
      .sort((a, b) => a.canonicalId.localeCompare(b.canonicalId));
    const batch = candidates.slice(valuationOffset, valuationOffset + 50);
    if (batch.length) {
      try {
        const observed = await loadCatalogueValuations(batch, AbortSignal.timeout(10000));
        mergeCatalogueValuations(marketCaps, observed);
        if (selectedAsset?.canonicalId && Object.hasOwn(observed, selectedAsset.canonicalId)) {
          selectedAsset = { ...selectedAsset, marketCap: marketCaps[selectedAsset.canonicalId] };
          if (!document.hidden) liveValues.select(selectedAsset);
        }
        offset = 0;
        render();
      } catch { /* Keep the dated USD observations after a provider failure. */ }
      valuationOffset = valuationOffset + batch.length >= candidates.length ? 0 : valuationOffset + batch.length;
    } else valuationOffset = 0;
    try { localStorage.setItem(storageKey, JSON.stringify(catalogue)); } catch { /* Storage unavailable or full. */ }
    element('status').textContent = 'Состояние источников указано в покрытии каталогов';
  } finally {
    element('refresh').disabled = false;
  }
}

function stopSelection() {
  selection?.stop();
  selection = null;
}

function resetMarketContext(message) {
  for (const id of ['long-short', 'liquidation']) {
    element(id).textContent = '—';
    delete element(id).dataset.sourceDiagnostic;
    element(id + '-source').textContent = message;
  }
  if (element('liquidation-summary')) element('liquidation-summary').textContent = '—';
}

function watchMarketContext(market, adapter, signal) {
  if (market.type !== 'perp') return;
  const longShort = element('long-short');
  const longShortSource = element('long-short-source');
  const liquidation = element('liquidation');
  const liquidationSource = element('liquidation-source');
  const summary = element('liquidation-summary');
  let ratioTimer, expiry, reconnect, stop, lastTime = -1, connection = 0, retry = 0;
  signal.addEventListener('abort', () => {
    clearTimeout(ratioTimer);
    clearTimeout(expiry);
    clearTimeout(reconnect);
    stop?.();
  }, { once: true });

  if (adapter.getLongShort) {
    const percent = value => value.toLocaleString('ru-RU', { maximumFractionDigits: 4 }) + '%';
    longShortSource.textContent = adapter.source + ' · загрузка';
    async function refresh() {
      const spec = contextSpec(market, 'long_short', '%', Date.now());
      try {
        const record = await marketSources.fetch({ spec, signal, load: async s => longShortObservation(spec,
          await adapter.getLongShort(s), adapter.source) });
        if (signal.aborted) return;
        longShort.dataset.sourceDiagnostic = JSON.stringify(record);
        const { value, asOf, status } = record;
        const state = { stale: 'устарело', unavailable: 'недоступно', rate_limited: 'лимит запросов' }[status];
        longShort.textContent = value ? percent(value.long) + ' / ' + percent(value.short) : '—';
        longShortSource.textContent = [adapter.source, 'доли аккаунтов · 5 мин', state,
          asOf !== null && timestamp(asOf)].filter(Boolean).join(' · ');
        ratioTimer = setTimeout(refresh, Math.min(2147483647, Math.max(300_000, (record.retryAt ?? 0) - Date.now())));
      } catch {
        if (!signal.aborted) {
          longShort.textContent = '—';
          longShortSource.textContent = adapter.source + ' · недоступно';
        }
      }
    }
    void refresh();
  }

  if (!adapter.streamLiquidations || !market.base || !market.quote) return;
  function clearLiquidation(message) {
    liquidation.textContent = summary.textContent = '—';
    delete liquidation.dataset.sourceDiagnostic;
    liquidationSource.textContent = adapter.source + ' · ' + message;
  }
  function connect() {
    if (signal.aborted) return;
    const generation = ++connection;
    clearLiquidation('ожидание события');
    stop = adapter.streamLiquidations(async rows => {
      if (signal.aborted || generation !== connection) return;
      const observedWindow = contextSpec(market, 'liquidation', market.base, Date.now());
      const sample = liquidationObservation(observedWindow, rows, market.quote, lastTime);
      if (!sample) return;
      lastTime = sample.asOf;
      retry = 0;
      try {
        const spec = contextSpec(market, 'liquidation', market.base, sample.asOf);
        const record = await marketSources.fetch({ spec, signal, load: () => Promise.resolve(sample) });
        if (signal.aborted || generation !== connection || lastTime !== sample.asOf || !record.value) return;
        liquidation.dataset.sourceDiagnostic = JSON.stringify(record);
        const { position, quantity, bankruptcyPrice, quote } = record.value;
        const label = (position === 'long' ? 'Лонг' : 'Шорт') + ' · ' + quantity.replace('.', ',') + ' ' + record.unit;
        liquidation.textContent = summary.textContent = label;
        liquidationSource.textContent = [adapter.source, 'последнее событие',
          'цена банкротства ' + bankruptcyPrice.replace('.', ',') + ' ' + quote, timestamp(record.asOf)].join(' · ');
        clearTimeout(expiry);
        expiry = setTimeout(() => clearLiquidation('наблюдение устарело'), Math.max(0, record.asOf + spec.maxAge - Date.now()));
      } catch { /* The active selection owns the observation. */ }
    }, reason => {
      if (signal.aborted || generation !== connection) return;
      connection++;
      stop?.();
      clearTimeout(expiry);
      clearLiquidation('поток недоступен');
      if (reason !== 'subscription_denied' && retry < 3) reconnect = setTimeout(connect, 5000 * 2 ** retry++);
    });
  }
  connect();
}

async function open(market, alternatives = [], fallback = false, unavailable = false) {
  stopSelection();
  updateCatalogueQuote(selectedKey);
  element('source').textContent = fallback ? 'Смена источника' : 'Автоматический выбор источника';
  updateFavorite();
  element('ohlc').textContent = 'O — · H — · L — · C —';
  if (element('volume')) element('volume').textContent = '—';
  if (element('summary')) element('summary').textContent = 'Ожидание цены и объёма выбранного рынка.';
  element('btc').textContent = '—';
  element('btc-source').textContent = 'Котировка появится при выборе рынка BTC';
  for (const button of element('results').querySelectorAll('button[data-market-key]')) {
    button.setAttribute('aria-pressed', String(button.dataset.marketKey === selectedKey));
  }
  element('detail').hidden = false;
  element('detail').dataset.marketSelected = '';
  element('title').textContent = selectedAsset.ticker + ((selectedAsset.verified || ownerCvd) &&
    selectedAsset.name.toUpperCase() !== selectedAsset.ticker.toUpperCase()
    ? ' · ' + selectedAsset.name.split(' · ')[0] : '');
  for (const { value, time } of metricRows) {
    value.textContent = ' · —';
    time.textContent = '';
    time.removeAttribute('title');
    delete value.dataset.sourceDiagnostic;
  }
  const missingMarketContext = demo ? 'Данные отсутствуют в демо.' : 'Источник не подтверждён';
  const marketContext = market.type === 'futures' ? 'Данные недоступны для срочного рынка'
    : market.type === 'perp' ? missingMarketContext : 'Неприменимо к споту';
  resetMarketContext(marketContext);
  const host = element('chart');
  const statusLabel = element('chart-status');
  statusLabel.removeAttribute('title');
  host.hidden = true;
  for (const name of ['source', 'interval', 'nativeInterval', 'count', 'gaps', 'latest', 'coverage', 'disputedRevisions']) {
    delete host.dataset[name];
  }
  const sourceLabel = [demo?.source, marketLabel(market.type)].filter(Boolean).join(' · ');
  if (unavailable || market.type === 'futures' || !canChartMarket(market) || market.active !== true) {
    element('source').textContent = ownerCvd ? 'График недоступен для этого рынка' : 'Источник недоступен';
    if (element('summary')) element('summary').textContent = ownerCvd ? 'Котировка и CVD доступны отдельно; история свечей недоступна.' : 'Цена и объём выбранного типа рынка недоступны.';
    if (market.type === 'futures' && metricRows.length) {
      metricRows[1].value.textContent = ' · — · данные недоступны';
      metricRows[2].value.textContent = ' · — · только для бессрочных фьючерсов';
    }
    statusLabel.textContent = sourceLabel + ' · метрики выбранного типа рынка недоступны · каталог от ' + timestamp(market.observedAt);
    return;
  }
  const controller = new AbortController();
  const active = () => !controller.signal.aborted;
  selection = { market, stop: () => controller.abort() };
  const tryFallback = () => {
    if (!active()) return false;
    const [next, ...remaining] = alternatives.filter(market => hasActiveMarket(selectedAsset, market));
    if (!next) return false;
    open(next, remaining, true);
    return true;
  };
  let instrument = market;
  if (market.venue === 'okx' && market.type === 'perp' && !market.contractSizeUnit) {
    element('chart-status').textContent = sourceLabel + ' · загрузка спецификации контракта';
    try {
      instrument = await resolveOkxContract(market, controller.signal);
    } catch {
      if (active() && !tryFallback()) element('chart-status').textContent = sourceLabel + ' · спецификация контракта недоступна';
      return;
    }
    if (!active()) return;
  }
  const plan = candlePlan(market.venue, market.type, timeframe);
  const { requested, minutes } = plan;
  const nextBar = time => shiftCandle(time, minutes);
  const distance = (start, end) => candleDistance(start, end, requested);
  const adapter = marketAdapter(instrument);
  if (!ownerCvd) watchMarketContext(instrument, adapter, controller.signal);
  const historyKey = JSON.stringify([selectedKey, market.venue, market.type, market.id, minutes]);
  const preferences = prepareChartTools({ host, assetKey: selectedKey, timeframe: requested, storagePrefix });
  const buttonLabel = value => element('timeframes').querySelector('[data-minutes="' + value + '"]')?.textContent;
  const period = buttonLabel(requested) + (requested === minutes ? '' : ' · из свечей ' + buttonLabel(minutes));
  host.dataset.source = adapter.source;
  host.dataset.interval = requested;
  host.dataset.nativeInterval = minutes;
  host.dataset.coverage = 'loading';
  element('source').textContent = sourceLabel + (fallback ? ' · смена источника' : ' · источник выбран автоматически');
  let chart, chartTools, closeSocket, timer, olderTimer, delay = 1000;
  const status = message => { statusLabel.textContent = sourceLabel + ' · ' + period + ' · ' + message; };
  let dayQuote;
  adapter.getQuote24?.(controller.signal).then(quote => {
    if (active()) { dayQuote = quote; paintPrice(false); }
  }).catch(() => { /* 24h remains unavailable. */ });
  const recolorPrice = () => chart?.applyOptions(themedChartStyle());
  window.addEventListener('cryptoscope-theme', recolorPrice);
  selection = { market, stop() {
    window.removeEventListener('cryptoscope-theme', recolorPrice);
    controller.abort();
    clearTimeout(timer);
    clearTimeout(olderTimer);
    closeSocket?.();
    chartTools?.stop();
    chart?.remove();
  } };

  if (!ownerCvd) {
    const { value, time } = metricRows[0];
    const spec = marketFlowSpec(market, 'recent_trades', Date.now(), adapter.volumeUnit);
    const acceptedUnit = [market.base, market.quote].filter(Boolean).includes(adapter.volumeUnit);
    value.textContent = ' · — · ' + sourceLabel;
    void marketSources.fetch({ spec, signal: controller.signal,
      ...(acceptedUnit ? { load: async signal => recentTradeObservation(spec,
        await recentTrades(market, adapter, signal), adapter.source) } : { unsupported: 'unverified_volume_unit' }),
    }).then(result => {
      if (!active()) return;
      value.dataset.sourceDiagnostic = JSON.stringify(result);
      const sample = result.value;
      if (!sample) {
        value.textContent = ' · ' + (result.status === 'stale' ? 'устарело' : 'недоступно') + ' · ' + sourceLabel;
        return;
      }
      value.textContent = ' · ' + sample.count + ' · выборка · ' + sourceLabel;
      const end = timestamp(sample.observedEnd);
      time.textContent = sample.observedStart === sample.observedEnd
        ? end : timestamp(sample.observedStart) + ' — ' + end;
    }).catch(() => { if (active()) value.textContent = ' · недоступно · ' + sourceLabel; });
  }

  if (!ownerCvd) for (const [index, [load, metric]] of [[adapter.getOI, 'oi'], [adapter.getFunding, 'funding']].entries()) {
    const { value, time } = metricRows[index + 1];
    if (market.type !== 'perp') {
      value.textContent = ' · — · неприменимо к споту';
      continue;
    }
    value.textContent = ' · — · ' + sourceLabel;
    let refreshTimer;
    controller.signal.addEventListener('abort', () => clearTimeout(refreshTimer), { once: true });
    async function refreshMetric() {
      try {
        const spec = derivativeSpec(instrument, metric, Date.now());
        const result = await marketSources.fetch({ spec, signal: controller.signal,
          ...(load && spec.unit ? { load: async signal => marketDerivativeObservation(spec,
            await load(signal), adapter.source, Date.now()) } : { unsupported: 'unverified_metric' }),
        });
        if (!active()) return;
        value.dataset.sourceDiagnostic = JSON.stringify(result);
        const detail = result.value === null ? '—' : result.value.toLocaleString('ru-RU', { maximumSignificantDigits: 10 }) + ' ' + result.unit;
        const stateLabel = { stale: 'устарело', unavailable: 'недоступно', rate_limited: 'лимит запросов',
          unsupported: 'нет подтверждённой единицы' }[result.status];
        value.textContent = [' · ' + detail, stateLabel, sourceLabel].filter(Boolean).join(' · ');
        const derivative = result.derivative;
        const interval = derivative?.intervalMs / 60_000;
        const fundingLabel = derivative?.fundingKind === 'settled' ? 'расчётная'
          : derivative?.fundingKind === 'indicative' ? 'текущая оценка' : '';
        const period = metric === 'funding' && derivative ? interval > 0
          ? (interval % 60 === 0 ? interval / 60 + ' ч' : interval + ' мин') : 'период неизвестен' : '';
        time.textContent = result.asOf === null ? '' : [fundingLabel, period,
          (derivative?.timestampKind === 'received' ? 'получено ' : '') + timestamp(result.asOf)].filter(Boolean).join(' · ');
        if (result.status !== 'unsupported') refreshTimer = setTimeout(refreshMetric,
          Math.min(2147483647, Math.max(60_000, (result.retryAt ?? 0) - Date.now())));
      } catch {
        if (active()) value.textContent = ' · недоступно · ' + sourceLabel;
      }
    }
    void refreshMetric();
  }

  const step = adapter.priceStep;
  let prices, rawBars = [], priceSource, priceTime, priceState = 'история';
  let renderedRows = [], loadingOlder = false, exhausted = false, nextHistoryAt = 0;
  let olderRetryCursor;
  let transport, historyError, generation = 0, reconnecting = false;
  let missedLive = 0;
  const liveEvents = new Map();
  const disputedCandles = new Set();
  let hoveredTime;

  const displayPrice = value => marketNumber.format(value);
  function renderCandleDetails() {
    const row = hoveredTime === undefined ? renderedRows.at(-1) : renderedRows.find(candle => candle.time === hoveredTime);
    element('ohlc').textContent = row
      ? ['O', 'H', 'L', 'C'].map((label, i) => label + ' ' + displayPrice(row[['open', 'high', 'low', 'close'][i]])).join(' · ')
      : 'O — · H — · L — · C —';
    if (element('volume')) element('volume').textContent = show(row?.volume, priceSource);
    if (!element('summary')) return;
    const change = candleChangePercent(row);
    element('summary').textContent = change === null
      ? (hoveredTime === undefined ? 'Нет непрерывной выборки для этого интервала.' : 'Нет данных для выбранной свечи.')
      : 'Изменение внутри свечи: ' + displayPrice(change) + '% · ' + sourceLabel + ' · начало свечи ' + timestamp(row.time * 1000);
  }
  function continuousBars(end, needed) {
    if (end < 0) return 0;
    let index = end;
    while (index > 0 && end - index + 1 < needed &&
           distance(renderedRows[index - 1].time, renderedRows[index].time) === 1) index--;
    return end - index + 1;
  }

  function wantsHistory(range) {
    if (!range || !renderedRows.length) return false;
    if (range.from <= 3) return true;
    const firstVisible = Math.min(renderedRows.length - 1, Math.ceil(range.from));
    const needed = chartTools.historyDepth();
    // Prepending history can only extend the first contiguous segment.
    return firstVisible + 1 < needed && continuousBars(firstVisible, needed) === firstVisible + 1;
  }

  function queueOlder() {
    if (olderTimer != null || !active() || !chartTools || reconnecting || loadingOlder || exhausted ||
        !rawBars.length || rawBars.length >= rawCandleLimit || transport !== 'rest' ||
        !wantsHistory(chart.timeScale().getVisibleLogicalRange())) return;
    olderTimer = setTimeout(() => {
      olderTimer = null;
      if (Date.now() < nextHistoryAt) queueOlder();
      else void loadOlder();
    }, Math.min(2147483647, Math.max(0, nextHistoryAt - Date.now())));
  }

  async function loadOlder() {
    if (!active() || reconnecting || loadingOlder || exhausted || !rawBars.length ||
        transport !== 'rest' || rawBars.length >= rawCandleLimit || !wantsHistory(chart.timeScale().getVisibleLogicalRange())) return;
    loadingOlder = true;
    const start = rawBars[0].time;
    const epoch = generation;
    let advanced = false, retryLimited = false;
    try {
      const older = normalizeHistory(await adapter.getOlderCandles(start, controller.signal, minutes), minutes);
      if (!active() || epoch !== generation || rawBars[0]?.time !== start) return;
      const merged = prependPriceBars(rawBars, older, rawCandleLimit);
      advanced = merged.length > rawBars.length;
      exhausted = !advanced;
      historyError = null;
      const viewport = chart.timeScale().getVisibleLogicalRange();
      const anchor = renderedRows[0]?.time;
      rawBars = merged;
      nextHistoryAt = Date.now() + 500;
      paintPrice(false);
      const shift = renderedRows.findIndex(row => row.time === anchor);
      if (viewport && shift > 0) chart.timeScale().setVisibleLogicalRange({
        from: viewport.from + shift, to: viewport.to + shift,
      });
    } catch (error) {
      if (!active() || epoch !== generation) return;
      nextHistoryAt = Math.max(Date.now() + 5000, error.retryAt ?? 0);
      if (error.status === 429 && olderRetryCursor !== start) {
        olderRetryCursor = start;
        retryLimited = true;
      }
      historyError = 'старые свечи временно недоступны';
      paintPrice(false);
    } finally {
      loadingOlder = false;
      if (advanced || retryLimited || epoch !== generation) queueOlder();
    }
  }
  function paintPrice(fit, live = false) {
    if (!chart) return;
    const rows = priceHistory(rawBars, plan);
    const last = rows.at(-1);
    const incremental = live && renderedRows.length > 0 && rows[0]?.time === renderedRows[0].time &&
      (rows.length === renderedRows.length && last.time === renderedRows.at(-1).time ||
      rows.length === renderedRows.length + 1 && rows.at(-2).time === renderedRows.at(-1).time);
    const rolling = live && !incremental && renderedRows.length && rows[0]?.time > renderedRows[0].time;
    const viewport = rolling ? chart.timeScale().getVisibleLogicalRange() : null;
    const removed = rolling ? renderedRows.findIndex(row => row.time === rows[0].time) : 0;
    renderedRows = rows;
    if (incremental) prices.update(last);
    else prices.setData(rows);
    chartTools.setRows(rows, incremental);
    if (viewport && removed > 0) chart.timeScale().setVisibleLogicalRange({
      from: viewport.from - removed, to: viewport.to - removed,
    });
    if (fit && rows.length) chart.timeScale().setVisibleLogicalRange(initialPriceRange(rows.length, host.clientWidth));
    let gaps = 0;
    for (let i = 1; i < rows.length; i++) gaps += distance(rows[i - 1].time, rows[i].time) - 1;
    Object.assign(host.dataset, { count: rows.length, gaps, latest: last?.time ?? '', disputedRevisions: disputedCandles.size,
      coverage: transport ?? 'unavailable' });
    const hasCurrent = last?.time === candleBucket(Math.floor(Date.now() / 1000), requested);
    if (exhausted) statusLabel.title = 'Источник не вернул более старые свечи';
    else statusLabel.removeAttribute('title');
    const depth = historyError ?? (transport === 'ws' ? 'глубина ограничена · REST недоступен'
      : rawBars.length >= rawCandleLimit ? 'достигнут лимит загрузки'
        : rows.length + ' свечей · с ' + formatUtc(rows[0]?.time * 1000, 'date'));
    const required = chartTools.historyDepth();
    const available = continuousBars(rows.length - 1, required);
    const capacity = candleHistoryCapacity(plan);
    status(rows.length ? [priceState, hasCurrent && last.partial && 'текущая свеча неполная',
      !hasCurrent && 'текущая свеча недоступна', gaps > 0 && 'пропуски: ' + gaps,
      depth, available < required && 'прогрев индикаторов ' + available + ' из ' + required,
      required > capacity && 'лимит истории для этого интервала: ' + capacity,
      disputedCandles.size && 'спорные ревизии свечей: ' + disputedCandles.size,
      timestamp(priceTime), 'объём: ' + show(priceSource)].filter(Boolean).join(' · ')
      : 'нет подтверждённой истории для этого интервала' + (historyError ? ' · ' + historyError : ''));
    renderCandleDetails();
    const native = rawBars.at(-1);
    if (native) {
      const old = hasCurrent && rawBars.find(bar => bar.time === native.time - 86400);
      const receivedAt = Date.now();
      const recentQuote = validMarketTimestamp(dayQuote?.timestamp, receivedAt) &&
        receivedAt - dayQuote.timestamp <= 900000 ? dayQuote : null;
      const day = recentQuote?.change ?? (old?.close > 0 ? (native.close / old.close - 1) * 100 : null);
      if (hasCurrent && priceState !== 'переподключение') updateCatalogueQuote(selectedKey, { price: displayPrice(native.close) + ' ' + (market.quote ?? ''),
        percent: day, change: day === null ? '—' : displayPrice(day) + '%' + (recentQuote ? '' : ' ≈'),
        source: adapter.source, type: market.type, time: priceTime });
    }
    if (market.base === 'BTC' && last) {
      element('btc').textContent = displayPrice(last.close) + (market.quote ? ' ' + market.quote : '');
      element('btc-source').textContent = sourceLabel + ' · ' + priceState + ' · ' + timestamp(priceTime);
    }
  }
  function retry(retryAt = 0) {
    if (!active()) return;
    if (++missedLive >= 3 && tryFallback()) return;
    generation++;
    reconnecting = true;
    clearTimeout(timer);
    clearTimeout(olderTimer);
    olderTimer = null;
    closeSocket?.();
    closeSocket = null;
    priceState = 'переподключение';
    updateCatalogueQuote(selectedKey);
    if (chart) paintPrice(false);
    else status('история недоступна · переподключение');
    const wait = Math.min(2147483647, Math.max(delay, retryAt - Date.now()));
    timer = setTimeout(connect, wait);
    delay = Math.min(delay * 2, 30000);
  }

  async function backfill(fresh, current) {
    const previous = rawBars.at(-1)?.time;
    if (previous == null || transport !== 'rest') return { rows: fresh };
    // Read only the missing span from this same market. Sparse or bounded
    // exchange history can still leave gaps, which remain explicit in the chart.
    for (let batch = 0; batch < 4 && fresh[0].time > nextBar(previous); batch++) {
      const before = fresh[0].time;
      try {
        const older = await adapter.getOlderCandles(before, controller.signal, minutes);
        if (!current()) break;
        fresh = mergeCandleHistory(older.filter(row => row.time < before), fresh, minutes);
      } catch (error) {
        return { rows: fresh, error };
      }
      if (fresh[0].time === before) break;
    }
    return { rows: fresh };
  }

  function mountChart() {
    host.hidden = false;
    const library = window.LightweightCharts;
    const style = themedChartStyle();
    const compact = window.matchMedia('(max-width: 720px)').matches;
    chart = library.createChart(host, { ...style, localization: chartLocalization, width: host.clientWidth, height: host.clientHeight,
      layout: { ...style.layout, ...(compact && { fontSize: 11 }), panes: { enableResize: false, separatorColor: style.grid.horzLines.color } },
      rightPriceScale: { ...style.rightPriceScale, minimumWidth: compact ? 44 : 55, ...(compact && { scaleMargins: { top: 0.15, bottom: 0.10 } }) },
      timeScale: { ...style.timeScale, barSpacing: 11, minBarSpacing: 3, rightOffset: 2,
        shiftVisibleRangeOnNewBar: false },
      handleScale: { pinch: true, mouseWheel: true, axisPressedMouseMove: true },
      handleScroll: { horzTouchDrag: true, vertTouchDrag: false, mouseWheel: true, pressedMouseMove: true },
    });
    const priceFormat = chartPriceFormat(step, { compact });
    prices = chart.addSeries(library.CandlestickSeries, { ...candleStyle, priceFormat, lastValueVisible: true });
    chart.subscribeCrosshairMove(event => {
      hoveredTime = event.point ? event.time ?? null : undefined;
      renderCandleDetails();
    });
    chart.timeScale().subscribeVisibleLogicalRangeChange(queueOlder);
    chartTools = mountChartTools({ controls: element('chart-tools'), toolbar: element('indicator-toolbar'),
      host, chart, prices, assetKey: selectedKey, source: adapter.source, timeframe: requested, preferences, compact, scaleButton: element('price-scale-mode'), onHistoryChange: () => {
        paintPrice(false);
        queueOlder();
      } });
  }
  async function connect() {
    const connection = ++generation;
    const current = () => active() && generation === connection;
    try {
      const cached = initialCandleCache.get(historyKey);
      const reuse = connection === 1 && cached && Date.now() - cached.at < initialCandleTtl;
      const snapshot = reuse ? cached.snapshot : await adapter.getCandles(controller.signal, minutes);
      if (!current()) return;
      const conflicts = new Set();
      let fresh = normalizeHistory(snapshot.candles, minutes, undefined, time => conflicts.add(time));
      for (const time of conflicts) disputedCandles.add(time);
      while (disputedCandles.size > rawCandleLimit) disputedCandles.delete(disputedCandles.values().next().value);
      if (!fresh.length) {
        const error = Error('No valid candles');
        if (conflicts.size) error.code = 'disputed_candle_revision';
        throw error;
      }
      if (!rawBars.length && !priceHistory(fresh, plan).length && tryFallback()) return;
      transport = snapshot.transport ?? 'rest';
      if (!reuse && transport === 'rest') {
        initialCandleCache.delete(historyKey);
        initialCandleCache.set(historyKey, { at: Date.now(), snapshot });
        if (initialCandleCache.size > 64) initialCandleCache.delete(initialCandleCache.keys().next().value);
      }
      historyError = null;
      const recovered = await backfill(fresh, current);
      if (!current()) return;
      fresh = recovered.rows;
      if (recovered.error) {
        if (recovered.error.retryAt) nextHistoryAt = recovered.error.retryAt;
        historyError = 'часть истории при переподключении недоступна';
      }
      const firstLoad = !chart || !rawBars.length;
      const previous = rawBars.at(-1);
      const now = Date.now();
      const currentBucket = candleBucket(now / 1000, minutes);
      const preserveLive = previous?.time === currentBucket && freshCandleEvent(liveEvents.get(previous.time), now);
      // A REST row without a comparable revision cannot displace a live
      // current bar or an explicit finalization. Closed REST rows can repair
      // provisional history after the interval has ended.
      fresh = fresh.filter(row => {
        if (row.closed === true || !liveEvents.has(row.time)) return true;
        const observed = row.time === previous?.time ? previous : rawBars.at(-2);
        return observed?.closed !== true && !(preserveLive && row.time === currentBucket);
      });
      rawBars = mergeCandleHistory(rawBars, fresh, minutes, Math.floor(now / 1000), rawCandleLimit, transport === 'rest');
      if (transport === 'rest' && !reuse) {
        const accepted = new Set(rawBars);
        for (const row of fresh) {
          if (accepted.has(row) && (row.closed === true || row.closed !== false && row.time < currentBucket))
            disputedCandles.delete(row.time);
        }
      }
      for (const time of disputedCandles) if (time < rawBars[0].time) disputedCandles.delete(time);
      if (!chart) mountChart();
      priceSource = snapshot.unit;
      const latest = rawBars.at(-1);
      const disputedLatest = disputedCandles.has(previous?.time) && latest === previous;
      if (!disputedLatest) priceTime = preserveLive && latest === previous ? liveEvents.get(previous.time) : latest.time * 1000;
      priceState = disputedLatest ? 'свеча ожидает подтверждения' : 'история';
      if (firstLoad) {
        // The chart emits a range event before its initial range is fully set.
        // Permit pagination on the next interaction.
        nextHistoryAt = Date.now() + 500;
      }
      reconnecting = false;
      paintPrice(firstLoad);
      queueOlder();
    } catch (error) {
      if (!current()) return;
      if (!rawBars.length && tryFallback()) return;
      if (adapter.pollCandles && [403,451].includes(error.status)) { status('Доступ к свечам ограничен источником'); return; }
      if (error.retryAt) return retry(error.retryAt);
      reconnecting = true;
      historyError = error.code === 'disputed_candle_revision' ? 'спорная ревизия свечей' : 'REST-история недоступна';
      if (chart) paintPrice(false);
      else {
        host.dataset.coverage = 'unavailable';
        status(historyError + ' · ожидание потока свечей');
      }
    }

    if (demo) return;
    if (adapter.pollCandles) {
      // REST sources update their real OHLCV without pretending to have WS.
      // Keep the mounted chart and viewport; no new adapter at each refresh.
      timer = setTimeout(() => { if (current()) void connect(); }, 30_000);
      return;
    }
    const watch = () => {
      clearTimeout(timer);
      timer = setTimeout(() => { if (current()) retry(); }, candleLiveTimeoutMs);
    };
    try {
      closeSocket = adapter.streamCandles((row, eventTime) => {
        const latest = rawBars.at(-1)?.time;
        const now = Date.now();
        const bucket = candleBucket(now / 1000, minutes);
        if (!current() || !validCandle(row) || !freshCandleEvent(eventTime, now) ||
            row.time !== candleBucket(row.time, minutes) || row.time > bucket) return;
        const revision = liveEvents.get(row.time);
        const previous = rawBars.at(-2);
        const finalizing = row.time < latest && row.time === previous?.time && row.closed === true;
        if (row.time < latest && !finalizing) return;
        const existing = finalizing ? previous : row.time === latest ? rawBars.at(-1) : null;
        if (!acceptCandleUpdate(existing, row, eventTime, revision, bucket)) return;
        const same = existing && ['open', 'high', 'low', 'close', 'volume', 'closed'].every(field => row[field] === existing[field]);
        if (same && (eventTime === revision || finalizing)) return;
        if (latest != null && row.time > nextBar(latest) && !reconnecting) return retry();
        if (!chart) mountChart();
        const firstLoad = !rawBars.length;
        if (firstLoad) {
          transport = 'ws';
          priceSource = adapter.volumeUnit;
        }
        if (existing) rawBars[rawBars.length - (finalizing ? 2 : 1)] = row;
        else {
          rawBars.push(row);
          if (rawBars.length > rawCandleLimit) rawBars.shift();
        }
        liveEvents.set(row.time, eventTime);
        for (const time of liveEvents.keys()) if (time < (rawBars.at(-2)?.time ?? row.time)) liveEvents.delete(time);
        if (!finalizing) {
          priceTime = eventTime;
          priceState = 'LIVE';
          missedLive = 0;
        }
        delay = 1000;
        paintPrice(firstLoad, !finalizing);
        // Try history again even when a WS-only source keeps emitting updates.
        if (!reconnecting) watch();
      }, () => { if (current()) retry(); }, minutes);
      watch();
    } catch {
      if (current()) retry();
    }
  }
  status('загрузка');
  connect();
}

function updateFavorite() {
  const button = element('favorite');
  const saved = (selectedAsset?.displayKeys ?? [selectedKey]).some(key => favorites.has(key));
  button.disabled = !selectedKey;
  button.setAttribute('aria-pressed', String(saved));
  button.setAttribute('aria-label', saved ? 'Убрать из избранного' : 'Добавить в избранное');
  button.textContent = saved ? '★' : '☆';
}
function renderFavorites() {
  updateFavorite();
  if (category === 'favorites') { offset = 0; render(); }
}
element('favorite').addEventListener('click', () => {
  if (!selectedKey) return;
  const keys = selectedAsset?.displayKeys ?? [selectedKey];
  if (keys.some(key => favorites.has(key))) keys.forEach(key => favorites.delete(key));
  else favorites.add(selectedKey);
  try { localStorage.setItem(favoritesKey, JSON.stringify([...favorites])); } catch { /* Session-only favorites. */ }
  renderFavorites();
});
window.addEventListener('storage', event => {
  if (event.key !== favoritesKey && event.key !== null) return;
  try {
    if (event.storageArea !== localStorage) return;
    favorites = readFavorites();
  } catch { return; }
  renderFavorites();
});
const categories = ['all', 'favorites', 'promising', 'gainers', 'losers'];
for (const name of categories) element(name).addEventListener('click', () => {
  category = name;
  for (const tab of categories) element(tab).setAttribute('aria-pressed', String(tab === name));
  offset = 0;
  render();
});
element('timeframes').addEventListener('click', event => {
  const target = event.target.closest('button[data-minutes]');
  if (!target || target.getAttribute('aria-pressed') === 'true') return;
  const previousWindow = effectiveCvdWindow();
  timeframe = Number(target.dataset.minutes);
  updateCvdAutomaticLabel();
  for (const button of element('timeframes').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button === target));
  }
  if (selectedAsset) {
    choose(selectedAsset, false);
    if (effectiveCvdWindow() !== previousWindow) {
      if (ownerCvd) renderCvd();
      else startCvd(selectedAsset, selectedMarketType(selectedAsset));
    }
  }
});

element('search').addEventListener('input', () => {
  offset = 0;
  const query = element('search').value.trim().toLowerCase();
  if (query) {
    const exact = searchAssets(catalogue, query, {
      limit: Infinity, only: catalogueTabFilter(), ...catalogueOptions(),
    }).assets.filter(asset =>
      asset.ticker.toLowerCase() === query ||
      ((asset.verified || ownerCvd) && asset.name.toLowerCase().split(' · ').includes(query)));
    const match = exact.find(asset => asset.verified) ?? (exact.length === 1 ? exact[0] : null);
    if (match && match.key !== selectedKey) choose(match);
  }
  render();
});
element('type').addEventListener('input', () => { if (selectedAsset) choose(selectedAsset); if (ownerCvd) renderQuotes(); });
function changeCataloguePage(delta, current, opposite) {
  const button = element(current);
  const hadFocus = document.activeElement === button;
  offset += delta;
  render();
  if (hadFocus && button.disabled) element(opposite).focus({ preventScroll: true });
}
element('prev').addEventListener('click', () => changeCataloguePage(-pageSize, 'prev', 'next'));
element('next').addEventListener('click', () => changeCataloguePage(pageSize, 'next', 'prev'));
element('refresh').addEventListener('click', () => ownerCvd ? loadOwnerCatalogue() : refresh());
document.addEventListener('visibilitychange', () => {
  if (ownerCvd) {
    if (document.hidden) stopOwnerPrices();
    else {
      startOwnerPrices();
      if (Date.now() - lastOwnerCapAttempt >= 300000) void refreshOwnerCapitalization();
    }
  }
  if (!selectedAsset) return;
  if (document.hidden) {
    const market = selection?.market;
    stopSelection();
    stopCvd();
    liveValues.stop();
    renderCvd();
    const paused = 'Обновление приостановлено';
    cvdStatus.textContent = paused;
    element('trade-flow-source').textContent = paused;
    element('chart-status').textContent = paused;
    if (market) selection = { market, stop() {} };
  } else choose(selectedAsset);
});
window.addEventListener('pagehide', () => { stopOwnerPrices(); stopSelection(); stopCvd(); liveValues.stop(); });
window.addEventListener('pageshow', event => {
  if (event.persisted && ownerCvd && !document.hidden) startOwnerPrices();
  if (event.persisted && selectedAsset && !selection) choose(selectedAsset);
});

async function loadOwnerCatalogue() {
  element('refresh').disabled = true;
  element('status').textContent = 'Получение активных рынков';
  const json = rest();
  try {
    const received = await Promise.allSettled([
      hyperliquidNativeCvdCatalogue((url, body) => json(url, undefined, body)),
      binanceOwnerCatalogue(ownerBinanceRequest),
      binanceOwnerFuturesCatalogue(ownerBinanceFuturesRequest),
      asterOwnerCatalogue(ownerAsterRequest),
    ]);
    // Reconcile all sources before replacing the list, retaining the last
    // observed native markets for incomplete/unavailable scopes.
    for (const result of received) if (result.status === 'fulfilled') {
      for (const [venue, scopes] of Object.entries(result.value)) {
        catalogue[venue] = reconcileScopes(catalogue[venue] ?? [], scopes, new Date().toISOString());
      }
    }
    mapOwnerCaps();
    saveOwnerSnapshot();
    const counts = Object.values(catalogue).map(scopes => scopes.reduce((total, scope) => total + scope.markets.length, 0));
    const count = counts.reduce((total, value) => total + value, 0);
    const cached = Object.values(catalogue).some(scopes => scopes.some(scope => scope.markets.some(m => m.stale)));
    element('status').textContent = count ? (cached ? 'Каталог · часть данных сохранена' : 'Активные рынки') +
      ' · источников с каталогом: ' + counts.filter(Boolean).length + ' · ' + count + ' рынков' : 'Данные рынков недоступны';
    render();
    if (!document.hidden) startOwnerPrices();
    if (selectedAsset) {
      const updated = searchAssets(catalogue, '', { ...catalogueOptions(), limit: Infinity }).assets.find(asset => (asset.displayKeys ?? [asset.key]).includes(selectedAsset.key));
      if (updated && !document.hidden) choose(updated);
    }
  } finally {
    element('refresh').disabled = false;
    if (Date.now() - lastOwnerCapAttempt >= 300000) void refreshOwnerCapitalization();
  }
}
if (ownerCvd) {
  await restoreOwnerCatalogue();
  await loadOwnerCatalogue();
  setInterval(() => { if (!document.hidden) void refreshOwnerCapitalization(); }, 300000);
} else if (demo) {
  catalogue = demo.catalogue;
  marketCaps = demo.valuations;
  element('refresh').disabled = true;
  element('status').textContent = 'Демо · синтетические данные BTC и ETH';
} else if (noMarketData) {
  element('refresh').disabled = true;
  element('status').textContent = 'Рыночные данные недоступны в этой сборке';
} else {
  try {
    const seed = await fetch('./assets/venue-catalogue.json', { cache: 'no-cache' });
    if (seed.ok) catalogue = (await seed.json()).catalogue;
  } catch { /* Refresh remains available. */ }
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    for (const [venue, scopes] of Object.entries(saved ?? {})) {
      if (!Object.hasOwn(venueNames, venue) || !Array.isArray(scopes)) continue;
      const seedTime = catalogue[venue]?.[0]?.retrievedAt ?? '';
      if (scopes.some(scope => (scope.attemptedAt ?? scope.retrievedAt) >= seedTime)) catalogue[venue] = scopes;
    }
  } catch { /* Fall back to the packaged REST snapshot. */ }
  await fetch('./assets/market-cap-snapshot.json').then(response => response.ok ? response.json() : null).then(snapshot => {
    if (snapshot?.source === 'CoinGecko' && snapshot.currency === 'USD') {
      marketCaps = snapshot.assets ?? {};
      offset = 0;
      render();
    }
  }).catch(() => { /* Catalogue remains usable without a cap snapshot. */ });
  element('status').textContent = 'Сохранённые каталоги · проверьте время источника';
}
render();
if (ownerCvd && !document.hidden) startOwnerPrices();
if (document.body.hasAttribute('data-default-market')) {
  const initial = ownerCvd
    ? searchAssets(catalogue, 'bitcoin', catalogueOptions()).assets.find(asset => asset.key === 'BTC')
      ?? searchAssets(catalogue, 'HYPE', { ...catalogueOptions(), limit: Infinity }).assets.find(asset => asset.markets.some(market => market.type === 'spot' && market.id === '@107'))
      ?? searchAssets(catalogue, '', catalogueOptions()).assets[0]
    : searchAssets(catalogue, 'bitcoin', catalogueOptions()).assets.find(asset => asset.key === 'BTC');
  if (initial && (!ownerCvd || !selectedAsset)) choose(initial);
}
