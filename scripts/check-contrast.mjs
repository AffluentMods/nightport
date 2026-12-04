// Converts the theme's OKLCH tokens to sRGB hex and checks WCAG contrast for the pairs that matter.
// Run after changing a token lightness: node scripts/check-contrast.mjs
// Keep TOKENS in step with src/styles.css.

const TOKENS = {
  dark: {
    chrome: [0.239, 0, 0],
    page: [0.213, 0, 0],
    raised: [0.264, 0, 0],
    overlay: [0.285, 0, 0],
    control: [0.309, 0, 0],
    // --color-hover is a 7% white wash; this is it over the sidebar, where it's most used.
    hover: [0.293, 0, 0],
    selected: [0.371, 0, 0],
    borderSubtle: [0.301, 0, 0],
    borderControl: [0.58, 0, 0],
    text: [0.952, 0, 0],
    text2: [0.715, 0, 0],
    text3: [0.65, 0, 0],
    brand: [0.7, 0.15, 275],
    onBrand: [0.17, 0.02, 275],
    brandText: [0.8, 0.1, 275],
    ok: [0.8, 0.15, 155],
    done: [0.72, 0.14, 250],
    warn: [0.82, 0.14, 75],
    danger: [0.72, 0.17, 25],
    claude: [0.76, 0.13, 55],
    codex: [0.78, 0.12, 165],
    gemini: [0.75, 0.12, 245],
    ollama: [0.8, 0.04, 300],
  },
};

function oklchToRgb([L, C, H]) {
  const h = (H * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;
  const l = l_ ** 3;
  const m = m_ ** 3;
  const s = s_ ** 3;
  const lin = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  const outOfGamut = lin.some((v) => v < -0.0005 || v > 1.0005);
  const srgb = lin.map((v) => {
    const c = Math.min(1, Math.max(0, v));
    return c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
  });
  return { lin: lin.map((v) => Math.min(1, Math.max(0, v))), srgb, outOfGamut };
}

const hex = (t) =>
  `#${oklchToRgb(t)
    .srgb.map((v) =>
      Math.round(v * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
const lum = (t) => {
  const [r, g, b] = oklchToRgb(t).lin;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a, b) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

const CHECKS = [
  // [foreground, background, minimum, what]
  ['text', 'chrome', 4.5, 'text on sidebar/title bar'],
  ['text', 'selected', 4.5, 'text on selected row'],
  ['text2', 'chrome', 4.5, 'secondary text on chrome'],
  ['text2', 'page', 4.5, 'secondary text on page'],
  ['text2', 'raised', 4.5, 'secondary text on cards'],
  ['text3', 'page', 4.5, 'tertiary text on page'],
  ['text3', 'chrome', 4.5, 'tertiary text on chrome'],
  ['text3', 'raised', 4.5, 'tertiary text on cards'],
  ['borderControl', 'control', 3, 'control outline on control'],
  ['borderControl', 'page', 3, 'control outline on page'],
  ['brand', 'page', 3, 'brand fill / focus ring on page'],
  ['brand', 'selected', 3, 'focus ring on selected row'],
  ['onBrand', 'brand', 4.5, 'label on brand button'],
  ['brandText', 'page', 4.5, 'brand text on page'],
  ['brandText', 'raised', 4.5, 'brand text on cards'],
  ['ok', 'raised', 4.5, 'ok text on cards'],
  ['warn', 'raised', 4.5, 'warn text on cards'],
  ['danger', 'raised', 4.5, 'danger text on cards'],
  ['danger', 'page', 4.5, 'danger text on page'],
  // Phase 11: Tasks (on chrome), the context popover and menus (overlay), Usage's total row (hover),
  // the limit bars (brand, warn and danger fills on selected), and the unseen dot (text on chrome).
  ['ok', 'chrome', 4.5, 'done in Tasks'],
  ['warn', 'chrome', 4.5, 'waiting for my OK in Tasks'],
  ['danger', 'chrome', 4.5, 'ended with an error in Tasks'],
  ['text2', 'overlay', 4.5, 'secondary text in a popover or menu'],
  ['warn', 'overlay', 4.5, 'context getting full, in the popover'],
  ['danger', 'overlay', 4.5, 'context almost full, in the popover'],
  ['text', 'hover', 4.5, "Usage's total row"],
  ['brand', 'selected', 3, 'limit bar fill on its track'],
  ['warn', 'selected', 3, 'limit bar fill at 80%'],
  ['danger', 'selected', 3, 'limit bar fill at 95%'],
  ['text', 'chrome', 3, 'finished-while-elsewhere dot'],
  ['done', 'chrome', 3, 'finished-not-seen dot on chrome'],
  ['warn', 'chrome', 3, 'needs-me dot on chrome'],
  ['text2', 'chrome', 3, 'working dot on chrome'],
  ['claude', 'chrome', 3, 'model dot on chrome'],
  ['codex', 'chrome', 3, 'model dot on chrome'],
  ['gemini', 'chrome', 3, 'model dot on chrome'],
  ['ollama', 'chrome', 3, 'model dot on chrome'],
];

let failed = 0;
for (const [theme, t] of Object.entries(TOKENS)) {
  console.log(`\n${theme}`);
  for (const [name, v] of Object.entries(t)) {
    const { outOfGamut } = oklchToRgb(v);
    if (outOfGamut) console.log(`  out of sRGB: ${name}`);
  }
  console.log(`  chrome ${hex(t.chrome)}  page ${hex(t.page)}  symbols ${hex(t.text2)}`);
  for (const [fg, bg, min, what] of CHECKS) {
    const r = ratio(t[fg], t[bg]);
    const ok = r >= min;
    if (!ok) failed++;
    console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${r.toFixed(2).padStart(5)}:1 (min ${min}) ${fg} on ${bg}: ${what}`);
  }
}
process.exitCode = failed ? 1 : 0;
