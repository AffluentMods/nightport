// Rendered per request so the Worker sets /signin's CSP and COOP headers, never cached.
// Query parameters are read and cleared only in the browser, never echoed in SSR HTML.
export function load({ setHeaders }) {
	setHeaders({ 'Cache-Control': 'no-store' });
}
