import adapter from '@sveltejs/adapter-cloudflare';
import { cspDirectives } from './src/lib/csp.js';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	kit: {
		// Builds a Cloudflare Worker plus static assets (see wrangler.jsonc).
		adapter: adapter(),
		// Everything from this site only (src/lib/csp.js).
		csp: {
			mode: 'auto',
			directives: cspDirectives()
		}
	}
};

export default config;
