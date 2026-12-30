<script>
	// The docs frame: a search bar on top, the sections by category on the left, the page in a
	// readable column, and "On this page" on the right. All plain links and a form: no script.
	import { page } from '$app/state';
	import { DOCS } from '$lib/docs-nav.js';

	let { children } = $props();

	const here = $derived(DOCS.flatMap((g) => g.pages).find((p) => p.href === page.url.pathname) ?? null);
</script>

{#snippet sections()}
	{#each DOCS as g (g.title)}
		<p class="group-title">{g.title}</p>
		<ul>
			{#each g.pages as p (p.href)}
				<li>
					<a href={p.href} aria-current={page.url.pathname === p.href ? 'page' : undefined}>{p.label}</a>
				</li>
			{/each}
		</ul>
	{/each}
{/snippet}

<div class="container">
	<div class="docs-top">
		<p class="docs-label">Documentation</p>
		<form class="search" action="/search" method="get" role="search">
			<label class="visually-hidden" for="docs-q">Search the docs</label>
			<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"
				><circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="1.6" /><path d="M10.5 10.5 14 14" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" /></svg
			>
			<input id="docs-q" name="q" type="search" placeholder="Search the docs" autocomplete="off" />
			<button class="btn btn-small" type="submit">Search</button>
		</form>
	</div>

	<div class="docs">
		<aside class="side">
			<nav class="wide" aria-label="Docs">{@render sections()}</nav>
			<!-- On a phone the sections fold away, so the page itself comes first. A new page starts folded. -->
			{#key page.url.pathname}
				<details class="fold">
					<summary><span>All pages</span><strong>{here?.label ?? 'Docs'}</strong></summary>
					<nav aria-label="Docs">{@render sections()}</nav>
				</details>
			{/key}
		</aside>

		<article class="prose body">
			{@render children()}
		</article>

		<aside class="toc">
			{#if here?.parts.length}
				<nav aria-label="On this page">
					<p class="group-title">On this page</p>
					<ul>
						{#each here.parts as part (part.id)}
							<li><a href={`#${part.id}`}>{part.label}</a></li>
						{/each}
					</ul>
				</nav>
			{/if}
		</aside>
	</div>
</div>

<style>
	.docs-top {
		position: relative;
		isolation: isolate;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		padding: clamp(40px, 6vw, 72px) 0 28px;
		border-bottom: 1px solid var(--color-border-subtle);
	}
	.docs-top::before {
		content: '';
		position: absolute;
		inset: -40px 0 auto;
		height: 300px;
		z-index: -1;
		background: radial-gradient(45% 60% at 20% 30%, rgb(123 131 255 / 0.12), transparent 70%);
		pointer-events: none;
	}
	.docs-top .docs-label {
		margin: 0;
	}
	.search {
		box-sizing: border-box;
		display: flex;
		align-items: center;
		gap: 8px;
		flex: 0 1 460px;
		min-width:0;
		max-width:100%;
		padding: 4px 4px 4px 12px;
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-sm);
		background: var(--color-chrome);
		color: var(--color-text-3);
	}
	.search:focus-within {
		border-color: var(--color-brand);
	}
	.search input {
		flex: 1;
		min-width: 0;
		min-height: 36px;
		border: 0;
		background: transparent;
		color: var(--color-text);
		font: inherit;
		outline: none;
	}

	.docs {
		display: grid;
		grid-template-columns: 210px minmax(0, 1fr) 200px;
		gap: clamp(28px, 4vw, 56px);
		padding-top: 40px;
	}
	.side nav,
	.toc nav {
		position: sticky;
		top: 88px;
	}
	.fold {
		display: none;
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-sm);
	}
	.fold summary {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 48px;
		padding: 0 14px;
		cursor: pointer;
		list-style: none;
	}
	.fold summary::-webkit-details-marker {
		display: none;
	}
	.fold summary span {
		color: var(--color-text-3);
	}
	.fold summary::after {
		content: '';
		width: 8px;
		height: 8px;
		margin-left: auto;
		border: solid var(--color-text-2);
		border-width: 0 2px 2px 0;
		transform: translateY(-2px) rotate(45deg);
	}
	.fold[open] summary::after {
		transform: translateY(2px) rotate(225deg);
	}
	.fold nav {
		padding: 12px 6px 10px;
		border-top: 1px solid var(--color-border-subtle);
	}
	.group-title {
		margin: 18px 0 6px 10px;
		color: var(--color-text-3);
		font-size: 12.5px;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
	}
	.side .group-title:first-child,
	.toc .group-title {
		margin-top: 0;
	}
	.side ul,
	.toc ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 2px;
	}
	.side a {
		display: block;
		padding: 7px 10px;
		border-radius: 8px;
		color: var(--color-text-2);
		text-decoration: none;
		font-size: 15px;
	}
	.side a:hover {
		background: var(--color-hover);
		color: var(--color-text);
	}
	.side a[aria-current='page'] {
		color: var(--color-text);
		background: var(--color-brand-soft);
		box-shadow: inset 2px 0 0 var(--color-brand);
		font-weight: 550;
	}
	.toc ul {
		border-left: 1px solid var(--color-border-subtle);
	}
	.toc a {
		display: block;
		padding: 5px 0 5px 12px;
		margin-left: -1px;
		border-left: 1px solid transparent;
		color: var(--color-text-3);
		text-decoration: none;
		font-size: 14px;
	}
	.toc a:hover {
		color: var(--color-text);
		border-left-color: var(--color-brand);
	}

	/* The reading column: periwinkle links and small pills for code and keys. */
	.body :global(h1.title) {
		font-size: clamp(2.2rem, 1.6rem + 2.4vw, 3.25rem);
		letter-spacing: -0.04em;
		line-height: 1.05;
		margin-bottom: 14px;
	}
	.body :global(h2) {
		scroll-margin-top: 88px;
	}
	.body :global(a) {
		color: var(--color-brand-text);
	}
	.body :global(code),
	.body :global(kbd) {
		padding: 0.12em 0.45em;
		border: 1px solid var(--color-border);
		border-radius: 6px;
		background: var(--color-raised);
		font-size: 0.86em;
	}
	.body :global(kbd) {
		border-bottom-width: 2px;
		font-family: var(--font-ui);
		font-weight: 550;
	}

	@media (max-width: 1100px) {
		.docs {
			grid-template-columns: 200px minmax(0, 1fr);
		}
		.toc {
			display: none;
		}
	}
	@media (max-width: 820px) {
		.docs {
			grid-template-columns: 1fr;
			gap: 24px;
			padding-top: 24px;
		}
		.side .wide {
			display: none;
		}
		.fold {
			display: block;
		}
		.fold nav {
			position: static;
		}
		.side a {
			padding: 11px 10px;
		}
		.search {
			flex-basis: 100%;
		}
	}

	.docs-label { font-size:1.25rem; font-weight:600; letter-spacing:-.03em }
	.search { background:#080e2188; border-color:#627398 }
	.search button { background:#283c6d; color:#f4f7ff }
	.search button:hover { background:#354e87 }
	.docs :global(.title) { letter-spacing:-.04em; line-height:1.1 }
</style>
