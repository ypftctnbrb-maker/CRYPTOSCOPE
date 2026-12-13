const themes = [
  ['lilac', 'Сиреневая'],
  ['green', 'Зелёная'],
  ['blue', 'Синяя'],
];

export function mountThemeButton(button, storagePrefix = '') {
  const storageKey = storagePrefix + 'cryptoscope-theme-v1';
  let current = 0;
  try {
    const saved = localStorage.getItem(storageKey);
    current = Math.max(0, themes.findIndex(([id]) => id === saved));
  } catch { /* Use the default if storage is unavailable. */ }

  function apply() {
    const [id, label] = themes[current];
    const [, nextLabel] = themes[(current + 1) % themes.length];
    document.documentElement.dataset.theme = id;
    button.setAttribute('aria-label', 'Сменить тему. Текущая: ' + label + '. Следующая: ' + nextLabel);
    try { localStorage.setItem(storageKey, id); } catch { /* Session-only. */ }
    window.dispatchEvent(new Event('cryptoscope-theme'));
  }
  button.addEventListener('click', () => {
    current = (current + 1) % themes.length;
    apply();
  });
  apply();
}
