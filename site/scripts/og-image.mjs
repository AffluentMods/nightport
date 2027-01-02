// The picture that goes with a link to the site: static/og-image.jpg, 1200x630.
//   node site/scripts/og-image.mjs
// The harbor of the home page with the app's own picture over it. Needs playwright from the repo root, an installed
// Edge, and the pictures of home-pictures.mjs.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const root = path.join(import.meta.dirname, '../static');
const data = (file, type) => `data:${type};base64,${readFileSync(path.join(root, file)).toString('base64')}`;
const html = `<style>
@font-face { font-family: Geist; font-weight: 100 900; src: url(${data('fonts/geist-var-latin.woff2', 'font/woff2')}); }
body { margin: 0; width: 1200px; height: 630px; overflow: hidden; position: relative; background: #0e0f13; color: #f2f3f7; font-family: Geist; }
.scene { position: absolute; inset: 0; background: url(${data('art/harbor-night.webp', 'image/webp')}) center / cover; image-rendering: pixelated; }
.shade { position: absolute; inset: 0; background: linear-gradient(90deg, #0e0f13 0 30%, #0e0f13b0 60%, #0e0f1340); }
.words { position: absolute; left: 64px; top: 150px; width: 430px; }
.name { display: flex; align-items: center; gap: 14px; font-size: 30px; font-weight: 600; }
.name img { width: 44px; height: 44px; }
h1 { margin: 34px 0 20px; font-size: 50px; line-height: 1.08; letter-spacing: -0.03em; font-weight: 600; }
p { margin: 0; font-size: 24px; line-height: 1.4; color: #c3c6d2; }
.app { position: absolute; left: 540px; top: 90px; width: 800px; border-radius: 14px; border: 1px solid #3a3d4a; }
</style><div class="scene"></div><div class="shade"></div>
<div class="words"><div class="name"><img src="${data('favicon.svg', 'image/svg+xml')}">Nightport</div>
<h1>Claude, ChatGPT<br>and Gemini<br>in one app</h1><p>Free and open source, for Windows, macOS and Linux.</p></div>
<img class="app" src="${data('media/home/hero-2048.webp', 'image/webp')}">`;
const browser = await chromium.launch({ channel: 'msedge' });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(html);
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(300);
await page.screenshot({ path: path.join(root, 'og-image.jpg'), type: 'jpeg', quality: 88 });
await browser.close();
