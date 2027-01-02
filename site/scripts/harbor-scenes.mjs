// The website's harbour, drawn with the app's own pixel scene (src/components/Harbor.tsx) in the sizes the pages
// need. One pixel of the file is one pixel of the scene: the pages enlarge it with image-rendering: pixelated.
//   node site/scripts/harbor-scenes.mjs [out folder]      (default: site/static/art)
// The lamp means what it means in the app: lilac at rest, green while chats work, amber when one waits for you.
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const OUT = process.argv[2] ?? path.join(import.meta.dirname, '../static/art');
mkdirSync(OUT, { recursive: true });

const NIGHT = {
	sky: ['#0a0c19', '#15163a', '#3a2c66', '#8a5aa6', '#f0967f', '#39346e', '#0c102c'],
	hills: ['#5f4a78', '#3d3260', '#252045'],
	land: '#0e1027',
	moon: '#fff3cc',
	moonGlow: '#ffb497aa',
	star: 1
};
const DAWN = {
	sky: ['#1b2148', '#3b4480', '#7f78ad', '#dba0a6', '#ffd2a0', '#7d7fae', '#2b3564'],
	hills: ['#8d83ad', '#5f5c8c', '#3b3d69'],
	land: '#1b2146',
	moon: '#fff6dc',
	moonGlow: '#ffe0b4cc',
	star: 0.25
};
const SCENES = [
	{ name: 'harbor-night', w: 720, h: 290, horizon: 168, x: 0.79, working: 0, lamp: '#c6baff', ...NIGHT },
	{ name: 'harbor-asking', w: 480, h: 130, horizon: 88, x: 0.76, working: 3, lamp: '#ffbb62', ...NIGHT },
	{ name: 'harbor-dawn', w: 720, h: 200, horizon: 128, x: 0.79, working: 4, lamp: '#c6baff', ...DAWN }
];

/** Runs in the page. Harbor.tsx's paint(), with its fixed 88 and 120 as `horizon` and `h`. */
function paint(s) {
	const canvas = document.createElement('canvas');
	const { w, h, horizon: H } = s;
	canvas.width = w;
	canvas.height = h;
	const ctx = canvas.getContext('2d');
	let seed = 73;
	const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
	const box = (x, y, width, height, color) => {
		ctx.fillStyle = color;
		ctx.fillRect(Math.round(x), Math.round(y), Math.round(width), Math.round(height));
	};
	const glow = (x, y, radius, color) => {
		const bloom = ctx.createRadialGradient(x, y, 0, x, y, radius);
		bloom.addColorStop(0, color);
		bloom.addColorStop(1, color.slice(0, 7) + '00');
		box(x - radius, y - radius, radius * 2, radius * 2, bloom);
	};
	const sky = ctx.createLinearGradient(0, 0, 0, h);
	const at = [0, 0.3, 0.58, 0.8, 0.985, 1];
	s.sky.slice(0, 5).forEach((c, i) => sky.addColorStop((at[i] * H) / h, c));
	sky.addColorStop((H + 1) / h, s.sky[5]);
	sky.addColorStop(1, s.sky[6]);
	box(0, 0, w, h, sky);
	const x = Math.round(w * s.x);
	const moon = x - 69;
	const moonY = H - 41;
	glow(moon, moonY, 68, s.moonGlow);
	ctx.globalAlpha = s.star;
	for (let i = 0; i < w * 0.4; i++) {
		const a = rand() * w;
		const b = rand() * (H - 40);
		box(a, b, 1, 1, rand() > 0.7 ? '#ffe7dc' : '#ddd6ff60');
		if (i % 23 === 0) {
			box(a - 1, b, 3, 1, '#ffeedd88');
			box(a, b - 1, 1, 3, '#ffeedd88');
		}
	}
	ctx.globalAlpha = 1;
	for (let i = -12; i <= 12; i++) {
		const r = Math.floor(Math.sqrt(150 - i * i));
		box(moon - r, moonY + i, 2 * r, 1, s.moon);
	}
	for (let i = 0; i < 95; i++) box(rand() * w, H - 43 + rand() * 29, rand() * 52, rand() * 2, '#ffa7b23a');
	for (let layer = 0; layer < 3; layer++) {
		let rough = 0;
		for (let i = 0; i < w; i++) {
			rough = rough * 0.88 + rand() * 2 - 1;
			const y = H - 20 + layer * 7 + Math.sin(i * 0.042 + layer * 3) * 6 + Math.sin(i * 0.12 + layer) * 2 + rough;
			box(i, y, 1, H - Math.round(y), s.hills[layer]);
			if (layer === 2 && rand() < 0.13) box(i, y, 1, 1, '#ffbf87');
		}
	}
	for (let i = 0; i < 950 * ((h - H) / 32); i++) {
		const y = H + rand() * (h - H);
		box(rand() * w, y, 1 + rand() * 12, 1, '#b295ff26');
		box(moon + (rand() - 0.5) * (y - H + 10), y, rand() * 5, 1, '#ffa99920');
	}
	// The headland and pine silhouettes.
	for (let i = x - 46; i < w; i++) {
		const y =
			H - 10 + Math.sin(i * 0.22) * 2 + rand() * 2 + Math.max(0, x - i - 19) * 0.6 - Math.max(0, Math.min(60, i - x - 22)) * 0.21;
		box(i, y, 1, h, s.land);
		if (i > x + 18 && rand() < 0.32) {
			const size = rand() * Math.min(47, i - x - 5) + 7;
			for (let j = 0; j < size; j++) {
				const r = Math.floor(j * (0.08 + rand() * 0.13));
				box(i - r, y - size + j, 2 * r + 1, 2, s.land);
			}
		}
	}
	const T = H - 88; // The lighthouse keeps the app's own numbers, moved with the horizon.
	for (let i = 0; i < 39; i++) {
		const r = 4 + Math.floor(i / 13);
		box(x - r, T + 41 + i, r * 2, 1, '#191631');
		box(x - r, T + 41 + i, 3, 1, i > 11 && i < 21 ? '#d35971' : '#ffccac');
		if (i % 12 === 6) box(x, T + 41 + i, 1, 3, s.lamp);
	}
	box(x - 8, T + 40, 16, 2, '#12102b');
	box(x - 5, T + 32, 10, 8, '#16152e');
	for (let i = 0; i < 6; i++) box(x - i, T + 27 + i, 2 * i + 1, 1, '#101329');
	box(x, T + 23, 1, 5, '#101329');
	const beam = ctx.createLinearGradient(x, 0, x - 200, 0);
	beam.addColorStop(0, s.lamp + '75');
	beam.addColorStop(1, s.lamp + '00');
	for (let i = 0; i < 200; i++) box(x - i, T + 35 - i * 0.14, 1, 2 + i * 0.19, beam);
	glow(x, T + 36, 26, s.lamp + 'c0');
	box(x - 4, T + 34, 8, 5, s.lamp);
	box(x - 2, T + 35, 4, 3, '#ffffef');
	// One boat for each chat at work, as on Home.
	for (let i = 0; i < s.working; i++) {
		const a = x - 60 - i * 37;
		const b = H + 8 + (i % 3) * 7;
		box(a - 6, b, 13, 2, '#0e1027');
		box(a - 2, b - 3, 6, 3, '#0e1027');
		box(a, b - 2, 3, 1, '#70fff8');
		glow(a, b, 7, '#64ffec88');
		box(a - 1, b + 4, 5, 1, '#70fff899');
	}
	// Six bits for each colour: half the weight, and no eye sees it.
	const px = ctx.getImageData(0, 0, w, h);
	for (let i = 0; i < px.data.length; i++) if (i % 4 !== 3) px.data[i] &= 0xfc;
	ctx.putImageData(px, 0, 0);
	return canvas.toDataURL('image/png').split(',')[1];
}

const browser = await chromium.launch({ channel: 'msedge' });
const page = await browser.newPage();
for (const s of SCENES)
	execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'png_pipe', '-i', '-', '-c:v', 'libwebp', '-lossless', '1', '-pix_fmt', 'bgra', '-compression_level', '6', path.join(OUT, `${s.name}.webp`)], {
		input: Buffer.from(await page.evaluate(paint, s), 'base64')
	});
await browser.close();
console.log(SCENES.map((s) => `${s.name}.webp ${s.w}x${s.h}`).join('\n'));
