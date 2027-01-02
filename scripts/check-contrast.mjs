// Checks the theme's colour pairs two ways: WCAG 2 contrast ratios, and APCA lightness contrast
// (Lc, the method proposed for WCAG 3), which judges light text on dark backgrounds far better.
// The colours are read from src/styles.css, so they can't drift from what the app shows.
// Run after changing a colour: node scripts/check-contrast.mjs
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const css = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'styles.css'), 'utf8');
// The first :root block holds the theme.
const root = css.slice(css.indexOf(':root'), css.indexOf('\n}', css.indexOf(':root')));
const T = {};
for (const m of root.matchAll(/--color-([a-z0-9-]+):\s*oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)\s*;/g))
  T[m[1]] = [Number(m[2]), Number(m[3]), Number(m[4])];
// --color-hover is a 7% white wash; this is it over the sidebar, where it's most used.
T.hover = [0.293, 0, 0];
// The sidebar's washes of a theme's own colour (--color-row-open, --color-row-working).
const WASHES = [
  ...root.matchAll(
    /--color-([a-z0-9-]+):\s*color-mix\(in oklch, var\(--color-([a-z0-9-]+)\) (\d+)%, transparent\)\s*;/g,
  ),
].map((m) => ({ name: m[1], of: m[2], share: Number(m[3]) / 100 }));

function oklchToRgb(t) {
  if (!Array.isArray(t)) return t;
  const [L, C, H] = t;
  const h = (H * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  const outOfGamut = lin.some((v) => v < -0.0005 || v > 1.0005);
  const clamped = lin.map((v) => Math.min(1, Math.max(0, v)));
  const srgb8 = clamped.map((c) => Math.round((c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055) * 255));
  return { lin: clamped, srgb8, outOfGamut };
}

/** The palette with its washes as they look over the sidebar. */
function withWashes(P) {
  const out = { ...P };
  const under = oklchToRgb(P.chrome).srgb8;
  for (const { name, of, share } of WASHES) {
    const srgb8 = oklchToRgb(P[of]).srgb8.map((v, i) => Math.round(v * share + under[i] * (1 - share)));
    const lin = srgb8.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    out[name] = { lin, srgb8, outOfGamut: false };
  }
  return out;
}

const hex = (t) =>
  `#${oklchToRgb(t)
    .srgb8.map((v) => v.toString(16).padStart(2, '0'))
    .join('')}`;

// WCAG 2.
const lum = (t) => {
  const [r, g, b] = oklchToRgb(t).lin;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

// APCA-W3 0.0.98G-4g on 8-bit sRGB. Checked against the published values: #888 on #fff is Lc 63.06,
// #fff on #888 is -68.54, #fff on #000 is -107.88 (tests/unit/ui-craft-gates.test.ts).
const apcaY = ([r, g, b]) => {
  const y = 0.2126729 * (r / 255) ** 2.4 + 0.7151522 * (g / 255) ** 2.4 + 0.072175 * (b / 255) ** 2.4;
  return y < 0.022 ? y + (0.022 - y) ** 1.414 : y;
};
export function apcaRgb(text, bg) {
  const yt = apcaY(text);
  const yb = apcaY(bg);
  if (Math.abs(yb - yt) < 0.0005) return 0;
  if (yb > yt) {
    const s = (yb ** 0.56 - yt ** 0.57) * 1.14;
    return s < 0.1 ? 0 : (s - 0.027) * 100;
  }
  const s = (yb ** 0.65 - yt ** 0.62) * 1.14;
  return s > -0.1 ? 0 : (s + 0.027) * 100;
}
const apca = (fg, bg) => apcaRgb(oklchToRgb(fg).srgb8, oklchToRgb(bg).srgb8);

const WCAG = [
  // [foreground, background, minimum ratio, what]
  ['text', 'chrome', 4.5, 'text on sidebar/title bar'],
  ['text', 'selected', 4.5, 'text on selected row'],
  ['text-2', 'chrome', 4.5, 'secondary text on chrome'],
  ['text-2', 'page', 4.5, 'secondary text on page'],
  ['text-2', 'raised', 4.5, 'secondary text on cards'],
  ['text-3', 'page', 4.5, 'tertiary text on page'],
  ['text-3', 'chrome', 4.5, 'tertiary text on chrome'],
  ['text-3', 'raised', 4.5, 'tertiary text on cards'],
  ['border-control', 'control', 3, 'control outline on control'],
  ['border-control', 'page', 3, 'control outline on page'],
  ['brand', 'page', 3, 'brand fill / focus ring on page'],
  ['brand', 'selected', 3, 'focus ring on selected row'],
  ['on-brand', 'brand', 4.5, 'label on brand button'],
  ['on-danger', 'danger', 4.5, 'label on danger button'],
  ['brand-text', 'page', 4.5, 'brand text on page'],
  ['brand-text', 'raised', 4.5, 'brand text on cards'],
  ['ok', 'raised', 4.5, 'ok text on cards'],
  ['warn', 'raised', 4.5, 'warn text on cards'],
  ['danger', 'raised', 4.5, 'danger text on cards'],
  ['danger', 'page', 4.5, 'danger text on page'],
  // Tasks (on chrome), the context popover and menus (overlay), Usage's total row (hover), the
  // limit bars (brand, warn and danger fills on selected), and the status dots on chrome.
  ['ok', 'chrome', 4.5, 'done in Tasks'],
  ['warn', 'chrome', 4.5, 'waiting for my OK in Tasks'],
  ['danger', 'chrome', 4.5, 'ended with an error in Tasks'],
  ['text-2', 'overlay', 4.5, 'secondary text in a popover or menu'],
  ['warn', 'overlay', 4.5, 'context getting full, in the popover'],
  ['danger', 'overlay', 4.5, 'context almost full, in the popover'],
  ['text', 'hover', 4.5, "Usage's total row"],
  ['brand', 'selected', 3, 'limit bar fill on its track'],
  ['warn', 'selected', 3, 'limit bar fill at 80%'],
  ['danger', 'selected', 3, 'limit bar fill at 95%'],
  ['text', 'chrome', 3, 'finished-while-elsewhere dot'],
  ['done', 'chrome', 3, 'finished-not-seen dot on chrome'],
  ['warn', 'chrome', 3, 'needs-me dot on chrome'],
  ['text-2', 'chrome', 3, 'working dot on chrome'],
  ['claude', 'chrome', 3, 'model dot on chrome'],
  ['codex', 'chrome', 3, 'model dot on chrome'],
  ['gemini', 'chrome', 3, 'model dot on chrome'],
  ['ollama', 'chrome', 3, 'model dot on chrome'],
  // The sidebar: the open chat's row, and a folder with a chat at work.
  ['text', 'row-open', 4.5, "the open chat's name"],
  ['text-2', 'row-open', 4.5, "quiet words on the open chat's row"],
  ['brand-text', 'row-open', 4.5, 'Working, on the open chat'],
  ['warn', 'row-open', 4.5, 'Needs you, on the open chat'],
  ['brand', 'row-open', 3, "focus ring on the open chat's row"],
  ['done', 'row-open', 3, "a schedule's clock on the open chat's row"],
  ['brand-text', 'row-working', 4.5, 'a working folder'],
  ['text-3', 'row-working', 3, "a working folder's arrow"],
  ['warn', 'row-working', 3, 'needs-me dot on a working folder'],
  // The active tab in Assets: its label on its pill, and the pill's underline against the bar.
  ['tab-on-text', 'tab-on', 4.5, 'active tab label on its pill'],
  ['tab-accent', 'tab-on', 3, 'active tab underline on its pill'],
  ['tab-accent', 'chrome', 3, 'active tab underline on the bar'],
];

// APCA floors (absolute Lc): 75 for body and chat text, 60 for labels, buttons and status text,
// 45 for small hints, timestamps and placeholders. The app's text is 12 to 14 px.
const SURFACES = ['page', 'chrome', 'raised', 'overlay'];
const APCA = [
  ...SURFACES.map((bg) => ['text', bg, 75, 'body text']),
  ['text', 'selected', 75, 'text on a selected row'],
  ['text', 'row-open', 75, "the open chat's name"],
  ['text-2', 'row-open', 45, "quiet words on the open chat's row"],
  ['brand-text', 'row-working', 60, 'a working folder'],
  ...SURFACES.map((bg) => ['text-2', bg, 60, 'secondary text and labels']),
  ...SURFACES.map((bg) => ['text-3', bg, 45, 'hints, timestamps, placeholders']),
  ['brand-text', 'page', 60, 'brand text'],
  ['brand-text', 'raised', 60, 'brand text on cards'],
  ['on-brand', 'brand', 60, 'label on a brand button'],
  ['on-danger', 'danger', 60, 'label on a danger button'],
  ['tab-on-text', 'tab-on', 60, 'active tab label on its pill'],
  ...['ok', 'warn', 'danger'].flatMap((c) => SURFACES.map((bg) => [c, bg, 60, `${c} status text`])),
];

function checkPalette(palette, label) {
  const P = withWashes(palette);
  let failed = 0;
  const lines = [];
  for (const name of Object.keys(P)) if (oklchToRgb(P[name]).outOfGamut) lines.push(`  OUT OF GAMUT (sRGB): ${name}`);
  lines.push(`\n== ${label} ==`);
  lines.push(`chrome ${hex(P.chrome)}  page ${hex(P.page)}  secondary ${hex(P['text-2'])}`);
  lines.push('\nWCAG 2 ratio');
  for (const [fg, bg, min, what] of WCAG) {
    if (!P[fg] || !P[bg]) {
      failed++;
      lines.push(`  FAIL missing colour: ${fg} or ${bg}`);
      continue;
    }
    const r = ratio(P[fg], P[bg]);
    const ok = r >= min;
    if (!ok) failed++;
    lines.push(`  ${ok ? 'ok  ' : 'FAIL'} ${r.toFixed(2).padStart(5)}:1 (min ${min}) ${fg} on ${bg}: ${what}`);
  }
  // What I have open must stand out more than what is only busy.
  const [open, busy] = ['row-open', 'row-working'].map((n) => (P[n] ? ratio(P[n], P.chrome) : 0));
  const louder = busy > 1.1 && open > busy + 0.2;
  if (!louder) failed++;
  lines.push(
    `  ${louder ? 'ok  ' : 'FAIL'} the open chat ${open.toFixed(2)}:1 against the sidebar, a working folder ${busy.toFixed(2)}:1`,
  );
  lines.push('\nAPCA Lc');
  for (const [fg, bg, min, what] of APCA) {
    if (!P[fg] || !P[bg]) {
      failed++;
      lines.push(`  FAIL missing colour: ${fg} or ${bg}`);
      continue;
    }
    const lc = Math.abs(apca(P[fg], P[bg]));
    const ok = lc >= min;
    if (!ok) failed++;
    lines.push(`  ${ok ? 'ok  ' : 'FAIL'} Lc ${lc.toFixed(1).padStart(5)} (min ${min}) ${fg} on ${bg}: ${what}`);
  }
  return { failed, output: lines.join('\n') };
}

/** The themes in src/themes.css: each overrides some of the default colors. */
function themes() {
  let text = '';
  try {
    text = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'themes.css'), 'utf8');
  } catch {
    return [];
  }
  const out = [];
  for (const m of text.matchAll(/html\[data-theme='([a-z0-9-]+)'\]\s*\{([^}]*)\}/g)) {
    const P = { ...T };
    for (const c of m[2].matchAll(/--color-([a-z0-9-]+):\s*oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)\s*;/g))
      P[c[1]] = [Number(c[2]), Number(c[3]), Number(c[4])];
    // The hover wash over this theme's sidebar (darkens on light themes, lightens on dark themes).
    P.hover = [P.chrome[0] > 0.6 ? P.chrome[0] - 0.05 : P.chrome[0] + 0.054, P.chrome[1], P.chrome[2]];
    out.push({ name: m[1], P });
  }
  return out;
}

/** The default colors, then every theme, with the same floors. */
export function runContrastCheck() {
  let failed = 0;
  const parts = [];
  for (const { name, P } of [{ name: 'default', P: T }, ...themes()]) {
    const r = checkPalette(P, name);
    failed += r.failed;
    parts.push(r.output);
  }
  return { failed, output: parts.join('\n') };
}

const isMain = Boolean(process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url));
if (isMain) {
  const { failed, output } = runContrastCheck();
  console.log(output);
  process.exitCode = failed ? 1 : 0;
}
