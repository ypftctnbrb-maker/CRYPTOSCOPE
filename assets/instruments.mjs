import { mountThemeButton } from './workspace-theme.mjs';
import { resolveLogo } from './logo-resolver.mjs';
import { createLogoEngine } from './logo-engine.mjs';
import { venueNames, reconcileScopes, searchAssets, rankAssetSources, refreshCatalogue } from './venue-catalogue.mjs';
import { bybitAdapter } from './bybit-market.mjs';
import { okxAdapter, resolveOkxContract } from './okx-market.mjs';
import { hyperliquidAdapter } from './hyperliquid-market.mjs';
import { bitfinexAdapter } from './bitfinex-market.mjs';
import { mexcAdapter } from './mexc-market.mjs';
import { candleStyle, themedChartStyle, groupPriceBars, movingAverage, initialPriceRange, prependPriceBars } from './instrument-charts.mjs';
import { aggregateCvd } from './numeric-cvd.mjs';

const element = id => document.getElementById('instrument-' + id);
const sentimentLabels = {
  'Extreme Fear': ['extreme-fear', 'Крайний страх', 'M9 16q3-4 6 0'],
  Fear: ['fear', 'Страх', 'M9 16q3-4 6 0'],
  Neutral: ['neutral', 'Нейтрально', 'M9 15h6'],
  Greed: ['greed', 'Жадность', 'M9 14q3 4 6 0'],
  'Extreme Greed': ['extreme-greed', 'Крайняя жадность', 'M9 14q3 4 6 0'],
};
const dayMs = 86400000;

function readSentimentEntry(entry) {
  if (!/^\d{1,3}$/.test(entry?.value ?? '') || !/^\d{10}$/.test(entry?.timestamp ?? '')) return null;
  const value = Number(entry.value);
  if (value > 100) return null;
  return { value, time: Number(entry.timestamp) * 1000 };
}

async function loadFearGreed() {
  const statusEl = element('fear-greed-status');
  try {
    const response = await fetch('https://api.alternative.me/fng/?limit=2', {
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw Error('Index unavailable');
    const { data, metadata } = await response.json();
    const current = readSentimentEntry(data?.[0]);
    const classification = data?.[0]?.value_classification;
    if (metadata?.error || !current || !Object.hasOwn(sentimentLabels, classification)) {
      throw Error('Invalid index');
    }
    const { value, time } = current;
    const age = Date.now() - time;
    if (age < -300000 || age > 2 * dayMs) throw Error('Stale index');

    const [sentiment, label, mouth] = sentimentLabels[classification];
    document.getElementById('fear-and-greed').dataset.sentiment = sentiment;
    element('fear-greed').textContent = String(value);
    statusEl.textContent = label;
    element('fear-greed-mouth').setAttribute('d', mouth);
    const timestamp = new Date(time).toISOString();
    const timeEl = element('fear-greed-time');
    timeEl.dateTime = timestamp;
    timeEl.textContent = 'Обновлено ' + timestamp.slice(8, 10) + '.' + timestamp.slice(5, 7) + '.' +
      timestamp.slice(0, 4) + ', ' + timestamp.slice(11, 16) + ' UTC';
    timeEl.hidden = false;

    const needle = element('fear-greed-needle');
    needle.setAttribute('transform', 'rotate(' + (225 + value * 2.7) + ' 124 124)');
    needle.removeAttribute('hidden');
    const sector = element('fear-greed-sector');
    const band = Math.min(4, Math.floor(value / 20));
    sector.setAttribute('transform', 'rotate(' + (135 + band * 54) + ' 124 124)');
    sector.removeAttribute('hidden');

    const previous = readSentimentEntry(data?.[1]);
    if (previous && Math.abs(time - previous.time - dayMs) <= 2 * 3600000) {
      const delta = value - previous.value;
      const deltaEl = element('fear-greed-delta');
      deltaEl.dataset.trend = delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat';
      deltaEl.textContent = delta > 0 ? '▲ +' + delta : delta < 0 ? '▼ −' + Math.abs(delta) : '0';
    }
  } catch {
    statusEl.textContent = 'Индекс недоступен';
  }
}

void loadFearGreed();
mountThemeButton(element('theme'));

const stage = element('sphere');
const showLogo = createLogoEngine(element('sphere-logo'), element('logo-status'));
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

const minCapUsd = 1_000_000;
const qualifiedNote = element('category-note').textContent;
const metricRows = Array.from(element('metrics').children, row => ({
  value: row.querySelector('span'), time: row.querySelector('small'),
}));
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
      : category === 'all' ? qualifiedNote
        : '';
  const { total, assets, hiddenUnverified } = searchAssets(catalogue, element('search').value, {
    offset, limit: pageSize, only, caps: marketCaps, minCapUsd,
  });
  element('count').title = 'Без подтверждённого ID: ' + hiddenUnverified + ' инструментов';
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
      logo.src = './assets/market-logos/' + asset.logo;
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

const cvdPeriod = element('cvd-period');
const cvdValue = element('cvd-value');
const cvdStatus = element('cvd-status');
let cvdController, cvdTimer, cvdSample;

function renderCvd() {
  cvdValue.textContent = '—';
  const period = cvdPeriod.selectedOptions[0].textContent;
  if (!cvdSample) {
    cvdStatus.textContent = period + ' · ожидание сделок';
    return;
  }
  const { type, sources, candidates, end } = cvdSample;
  const start = end - Number(cvdPeriod.value) * 1000;
  const { value, venues } = aggregateCvd(sources, type, start, end);
  if (value !== null) cvdValue.textContent = value.toLocaleString('ru-RU', {
    signDisplay: 'always', maximumFractionDigits: 2,
  }) + ' USD';
  let coverage = 'неполная выборка сделок';
  if (!candidates) coverage = 'нет подходящих рынков с котировкой в USD';
  else if (!sources.length) coverage = 'источники сделок в USD недоступны';
  else if (value === null) coverage = 'нет сопоставимых сделок в USD за период';
  cvdStatus.textContent = [period, marketLabel(type), coverage,
    venues + ' из 5 источников', new Date(start).toISOString() + ' — ' + new Date(end).toISOString()].join(' · ');
}

function stopCvd() {
  cvdController?.abort();
  clearTimeout(cvdTimer);
  cvdSample = null;
}

function startCvd(asset, type) {
  stopCvd();
  renderCvd();
  const controller = new AbortController();
  cvdController = controller;
  const markets = new Map();
  for (const market of rankAssetSources(asset, type)) {
    if (market.quote === 'USD' && Object.hasOwn(adapters, market.venue) && !markets.has(market.venue)) {
      markets.set(market.venue, market);
    }
  }
  async function refreshCvd() {
    const end = Date.now();
    const outcomes = await Promise.allSettled([...markets.values()].map(async market => {
      const instrument = market.venue === 'okx' && type === 'perp'
        ? await resolveOkxContract(market, controller.signal) : market;
      return { market, snapshot: await adapters[market.venue](instrument).getTrades(controller.signal) };
    }));
    if (controller.signal.aborted) return;
    cvdSample = { type, end, candidates: markets.size,
      sources: outcomes.flatMap(result => result.status === 'fulfilled' ? [result.value] : []) };
    renderCvd();
    if (markets.size) cvdTimer = setTimeout(refreshCvd, 30000);
  }
  void refreshCvd();
}
cvdPeriod.addEventListener('change', renderCvd);

function choose(asset) {
  if (selectedAsset?.key !== asset.key) {
    void showLogo(resolveLogo({ canonicalId: asset.canonicalId }), asset.markets[0].base);
  }
  selectedAsset = asset;
  selectedKey = asset.key;
  const ranked = rankAssetSources(asset, element('type').value);
  const [market, ...alternatives] = ranked;
  startCvd(asset, market?.type ?? element('type').value);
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
  quotes.delete(selectedKey);
  renderQuotes();
  element('source').textContent = fallback ? 'Смена источника' : 'Автоматический выбор источника';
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
  element('detail').dataset.marketSelected = '';
  element('title').textContent = selectedAsset.ticker + (selectedAsset.verified ? ' · ' + selectedAsset.name.split(' · ')[0] : '');
  for (const { value, time } of metricRows) {
    value.textContent = ' · —';
    time.textContent = '';
  }
  element('chart').hidden = true;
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
  element('source').textContent = sourceLabel + (fallback ? ' · смена источника' : ' · источник выбран автоматически');
  let chart, resize, closeSocket, timer, delay = 1000;
  const status = message => { element('chart-status').textContent = sourceLabel + ' · ' + (timeframe === 5 ? '5m' : timeframe + 'm из 5m · текущий интервал неполный') + ' · ' + message; };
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
    closeSocket?.();
    resize?.disconnect();
    chart?.remove();
  } };

  const metrics = [
    [adapter.getTrades, snapshot => snapshot.trades.length || '—'],
    [adapter.getOI, snapshot => show(snapshot.value, snapshot.unit)],
    [adapter.getFunding, snapshot => snapshot.value === null ? '—' : show(snapshot.value * 100, '%')],
  ];
  const requests = new Map();
  for (const [index, [load, format]] of metrics.entries()) {
    const { value, time } = metricRows[index];
    value.textContent = ' · — · ' + sourceLabel;
    if (!requests.has(load)) requests.set(load, load(controller.signal));
    requests.get(load).then(snapshot => {
      if (!active()) return;
      value.textContent = ' · ' + format(snapshot) + ' · ' + sourceLabel;
      time.textContent = timestamp(snapshot.timestamp);
    }).catch(() => { if (active()) value.textContent = ' · недоступно · ' + sourceLabel; });
  }

  const step = adapter.priceStep;
  const host = element('chart');
  const volumeBar = row => ({ time: row.time, value: row.volume,
    color: row.close >= row.open ? 'rgba(131,169,149,.35)' : 'rgba(183,119,123,.35)' });
  let prices, volumes, average, rawBars = [], priceSource, priceTime, priceState = 'история';
  let renderedRows = [], loadingOlder = false, exhausted = false, nextHistoryAt = 0;
  let hovered;
  const periodLabel = () => element('timeframes').querySelector('[aria-pressed="true"]')?.textContent ?? '5м';

  const displayPrice = value => value.toLocaleString('ru-RU', { maximumSignificantDigits: 9 });
  function renderOhlc(row) {
    element('ohlc').textContent = row
      ? ['O', 'H', 'L', 'C'].map((label, i) => label + ' ' + displayPrice(row[['open', 'high', 'low', 'close'][i]])).join(' · ')
      : 'O — · H — · L — · C —';
  }
  async function loadOlder(range) {
    if (!range || range.from > 3 || !active() || loadingOlder || exhausted || !rawBars.length ||
        !adapter.getOlderCandles || rawBars.length >= 3000 || Date.now() < nextHistoryAt) return;
    loadingOlder = true;
    const start = rawBars[0].time;
    try {
      const older = await adapter.getOlderCandles(start, controller.signal);
      if (!active() || rawBars[0]?.time !== start) return;
      const merged = prependPriceBars(rawBars, older);
      exhausted = merged.length === rawBars.length;
      if (exhausted) return;
      const viewport = chart.timeScale().getVisibleLogicalRange();
      const anchor = renderedRows[0]?.time;
      rawBars = merged;
      paintPrice(false);
      const shift = renderedRows.findIndex(row => row.time === anchor);
      if (viewport && shift > 0) chart.timeScale().setVisibleLogicalRange({
        from: viewport.from + shift, to: viewport.to + shift,
      });
    } catch (error) {
      nextHistoryAt = Math.max(Date.now() + 5000, error.retryAt ?? 0);
    } finally {
      loadingOlder = false;
    }
  }
  function paintPrice(fit) {
    if (!chart) return;
    const rows = groupPriceBars(rawBars, timeframe);
    renderedRows = rows;
    prices.setData(rows);
    volumes.setData(rows.filter(row => row.volume != null).map(volumeBar));
    average.setData(movingAverage(rows, 7, timeframe * 60));
    if (fit && rows.length) chart.timeScale().setVisibleLogicalRange(initialPriceRange(rows.length, host.clientWidth));
    status(rows.length ? priceState + ' · ' + timestamp(priceTime) + ' · объём: ' + show(priceSource)
      : periodLabel() + ' · недостаточно истории для свечи этого интервала');
    const last = rows.at(-1);
    renderOhlc(hovered ?? last);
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
  redrawPrice = () => { hovered = null; paintPrice(true); };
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
        chart = window.LightweightCharts.createChart(host, { ...themedChartStyle(), width: host.clientWidth, height: host.clientHeight,
          timeScale: { barSpacing: 11, minBarSpacing: 3, rightOffset: 2 },
          handleScale: { pinch: true, mouseWheel: true, axisPressedMouseMove: true },
          handleScroll: { horzTouchDrag: true, vertTouchDrag: false, mouseWheel: true, pressedMouseMove: true },
        });
        const priceFormat = step > 0 ? { type: 'price', minMove: step } : {
          type: 'custom', formatter: value => value.toLocaleString('ru-RU', { maximumSignificantDigits: 10 }),
        };
        prices = chart.addCandlestickSeries({ ...candleStyle, priceFormat, lastValueVisible: true });
        chart.subscribeCrosshairMove(event => {
          hovered = event.seriesData.get(prices);
          renderOhlc(hovered ?? renderedRows.at(-1));
        });
        chart.timeScale().subscribeVisibleLogicalRangeChange(loadOlder);
        average = chart.addLineSeries({ color: '#c49bef', lineWidth: 1, priceLineVisible: false, lastValueVisible: false, title: 'MA 7' });
        volumes = chart.addHistogramSeries({ priceScaleId: 'volume', priceFormat: { type: 'volume' } });
        chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
        resize = new ResizeObserver(() => chart.applyOptions({ width: host.clientWidth, height: host.clientHeight }));
        resize.observe(host);
      }
      const fresh = snapshot.candles.slice();
      if (rawBars.length && fresh[0].time <= rawBars.at(-1).time + 300) {
        rawBars = prependPriceBars(fresh, rawBars);
      } else {
        rawBars = fresh;
        exhausted = false;
      }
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
          if (rawBars.length > 3000) rawBars.shift();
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
    const exact = searchAssets(catalogue, query, { limit: Infinity, caps: marketCaps, minCapUsd }).assets.filter(asset =>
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
    stopCvd();
    cvdValue.textContent = '—';
    cvdStatus.textContent = 'Обновление приостановлено';
    selection = { market, stop() {} };
    element('chart-status').textContent = 'Обновление приостановлено';
  } else if (selectedAsset) choose(selectedAsset);
});
window.addEventListener('pagehide', () => { stopSelection(); stopCvd(); });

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
render();
if (document.body.hasAttribute('data-default-market')) {
  const initial = searchAssets(catalogue, 'bitcoin', { caps: marketCaps, minCapUsd }).assets.find(asset => asset.key === 'BTC');
  if (initial) choose(initial);
}
