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
