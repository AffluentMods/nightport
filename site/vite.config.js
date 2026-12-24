import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

// Build-time override for testing against a local account server.
const apiBase = (process.env.PUBLIC_NIGHTPORT_API_BASE || 'https://relay.affluentlabs.dev').replace(/\/+$/, '');

export default defineConfig({
	plugins: [sveltekit()],
	define: {
		__NIGHTPORT_API_BASE__: JSON.stringify(apiBase)
	}
});
