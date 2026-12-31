// Draws the checkout of web/ui/responsive-reflow in a real browser and uses its look() on it: in three windows, with
// longer words, with faults planted on purpose, and with the Tab key. Page and guide.js are taken out of the guide as
// they stand there. It starts the installed Chrome (or --edge) without a window and with an empty profile, and serves
// the page on this computer only:
//   node <this file> [--edge] [--pictures=<folder>]
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const HERE = dirname(fileURLToPath(import.meta.url));
let root = HERE;
while (!existsSync(join(root, 'package.json'))) root = dirname(root);
const staged = join(HERE, '../replacements.json');
const file = existsSync(staged) ? staged : join(root, 'electron/knowledge/packs/core.json');
const guide = JSON.parse(readFileSync(file, 'utf8')).find((e) => e.id === 'web/ui/responsive-reflow');
const block = (lang) =>
  [...guide.body.matchAll(new RegExp(`^\`\`\`${lang}\\n([\\s\\S]*?)^\`\`\`$`, 'gm'))].map((m) => m[1]).join('\n');
const pictures = process.argv.find((a) => a.startsWith('--pictures='))?.slice(11);

const server = createServer((req, res) => {
  const js = req.url.endsWith('.js');
  res.writeHead(200, { 'content-type': js ? 'text/javascript' : 'text/html; charset=utf-8' });
  res.end(
    js
      ? block('js')
      : `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Checkout</title></head><body>${block('html')}</body></html>`,
  );
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const browser = await chromium.launch({
  channel: process.argv.includes('--edge') ? 'msedge' : 'chrome',
  headless: true,
});
const EMPTY = { tooWide: [], cut: [], overlapping: [], covered: [] };
const WINDOWS = [
  [1280, 720],
  [640, 360],
  [320, 256],
];
try {
  const open = async (width, height, css = '') => {
    const page = await browser.newPage({ viewport: { width, height } });
    page.on('pageerror', (e) => assert.fail(e));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.look);
    // At the end of the body: the guide's own style stands there too, and the later one wins.
    if (css)
      await page.evaluate(
        (text) => document.body.append(Object.assign(document.createElement('style'), { textContent: text })),
        css,
      );
    await page.evaluate(() => new Promise((go) => requestAnimationFrame(() => requestAnimationFrame(go))));
    return page;
  };
  const look = (page) => page.evaluate(() => window.look());
  const longer = (page) =>
    page.evaluate(() => {
      for (const el of document.querySelectorAll('label, button, legend, h1, h2')) {
        const t = [...el.childNodes].find((n) => n.nodeType === 3 && n.data.trim());
        t.data = `${t.data.trim()} ${'n'.repeat(Math.ceil(t.data.trim().length * 0.4))} `;
      }
      document.querySelector('.row button').append(` ${'W'.repeat(40)}`);
    });

  for (const [w, h] of WINDOWS) {
    const page = await open(w, h);
    assert.deepEqual(await look(page), EMPTY, `${w} by ${h}`);
    if (pictures) {
      mkdirSync(pictures, { recursive: true });
      await page.screenshot({ path: join(pictures, `reflow-${w}x${h}.png`), fullPage: true });
    }
    await longer(page);
    await page.evaluate(() => new Promise((go) => requestAnimationFrame(() => requestAnimationFrame(go))));
    assert.deepEqual(await look(page), EMPTY, `${w} by ${h}, longer words`);
    if (pictures) await page.screenshot({ path: join(pictures, `reflow-${w}x${h}-long.png`), fullPage: true });
    await page.close();
  }

  // Each fault from the guide's table is found, and named by its cause.
  const only = async (css, w, h, key, want) => {
    const page = await open(w, h, css);
    const r = await look(page);
    assert.match(r[key].join('; '), want, `${css}: ${JSON.stringify(r)}`);
    await page.close();
    return r;
  };
  const wide = await only(
    '.row { flex-wrap: nowrap } .row > label:first-child { min-width: 30rem }',
    320,
    256,
    'tooWide',
    /^label "Postal code"/,
  );
  assert.ok(!wide.tooWide.some((n) => /^(form|fieldset|div)/.test(n)), JSON.stringify(wide));
  await only(
    'fieldset { min-inline-size: min-content } .row { flex-wrap: nowrap } input { inline-size: 12rem }',
    320,
    256,
    'tooWide',
    /^fieldset "[^"]*"$/,
  );
  await only('.columns { min-width: 700px }', 640, 360, 'tooWide', /^div "[^"]*"$/);
  await only(
    '.pay button { white-space: nowrap; inline-size: 30rem; max-inline-size: none }',
    320,
    256,
    'tooWide',
    /^button "Order/,
  );
  await only(
    '.row { position: relative } .row button { position: absolute; right: 0; bottom: 0 }',
    640,
    360,
    'overlapping',
    /Code.*Apply the coupon/,
  );
  await only('button { white-space: nowrap; inline-size: 6rem }', 640, 360, 'cut', /Apply the coupon/);
  // A bar that sticks in a low window, without room kept for it.
  await only(
    '.pay { position: sticky; inset-block-end: 0; padding-block: 5rem } html { scroll-padding: 0 !important }',
    640,
    360,
    'covered',
    /input/,
  );

  // The table's claims about least widths, one by one.
  const page = await browser.newPage();
  await page.setContent('<!doctype html><title>Least widths</title><body>');
  const widths = await page.evaluate(() => {
    const box = document.createElement('div');
    box.style.cssText = 'inline-size: 100px; font: 16px monospace';
    document.body.append(box);
    const width = (html) => {
      box.innerHTML = html;
      return Math.round(box.querySelector('[data-x]').getBoundingClientRect().width);
    };
    const long = 'x'.repeat(40);
    return {
      flexAuto: width(`<div style="display:flex"><div data-x>${long}</div></div>`),
      flexZero: width(`<div style="display:flex"><div data-x style="min-width:0">${long}</div></div>`),
      breakWord: width(`<div style="display:flex"><div data-x style="overflow-wrap:break-word">${long}</div></div>`),
      anywhere: width(`<div style="display:flex"><div data-x style="overflow-wrap:anywhere">${long}</div></div>`),
      field: width('<div style="display:flex"><input data-x></div>'),
      fieldset: width(`<fieldset data-x style="margin:0">${long}</fieldset>`),
      fieldsetZero: width(`<fieldset data-x style="margin:0;min-inline-size:0">${long}</fieldset>`),
    };
  });
  assert.ok(
    widths.flexAuto > 300 && widths.breakWord > 300 && widths.fieldset > 300 && widths.field > 100,
    JSON.stringify(widths),
  );
  assert.ok(widths.flexZero === 100 && widths.anywhere === 100 && widths.fieldsetZero === 100, JSON.stringify(widths));
  await page.close();

  // With real keys, there and back, in a high window (the bar sticks) and a low one (it doesn't).
  for (const [w, h, sticks] of [
    [640, 700, 'sticky'],
    [640, 360, 'static'],
  ]) {
    const page = await open(w, h);
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('.pay')).position), sticks);
    const seen = [];
    for (const key of [...Array(7).fill('Tab'), ...Array(6).fill('Shift+Tab')]) {
      await page.keyboard.press(key);
      seen.push(
        await page.evaluate(async () => {
          const { visible } = await import('./guide.js');
          const el = document.activeElement;
          const bar = document.querySelector('.pay');
          const bars =
            getComputedStyle(bar).position === 'sticky' && !bar.contains(el) ? [bar.getBoundingClientRect()] : [];
          const view = { left: 0, top: 0, right: document.documentElement.clientWidth, bottom: innerHeight };
          return [
            (el.labels?.[0] ?? el).textContent.trim(),
            Math.round(visible(el.getBoundingClientRect(), view, bars) * 100),
          ];
        }),
      );
    }
    const order = [
      'Name',
      'Street and number',
      'Postal code',
      'Town',
      'Code',
      'Apply the coupon',
      'Order and pay 28.50',
    ];
    assert.deepEqual(
      seen.map((s) => s[0]),
      [...order, ...order.slice(0, 6).reverse()],
    );
    assert.deepEqual(
      seen.filter((s) => s[1] < 100),
      [],
      `${w} by ${h}`,
    );
    await page.close();
  }

  // look() puts the focus and the page back where they were.
  const back = await open(640, 360);
  await back.evaluate(() => {
    document.querySelector('[name=coupon]').focus({ preventScroll: true });
    scrollTo(0, 40);
  });
  await look(back);
  assert.deepEqual(await back.evaluate(() => [document.activeElement.name, scrollY]), ['coupon', 40]);
  const fresh = await open(640, 360);
  await look(fresh);
  assert.equal(await fresh.evaluate(() => document.activeElement.localName), 'body');
  console.log(`all right in ${browser.version()}; least widths in a box of 100 px: ${JSON.stringify(widths)}`);
} finally {
  await browser.close();
  server.close();
}
