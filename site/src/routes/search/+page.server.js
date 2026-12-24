import { DOCS } from '$lib/docs-nav.js';
import { FAQ_GROUPS } from '$lib/faq.js';

// The docs search: a plain form that comes back here with ?q=. It looks through the docs'
// sections and the questions and answers, with no script in the browser and no outside service.
export const prerender = false;

/** Everything there is to find, built once. */
const ENTRIES = [
	...DOCS.flatMap((g) =>
		g.pages.flatMap((p) => [
			{ href: p.href, title: p.label, where: g.title, text: p.label },
			...p.parts.map((part) => ({
				href: `${p.href}#${part.id}`,
				title: part.label,
				where: p.label,
				text: `${part.label} ${part.words ?? ''}`
			}))
		])
	),
	...FAQ_GROUPS.flatMap((g) =>
		g.items.map((item) => ({ href: `/faq#${g.id}`, title: item.q, where: 'Questions and answers', text: `${item.q} ${item.a}` }))
	)
];

/** @type {import('./$types').PageServerLoad} */
export function load({ url, setHeaders }) {
	setHeaders({ 'Cache-Control': 'public, max-age=300' });
	const q = (url.searchParams.get('q') ?? '').trim().slice(0, 80);
	const words = q.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
	if (!words.length) return { q, results: [] };
	const results = ENTRIES.map((e) => {
		const title = e.title.toLowerCase();
		const text = e.text.toLowerCase();
		let score = 0;
		for (const w of words) {
			if (title.includes(w)) score += 3;
			else if (text.includes(w)) score += 1;
			else return null;
		}
		return { ...e, score };
	})
		.filter((r) => r !== null)
		.sort((a, b) => b.score - a.score)
		.slice(0, 20)
		.map(({ href, title, where }) => ({ href, title, where }));
	return { q, results };
}
