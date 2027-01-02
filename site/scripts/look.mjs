// Pictures of pages at the widths we check, for a person to look at, and what a picture can't show: sideways
// scroll, layout shift, weight, blocked requests and text under 4.5 to 1 on a flat ground.
//   node site/scripts/look.mjs <base url> <out folder> [--browser chrome|msedge] [--widths 390,1280] [--zoom] [--calm] [--top] [path...]
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);
const [base, out] = args;
const opt = (n, d) => (args.includes(`--${n}`) ? args[args.indexOf(`--${n}`) + 1] : d);
const paths = args.slice(2).filter((a) => a.startsWith('/'));
const zoom = args.includes('--zoom');
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: opt('browser', 'msedge') });
for (const w of opt('widths', '390,768,1280,1920').split(',').map(Number)) {
	const context = await browser.newContext({
		viewport: { width: w, height: w < 500 ? 844 : w > 1500 ? 1080 : 800 },
		deviceScaleFactor: args.includes('--top') && w < 500 ? 2 : 1,
		isMobile: w < 500,
		hasTouch: w < 500,
		reducedMotion: args.includes('--calm') ? 'reduce' : 'no-preference'
	});
	for (const p of paths.length ? paths : ['/']) {
		const page = await context.newPage();
		const wrong = [];
		let bytes = 0;
		page.on('console', (m) => m.type() === 'error' && wrong.push(m.text().slice(0, 160)));
		page.on('request', (r) => !r.url().startsWith(base) && !r.url().startsWith('data:') && wrong.push(`elsewhere: ${r.url()}`));
		const cdp = await context.newCDPSession(page);
		await cdp.send('Network.enable');
		cdp.on('Network.loadingFinished', (e) => (bytes += e.encodedDataLength));
		await page.addInitScript(() => {
			window.__cls = 0;
			new PerformanceObserver((l) => l.getEntries().forEach((e) => !e.hadRecentInput && (window.__cls += e.value))).observe({ type: 'layout-shift', buffered: true });
			new PerformanceObserver((l) => (window.__lcp = l.getEntries().at(-1).startTime)).observe({ type: 'largest-contentful-paint', buffered: true });
		});
		await page.goto(base + p, { waitUntil: 'networkidle' });
		if (zoom) await page.addStyleTag({ content: 'html{font-size:200%!important}' });
		const first = bytes;
		const name = `${p === '/' ? 'home' : p.slice(1).replace(/[^a-z0-9]+/gi, '-')}-${w}${zoom ? '-200' : ''}`;
		const height = await page.evaluate(() => document.documentElement.scrollHeight);
		for (let y = 0; y < height; y += 500) {
			await page.evaluate((to) => window.scrollTo({ top: to, behavior: 'instant' }), y);
			await page.waitForTimeout(60);
		}
		await page.waitForLoadState('networkidle');
		await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
		await page.waitForTimeout(150);
		await page.screenshot({ path: path.join(out, `${name}.png`), fullPage: !args.includes('--top') });
		const seen = await page.evaluate(() => {
			const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
			const rgb = (v) => {
				c.clearRect(0, 0, 1, 1);
				c.fillStyle = v;
				c.fillRect(0, 0, 1, 1);
				const [r, g, b, a] = c.getImageData(0, 0, 1, 1).data;
				return [r, g, b, a / 255];
			};
			const lum = ([r, g, b]) => [r, g, b].map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
			const low = new Map();
			for (const el of document.querySelectorAll('body *')) {
				if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || !el.checkVisibility() || el.closest('noscript')) continue;
				let at = el;
				let ground = null;
				while (at) {
					const s = getComputedStyle(at);
					if (s.backgroundImage !== 'none') break;
					const g = rgb(s.backgroundColor);
					if (g[3] > 0.99) { ground = g; break; }
					at = at.parentElement;
				}
				if (!ground) continue;
				const ink = rgb(getComputedStyle(el).color);
				const [a, b] = [lum(ink.map((v, i) => (i < 3 ? v * ink[3] + ground[i] * (1 - ink[3]) : v))), lum(ground)].sort((x, y) => y - x);
				const ratio = (a + 0.05) / (b + 0.05);
				if (ratio < 4.5) low.set(el.textContent.trim().slice(0, 40), ratio.toFixed(2));
			}
			const wide = document.documentElement.scrollWidth - document.documentElement.clientWidth;
			const small = [...document.querySelectorAll('main a, main button, main summary, header a, header button, footer a')]
				.filter((e) => e.checkVisibility() && getComputedStyle(e).display !== 'inline' && e.getBoundingClientRect().height < 24)
				.map((e) => e.textContent.trim().slice(0, 30));
			return { wide, cls: +window.__cls.toFixed(4), lcp: Math.round(window.__lcp), low: Object.fromEntries(low), small };
		});
		console.log(name, JSON.stringify({ height, firstKB: Math.round(first / 1024), allKB: Math.round(bytes / 1024), ...seen, wrong }));
		await page.close();
	}
	await context.close();
}
await browser.close();
