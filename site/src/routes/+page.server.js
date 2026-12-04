import { loadRelease, osOf } from '$lib/server/release.js';

// Rendered per request: the download buttons read latest.json from R2 each time.
export const prerender = false;

/** @type {import('./$types').PageServerLoad} */
export async function load({ platform, request, setHeaders }) {
	setHeaders({ 'Cache-Control': 'private, max-age=300' });
	return { release: await loadRelease(platform), os: osOf(request.headers) };
}
