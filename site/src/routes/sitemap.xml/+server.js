import { GUIDE, guideHref } from '$lib/guide.js';
import { SITE_URL } from '$lib/site.js';

// Built once at deploy time as a static file.
export const prerender = true;

// Public pages. /signin is left out on purpose (robots.txt disallows it too). No lastmod:
// a guessed date is worse than none.
const PAGES = [
	'/',
	'/features',
	'/start',
	'/compare',
	'/compare/orca',
	'/compare/t3-code',
	'/pricing',
	'/download',
	'/changelog',
	'/docs',
	...GUIDE.map((g) => guideHref(g.id)),
	'/docs/security',
	'/faq',
	'/support',
	'/account',
	'/delete-account',
	'/security-disclosure',
	'/privacy',
	'/terms',
	'/subprocessors'
];

export function GET() {
	const urls = PAGES.map((path) => `\t<url><loc>${SITE_URL}${path === '/' ? '' : path}</loc></url>`).join('\n');
	return new Response(
		`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`,
		{ headers: { 'Content-Type': 'application/xml; charset=utf-8' } }
	);
}
