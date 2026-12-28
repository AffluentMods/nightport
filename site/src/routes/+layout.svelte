<script>
	// The frame every page shares: the header (grouped nav, the current version, Download) and the
	// footer. The site runs no script in the browser, so the Product menu and the small-screen menu
	// are <details> elements: they open and close with a click or Enter, and work with no script.
	import '../app.css';
	import { page } from '$app/state';
	import Mark from '$lib/components/Mark.svelte';
	import { LEGAL_LINE, REPO_URL, SPONSORS_URL } from '$lib/site.js';
	import { LATEST_VERSION } from '$lib/latest.js';

	let { children } = $props();

	/** "1.2.71" as numbers, for comparing. */
	const parts = (/** @type {string} */ v) => v.split(/[.+-]/).slice(0, 3).map((n) => Number(n) || 0);
	const newer = (/** @type {string} */ a, /** @type {string} */ b) => {
		const [x, y] = [parts(a), parts(b)];
		for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i] ? a : b;
		return a;
	};
	// The badge follows the live release manifest on the pages that read it (home, download), so it
	// never disagrees with the files offered there; elsewhere it is the version this site was built with.
	const version = $derived.by(() => {
		const live = page.data?.release?.version;
		return typeof live === 'string' && live ? (LATEST_VERSION ? newer(live, LATEST_VERSION) : live) : LATEST_VERSION;
	});

	const product = [
		{ href: '/features', label: 'Features', note: 'Everything it does, on one page' },
		{ href: '/#tour', label: 'Tour', note: 'Five parts of the app, at work' },
		{ href: '/docs/security', label: 'Privacy and security', note: 'What leaves your computer, and what never does' },
		{ href: '/download', label: 'Download', note: 'Windows and Linux, with checksums' }
	];

	const nav = [
		{ href: '/pricing', label: 'Pricing' },
		{ href: '/changelog', label: 'Changelog' },
		{ href: '/docs', label: 'Docs' }
	];

	const footer = [
		{
			title: 'Product',
			links: [
				{ href: '/features', label: 'Features' },
				{ href: '/pricing', label: 'Pricing' },
				{ href: '/download', label: 'Download' },
				{ href: '/changelog', label: 'Changelog' }
			]
		},
		{
			title: 'Resources',
			links: [
				{ href: '/docs', label: 'Your first ten minutes' },
				{ href: '/faq', label: 'Questions and answers' },
				{ href: '/support', label: 'Support' },
				{ href: REPO_URL, label: 'Source on GitHub', external: true }
			]
		},
		{
			title: 'Trust',
			links: [
				{ href: '/docs/security', label: 'Privacy and security in the app' },
				{ href: '/security-disclosure', label: 'Report a security problem' },
				{ href: '/subprocessors', label: 'Outside services' }
			]
		},
		{
			title: 'Legal',
			links: [
				{ href: '/privacy', label: 'Privacy' },
				{ href: '/terms', label: 'Terms' },
				{ href: '/account', label: 'Your account' },
				{ href: '/delete-account', label: 'Delete your account' }
			]
		}
	];

	/** @param {string} href */
	const current = (href) => page.url.pathname === href || page.url.pathname.startsWith(`${href}/`);
</script>

<a href="#main" class="skip-link">Skip to content</a>

<header class="site-header">
	<div class="container bar">
		<a class="brand" href="/" aria-label="Nightport home">
			<Mark size={26} />
			<span>Nightport</span>
		</a>
		{#if version}
			<a class="version" href="/changelog" title="What's new in version {version}">v{version}</a>
		{/if}

		<nav class="nav-wide" aria-label="Main">
			<ul>
				<li>
					<details class="menu">
						<summary>Product <span class="caret" aria-hidden="true"></span></summary>
						<ul class="menu-panel">
							{#each product as p (p.href)}
								<li>
									<a href={p.href}>
										<span class="menu-label">{p.label}</span>
										<span class="menu-note">{p.note}</span>
									</a>
								</li>
							{/each}
						</ul>
					</details>
				</li>
				{#each nav as item (item.href)}
					<li>
						<a href={item.href} aria-current={current(item.href) ? 'page' : undefined}>{item.label}</a>
					</li>
				{/each}
				<li>
					<a href={REPO_URL} rel="noopener noreferrer" class="gh">
						<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"
							><path
								fill="currentColor"
								d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8"
							/></svg
						>GitHub
					</a>
				</li>
			</ul>
		</nav>

		<a class="btn btn-small dl" href="/download">Download</a>

		<details class="menu menu-small">
			<summary aria-label="Menu">Menu</summary>
			<ul class="menu-panel">
				{#each [...product, ...nav] as p (p.href)}
					<li><a href={p.href}><span class="menu-label">{p.label}</span></a></li>
				{/each}
				<li><a href={REPO_URL} rel="noopener noreferrer"><span class="menu-label">GitHub</span></a></li>
			</ul>
		</details>
	</div>
</header>

<main id="main">
	{@render children()}
</main>

<footer class="site-footer">
	<div class="container foot">
		<div class="foot-brand">
			<a class="brand" href="/" aria-label="Nightport home">
				<Mark size={22} />
				<span>Nightport</span>
			</a>
			<p class="muted small">
				One calm desktop app for the AI models you already pay for. Free and open source under the
				GPL-3.0.
			</p>
			<p class="small"><a href={SPONSORS_URL} rel="noopener noreferrer">Sponsor Nightport on GitHub</a></p>
		</div>
		<nav class="foot-links" aria-label="Footer">
			{#each footer as col (col.title)}
				<div class="foot-col">
					<h2>{col.title}</h2>
					<ul>
						{#each col.links as l (l.href)}
							<li>
								<a href={l.href} rel={'external' in l && l.external ? 'noopener noreferrer' : undefined}>{l.label}</a>
							</li>
						{/each}
					</ul>
				</div>
			{/each}
		</nav>
	</div>
	<div class="container legal">
		<p>{LEGAL_LINE}</p>
		{#if version}<p>Version {version}</p>{/if}
	</div>
</footer>

<style>
	.site-header {
		position: sticky;
		top: 0;
		z-index: 20;
		background: rgb(11 12 16 / 0.92);
		border-bottom: 1px solid var(--color-border-subtle);
	}
	@supports (backdrop-filter: blur(1px)) {
		.site-header {
			background: rgb(11 12 16 / 0.78);
			backdrop-filter: blur(12px) saturate(140%);
		}
	}
	.bar {
		display: flex;
		align-items: center;
		gap: 14px;
		min-height: 64px;
	}
	.brand {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		color: var(--color-text);
		text-decoration: none;
		font-weight: 650;
		font-size: 17px;
		letter-spacing: -0.01em;
	}
	.version {
		display: inline-flex;
		align-items: center;
		min-height: 24px;
		padding: 0 9px;
		border: 1px solid var(--color-border);
		border-radius: 999px;
		color: var(--color-text-3);
		font-size: 12.5px;
		font-variant-numeric: tabular-nums;
		text-decoration: none;
	}
	.version:hover {
		color: var(--color-text);
		border-color: var(--color-border-control);
	}
	.nav-wide {
		margin-left: auto;
	}
	.nav-wide > ul {
		display: flex;
		align-items: center;
		gap: 2px;
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.nav-wide a,
	.menu > summary {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		min-height: 40px;
		padding: 0 12px;
		border-radius: var(--radius-sm);
		color: var(--color-text-2);
		text-decoration: none;
		font-size: 15px;
		font-weight: 500;
		cursor: pointer;
	}
	.nav-wide a:hover,
	.menu > summary:hover,
	.menu[open] > summary {
		color: var(--color-text);
		background: var(--color-hover);
	}
	.nav-wide a[aria-current='page'] {
		color: var(--color-text);
	}
	.menu {
		position: relative;
	}
	.menu > summary {
		list-style: none;
	}
	.menu > summary::-webkit-details-marker {
		display: none;
	}
	.caret {
		width: 7px;
		height: 7px;
		border-right: 1.5px solid currentColor;
		border-bottom: 1.5px solid currentColor;
		transform: translateY(-2px) rotate(45deg);
		transition: transform 160ms var(--ease);
	}
	.menu[open] .caret {
		transform: translateY(1px) rotate(225deg);
	}
	.menu-panel {
		position: absolute;
		top: calc(100% + 8px);
		left: 0;
		z-index: 30;
		display: grid;
		gap: 2px;
		width: 300px;
		margin: 0;
		padding: 6px;
		list-style: none;
		background: var(--color-raised);
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		box-shadow: var(--shadow-2);
	}
	.menu-panel a {
		display: grid;
		gap: 2px;
		min-height: 44px;
		padding: 8px 12px;
		border-radius: 8px;
		color: var(--color-text);
		text-decoration: none;
	}
	.menu-panel a:hover {
		background: var(--color-hover);
	}
	.menu-label {
		font-weight: 550;
		font-size: 15px;
	}
	.menu-note {
		color: var(--color-text-3);
		font-size: 13.5px;
		line-height: 1.4;
	}
	.gh svg {
		flex: none;
	}
	.dl {
		margin-left: 6px;
	}
	.menu-small {
		display: none;
	}
	.menu-small .menu-panel {
		left: auto;
		right: 0;
		width: min(300px, calc(100vw - 32px));
	}

	@media (max-width: 860px) {
		.nav-wide {
			display: none;
		}
		.dl {
			margin-left: auto;
		}
		.menu-small {
			display: block;
		}
	}
	@media (max-width: 420px) {
		.version {
			display: none;
		}
	}

	main {
		min-height: 60vh;
	}

	.site-footer {
		margin-top: var(--section-sm);
		background: var(--color-ground-deep);
		border-top: 1px solid var(--color-border-subtle);
	}
	.foot {
		display: grid;
		grid-template-columns: minmax(0, 1.4fr) minmax(0, 3fr);
		gap: 48px;
		padding-top: 56px;
		padding-bottom: 40px;
	}
	.foot-brand {
		display: grid;
		gap: 14px;
		align-content: start;
		max-width: 320px;
	}
	.foot-links {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		gap: 32px;
	}
	.foot-col h2 {
		font-size: 14px;
		font-weight: 600;
		color: var(--color-text);
		margin-bottom: 12px;
	}
	.foot-col ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 4px;
	}
	.foot-col a {
		display: inline-flex;
		align-items: center;
		min-height: 30px;
		color: var(--color-text-3);
		text-decoration: none;
		font-size: 14.5px;
	}
	.foot-col a:hover {
		color: var(--color-text);
	}
	.legal {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 8px 24px;
		padding-top: 20px;
		padding-bottom: 32px;
		border-top: 1px solid var(--color-border-subtle);
		color: var(--color-text-4);
		font-size: 13.5px;
	}
	@media (max-width: 900px) {
		.foot {
			grid-template-columns: 1fr;
		}
		.foot-links {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
</style>
