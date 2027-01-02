import { DOCS } from '$lib/docs-nav.js';
import { FAQ_GROUPS } from '$lib/faq.js';

// The docs search: a plain form that comes back here with ?q=. It looks through the docs'
// sections and the questions and answers, with no script in the browser and no outside service.
export const prerender = false;

/** Words of a question that say nothing about what it is about. */
const SMALL = new Set(['how', 'do', 'does', 'can', 'the', 'an', 'my', 'me', 'to', 'in', 'on', 'of', 'is', 'it', 'for', 'and', 'or', 'what', 'where', 'with', 'use']);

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
	setHeaders({ 'Cache-Control': 'private, max-age=300' });
	const q = (url.searchParams.get('q') ?? '').trim().slice(0, 80);
	const words = q
		.toLowerCase()
		.split(/[^\p{L}\p{N}.+-]+/u)
		.filter((w) => w.length > 1 && !SMALL.has(w));
	if (!words.length) return { q, results: [] };
	const found = ENTRIES.map((e) => {
		const title = e.title.toLowerCase();
		const text = e.text.toLowerCase();
		let score = 0;
		let hits = 0;
		for (const w of words) {
			const by = title.includes(w) ? 3 : text.includes(w) ? 1 : 0;
			score += by;
			if (by) hits += 1;
		}
		return hits >= Math.ceil(words.length / 2) ? { ...e, hits, score: score + hits * 10 } : null;
	})
		.filter((r) => r !== null)
		.sort((a, b) => b.score - a.score);
	// When something has every word, the ones that only have some are in the way.
	const all = found.filter((r) => r.hits === words.length);
	const results = (all.length ? all : found)
		.slice(0, 10)
		.map(({ href, title, where }) => ({ href, title, where }));
	return { q, results };
}
