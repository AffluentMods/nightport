import { GUIDE } from '$lib/guide.js';
import { SITE_URL } from '$lib/site.js';
import { section, plain } from '$lib/reference.js';

export const prerender = true;

export function GET() {
	return plain([
		'# Nightport desktop help',
		'For current availability and setup see ' + SITE_URL + '/docs and ' + SITE_URL + '/download. For privacy and permissions see ' + SITE_URL + '/docs/security.',
		...GUIDE.map(section)
	].join('\n\n'));
}
