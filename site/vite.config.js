import { sveltekit } from '@sveltejs/kit/vite';
import { existsSync } from 'node:fs';
import { defineConfig } from 'vite';
import { readCounts } from './scripts/counts.mjs';

// Build-time override for testing against a local account server.
const apiBase = (process.env.PUBLIC_NIGHTPORT_API_BASE || 'https://relay.affluentlabs.dev').replace(/\/+$/, '');

const hasDemo = existsSync(new URL('./static/demo/index.html', import.meta.url));
/** A site without the demo would go live with its /demo/ address dead, so it isn't built at all. */
const needsDemo = {
	name: 'needs-demo',
	/** @param {unknown} _config @param {{ command: string }} env */
	config(_config, { command }) {
		if (command === 'build' && !hasDemo) throw new Error('The live demo is missing (site/static/demo). Run `npm run build` in site, which makes it first.');
	}
};

export default defineConfig({
	plugins: [needsDemo, sveltekit()],
	define: {
		__NIGHTPORT_API_BASE__: JSON.stringify(apiBase),
		// `npm run dev` also works without the demo; then no page offers it (src/lib/demo.js).
		__NIGHTPORT_DEMO__: JSON.stringify(hasDemo),
		__NIGHTPORT_COUNTS__: JSON.stringify(await readCounts())
	}
});
