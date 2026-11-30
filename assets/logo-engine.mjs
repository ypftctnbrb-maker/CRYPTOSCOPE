const cache = new Map();
const maxCached = 48;

const logoUrl = file => new URL('./market-logos/' + file, import.meta.url).href;

function loadLogo(entry) {
  const url = logoUrl(entry.file);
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
    host.style.removeProperty('--coin-emblem');
    host.dataset.asset = ticker ?? '';
    host.dataset.logo = '';
    host.removeAttribute('data-logo-state');
    status.textContent = '';
    if (!ticker) return;

    const unavailable = () => {
      host.dataset.logoState = 'unavailable';
      host.textContent = ticker;
      status.textContent = 'Логотип недоступен · ' + ticker;
    };
    if (!entry?.license || !/^[a-z0-9-]+\.svg$/.test(entry.file ?? '')) { unavailable(); return; }
    try {
      const loaded = await load(entry);
      if (selection !== version) return;
      const image = loaded.cloneNode();
      image.alt = '';
      host.style.setProperty('--coin-emblem', 'url("' + logoUrl(entry.file) + '")');
      host.dataset.logo = entry.id;
      host.append(image);
    } catch {
      if (selection === version) unavailable();
    }
  };
}
