// The app's look on this computer: its theme (src/themes.css), density and text size, chosen in Settings,
// Look and text, and kept in this PC's app storage. Set on <html> before the first paint, so the app
// never flashes the default first. The window's own buttons (drawn by Windows) follow the theme.
import { api, unwrap } from './api';
import { TEXT_SIZES, THEMES, type Density, type TextSize, type ThemeId } from './themeList';

export { TEXT_SIZES, THEMES, type Density, type TextSize, type ThemeId, type ThemeInfo } from './themeList';

const THEME_KEY = 'nightport.theme';
const DENSITY_KEY = 'nightport.density';
const TEXT_KEY = 'nightport.text-size';

export function savedTheme(): ThemeId {
  const v = localStorage.getItem(THEME_KEY);
  return THEMES.some((t) => t.id === v) ? (v as ThemeId) : 'default';
}

export function savedDensity(): Density {
  return localStorage.getItem(DENSITY_KEY) === 'compact' ? 'compact' : 'comfortable';
}

export function savedTextSize(): TextSize {
  const v = localStorage.getItem(TEXT_KEY) as TextSize;
  return TEXT_SIZES.includes(v) ? v : 'normal';
}

function paintTheme(id: ThemeId): void {
  if (id === 'default') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = id;
}

function paintDensity(d: Density): void {
  if (d === 'compact') document.documentElement.dataset.density = 'compact';
  else delete document.documentElement.dataset.density;
}

function paintTextSize(s: TextSize): void {
  if (s === 'normal') delete document.documentElement.dataset.text;
  else document.documentElement.dataset.text = s;
}

/** The window's own buttons (minimize, maximize, close) in this theme's top bar color. Main window only. */
function paintTitleBar(id: ThemeId): void {
  const t = THEMES.find((x) => x.id === id) ?? THEMES[0]!;
  if (!api?.app?.setTitleBarColors) return;
  void unwrap(api.app.setTitleBarColors({ color: t.chrome, symbolColor: t.symbol })).catch(() => undefined);
}

/** At start: the saved theme, density and text size, before the first paint. */
export function initAppearance({ titleBar }: { titleBar: boolean }): void {
  paintTheme(savedTheme());
  paintDensity(savedDensity());
  paintTextSize(savedTextSize());
  if (titleBar && savedTheme() !== 'default') paintTitleBar(savedTheme());
  // Another window (Quick Ask) follows a change made in Settings.
  window.addEventListener('storage', (e) => {
    if (e.key === THEME_KEY) paintTheme(savedTheme());
    if (e.key === DENSITY_KEY) paintDensity(savedDensity());
    if (e.key === TEXT_KEY) paintTextSize(savedTextSize());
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

export function setTextSize(s: TextSize): void {
  localStorage.setItem(TEXT_KEY, s);
  paintTextSize(s);
}
