<script>
	import '../app.css';
	import { page } from '$app/state';
	import Mark from '$lib/components/Mark.svelte';
	import { LEGAL_LINE, SPONSORS_URL } from '$lib/site.js';

	let { children } = $props();

	const nav = [
		{ href: '/download', label: 'Download' },
		{ href: '/docs', label: 'Docs' },
		{ href: '/privacy', label: 'Privacy', wide: true },
		{ href: '/#support-nightport', label: 'Support' }
	];

	/** @param {string} href */
	const current = (href) =>
		href !== '/#support-nightport' &&
		(page.url.pathname === href || page.url.pathname.startsWith(`${href}/`));
</script>

<a href="#main" class="skip-link">Skip to content</a>

<header class="site-header">
	<div class="container bar">
		<a class="brand" href="/" aria-label="Nightport home">
			<Mark size={26} />
			<span>Nightport</span>
		</a>
		<nav aria-label="Main">
			<ul>
				{#each nav as item (item.href)}
					<li class:wide={item.wide}>
						<a href={item.href} aria-current={current(item.href) ? 'page' : undefined}>{item.label}</a>
					</li>
				{/each}
			</ul>
		</nav>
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
				Free and open source under the GPL-3.0. Runs on your own API keys, with no servers of ours.
			</p>
		</div>
		<nav class="foot-links" aria-label="Footer">
			<a href="/download">Download</a>
			<a href="/docs">Getting started</a>
			<a href="/docs/security">Privacy and security in the app</a>
			<a href="/privacy">Website privacy</a>
			<a href={SPONSORS_URL} rel="noopener noreferrer">Sponsor on GitHub</a>
		</nav>
	</div>
	<div class="container legal">
		<p>{LEGAL_LINE}</p>
	</div>
</footer>

<style>
	.site-header {
		position: sticky;
		top: 0;
		z-index: 10;
		background: oklch(0.205 0 0 / 0.92);
		border-bottom: 1px solid var(--color-border-subtle);
	}
	@supports (backdrop-filter: blur(1px)) {
		.site-header {
			background: oklch(0.205 0 0 / 0.8);
			backdrop-filter: blur(10px);
		}
	}
	.bar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		height: 60px;
	}
	.brand {
		display: inline-flex;
		align-items: center;
		gap: 10px;
		color: var(--color-text);
		text-decoration: none;
		font-weight: 600;
		font-size: 17px;
		letter-spacing: -0.01em;
	}
	nav ul {
		display: flex;
		gap: 4px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	nav a {
		display: inline-flex;
		align-items: center;
		min-height: 40px;
		padding: 0 12px;
		border-radius: var(--radius-sm);
		color: var(--color-text-2);
		text-decoration: none;
		font-size: 15px;
	}
	nav a:hover {
		color: var(--color-text);
		background: var(--color-hover);
	}
	nav a[aria-current='page'] {
		color: var(--color-text);
		background: var(--color-hover);
	}
	@media (max-width: 560px) {
		.wide {
			display: none;
		}
		nav a {
			padding: 0 9px;
		}
		.bar > .brand span {
			display: none;
		}
	}

	.site-footer {
		margin-top: 120px;
		border-top: 1px solid var(--color-border-subtle);
		background: var(--color-chrome);
	}
	.foot {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		gap: 32px;
		padding-top: 40px;
		padding-bottom: 32px;
	}
	.foot-brand {
		max-width: 360px;
		display: grid;
		gap: 12px;
	}
	.foot-links {
		display: grid;
		grid-template-columns: repeat(2, auto);
		gap: 10px 40px;
		align-content: start;
	}
	.foot-links a {
		color: var(--color-text-2);
		text-decoration: none;
		font-size: 15px;
	}
	.foot-links a:hover {
		color: var(--color-text);
		text-decoration: underline;
	}
	.legal {
		padding-top: 18px;
		padding-bottom: 28px;
		border-top: 1px solid var(--color-border-subtle);
	}
	.legal p {
		font-size: 14px;
		color: var(--color-text-3);
	}
	@media (max-width: 560px) {
		.foot-links {
			grid-template-columns: 1fr;
		}
	}
</style>
