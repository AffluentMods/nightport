// Renders assets/mark.svg to assets/mark-16.png, mark-24.png and mark-32.png, the small sizes of
// the Windows icon (the full logo turns to mush below 48 px). Uses Playwright with the installed
// Edge or Chrome. Run: node scripts/render-mark.mjs, then python scripts/make-icon.py
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const assets = path.resolve(import.meta.dirname, '..', 'assets');
const svg = readFileSync(path.join(assets, 'mark.svg'), 'utf8');
const browser = await chromium.launch({ channel: 'msedge' }).catch(() => chromium.launch({ channel: 'chrome' }));
try {
  for (const size of [16, 24, 32]) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    const sized = svg.replace('width="24" height="24"', `width="${size}" height="${size}"`);
    await page.setContent(`<html><body style="margin:0;background:transparent">${sized}</body></html>`);
    await page.screenshot({ path: path.join(assets, `mark-${size}.png`), omitBackground: true });
    await page.close();
  }
} finally {
  await browser.close();
}
console.log('wrote mark-16.png, mark-24.png, mark-32.png');
