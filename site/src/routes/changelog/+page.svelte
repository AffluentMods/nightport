<script>
	import { SITE_URL } from '$lib/site.js';
	import { HEADLINES, kindOf } from '$lib/latest.js';

	let { data } = $props();

	const categories = ['New', 'Improved', 'Fixed'];
	// A rebuilt app reads best in the order its notes were written, not sorted by the wording of each line.
	const asWritten = new Set(['2.0.0']);
	function groups(r) {
		if (asWritten.has(r.version)) return [['What changed', r.items]];
		const buckets = new Map(categories.map(k => [k, []]));
		for (const line of r.items) {
			const category = /^(Open the usage panel|Review long builder commands)/.test(line) ? 'Fixed'
				: /^(Set up optional local Drive|Search chats, projects|Save 100 free|Use three new)/.test(line) ? 'New'
				: kindOf(line);
			buckets.get(category).push(line);
		}
		return [...buckets].filter(([, lines]) => lines.length);
	}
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
	<script src="/releases.js" defer></script>
</svelte:head>

<div class="container">
	<header class="page-head">
		<h1>What’s new in Nightport</h1>
		<p class="lead">Every release, from new tools to small fixes. Choose a version to read the details.</p>
		<p class="on"><a href="/download">Download the latest version</a></p>
	</header>
	<div class="journal">
		<nav aria-label="Versions">
			{#each data.releases as r,i}
				<a aria-current={i === 0 ? "location" : undefined} href={'#v'+r.version}>{r.version}<small>{when(r.date)}</small></a>
			{/each}
		</nav>
		<div class="entries">
			{#each data.releases as r,i}
				{@const sections = groups(r)}
				<details id={'v'+r.version} open={i===0}>
					<summary>
						<span class="stamp"><strong>{r.version}</strong>{#if !i}<b>Latest</b>{/if}<time datetime={r.date}>{when(r.date)}</time></span>
						{#if HEADLINES[r.version]}<span class="headline">{HEADLINES[r.version]}</span>{/if}
						{#if !asWritten.has(r.version)}<span class="counts">{#each sections as [name,lines]}<span>{lines.length} {name.toLowerCase()}</span>{/each}</span>{/if}
					</summary>
					{#each sections as [name,lines]}
						<section><h2>{name}</h2>
							<ul>{#each lines as line}<li>{line}</li>{/each}</ul>
						</section>
					{/each}
					<a class="permalink" href={'#v'+r.version}>Link to {r.version}</a>
				</details>
			{/each}
		</div>
	</div>
</div>
<style>
	.journal {
		display: grid;
		grid-template-columns: 176px minmax(0, 1fr);
		gap: clamp(28px, 5vw, 72px);
		padding-bottom: 48px;
	}
	nav {
		position: sticky;
		top: 88px;
		align-self: start;
		max-height: calc(100vh - 112px);
		overflow: auto;
		scrollbar-width: thin;
	}
	nav a {
		display: block;
		padding: 6px 12px;
		border-radius: 8px;
		color: var(--color-text-2);
		font-weight: 550;
		font-variant-numeric: tabular-nums;
		text-decoration: none;
	}
	nav a:hover {
		background: var(--color-hover);
		color: var(--color-text);
	}
	nav a[aria-current] {
		background: var(--color-raised);
		color: var(--color-text);
	}
	small {
		display: block;
		font-size: 0.8125rem;
		font-weight: 400;
		color: var(--color-text-3);
	}
	.entries {
		border-top: 1px solid var(--color-border);
	}
	details {
		border-bottom: 1px solid var(--color-border);
		scroll-margin-top: 72px;
	}
	summary {
		position: relative;
		padding: 22px 40px 22px 0;
		cursor: pointer;
		list-style: none;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	summary::after {
		content: '';
		position: absolute;
		top: 34px;
		right: 8px;
		width: 9px;
		height: 9px;
		border: solid var(--color-text-3);
		border-width: 0 2px 2px 0;
		transform: rotate(45deg);
	}
	details[open] summary::after {
		transform: translateY(5px) rotate(225deg);
	}
	.stamp,
	.counts {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 4px 14px;
	}
	strong {
		font-size: 1.5rem;
		font-weight: 600;
		letter-spacing: -0.03em;
	}
	b {
		font-weight: 550;
		color: var(--color-brand-text);
	}
	time,
	.counts {
		font-size: 0.9375rem;
		color: var(--color-text-3);
	}
	.headline {
		display: block;
		margin: 4px 0;
		font-size: 1.0625rem;
	}
	section {
		margin-bottom: 26px;
	}
	h2 {
		margin-bottom: 8px;
		font-size: 1rem;
		letter-spacing: -0.01em;
	}
	ul {
		margin: 0;
		padding-left: 1.15em;
	}
	li {
		max-width: 46em;
		color: var(--color-text-2);
		overflow-wrap: anywhere;
	}
	li + li {
		margin-top: 8px;
	}
	li::marker {
		color: var(--color-text-3);
	}
	.permalink {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		margin-bottom: 14px;
		font-size: 0.9375rem;
	}
	@media (max-width: 760px) {
		.journal {
			grid-template-columns: minmax(0, 1fr);
			gap: 16px;
		}
		nav {
			position: static;
			display: flex;
			gap: 4px;
			max-height: none;
		}
		nav a {
			display: flex;
			align-items: center;
			min-height: 44px;
		}
		nav small {
			display: none;
		}
	}
</style>
