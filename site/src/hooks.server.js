/**
 * Security response headers for everything the Worker answers (pages rendered
 * at request time, downloads, latest.json). Prerendered pages and static files
 * get the same set from _headers. Keep the two in step.
 *
 * The Content-Security-Policy for pages comes from SvelteKit (svelte.config.js,
 * src/lib/csp.js). Responses without one (downloads, latest.json, errors from
 * endpoints) get a policy that lets nothing load or run.
 *
 * Nothing here logs a request, an address or a user agent.
 */
export async function handle({ event, resolve }) {
	const response = await resolve(event);
	const h = response.headers;
	h.set('X-Content-Type-Options', 'nosniff');
	h.set('Referrer-Policy', 'strict-origin-when-cross-origin');
	h.set('X-Frame-Options', 'DENY');
	h.set('Cross-Origin-Opener-Policy', 'same-origin');
	h.set('Cross-Origin-Resource-Policy', 'same-origin');
	h.set(
		'Permissions-Policy',
		'camera=(), microphone=(), geolocation=(), browsing-topics=(), interest-cohort=()'
	);
	if (!h.has('Content-Security-Policy')) {
		h.set(
			'Content-Security-Policy',
			"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
		);
	}
	h.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
	return response;
}

/**
 * Errors while serving a page. A missing page is not logged at all. Anything
 * else goes to the Worker's console, which is off (observability disabled in
 * wrangler.jsonc); the visitor only sees SvelteKit's plain message.
 */
export function handleError({ error, status, message }) {
	if (status !== 404) console.error(error);
	return { message };
}
