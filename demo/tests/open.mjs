// Opens the built demo in Edge as the site would serve it, and counts what must not happen.
import { chromium } from '@playwright/test';
import { serve } from '../tools/serve.mjs';

/** What a page did wrong, in words; empty when nothing. */
export async function openDemo({ width, height = 900, reducedMotion = 'no-preference' }) {
  // DEMO_URL=http://127.0.0.1:8791/demo/ tries it inside a running copy of the whole website instead.
  const site = process.env.DEMO_URL ? { url: process.env.DEMO_URL, close() {} } : await serve();
  const browser = await chromium.launch({ channel: 'msedge' });
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion });
  const page = await context.newPage();
  const wrong = [];
  const seen = { bytes: 0, requests: 0 };
  page.on('pageerror', (e) => wrong.push(`page error: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() === 'error') wrong.push(`console: ${m.text()}`);
  });
  page.on('request', (r) => {
    seen.requests++;
    if (!r.url().startsWith(site.url) && !r.url().startsWith('data:')) wrong.push(`went elsewhere: ${r.url()}`);
  });
  page.on('requestfailed', (r) => wrong.push(`blocked: ${r.url()} ${r.failure()?.errorText}`));
  page.on('response', (r) => {
    if (r.status() >= 400) wrong.push(`${r.status()}: ${r.url()}`);
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  cdp.on('Network.loadingFinished', (e) => (seen.bytes += e.encodedDataLength));
  await page.addInitScript(() => {
    window.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      window.__csp.push(`${e.violatedDirective} ${e.blockedURI}`),
    );
  });
  await page.goto(site.url);
  await page.getByTestId('demo-change').waitFor();
  await page
    .getByTestId('home')
    .waitFor({ timeout: 8000 })
    .catch(() => undefined);
  return {
    page,
    context,
    wrong,
    seen,
    async close() {
      wrong.push(...(await page.evaluate(() => window.__csp)).map((v) => `against the rules: ${v}`));
      await browser.close();
      site.close();
      return wrong;
    },
  };
}
