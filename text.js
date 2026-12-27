/* Theme button of the text pages; the home page has its own in scene.js. */
(() => {
  const root = document.documentElement;
  const button = document.getElementById('light');
  if (!button) return;
  const dark = matchMedia('(prefers-color-scheme: dark)');
  const paint = () => {
    const t = root.dataset.theme;
    if (t) document.querySelectorAll('meta[name=theme-color]').forEach((m) => { m.content = t === 'dark' ? '#15211C' : '#F3F6F2'; });
  };
  button.addEventListener('click', () => {
    const now = root.dataset.theme || (dark.matches ? 'dark' : 'light');
    const t = now === 'dark' ? 'light' : 'dark';
    root.dataset.theme = t;
    try { localStorage.setItem('theme', t); } catch { /* private mode */ }
    paint();
  });
  paint();
})();
