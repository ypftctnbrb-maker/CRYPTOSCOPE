const cache = new Map();
const maxCached = 48;

const logoUrl = file => new URL('./market-logos/' + file, import.meta.url).href;

function loadLogo(entry) {
  const url = logoUrl(entry.emblem);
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

export function createLogoEngine(host, status, load = loadLogo, { showTicker = true } = {}) {
  let selection = 0;
  return async (entry, ticker) => {
    const version = ++selection;
    host.replaceChildren();
    host.dataset.asset = ticker ?? '';
    host.dataset.logo = '';
    host.removeAttribute('data-logo-state');
    status.textContent = '';
    if (!ticker) return;
    if (showTicker) host.textContent = ticker;
    host.dataset.logoState = 'loading';

    const unavailable = () => {
      host.dataset.logoState = 'unavailable';
      status.textContent = 'Логотип недоступен · ' + ticker;
    };
    if (!entry?.license || !/^[a-z0-9-]+-emblem\.svg$/.test(entry.emblem ?? '')) { unavailable(); return; }
    try {
      const loaded = await load(entry);
      if (selection !== version) return;
      const image = loaded.cloneNode();
      image.alt = '';
      const emblem = host.ownerDocument.createElement('span');
      emblem.className = 'sphere-emblem';
      emblem.style.setProperty('--coin-emblem', 'url("' + logoUrl(entry.emblem) + '")');
      emblem.append(image);
      host.dataset.logo = entry.id;
      host.removeAttribute('data-logo-state');
      host.replaceChildren(emblem);
    } catch {
      if (selection === version) unavailable();
    }
  };
}
