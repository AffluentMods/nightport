// The themes Settings offers (src/themes.css holds their colors). No window or Electron imports, so
// a unit test can check these hex values against the CSS.
export type ThemeId = 'default' | 'light' | 'midnight' | 'graphite' | 'black' | 'frost' | 'violet' | 'ember';
export type Density = 'comfortable' | 'compact';
export const TEXT_SIZES = ['small', 'normal', 'large', 'larger'] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

export interface ThemeInfo {
  id: ThemeId;
  name: string;
  /** For its card: the page, the sidebar, a raised card and the brand color. */
  page: string;
  chrome: string;
  raised: string;
  brand: string;
  /** The window buttons' color on this theme. */
  symbol: string;
}

/** Hex values computed from each theme's OKLCH colors (scripts/check-contrast.mjs checks those). */
export const THEMES: readonly ThemeInfo[] = [
  {
    id: 'default',
    name: 'Nightport matte',
    page: '#0e0f13',
    chrome: '#13151b',
    raised: '#181b23',
    brand: '#a4acfd',
    symbol: '#bababa',
  },
  {
    id: 'midnight',
    name: 'Midnight navy',
    page: '#0e1523',
    chrome: '#141a29',
    raised: '#19202f',
    brand: '#47d2e8',
    symbol: '#b7becb',
  },
  {
    id: 'graphite',
    name: 'Graphite',
    page: '#1b1715',
    chrome: '#211d1a',
    raised: '#272320',
    brand: '#f4a25c',
    symbol: '#c0b9b4',
  },
  {
    id: 'black',
    name: 'True black',
    page: '#070707',
    chrome: '#0d0d0d',
    raised: '#141414',
    brand: '#a4acfd',
    symbol: '#b7b7b7',
  },
  {
    id: 'frost',
    name: 'Frost',
    page: '#18232d',
    chrome: '#1e2934',
    raised: '#242f3a',
    brand: '#7fcbde',
    symbol: '#c3cbd4',
  },
  {
    id: 'violet',
    name: 'Violet night',
    page: '#181625',
    chrome: '#1e1c2b',
    raised: '#242232',
    brand: '#d19ff5',
    symbol: '#bdbcca',
  },
  {
    id: 'ember',
    name: 'Ember',
    page: '#1c181b',
    chrome: '#221e20',
    raised: '#282426',
    brand: '#f4d660',
    symbol: '#c0bdb7',
  },
  {
    id: 'light',
    name: 'Daylight',
    page: '#f9fafc',
    chrome: '#eef0f4',
    raised: '#fdfdfe',
    brand: '#424db2',
    symbol: '#404249',
  },
];
