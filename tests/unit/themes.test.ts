import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { THEMES } from '../../src/themeList';

// The theme cards and the window buttons use hex values (src/theme.ts); the app uses the OKLCH
// colors in src/themes.css and styles.css. They must say the same, or a card shows one color and
// the app another.
const ROOT = path.resolve(__dirname, '..', '..');

function toHex([L, C, H]: number[]): string {
  const h = (H! * Math.PI) / 180;
  const a = C! * Math.cos(h);
  const b = C! * Math.sin(h);
  const l = (L! + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L! - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L! - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return `#${[
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
    .map((v) => {
      const c = Math.min(1, Math.max(0, v));
      return Math.round((c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055) * 255)
        .toString(16)
        .padStart(2, '0');
    })
    .join('')}`;
}

function pick(block: string, key: string): number[] | null {
  const m = new RegExp(String.raw`--color-${key}:\s*oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)`).exec(block);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

describe('themes', () => {
  const base = readFileSync(path.join(ROOT, 'src', 'styles.css'), 'utf8');
  const root = base.slice(base.indexOf(':root'), base.indexOf('\n}', base.indexOf(':root')));
  const css = readFileSync(path.join(ROOT, 'src', 'themes.css'), 'utf8');
  const blocks = new Map<string, string>();
  for (const m of css.matchAll(/html\[data-theme='([a-z]+)'\]\s*\{([^}]*)\}/g)) blocks.set(m[1]!, m[2]!);

  it('every theme in the picker is in themes.css (and the default is the :root colors)', () => {
    for (const t of THEMES) if (t.id !== 'default') expect(blocks.has(t.id), t.id).toBe(true);
    expect([...blocks.keys()].sort()).toEqual(
      THEMES.filter((t) => t.id !== 'default')
        .map((t) => t.id)
        .sort(),
    );
  });

  it("each card's and title bar's hex values are the theme's own colors", () => {
    for (const t of THEMES) {
      const block = blocks.get(t.id) ?? '';
      const color = (k: string) => toHex(pick(block, k) ?? pick(root, k)!);
      expect({ id: t.id, page: t.page, chrome: t.chrome, raised: t.raised, brand: t.brand, symbol: t.symbol }).toEqual({
        id: t.id,
        page: color('page'),
        chrome: color('chrome'),
        raised: color('raised'),
        brand: color('brand'),
        symbol: color('text-2'),
      });
    }
  });
});
