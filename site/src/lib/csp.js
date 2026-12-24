// The site's Content-Security-Policy. svelte.config.js hands it to SvelteKit, which
// sends it as a header on pages the Worker renders and as a <meta> on prerendered
// pages (frame-ancestors only works as a header; _headers covers those).
//
// The site loads nothing from anywhere else: no fonts, scripts, images, analytics
// or CDNs. Pages render on the server with no client script at all (csr = false
// in src/routes/+layout.js), so script-src only needs to exist for SvelteKit.
// Styles allow 'unsafe-inline' for Svelte's style attributes; a style runs no code.
//
// No import here: svelte.config.js loads this file before Vite runs.

export function cspDirectives() {
	return {
		'default-src': ['none'],
		'script-src': ['self'],
		'style-src': ['self', 'unsafe-inline'],
		'img-src': ['self', 'data:'],
		// The home page's clip of the app, from this site only.
		'media-src': ['self'],
		'font-src': ['self'],
		'connect-src': ['self'],
		'manifest-src': ['self'],
		'frame-src': ['none'],
		'worker-src': ['none'],
		'object-src': ['none'],
		'form-action': ['self'],
		'base-uri': ['self'],
		'frame-ancestors': ['none']
	};
}

/**
 * Builds the Content-Security-Policy header for /signin only.
 * Preserves SvelteKit's per-request script nonce/hash tokens from `existingHeader`
 * while allowing only the pinned Firebase gstatic modular URLs, Google/Apple auth
 * popup frames, and the Nightport sign-in API origin.
 *
 * @param {string | null} existingHeader
 * @param {{ firebaseAppUrl: string, firebaseAuthUrl: string, authDomain: string, apiOrigin: string }} opts
 * @returns {string}
 */
export function signinCspHeader(existingHeader, opts) {
	/** @type {Map<string, string[]>} */
	const map = new Map();
	if (existingHeader) {
		for (const raw of existingHeader.split(';')) {
			const trimmed = raw.trim();
			if (!trimmed) continue;
			const parts = trimmed.split(/\s+/);
			const name = parts[0].toLowerCase();
			map.set(name, parts.slice(1));
		}
	}

	/** @param {string} name @param {string[]} extras */
	const allow = (name, extras) => {
		const current = (map.get(name) ?? []).filter((v) => v !== "'none'");
		for (const item of extras) {
			if (!current.includes(item)) current.push(item);
		}
		map.set(name, current);
	};

	const authOrigin = `https://${opts.authDomain}`;
	if (!map.has('default-src')) map.set('default-src', ["'none'"]);
	if (!map.has('style-src')) map.set('style-src', ["'self'", "'unsafe-inline'"]);
	if (!map.has('img-src')) map.set('img-src', ["'self'", 'data:']);
	if (!map.has('font-src')) map.set('font-src', ["'self'"]);
	if (!map.has('manifest-src')) map.set('manifest-src', ["'self'"]);
	if (!map.has('worker-src')) map.set('worker-src', ["'none'"]);
	if (!map.has('object-src')) map.set('object-src', ["'none'"]);
	if (!map.has('base-uri')) map.set('base-uri', ["'self'"]);
	if (!map.has('frame-ancestors')) map.set('frame-ancestors', ["'none'"]);

	allow('script-src', ["'self'", opts.firebaseAppUrl, opts.firebaseAuthUrl, 'https://apis.google.com/js/api.js']);
	allow('connect-src', [
		"'self'",
		opts.apiOrigin,
		authOrigin,
		'https://identitytoolkit.googleapis.com',
		'https://securetoken.googleapis.com',
		'https://apis.google.com'
	]);
	allow('frame-src', [authOrigin, 'https://accounts.google.com', 'https://apis.google.com', 'https://appleid.apple.com']);
	map.set('form-action', ["'none'"]);

	return [...map.entries()].map(([k, v]) => `${k} ${v.join(' ')}`).join('; ');
}
