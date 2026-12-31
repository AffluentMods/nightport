<script>
	// Native popovers provide Escape and outside-click dismissal without client JS.
	import '../app.css';
	import { page } from '$app/state';
	import Mark from '$lib/components/Mark.svelte';
	import { DISCORD_URL, LEGAL_LINE, REPO_URL, SPONSORS_URL } from '$lib/site.js';
	import { LATEST_VERSION } from '$lib/latest.js';

	let { children } = $props();

	const version = $derived(page.data?.release?.version ?? LATEST_VERSION);

	const product = $derived([
		{ href: '/start', label: 'Set up with AI', note: 'Copy a prompt and browse the help library' },
		{ href: '/compare', label: 'Compare', note: 'Orca, T3 Code and other AI tools' },
		{ href: '/features', label: 'Features', note: 'Everything it does, on one page' },
		{ href: '/#tour', label: 'Tour', note: 'Explore five real workflows' },
		{ href: '/docs/security', label: 'Privacy and security', note: 'What leaves your computer, and what never does' },
		{ href: '/download', label: 'Download', note: 'Windows, macOS and Linux, with checksums' }
	].filter((item) => item.href !== '/#tour' || page.url.pathname !== '/'));

	const nav = [
		{ href: '/pricing', label: 'Pricing' },
		{ href: '/changelog', label: 'Changelog' },
		{ href: '/docs', label: 'Docs' },
		{ href: '/support', label: 'Support' }
	];

	const footer = [
		{
			title: 'Product',
			links: [
				{ href: '/features', label: 'Features' },
				{ href: '/compare', label: 'Compare apps' },
				{ href: '/pricing', label: 'Pricing' },
				{ href: '/download', label: 'Download' },
				{ href: '/changelog', label: 'Changelog' }
			]
		},
		{
			title: 'Resources',
			links: [
				{ href: '/start', label: 'Set up with AI' },
				{ href: '/docs', label: 'Your first ten minutes' },
				{ href: '/faq', label: 'Questions and answers' },
				{ href: '/support', label: 'Support' },
				{ href: DISCORD_URL, label: 'Discord', external: true },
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
			<Mark size={33} />
			<span>Nightport</span>
		</a>

		<nav class="nav-wide" aria-label="Main">
			<ul>
				<li>
					<div class="menu">
						<button popovertarget="products">Product <span class="caret" aria-hidden="true"></span></button>
						<ul class="menu-panel" id="products" popover="auto">
							{#each product as p (p.href)}
								<li>
									<a href={p.href}>
										<span class="menu-label">{p.label}</span>
										<span class="menu-note">{p.note}</span>
									</a>
								</li>
							{/each}
						</ul>
					</div>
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

		<a class="build" href="/changelog#v{version}" aria-label="Release notes for version {version}">v{version}</a>
		<a class="btn btn-small dl" href="/download">Download</a>

		<div class="menu menu-small">
			<button popovertarget="navigation">Menu</button>
			<ul class="menu-panel" id="navigation" popover="auto">
				{#each [...product, ...nav] as p (p.href)}
					<li><a href={p.href}><span class="menu-label">{p.label}</span></a></li>
				{/each}
				<li><a href={REPO_URL} rel="noopener noreferrer"><span class="menu-label">GitHub</span></a></li>
			</ul>
		</div>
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
				One desktop for your AI team. Free and open source under the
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
		background: rgb(9 10 14 / 0.92);
		border-bottom: 1px solid var(--color-border-subtle);
	}
	@supports (backdrop-filter: blur(1px)) {
		.site-header {
			background: rgb(9 10 14 / 0.78);
			backdrop-filter: blur(12px) saturate(140%);
		}
	}
	.bar {
		display: flex;
		align-items: center;
		gap: 14px;
		min-height: 74px;
	}
	.brand {
		min-height:44px;
		display: inline-flex;
		align-items: center;
		gap: 10px;
		color: var(--color-text);
		text-decoration: none;
		font-weight: 650;
		font-size: 21px;
		letter-spacing: -0.01em;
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
	.menu > button {
		display: inline-flex;
		align-items: center;
		gap: 7px;
		min-height: 44px;
		padding: 0 12px;
		border-radius: var(--radius-sm);
		color: var(--color-text-2);
		text-decoration: none;
		font-size: 15px;
		font-weight: 500;
		cursor: pointer;
	}
	.nav-wide a:hover,
	.menu > button:hover,
	.menu:has(:popover-open) > button {
		color: var(--color-text);
		background: var(--color-hover);
	}
	.nav-wide a[aria-current='page'] {
		color: var(--color-text);
	}
	.menu > button { background: transparent; border: 0; font-family: inherit; }
	.caret {
		width: 7px;
		height: 7px;
		border-right: 1.5px solid currentColor;
		border-bottom: 1.5px solid currentColor;
		transform: translateY(-2px) rotate(45deg);
		transition: transform 160ms var(--ease);
	}
	.menu:has(:popover-open) .caret {
		transform: translateY(1px) rotate(225deg);
	}
	.nav-wide button { anchor-name: --product-button; }
	.menu-panel:popover-open { display: grid; }
	.menu-panel {
		position: fixed;
		inset: 68px auto auto 40%;
		left: anchor(--product-button left, 40%);
		gap: 2px;
		width: 300px;
		max-height: calc(100dvh - 84px);
		overflow-y:auto;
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
		right: 14px;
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
		min-height: 44px;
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

	.dl { min-height:44px; border-radius:10px; background:var(--color-brand); color:#0b1020; box-shadow:0 3px 16px #8ab3ff20; font-weight:620; }
	.dl:hover { background:#c6d5ff; color:#0b1430; }
	@media(max-width:420px) { .bar { gap:8px; padding-inline:14px } .brand { font-size:18px; gap:6px } .dl { padding-inline:10px } }

	main:has(:global(.harbor)) + .site-footer { margin-top:0 }
	@media(max-width:360px) { .menu-small > button { padding-inline:4px } .bar { gap:5px } }
	.build {display:none}
	@media(min-width:1100px){
		.build {display:inline-flex;align-items:center;gap:8px;color:var(--color-text-2);font:13px ui-monospace,monospace;text-decoration:none;min-height:44px;margin-left:auto}
		.build::before {content:'';width:6px;height:6px;background:#70dda9;box-shadow:0 0 9px #55e69e66;border-radius:100%}
		.build:hover {color:white}
	}
</style>
