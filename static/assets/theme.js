// Colour theme for every page: dark by default, light when chosen with the "Dark mode" switch in
// the front page's menu, remembered per browser. Loaded in <head> before the stylesheet, so the
// page paints in the right theme. map.js and cube.js read WorldlineTheme.dark and redraw on change.
(() => {
  const KEY = 'worldlines-theme';
  const root = document.documentElement;
  const listeners = [];

  function stored() {
    try { return localStorage.getItem(KEY) === 'light' ? 'light' : 'dark'; } catch { return 'dark'; }
  }

  function apply(theme) {
    if (root.dataset.theme === theme) return;
    root.dataset.theme = theme;
    document.getElementById('theme-toggle')?.setAttribute('aria-pressed', String(theme === 'dark'));
    for (const listener of listeners) listener();
  }

  root.dataset.theme = stored();

  window.WorldlineTheme = {
    get dark() { return root.dataset.theme === 'dark'; },
    set(theme) {
      try { localStorage.setItem(KEY, theme); } catch { /* storage blocked */ }
      apply(theme);
    },
    onChange(listener) { listeners.push(listener); },
  };

  document.addEventListener('DOMContentLoaded', () => {
    const toggle = document.getElementById('theme-toggle');
    if (!toggle) return;
    toggle.setAttribute('aria-pressed', String(WorldlineTheme.dark));
    toggle.addEventListener('click', () => WorldlineTheme.set(WorldlineTheme.dark ? 'light' : 'dark'));
  });
  // A page restored by Back may have been left before the theme changed elsewhere.
  window.addEventListener('pageshow', (event) => {
    if (event.persisted) apply(stored());
  });
})();
