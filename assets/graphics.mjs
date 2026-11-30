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
const scene = mountMarketSphere(figure, figure.querySelector('.instrument-sphere-logo'), { referenceWaves: true });
if (scene.animated) figure.dataset.animated = 'true';
asset.addEventListener('change', () => {
  const base = asset.value;
  scene.select(base ? { base, id: base + '-USDT', venue: 'okx' } : null);
});
theme.addEventListener('change', () => {
  applyTheme();
  try { localStorage.setItem(key, theme.value); } catch { /* Session-only. */ }
});
