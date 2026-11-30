import { resolveLogo } from './logo-resolver.mjs';
import { createLogoEngine } from './logo-engine.mjs';
import { venueNames, reconcileScopes, searchAssets, rankAssetSources, refreshCatalogue } from './venue-catalogue.mjs';
import { bybitAdapter } from './bybit-market.mjs';
import { okxAdapter, resolveOkxContract } from './okx-market.mjs';
import { hyperliquidAdapter } from './hyperliquid-market.mjs';
import { bitfinexAdapter } from './bitfinex-market.mjs';
import { mexcAdapter } from './mexc-market.mjs';
import { candleStyle, themedChartStyle, createCvdChart, groupPriceBars, movingAverage } from './instrument-charts.mjs';
import { trackTradeSegments, tradeHistory } from './instrument-trades.mjs';

const element = id => document.getElementById('instrument-' + id);
const theme = element('theme');
const themeKey = 'cryptoscope-theme-v1';
try {
  const saved = localStorage.getItem(themeKey);
  if ([...theme.options].some(option => option.value === saved)) theme.value = saved;
} catch { /* Use the default theme when storage is blocked. */ }
function applyTheme() {
  document.documentElement.dataset.theme = theme.value;
  window.dispatchEvent(new Event('cryptoscope-theme'));
}
applyTheme();
theme.addEventListener('change', () => {
  applyTheme();
  try { localStorage.setItem(themeKey, theme.value); } catch { /* Session-only. */ }
});

let sphere, sphereMarket, nativeLogoForMarket;
const stage = element('sphere');
const logo = element('sphere-logo');
const showLogo = createLogoEngine(logo, element('logo-status'));
function selectSphere(market) {
  sphereMarket = market;
  if (!nativeLogoForMarket) return;
  void showLogo(resolveLogo({ market, nativeLogo: nativeLogoForMarket(market),
    network: market?.network, contract: market?.contract }), market?.base);
}
if ('IntersectionObserver' in window) {
  const observer = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    observer.disconnect();
    const load = () => import('./market-sphere.mjs').then(({ mountMarketSphere, marketLogo }) => {
      nativeLogoForMarket = marketLogo;
      sphere = mountMarketSphere(stage, logo, { referenceWaves: true, showTicker: false });
      selectSphere(sphereMarket);
      if (sphere.animated) stage.dataset.animated = 'true';
    }).catch(() => { /* CSS sphere and ticker remain visible. */ });
    if (window.requestIdleCallback) window.requestIdleCallback(load, { timeout: 1200 });
    else setTimeout(load, 0);
  });
  observer.observe(stage);
}
const storageKey = 'cryptoscope-venue-catalogue-v1';
const pageSize = 50;
const adapters = { bybit: bybitAdapter, okx: okxAdapter, hyperliquid: hyperliquidAdapter,
  bitfinex: bitfinexAdapter, mexc: mexcAdapter };
let catalogue = {}, offset = 0, selection, selectedKey, selectedAsset, timeframe = 5, redrawPrice;
let category = 'all';
const favoritesKey = 'cryptoscope-instrument-favorites-v1';
let favorites = new Set();
try {
  const saved = JSON.parse(localStorage.getItem(favoritesKey));
  if (Array.isArray(saved)) favorites = new Set(saved.filter(value => typeof value === 'string'));
} catch { /* Favorites are session-only when storage is unavailable. */ }

const quotes = new Map();
const text = (tag, content) => Object.assign(document.createElement(tag), { textContent: content });
const timestamp = value => value && Number.isFinite(new Date(value).valueOf())
  ? new Date(value).toLocaleString('ru-RU') : 'время неизвестно';
const statusLabels = { complete: 'полный', partial: 'частичный', unavailable: 'недоступен' };
const marketLabels = { spot: 'Спот', perp: 'Бессрочный фьючерс', futures: 'Фьючерс' };
const marketLabel = type => marketLabels[type] ?? 'Тип рынка не подтверждён';
const scopeLabels = { linear: 'Линейные деривативы', inverse: 'Обратные деривативы',
  swap: marketLabels.perp, 'perp-dex-list': 'Каталоги бессрочных фьючерсов', venue: 'Каталог' };
const show = (value, unit = '') => value == null ? '—' : value + (unit ? ' ' + unit : '');

let marketCaps = {};
const capFormat = new Intl.NumberFormat('ru-RU', {
  style: 'currency', currency: 'USD', notation: 'compact', maximumFractionDigits: 2,
});

function render() {
  const ranking = category === 'gainers' || category === 'losers';
  const only = category === 'favorites' ? favorites : category === 'promising' ? new Set()
    : ranking ? new Set([...quotes].filter(([, quote]) => category === 'gainers' ? quote.percent > 0 : quote.percent < 0).map(([key]) => key))
      : undefined;
  element('category-note').textContent = category === 'promising' ? 'Экспериментальная оценка недоступна: нет проверенного покрытия.'
    : ranking ? 'Только просмотренные рынки с доступным изменением за 24ч.'
      : category === 'all' ? 'Поиск по споту и фьючерсам пяти площадок. Порядок по капитализации USD · CoinGecko. Фильтр от $1 млн пока выключен.'
        : '';
  const { total, assets } = searchAssets(catalogue, element('search').value, {
    offset, limit: pageSize, only, caps: marketCaps,
  });
  element('count').textContent = 'Активов: ' + total + (total ? ' · ' + (offset + 1) + '–' + Math.min(total, offset + pageSize) : '');
  element('prev').disabled = offset === 0;
  element('next').disabled = offset + pageSize >= total;
  element('results').replaceChildren(...assets.map(asset => {
    const button = text('button', '');
    button.type = 'button';
    button.dataset.marketKey = asset.key;
    button.setAttribute('aria-pressed', String(asset.key === selectedKey));
    const logo = asset.logo ? document.createElement('img') : text('span', '◈');
    if (asset.logo) {
      logo.src = './assets/market-logos/' + asset.logo + '.svg';
      logo.alt = '';
    } else logo.setAttribute('aria-hidden', 'true');
    logo.className = 'asset-logo';
    const description = text('span', asset.name);
    description.textContent += ' · ' + asset.marketTypes.map(marketLabel).join(' / ');
    if (!asset.verified) description.textContent += ' · ' + asset.markets[0].id;
    const info = text('span', '');
    info.className = 'asset-info';
    const quote = text('small', '');
    quote.className = 'asset-quote';
    const marketCap = text('small', asset.marketCap ? capFormat.format(asset.marketCap.usd) : 'Нет данных');
    marketCap.title = asset.marketCap ? 'Капитализация USD · CoinGecko · ' + asset.marketCap.at : 'Капитализация USD';
    info.append(text('strong', asset.ticker), description, marketCap, quote);
    button.append(logo, info);
    button.addEventListener('click', () => choose(asset));
    const row = document.createElement('li');
    row.append(button);
    return row;
  }));
  renderQuotes();
  element('coverage').replaceChildren(...Object.keys(venueNames).flatMap((venue, index) => (catalogue[venue] ?? []).map(scope =>
    text('li', ['Источник ' + (index + 1), scopeLabels[scope.scope] ?? marketLabel(scope.scope.split(':')[0]), statusLabels[scope.status], show(scope.count),
      timestamp(scope.retrievedAt), scope.attemptedAt && 'попытка ' + timestamp(scope.attemptedAt)].filter(Boolean).join(' · ')))));
}

function renderQuotes() {
  for (const button of element('results').querySelectorAll('button')) {
    const quote = quotes.get(button.dataset.marketKey);
    button.querySelector('.asset-quote').textContent = quote
      ? quote.price + ' · 24ч ' + quote.change + ' · ' + marketLabel(quote.type) + ' · ' + timestamp(quote.time)
      : 'Цена — · 24ч —';
  }
}

function choose(asset) {
  selectedAsset = asset;
  selectedKey = asset.key;
  const ranked = rankAssetSources(asset, element('type').value);
  const [market, ...alternatives] = ranked;
  open(market ?? asset.markets[0], alternatives, false, !market);
}

async function refresh() {
  element('refresh').disabled = true;
  element('status').textContent = 'Обновление официальных REST-каталогов';
  try {
    await refreshCatalogue((venue, scopes, at) => {
      catalogue[venue] = reconcileScopes(catalogue[venue] ?? [], scopes, at);
      offset = 0;
      render();
    });
    try { localStorage.setItem(storageKey, JSON.stringify(catalogue)); } catch { /* Storage unavailable or full. */ }
    element('status').textContent = 'Состояние источников указано в покрытии каталогов';
  } finally {
    element('refresh').disabled = false;
  }
}

function stopSelection() {
  selection?.stop();
  selection = null;
  redrawPrice = undefined;
}

async function open(market, alternatives = [], fallback = false, unavailable = false) {
  stopSelection();
  selectSphere(market);
  quotes.delete(selectedKey);
  renderQuotes();
  element('source').textContent = fallback ? 'Смена источника · новый сегмент CVD' : 'Автоматический выбор источника';
  updateFavorite();
  element('ohlc').textContent = 'O — · H — · L — · C —';
  element('volume').textContent = '—';
  element('summary').textContent = 'Ожидание цены и объёма выбранного рынка.';
  element('btc').textContent = '—';
  element('btc-source').textContent = 'Котировка появится при выборе рынка BTC';
  for (const button of element('results').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.marketKey === selectedKey));
  }
  element('detail').hidden = false;
  element('title').textContent = selectedAsset.ticker + (selectedAsset.verified ? ' · ' + selectedAsset.name.split(' · ')[0] : '');
  element('metrics').replaceChildren();
  const history = element('history');
  history.hidden = true;
  element('history-rows').replaceChildren();
  element('chart').hidden = true;
  element('cvd-chart').hidden = true;
  element('cvd-status').textContent = 'Данных о сделках пока нет';
  element('cvd-ohlc').textContent = 'O — · H — · L — · C —';
  const sourceLabel = marketLabel(market.type);
  if (unavailable || market.type === 'futures' || !Object.hasOwn(adapters, market.venue) || market.active !== true) {
    element('chart-status').textContent = sourceLabel + ' · метрики выбранного типа рынка недоступны · каталог от ' + timestamp(market.observedAt);
    return;
  }
  const controller = new AbortController();
  const active = () => !controller.signal.aborted;
  selection = { market, stop: () => controller.abort() };
  const tryFallback = () => {
    if (!active() || !alternatives.length) return false;
    open(alternatives[0], alternatives.slice(1), true);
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
  const adapter = adapters[market.venue](instrument);
  element('source').textContent = sourceLabel + (fallback ? ' · смена источника · новый сегмент CVD' : ' · источник выбран автоматически');
  let chart, resize, closeSocket, timer, delay = 1000;
  const status = message => { element('chart-status').textContent = sourceLabel + ' · ' + (timeframe === 5 ? '5m' : timeframe + 'm из 5m · текущий интервал неполный') + ' · ' + message; };
  const cvd = createCvdChart(element('cvd-chart'), adapter.volumeUnit, element('cvd-ohlc'));
  cvd.setTimeframe(timeframe);
  const cvdStatus = element('cvd-status');
  let dayQuote;
  adapter.getQuote24?.(controller.signal).then(quote => {
    if (active()) { dayQuote = quote; paintPrice(false); }
  }).catch(() => { /* 24h remains unavailable. */ });
  const amount = (value, unit) => show(Number(value.toPrecision(12)), unit);
  const tradeRow = text('li', '');
  element('metrics').append(tradeRow);
  const historyRows = element('history-rows');
  history.hidden = false;
  let currentTrades;
  function loadHistory() {
    const request = adapter.getTrades(controller.signal);
    currentTrades = request;
    historyRows.replaceChildren(text('li', 'Загрузка сделок · ' + sourceLabel));
    request.then(snapshot => {
      if (!active() || currentTrades !== request) return;
      const buckets = tradeHistory(snapshot.trades);
      cvd.setHistory(buckets);
      const rows = buckets.map(bucket => text('li', timestamp(bucket.time) +
        ' · Δ ' + amount(bucket.delta, snapshot.unit) + ' · CVD ' + amount(bucket.cumulative, snapshot.unit) +
        ' · сегмент с ' + timestamp(bucket.segment) + ' · сделки ' +
        timestamp(bucket.first) + ' — ' + timestamp(bucket.last)));
      historyRows.replaceChildren(text('li', sourceLabel + ' · ' + timestamp(snapshot.timestamp)),
        ...(snapshot.coverageNote ? [text('li', snapshot.coverageNote)] : []),
        ...(rows.length ? rows : [text('li', 'Подтверждённых сделок нет')]));
    }).catch(() => {
      if (active() && currentTrades === request) historyRows.replaceChildren(text('li', sourceLabel + ' · история недоступна'));
    });
    return request;
  }

  const tradesRequest = loadHistory();
  let reconnecting = false;
  const stopTrades = trackTradeSegments(adapter, ({ state, segment }) => {
    const label = 'CVD · ';
    if (state === 'waiting') {
      if (reconnecting) loadHistory();
      cvdStatus.textContent = sourceLabel + ' · ожидание свежих сделок';
      tradeRow.textContent = label + 'ожидание сделок · история до сегмента недоступна';
      return;
    }
    if (state === 'stale') {
      reconnecting = true;
      cvdStatus.textContent = sourceLabel + ' · данные устарели · переподключение';
      tradeRow.textContent = label + 'данные устарели · переподключение';
      return;
    }
    cvd.setLive(segment.bars);
    cvdStatus.textContent = sourceLabel + ' · LIVE · сделка ' + timestamp(segment.latest) +
      ' · сегмент с ' + timestamp(segment.start);
    tradeRow.textContent = label + 'LIVE · Δ 5m (' + timestamp(segment.candle) + ') ' + amount(segment.delta, adapter.volumeUnit) +
      ' · сегмент с ' + timestamp(segment.start) + ' · ' + amount(segment.cumulative, adapter.volumeUnit) + ' · сделка ' + timestamp(segment.latest);
  });
  const recolorPrice = () => chart?.applyOptions(themedChartStyle());
  window.addEventListener('cryptoscope-theme', recolorPrice);
  selection = { market, stop() {
    window.removeEventListener('cryptoscope-theme', recolorPrice);
    stopTrades();
    cvd.stop();
    cvdStatus.textContent = 'Обновление приостановлено';
    tradeRow.textContent = 'CVD · обновление приостановлено';
    controller.abort();
    clearTimeout(timer);
    closeSocket?.();
    resize?.disconnect();
    chart?.remove();
  } };

  const metrics = [
    ['Последние сделки', adapter.getTrades, snapshot => snapshot.trades.length ? snapshot.trades.length : null],
    ['CVD снимка сделок', adapter.getTrades, snapshot => snapshot.trades.length
      ? show(snapshot.trades.reduce((sum, trade) => sum + (trade.side === 'Buy' ? trade.quantity : -trade.quantity), 0), snapshot.unit)
      : '—'],
    ['OI', adapter.getOI, snapshot => show(snapshot.value, snapshot.unit)],
    ['Funding', adapter.getFunding, snapshot => snapshot.value === null ? '—' : show(snapshot.value * 100, '%')],
  ];
  const requests = new Map([[adapter.getTrades, tradesRequest]]);
  for (const [name, load, format] of metrics) {
    const row = text('li', name + ' · — · ' + sourceLabel);
    element('metrics').append(row);
    if (!requests.has(load)) requests.set(load, load(controller.signal));
    requests.get(load).then(snapshot => {
      if (active()) row.textContent = name + ' · ' + (format(snapshot) ?? '—') + ' · ' + sourceLabel + ' · ' + timestamp(snapshot.timestamp);
    }).catch(() => { if (active()) row.textContent = name + ' · недоступно · ' + sourceLabel; });
  }

  const step = adapter.priceStep;
  const host = element('chart');
  const volumeBar = row => ({ time: row.time, value: row.volume,
    color: row.close >= row.open ? 'rgba(131,169,149,.35)' : 'rgba(183,119,123,.35)' });
  let prices, volumes, average, rawBars = [], priceSource, priceTime, priceState = 'история';
  const displayPrice = value => value.toLocaleString('ru-RU', { maximumSignificantDigits: 9 });
  function paintPrice(fit) {
    if (!chart) return;
    const rows = groupPriceBars(rawBars, timeframe);
    cvd.setTimeframe(timeframe);
    cvd.setAxis(rows.map(row => row.time));
    prices.setData(rows);
    volumes.setData(rows.filter(row => row.volume != null).map(volumeBar));
    average.setData(movingAverage(rows, 7, timeframe * 60));
    if (fit) chart.timeScale().fitContent();
    cvd.setRange(chart.timeScale().getVisibleRange());
    status(priceState + ' · ' + timestamp(priceTime) + ' · объём: ' + show(priceSource));
    const last = rows.at(-1);
    element('ohlc').textContent = last
      ? ['O', 'H', 'L', 'C'].map((label, index) => label + ' ' + displayPrice(last[['open','high','low','close'][index]])).join(' · ')
      : 'O — · H — · L — · C —';
    const native = rawBars.at(-1);
    if (native) {
      const old = rawBars.find(bar => bar.time === native.time - 86400);
      const recentQuote = dayQuote && Math.abs(priceTime - dayQuote.timestamp) <= 900000 ? dayQuote : null;
      const day = recentQuote?.change ?? (old?.close > 0 ? (native.close / old.close - 1) * 100 : null);
      quotes.set(selectedKey, { price: displayPrice(native.close) + ' ' + (market.quote ?? ''),
        percent: day, change: day === null ? '—' : displayPrice(day) + '%' + (recentQuote ? '' : ' ≈'),
        source: adapter.source, type: market.type, time: priceTime });
      renderQuotes();
    }
    element('volume').textContent = show(last?.volume, priceSource);
    const change = last?.open > 0 ? (last.close / last.open - 1) * 100 : null;
    element('summary').textContent = change === null ? 'Нет непрерывной выборки для этого интервала.'
      : 'Изменение внутри свечи: ' + displayPrice(change) + '% · ' + sourceLabel + ' · ' + timestamp(priceTime);
    if (market.base === 'BTC' && last) {
      element('btc').textContent = displayPrice(last.close) + (market.quote ? ' ' + market.quote : '');
      element('btc-source').textContent = sourceLabel + ' · ' + priceState + ' · ' + timestamp(priceTime);
    }
  }
  redrawPrice = () => paintPrice(true);
  function retry(retryAt = 0) {
    if (!active()) return;
    clearTimeout(timer);
    closeSocket?.();
    closeSocket = null;
    if (tryFallback()) return;
    priceState = 'данные устарели · переподключение';
    quotes.delete(selectedKey);
    renderQuotes();
    status(priceState);
    element('summary').textContent = 'Последняя свеча устарела. Переподключение · ' + sourceLabel + '.';
    if (market.base === 'BTC') element('btc-source').textContent = sourceLabel + ' · данные устарели · ' + timestamp(priceTime);
    timer = setTimeout(connect, Math.max(delay, retryAt - Date.now()));
    delay = Math.min(delay * 2, 30000);
  }
  async function connect() {
    try {
      const snapshot = await adapter.getCandles(controller.signal);
      if (!active()) return;
      const latest = snapshot.candles.at(-1);
      if (!latest || Date.now() - latest.time * 1000 > 900000) throw Error('Missing or stale candles');
      if (!chart) {
        host.hidden = false;
        chart = window.LightweightCharts.createChart(host, { ...themedChartStyle(), width: host.clientWidth, height: host.clientHeight });
        chart.timeScale().subscribeVisibleTimeRangeChange(range => cvd.setRange(range));
        const priceFormat = step > 0 ? { type: 'price', minMove: step } : {
          type: 'custom', formatter: value => value.toLocaleString('ru-RU', { maximumSignificantDigits: 10 }),
        };
        prices = chart.addCandlestickSeries({ ...candleStyle, priceFormat });
        average = chart.addLineSeries({ color: '#c49bef', lineWidth: 1, priceLineVisible: false, lastValueVisible: false, title: 'MA 7' });
        volumes = chart.addHistogramSeries({ priceScaleId: 'volume', priceFormat: { type: 'volume' } });
        chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
        resize = new ResizeObserver(() => chart.applyOptions({ width: host.clientWidth, height: host.clientHeight }));
        resize.observe(host);
      }
      rawBars = snapshot.candles.slice();
      priceSource = snapshot.unit;
      priceTime = snapshot.timestamp;
      priceState = 'история';
      paintPrice(true);
      let lastTime = snapshot.candles.at(-1).time;
      let lastEvent = 0;
      const watch = () => {
        clearTimeout(timer);
        timer = setTimeout(retry, 30000);
      };
      closeSocket = adapter.streamCandles((candle, eventTime) => {
        if (!active() || candle.time < lastTime || !eventTime || eventTime <= lastEvent) return;
        if (candle.time > lastTime + 300) return retry();
        if (candle.time === lastTime) rawBars[rawBars.length - 1] = candle;
        else {
          rawBars.push(candle);
          if (rawBars.length > 600) rawBars.shift();
        }
        priceTime = eventTime;
        priceState = 'LIVE';
        paintPrice(false);
        lastTime = candle.time;
        lastEvent = eventTime;
        delay = 1000;
        watch();
      }, () => retry());
      watch();
    } catch (error) {
      if (active()) retry(error.retryAt);
    }
  }
  status('загрузка');
  connect();
}

function updateFavorite() {
  const button = element('favorite');
  const saved = favorites.has(selectedKey);
  button.disabled = !selectedKey;
  button.setAttribute('aria-pressed', String(saved));
  button.setAttribute('aria-label', saved ? 'Убрать из избранного' : 'Добавить в избранное');
  button.textContent = saved ? '★' : '☆';
}
element('favorite').addEventListener('click', () => {
  if (!selectedKey) return;
  if (favorites.has(selectedKey)) favorites.delete(selectedKey);
  else favorites.add(selectedKey);
  try { localStorage.setItem(favoritesKey, JSON.stringify([...favorites])); } catch { /* Session-only favorites. */ }
  updateFavorite();
  if (category === 'favorites') { offset = 0; render(); }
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
  if (!target) return;
  timeframe = Number(target.dataset.minutes);
  for (const button of element('timeframes').querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button === target));
  }
  redrawPrice?.();
});

element('search').addEventListener('input', () => {
  offset = 0;
  const query = element('search').value.trim().toLowerCase();
  if (query) {
    const exact = searchAssets(catalogue, query, { limit: Infinity, caps: marketCaps }).assets.filter(asset =>
      asset.ticker.toLowerCase() === query ||
      (asset.verified && asset.name.toLowerCase().split(' · ').includes(query)));
    const match = exact.find(asset => asset.verified) ?? (exact.length === 1 ? exact[0] : null);
    if (match && match.key !== selectedKey) choose(match);
  }
  render();
});
element('type').addEventListener('input', () => { if (selectedAsset) choose(selectedAsset); });
element('prev').addEventListener('click', () => { offset -= pageSize; render(); });
element('next').addEventListener('click', () => { offset += pageSize; render(); });
element('refresh').addEventListener('click', refresh);
document.addEventListener('visibilitychange', () => {
  if (!selection) return;
  if (document.hidden) {
    const { market } = selection;
    stopSelection();
    selection = { market, stop() {} };
    element('chart-status').textContent = 'Обновление приостановлено';
  } else if (selectedAsset) choose(selectedAsset);
});
window.addEventListener('pagehide', stopSelection);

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
fetch('./assets/market-cap-snapshot.json').then(response => response.ok ? response.json() : null).then(snapshot => {
  if (snapshot?.source === 'CoinGecko' && snapshot.currency === 'USD') {
    marketCaps = snapshot.assets ?? {};
    offset = 0;
    render();
  }
}).catch(() => { /* Catalogue remains usable without a cap snapshot. */ });
element('status').textContent = 'Сохранённые каталоги · проверьте время источника';
render();
if (document.body.hasAttribute('data-default-market')) {
  const initial = searchAssets(catalogue, 'bitcoin').assets.find(asset => asset.key === 'BTC');
  if (initial) choose(initial);
}
