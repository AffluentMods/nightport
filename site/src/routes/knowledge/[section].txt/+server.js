import { error } from '@sveltejs/kit';
import { GUIDE } from '$lib/guide.js';
import { section, plain } from '$lib/reference.js';

export const prerender = true;
export const entries = () => GUIDE.map(group => ({ section: group.id }));

export function GET({ params }) {
	const group = GUIDE.find(group => group.id === params.section);
	if (!group) error(404, 'Unknown guide section');
	return plain(section(group));
}
