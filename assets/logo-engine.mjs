const cache = new Map();
const maxCached = 48;

function loadLogo(entry) {
  const url = entry.local ? new URL('./market-logos/' + entry.id + '.svg', import.meta.url).href :
    'https://static.coinpaprika.com/coin/' + entry.id + '/logo.png';
  if (cache.has(url)) return cache.get(url);
  const load = new Promise((resolve, reject) => {
    const image = new Image();
    image.referrerPolicy = 'no-referrer';
    image.onload = () => resolve(image);
    image.onerror = reject;
    image.src = url;
  });
  cache.set(url, load);
  if (cache.size > maxCached) cache.delete(cache.keys().next().value);
  load.catch(() => { if (cache.get(url) === load) cache.delete(url); });
  return load;
}

export function createLogoEngine(host, status, load = loadLogo) {
  let selection = 0;
  return async (entry, ticker) => {
    const version = ++selection;
    host.replaceChildren();
    host.dataset.asset = ticker ?? '';
    host.dataset.logo = '';
    host.removeAttribute('data-logo-state');
    status.textContent = '';
    if (!ticker) return;

    const unavailable = () => {
      host.dataset.logoState = 'unavailable';
      status.textContent = 'Логотип недоступен · ' + ticker;
    };
    if (!entry) { unavailable(); return; }
    try {
      const loaded = await load(entry);
      if (selection !== version) return;
      const image = loaded.cloneNode();
      image.alt = '';
      if (!entry.local) image.className = 'catalogue-coin-logo';
      host.dataset.logo = entry.id;
      host.append(image);
    } catch {
      if (selection === version) unavailable();
    }
  };
}
