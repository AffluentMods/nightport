// The home page's pictures of the app, taken from the live demo's build: the same screens a visitor gets
// behind "Try it here", on the same made-up project. No AI runs and nothing leaves this PC.
//   node site/scripts/demo-pictures.mjs <demo folder with index.html> <out folder> [width] [height]
// Needs playwright from the repo root and an installed Edge. It writes PNGs at twice their size;
// home-pictures.mjs cuts and packs them for static/media/home.
import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from '@playwright/test';

const [ROOT, OUT, W = '1280', H = '800'] = process.argv.slice(2);
if (!ROOT || !OUT || !existsSync(path.join(ROOT, 'index.html'))) throw new Error('Usage: demo-pictures.mjs <demo> <out>');
mkdirSync(OUT, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const server = http.createServer((req, res) => {
	const rel = decodeURIComponent(new URL(req.url, 'http://x').pathname.slice(1)) || 'index.html';
	const file = path.resolve(ROOT, rel);
	if (!file.startsWith(path.resolve(ROOT)) || !existsSync(file) || !statSync(file).isFile()) return void res.writeHead(404).end();
	res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
	createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const browser = await chromium.launch({ channel: 'msedge' });
const page = await browser.newPage({ viewport: { width: Number(W), height: Number(H) }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
const t = (id) => page.getByTestId(id);
// The demo's own bar is not part of the app, so it stays out of the pictures.
const bar = (on) =>
	page.evaluate((show) => {
		document.getElementById('demo-bar').style.display = show ? '' : 'none';
		if (!show) document.documentElement.style.setProperty('--demo-bar', '0px');
		window.dispatchEvent(new Event('resize'));
	}, on);
const shot = async (name) => {
	await bar(false);
	await page.mouse.move(Number(W) - 3, Number(H) - 3);
	await page.waitForTimeout(700);
	await page.screenshot({ path: path.join(OUT, `${name}.png`) });
	await bar(true);
};
const skip = async () => {
	for (let n = 0; n < 40 && (await t('demo-skip').isVisible()); n++) {
		await t('demo-skip').click({ timeout: 1000 }).catch(() => undefined);
		await page.waitForTimeout(150);
	}
};
/** A yes. A small screen shows the whole command first. */
const allow = async () => {
	await t('permission-allow').first().click();
	await page.waitForTimeout(200);
	const all = t('permission-all');
	if (await all.isVisible()) await all.getByTestId('permission-allow').click();
};
try {
	await page.goto(`http://127.0.0.1:${server.address().port}/`);
	await t('home').waitFor();
	await page.waitForTimeout(1200);
	await shot('home');
	/** A page of the app, as if it was opened from the side bar. */
	const go = async (name) => {
		await page.evaluate((to) => window.__demo.open(to), name);
		await page.waitForTimeout(900);
	};
	for (const [name, title] of [['write', 'Release notes for 2.1'], ['question', 'Why is the radar layer slow?'], ['plan', 'Offline caching plan']]) {
		const row = t('home').getByText(title).first();
		if (!(await row.isVisible())) continue;
		await row.click();
		await shot(name);
		await go('home');
	}
	await t('home-prompt').fill('Explain what this project does, in five sentences, for somebody who can’t code.');
	await shot('first-question');
	await t('home-prompt').fill('');
	await go('settings');
	await page.getByText('Your AIs', { exact: true }).first().click();
	await shot('accounts');
	// The first start's own question, from "Set up again".
	await t('open-onboarding-preview').click();
	await page.waitForTimeout(900);
	if (await page.getByText('Set it up now').isVisible()) await page.getByText('Set it up now').click();
	await page.getByText('Which AI would you like to use?').waitFor();
	await shot('setup');
	await page.reload();
	await t('home').waitFor();
	await page.waitForTimeout(900);
	for (const name of ['help', 'library', 'guides', 'reminders', 'team', 'brain']) {
		await go(name);
		if (name === 'help') await page.getByRole('searchbox').or(page.getByPlaceholder(/what do you want|search/i)).last().fill('api key');
		if (name === 'brain' || name === 'guides') await page.waitForTimeout(2500);
		await shot(name);
		if (name !== 'reminders') continue;
		await t('reminders-new-schedule').click();
		await page.locator('dialog textarea, dialog input[type="text"], [role="dialog"] textarea').first().fill('Every Monday at 9:00, tell me what changed in the project last week');
		await page.waitForTimeout(1200);
		await shot('schedule-new');
		await page.reload();
		await t('home').waitFor();
		await page.waitForTimeout(900);
	}
	await go('home');

	await t('demo-change').click();
	await page.waitForTimeout(600);
	await skip();
	await t('permission-card').first().waitFor();
	await shot('change-ask');
	await allow();
	await page.waitForTimeout(500);
	await skip();
	await t('demo-act').waitFor();
	await shot('change-done');
	await t('demo-act').click();
	await page.locator('.diff-view').first().waitFor();
	await page.waitForTimeout(500);
	await shot('change-diff');
	await t('demo-act').click();
	await t('undo-go').waitFor();
	await shot('change-undo');
	await t('undo-go').click();
	await t('undo-bring-back').waitFor();
	await shot('change-undone');
	await t('undo-close').click();

	await t('demo-compare').click();
	await page.waitForTimeout(1000);
	await shot('compare-form');
	await t('compare-run').waitFor();
	await page.waitForTimeout(600);
	await skip();
	await t('compare-verdict').waitFor({ timeout: 20000 });
	await shot('compare-done');
	await t('demo-act').click();
	await page.waitForTimeout(900);
	await shot('compare-diffs');

	await t('demo-team').click();
	await page.waitForTimeout(2500);
	await skip();
	await t('permission-card').first().waitFor();
	await shot('team-ask');
	await allow();
	await page.waitForTimeout(500);
	await skip();
	await page.getByText('Done. Open a builder').waitFor();
	if (!(await t('team-tasks').isVisible())) await t('team-toggle').click();
	await page.waitForTimeout(600);
	await shot('team-done');
} finally {
	await browser.close();
	server.close();
}
