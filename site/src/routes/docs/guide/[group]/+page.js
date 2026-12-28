import { error } from '@sveltejs/kit';
import { GUIDE } from '$lib/guide.js';

export const entries = () => GUIDE.map((g) => ({ group: g.id }));

/** @type {import('./$types').PageLoad} */
export function load({ params }) {
	const at = GUIDE.findIndex((g) => g.id === params.group);
	if (at < 0) error(404, 'Not found');
	const name = (/** @type {number} */ i) => (GUIDE[i] ? { id: GUIDE[i].id, title: GUIDE[i].title } : null);
	return { group: GUIDE[at], before: name(at - 1), after: name(at + 1) };
}
