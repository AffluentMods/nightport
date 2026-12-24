import { signinCspHeader } from '$lib/csp.js';
import {
	DEFAULT_API_BASE,
	FIREBASE_APP_URL,
	FIREBASE_AUTH_URL,
	FIREBASE_CONFIG,
	normalizeApiBase
} from '$lib/signin.js';

const SIGNIN_API_ORIGIN =
	normalizeApiBase(typeof __NIGHTPORT_API_BASE__ === 'string' ? __NIGHTPORT_API_BASE__ : DEFAULT_API_BASE) ??
	DEFAULT_API_BASE;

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
	const isSignin = event.url.pathname === '/signin';
	h.set('X-Content-Type-Options', 'nosniff');
	h.set('Referrer-Policy', isSignin ? 'no-referrer' : 'strict-origin-when-cross-origin');
	h.set('X-Frame-Options', 'DENY');
	// /signin opens a Firebase Auth popup that needs to message back to this tab.
	h.set('Cross-Origin-Opener-Policy', isSignin ? 'same-origin-allow-popups' : 'same-origin');
	h.set('Cross-Origin-Resource-Policy', 'same-origin');
	h.set(
		'Permissions-Policy',
		'camera=(), microphone=(), geolocation=(), browsing-topics=(), interest-cohort=()'
	);
	if (isSignin) {
		h.set('Cache-Control', 'no-store');
		h.set(
			'Content-Security-Policy',
			signinCspHeader(h.get('Content-Security-Policy'), {
				firebaseAppUrl: FIREBASE_APP_URL,
				firebaseAuthUrl: FIREBASE_AUTH_URL,
				authDomain: FIREBASE_CONFIG.authDomain,
				apiOrigin: SIGNIN_API_ORIGIN
			})
		);
	} else if (!h.has('Content-Security-Policy')) {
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
