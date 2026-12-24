// The app's look on this computer: its theme (src/themes.css) and density, chosen in Settings,
// Appearance, and kept in this PC's app storage. Set on <html> before the first paint, so the app
// never flashes the default first. The window's own buttons (drawn by Windows) follow the theme.
import { api, unwrap } from './api';
import { THEMES, type Density, type ThemeId } from './themeList';

export { THEMES, type Density, type ThemeId, type ThemeInfo } from './themeList';

const THEME_KEY = 'nightport.theme';
const DENSITY_KEY = 'nightport.density';

export function savedTheme(): ThemeId {
  const v = localStorage.getItem(THEME_KEY);
  return THEMES.some((t) => t.id === v) ? (v as ThemeId) : 'default';
}

export function savedDensity(): Density {
  return localStorage.getItem(DENSITY_KEY) === 'compact' ? 'compact' : 'comfortable';
}

function paintTheme(id: ThemeId): void {
  if (id === 'default') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = id;
}

function paintDensity(d: Density): void {
  if (d === 'compact') document.documentElement.dataset.density = 'compact';
  else delete document.documentElement.dataset.density;
}

/** The window's own buttons (minimize, maximize, close) in this theme's top bar color. Main window only. */
function paintTitleBar(id: ThemeId): void {
  const t = THEMES.find((x) => x.id === id) ?? THEMES[0]!;
  if (!api?.app?.setTitleBarColors) return;
  void unwrap(api.app.setTitleBarColors({ color: t.chrome, symbolColor: t.symbol })).catch(() => undefined);
}

/** At start: the saved theme and density, before the first paint. */
export function initAppearance({ titleBar }: { titleBar: boolean }): void {
  paintTheme(savedTheme());
  paintDensity(savedDensity());
  if (titleBar && savedTheme() !== 'default') paintTitleBar(savedTheme());
  // Another window (Quick Ask) follows a change made in Settings.
  window.addEventListener('storage', (e) => {
    if (e.key === THEME_KEY) paintTheme(savedTheme());
    if (e.key === DENSITY_KEY) paintDensity(savedDensity());
  });
}

export function setTheme(id: ThemeId): void {
  localStorage.setItem(THEME_KEY, id);
  paintTheme(id);
  paintTitleBar(id);
}

export function setDensity(d: Density): void {
  localStorage.setItem(DENSITY_KEY, d);
  paintDensity(d);
}
