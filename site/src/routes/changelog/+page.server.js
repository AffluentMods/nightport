import { loadChangelog } from '$lib/server/changelog.js';

// Prerendered at build time from release/notes.json; no runtime disk or network reads.
export const prerender = true;

/** @type {import('./$types').PageServerLoad} */
export function load() {
	return { releases: loadChangelog() };
}
