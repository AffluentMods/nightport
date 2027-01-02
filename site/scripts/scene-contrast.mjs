// Text over the harbour pictures: its colour against the lightest pixels that really lie behind it.
//   node site/scripts/scene-contrast.mjs <page url> [--browser chrome|msedge]
// Takes each scene with its text invisible, reads the ground under every line of text, and compares with the
// lightest twentieth of it, so a star or two does not decide. Below 4.5 to 1 it exits with an error.
import { chromium } from '@playwright/test';

const base = process.argv[2];
const channel = process.argv.includes('--browser') ? process.argv[process.argv.indexOf('--browser') + 1] : 'msedge';
const browser = await chromium.launch({ channel });
let low = 0;
for (const width of [320, 390, 641, 768, 961, 1100, 1161, 1280, 1920, 2560]) {
	const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: 'reduce' });
	await page.goto(base, { waitUntil: 'networkidle' });
	const lines = await page.evaluate(() => {
		const c = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
		const out = [];
		for (const el of document.querySelectorAll('.hero h1, .hero .sub, .hero .facts, .hero .under, .hero .under a, .scene h2, .scene p, .get h2, .get p, .get p a, .dawn h2, .dawn p:not(.ways), .dawn p:not(.ways) a:not(.btn), .err h1, .err p:not(.ways), .err p:not(.ways) a')) {
			c.fillStyle = getComputedStyle(el).color;
			c.fillRect(0, 0, 1, 1);
			const ink = [...c.getImageData(0, 0, 1, 1).data].slice(0, 3);
			const range = document.createRange();
			range.selectNodeContents(el);
			for (const b of range.getClientRects())
				if (b.width > 4) out.push({ ink, text: el.textContent.trim().slice(0, 30), x: b.x, y: b.y + scrollY, w: b.width, h: b.height });
		}
		return out;
	});
	await page.addStyleTag({ content: '.hero *, .scene *, .get *, .dawn *, .err * { color: transparent !important; text-decoration: none !important } .window, .site-header { visibility: hidden }' });
	let worst = { ratio: 99 };
	for (const l of lines) {
		const clip = { x: Math.max(0, l.x), y: l.y, width: Math.min(l.w, width - Math.max(0, l.x)), height: l.h };
		const shot = (await page.screenshot({ clip, fullPage: true })).toString('base64');
		const ground = await page.evaluate(async (b64) => {
			const img = new Image();
			img.src = `data:image/png;base64,${b64}`;
			await img.decode();
			const k = document.createElement('canvas');
			[k.width, k.height] = [img.width, img.height];
			const x = k.getContext('2d');
			x.drawImage(img, 0, 0);
			const d = x.getImageData(0, 0, k.width, k.height).data;
			const lum = [];
			for (let i = 0; i < d.length; i += 4)
				lum.push([d[i], d[i + 1], d[i + 2]].map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, n) => s + v * [0.2126, 0.7152, 0.0722][n], 0));
			return lum.sort((a, b) => a - b)[Math.floor(lum.length * 0.95)];
		}, shot);
		const ink = l.ink.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, n) => s + v * [0.2126, 0.7152, 0.0722][n], 0);
		const ratio = (ink + 0.05) / (ground + 0.05);
		if (ratio < worst.ratio) worst = { ratio: +ratio.toFixed(2), text: l.text };
		if (ratio < 4.5) low++;
	}
	console.log(width, `${lines.length} lines, lowest ${worst.ratio}: ${worst.text}`);
	await page.close();
}
await browser.close();
process.exitCode = low ? 1 : 0;
