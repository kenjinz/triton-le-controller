// Light/dark theme: the owner's choice ('light' | 'dark'), or null to follow the Windows setting.

export const resolveTheme = (choice, prefersDark) => choice ?? (prefersDark ? 'dark' : 'light');

export const toggledChoice = shown => (shown === 'dark' ? 'light' : 'dark');

export function applyTheme(doc, shown) {
  doc.documentElement.dataset.theme = shown;
  const btn = doc.getElementById('theme-toggle');
  if (!btn) return;
  const label = shown === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
  btn.textContent = shown === 'dark' ? '☀' : '☾';
  btn.title = label;
  btn.setAttribute('aria-label', label);
}

// Applies the theme now and again whenever Windows switches, as long as no theme was chosen.
// `media` is matchMedia('(prefers-color-scheme: dark)'); apply() re-applies after the choice changes.
export function watchTheme({ doc, media, getChoice }) {
  let shown;
  const apply = () => { shown = resolveTheme(getChoice(), Boolean(media?.matches)); applyTheme(doc, shown); };
  media?.addEventListener?.('change', () => { if (getChoice() === null) apply(); });
  apply();
  return { apply, shown: () => shown };
}
