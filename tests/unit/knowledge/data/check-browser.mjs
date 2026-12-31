// Draws the page of every guide in a real browser, measures it and uses it with real keys and the mouse. The page and
// guide.js are taken out of data-advanced.json as they stand there and served by a small server on this computer. It
// starts the installed Chrome (or --edge) without a window and with a new empty profile, and opens nothing on the internet:
//   node tests/unit/knowledge/data/check-browser.mjs [--edge] [--pictures=<folder>] [--only=<part of an id>]
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { cases } from './index.mjs';

const PACK = join(dirname(fileURLToPath(import.meta.url)), '../../../../electron/knowledge/packs/data-advanced.json');
const pack = JSON.parse(readFileSync(PACK, 'utf8'));
const option = (name) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);
const pictures = option('pictures');
const only = option('only') ?? '';
const block = (entry, lang) =>
  [...entry.body.matchAll(new RegExp(`^\`\`\`${lang}\\n([\\s\\S]*?)^\`\`\`$`, 'gm'))].map((m) => m[1]).join('\n');

const server = createServer((req, res) => {
  const [id, file] = [req.url.slice(1, req.url.lastIndexOf('/')), req.url.slice(req.url.lastIndexOf('/') + 1)];
  const entry = pack.find((e) => e.id === id);
  if (!entry) return res.writeHead(req.url === '/favicon.ico' ? 204 : 404).end();
  res.writeHead(200, { 'content-type': file === 'guide.js' ? 'text/javascript' : 'text/html; charset=utf-8' });
  return res.end(
    file === 'guide.js'
      ? block(entry, 'js')
      : `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${entry.title}</title></head><body>${block(entry, 'html')}</body></html>`,
  );
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({
  channel: process.argv.includes('--edge') ? 'msedge' : 'chrome',
  headless: true,
});
let failed = 0;
let passed = 0;
const check = (ok, what) => {
  if (ok) passed++;
  else {
    failed++;
    console.log(`WRONG  ${what}`);
  }
};

/** Faults any page can have: sideways scrolling, weak text, small targets, cut text, controls without a name. */
function measure() {
  const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const rgba = (color) => {
    pen.clearRect(0, 0, 1, 1);
    pen.fillStyle = color;
    pen.fillRect(0, 0, 1, 1);
    return [...pen.getImageData(0, 0, 1, 1).data].map((v, i) => (i === 3 ? v / 255 : v));
  };
  const light = (c) => {
    const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const wrong = [];
  const over = document.documentElement.scrollWidth - innerWidth;
  if (over > 0) wrong.push(`scrolls ${over} px sideways`);
  let texts = 0;
  let least = 21;
  for (const el of document.body.querySelectorAll('*')) {
    const s = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height || s.visibility === 'hidden' || s.clipPath !== 'none' || el.localName === 'style')
      continue;
    const name = `${el.localName}.${el.className?.baseVal ?? el.className} "${el.textContent.trim().slice(0, 24)}"`;
    if (el.matches('button, a[href], input, select, summary') && s.display !== 'inline') {
      const hit = el.closest('label')?.getBoundingClientRect() ?? r;
      if (hit.width < 24 || hit.height < 24)
        wrong.push(`${name} is ${Math.round(hit.width)} by ${Math.round(hit.height)}`);
    }
    if (el.matches('button, a[href]') && !el.textContent.trim() && !el.ariaLabel) wrong.push(`${name} has no name`);
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) continue;
    let ground = [0, 0, 0, 0];
    let unknown = false;
    for (let at = el; at && ground[3] < 0.999; at = at.parentElement) {
      const c = getComputedStyle(at);
      if (c.backgroundImage !== 'none') unknown = true;
      const under = rgba(c.backgroundColor);
      const a = ground[3] + under[3] * (1 - ground[3]);
      if (a)
        ground = [0, 1, 2].map((i) => (ground[i] * ground[3] + under[i] * under[3] * (1 - ground[3])) / a).concat(a);
    }
    if (unknown || el.closest('figcaption')) continue;
    if (ground[3] < 0.999)
      ground = matchMedia('(prefers-color-scheme: dark)').matches ? [18, 18, 18, 1] : [255, 255, 255, 1];
    const ink = rgba(el instanceof SVGElement ? s.fill : s.color);
    const [x, y] = [light(ink.slice(0, 3)), light(ground.slice(0, 3))].sort((m, n) => n - m);
    const ratio = (x + 0.05) / (y + 0.05);
    texts++;
    least = Math.min(least, ratio);
    if (ratio < (Number.parseFloat(s.fontSize) >= 24 ? 3 : 4.5)) wrong.push(`${name} has contrast ${ratio.toFixed(2)}`);
    if (s.overflowX !== 'visible' && el.scrollWidth > el.clientWidth + 1) wrong.push(`${name} is cut`);
  }
  return { wrong, texts, least };
}

async function open(id, options = {}) {
  const { width = 1280, height = 800, ...rest } = options;
  const context = await browser.newContext({ viewport: { width, height }, ...rest });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(`${base}/${id}/page.html`);
  await page.waitForTimeout(60);
  return { page, errors, close: () => context.close() };
}

for (const { id } of pack.filter((e) => e.id.includes(only))) {
  const seen = [];
  for (const colorScheme of ['light', 'dark'])
    for (const width of [320, 768, 1280]) {
      const { page, errors, close } = await open(id, { width, colorScheme });
      const { wrong, texts, least } = await page.evaluate(measure);
      seen.push(least);
      check(
        !errors.length && !wrong.length && texts > 0,
        `${id} ${colorScheme} ${width}: ${[...errors, ...wrong].join('; ') || 'no text'}`,
      );
      if (pictures && width !== 768) {
        mkdirSync(pictures, { recursive: true });
        await page.screenshot({ path: join(pictures, `${id.split('/').pop()}-${width}-${colorScheme}.png`) });
      }
      await close();
    }
  const use = cases[id]?.page;
  check(!!use, `${id} is never used`);
  if (use) {
    const { page, errors, close } = await open(id);
    try {
      await use(page, (ok, what) => check(ok, `${id}: ${what}`));
    } catch (e) {
      check(false, `${id}: ${e.message.split('\n')[0]}`);
    }
    check(!errors.length, `${id} while used: ${errors.join('; ')}`);
    await close();
  }
  console.log(`drawn and used  ${id}, weakest text ${Math.min(...seen).toFixed(1)}`);
}
const version = browser.version();
await browser.close();
server.close();
console.log(`${passed} checks passed, ${failed} failed, browser ${version}`);
process.exit(failed ? 1 : 0);
