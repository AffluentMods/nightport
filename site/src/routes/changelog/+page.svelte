<script>
	// /changelog: every version, newest first. A rail of versions on the left stays in view while
	// the release cards scroll on the right; the newest five are open and the rest fold into one
	// "Older releases" list. Each line carries a small tag read from its wording (latest.js kindOf).
	import { SITE_URL } from '$lib/site.js';
	import { kindOf } from '$lib/latest.js';

	let { data } = $props();

	const OPEN = 5;
	const recent = $derived(data.releases.slice(0, OPEN));
	const older = $derived(data.releases.slice(OPEN));

	/** "2026-12-12" as "12 December 2026". */
	const when = (/** @type {string} */ d) => {
		const t = Date.parse(`${d}T12:00:00Z`);
		return Number.isNaN(t)
			? d
			: new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
	};
</script>

<svelte:head>
	<title>Changelog: Nightport</title>
	<meta name="description" content="Release notes for Nightport. Every version listed newest first in plain language." />
	<link rel="canonical" href={`${SITE_URL}/changelog`} />
</svelte:head>

{#snippet release(/** @type {{ version: string, date: string, items: string[] }} */ r, /** @type {boolean} */ latest)}
	<article class="card" id={`v${r.version}`} aria-labelledby={`v${r.version}-title`}>
		<header class="card-head">
			<h2 id={`v${r.version}-title`}>Version {r.version}</h2>
			{#if latest}<span class="latest">Latest</span>{/if}
			<time datetime={r.date}>{when(r.date)}</time>
		</header>
		<ul class="items">
			{#each r.items as item (item)}
				{@const k = kindOf(item)}
				<li><span class="tag tag-{k.toLowerCase()}">{k}</span><span>{item}</span></li>
			{/each}
		</ul>
	</article>
{/snippet}

<div class="container">
	<header class="page-head">
		<p class="eyebrow">Changelog</p>
		<h1>What changed, <span class="soft">version by version.</span></h1>
		<p class="lead">
			Every release of Nightport in plain words, newest first. Nightport tells you when a new one is out.
			<a href="/download">Download the latest</a>.
		</p>
	</header>

	<div class="layout">
		<nav class="rail" aria-label="Versions">
			<ol>
				{#each data.releases as r, i (r.version)}
					<li>
						<a href={`#v${r.version}`}>
							<span class="dot" class:first={i === 0} aria-hidden="true"></span>
							<span class="rail-v">{r.version}</span>
							<span class="rail-d">{when(r.date)}</span>
						</a>
					</li>
				{/each}
			</ol>
		</nav>

		<div class="cards">
			{#each recent as r, i (r.version)}
				{@render release(r, i === 0)}
			{/each}
			{#if older.length}
				<details class="older">
					<summary>Older releases <span class="count">{older.length}</span></summary>
					<div class="cards">
						{#each older as r (r.version)}
							{@render release(r, false)}
						{/each}
					</div>
				</details>
			{/if}
		</div>
	</div>
</div>

<style>
	.layout {
		display: grid;
		grid-template-columns: 220px minmax(0, 1fr);
		gap: clamp(24px, 4vw, 56px);
		align-items: start;
	}
	.rail {
		position: sticky;
		top: 88px;
		max-height: calc(100vh - 120px);
		overflow-y: auto;
		scrollbar-width: thin;
	}
	.rail ol {
		position: relative;
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.rail ol::before {
		content: '';
		position: absolute;
		left: 6px;
		top: 12px;
		bottom: 12px;
		width: 1px;
		background: var(--color-border-subtle);
	}
	.rail a {
		position: relative;
		display: grid;
		grid-template-columns: 14px auto;
		column-gap: 12px;
		padding: 7px 8px 7px 0;
		border-radius: 8px;
		text-decoration: none;
	}
	.rail a:hover .rail-v {
		color: var(--color-text);
	}
	.dot {
		grid-row: span 2;
		align-self: center;
		width: 13px;
		height: 13px;
		border-radius: 50%;
		border: 2px solid var(--color-border-control);
		background: var(--color-page);
	}
	.dot.first {
		border-color: var(--color-brand);
		background: var(--color-brand);
		box-shadow: 0 0 0 4px rgb(123 131 255 / 0.18);
	}
	.rail-v {
		color: var(--color-text-2);
		font-weight: 600;
		font-variant-numeric: tabular-nums;
	}
	.rail-d {
		color: var(--color-text-4);
		font-size: 13px;
	}

	.cards {
		display: grid;
		gap: 16px;
	}
	.card {
		scroll-margin-top: 88px;
		padding: clamp(20px, 3vw, 28px);
		border: 1px solid var(--color-border-subtle);
		border-radius: var(--radius-lg);
		background: var(--color-chrome);
	}
	.card:first-child {
		border-color: var(--color-brand-line);
	}
	.card-head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 12px;
		margin-bottom: 16px;
	}
	.card-head h2 {
		font-size: 1.35rem;
		letter-spacing: -0.02em;
	}
	.latest {
		padding: 2px 9px;
		border-radius: 999px;
		background: var(--color-brand);
		color: var(--color-on-brand);
		font-size: 12.5px;
		font-weight: 650;
	}
	time {
		margin-left: auto;
		color: var(--color-text-3);
		font-size: 14px;
	}
	.items {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 12px;
	}
	.items li {
		display: grid;
		grid-template-columns: 82px minmax(0, 1fr);
		gap: 12px;
		align-items: baseline;
		color: var(--color-text-2);
		line-height: 1.55;
	}
	.tag {
		justify-self: start;
		padding: 1px 8px;
		border-radius: 999px;
		font-size: 12.5px;
		font-weight: 600;
	}
	.tag-new {
		background: rgb(123 131 255 / 0.16);
		color: var(--color-brand-text);
	}
	.tag-improved {
		background: rgb(79 200 150 / 0.13);
		color: oklch(0.82 0.12 165);
	}
	.tag-fixed {
		background: rgb(230 180 80 / 0.13);
		color: oklch(0.84 0.12 80);
	}

	.older {
		margin-top: 8px;
		border: 1px solid var(--color-border-subtle);
		border-radius: var(--radius-lg);
	}
	.older > summary {
		display: flex;
		align-items: center;
		gap: 10px;
		min-height: 52px;
		padding: 0 20px;
		cursor: pointer;
		color: var(--color-text);
		font-weight: 600;
	}
	.older > summary:hover {
		background: var(--color-hover);
	}
	.count {
		padding: 1px 8px;
		border-radius: 999px;
		background: var(--color-overlay);
		color: var(--color-text-3);
		font-size: 13px;
	}
	.older[open] > summary {
		border-bottom: 1px solid var(--color-border-subtle);
	}
	.older > .cards {
		padding: 16px;
	}

	@media (max-width: 820px) {
		.layout {
			grid-template-columns: 1fr;
		}
		.rail {
			position: static;
			max-height: none;
		}
		.rail ol {
			display: flex;
			gap: 6px;
			overflow-x: auto;
			padding-bottom: 4px;
		}
		.rail ol::before,
		.dot,
		.rail-d {
			display: none;
		}
		.rail a {
			display: inline-flex;
			padding: 6px 12px;
			border: 1px solid var(--color-border-subtle);
			border-radius: 999px;
		}
		.items li {
			grid-template-columns: 1fr;
			gap: 4px;
		}
	}
</style>
