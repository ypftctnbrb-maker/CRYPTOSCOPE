import { mountMarketSphere } from './market-sphere.mjs';

const figure = document.querySelector('.instrument-sphere');
const theme = document.querySelector('#theme');
const asset = document.querySelector('#asset');
const key = 'cryptoscope-theme-v1';

try {
  const saved = localStorage.getItem(key);
  if ([...theme.options].some(option => option.value === saved)) theme.value = saved;
} catch { /* The default is usable with storage disabled. */ }

function applyTheme() {
  document.documentElement.dataset.theme = theme.value;
  window.dispatchEvent(new Event('cryptoscope-theme'));
}

applyTheme();
const scene = mountMarketSphere(figure, figure.querySelector('.instrument-sphere-logo'), { referenceWaves: true, showTicker: false });
if (scene.animated) figure.dataset.animated = 'true';
const search = document.querySelector('#asset-search');
const status = document.querySelector('#asset-status');
const logo = figure.querySelector('.instrument-sphere-logo');
const localMarks = { BTC: 'Bitcoin', ETH: 'Ethereum', SOL: 'Solana' };
const entries = new Map(Object.entries(localMarks).map(([ticker, name]) => [ticker, { name }]));
let selected = '';
let assetVersion = 0;

function renderOptions() {
  const query = search.value.trim().toLowerCase();
  const matches = [...entries].filter(([ticker, info]) =>
    ticker.toLowerCase().includes(query) || info.name?.toLowerCase().includes(query));
  matches.sort(([a], [b]) =>
    Number(b.toLowerCase() === query) - Number(a.toLowerCase() === query) || a.localeCompare(b));
  const visible = matches.slice(0, 75);
  if (selected && !visible.some(([ticker]) => ticker === selected)) visible.unshift([selected, entries.get(selected)]);
  asset.replaceChildren(new Option('Без монеты', ''), ...visible.map(([ticker, info]) =>
    new Option(info.name && info.name !== ticker ? ticker + ' · ' + info.name : ticker, ticker)));
  asset.value = selected;
  if (!selected) status.textContent = matches.length > 75 ? 'Уточните поиск, чтобы сузить список.' :
    matches.length ? '' : 'Монеты не найдены.';
}

async function loadCatalogue() {
  const load = async url => {
    const response = await fetch(url);
    if (!response.ok) throw new Error('Catalogue unavailable');
    return response.json();
  };
  try {
    const { catalogue } = await load('./assets/venue-catalogue.json');
    const index = await load('./assets/graphics-logo-index.json').catch(() => ({}));
    for (const scopes of Object.values(catalogue)) {
      for (const scope of scopes) {
        for (const market of scope.markets) {
          const ticker = market.base?.toUpperCase();
          if (ticker && !entries.has(ticker)) entries.set(ticker, Object.hasOwn(index, ticker) ? index[ticker] : {});
        }
      }
    }
    applySearch();
  } catch {
    status.textContent = 'Каталог сейчас недоступен.';
  }
}

function selectAsset(ticker) {
  if (selected === ticker) return;
  selected = ticker;
  const version = ++assetVersion;
  const info = entries.get(selected);
  const native = Object.hasOwn(localMarks, selected);
  scene.select(selected ? (native ? { base: selected, id: selected + '-USDT', venue: 'okx' } : { base: selected }) : null);
  status.textContent = selected && !native && !info?.id ? 'Подтверждённого логотипа нет.' : '';
  if (!info?.id || native || !/^[a-z0-9-]+$/.test(info.id)) return;
  const img = new Image();
  img.alt = '';
  img.className = 'catalogue-coin-logo';
  img.referrerPolicy = 'no-referrer';
  img.onload = () => {
    if (version === assetVersion) logo.replaceChildren(img);
  };
  img.onerror = () => {
    if (version === assetVersion) status.textContent = 'Логотип сейчас недоступен.';
  };
  img.src = 'https://static.coinpaprika.com/coin/' + info.id + '/logo.png';
}

function applySearch() {
  const query = search.value.trim().toLowerCase();
  const ticker = query.toUpperCase();
  const aliases = { 'биткоин': 'BTC', 'эфириум': 'ETH', 'солана': 'SOL' };
  const exactNames = [...entries].filter(([, entry]) => entry.name?.toLowerCase() === query);
  const match = entries.has(ticker) ? ticker :
    (aliases[query] ?? (exactNames.length === 1 ? exactNames[0][0] : ''));
  if (match) selectAsset(match);
  renderOptions();
  asset.value = selected;
}

asset.addEventListener('change', () => selectAsset(asset.value));
search.addEventListener('input', applySearch);
renderOptions();
loadCatalogue();
theme.addEventListener('change', () => {
  applyTheme();
  try { localStorage.setItem(key, theme.value); } catch { /* Session-only. */ }
});
