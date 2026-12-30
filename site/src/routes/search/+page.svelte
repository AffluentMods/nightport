<script>
	import { SITE_URL } from '$lib/site.js';

	let { data } = $props();
</script>

<svelte:head>
	<title>{data.q ? `${data.q}: search Nightport's docs` : "Search Nightport's docs"}</title>
	<meta name="robots" content="noindex" />
	<link rel="canonical" href={`${SITE_URL}/search`} />
</svelte:head>

<div class="container">
	<header class="page-head">
		<p class="eyebrow">Docs</p>
		<h1>Search the docs</h1>
		<form class="search" action="/search" method="get" role="search">
			<label class="visually-hidden" for="q">Search the docs</label>
			<input id="q" name="q" type="search" value={data.q} placeholder="Keys, huddles, the relay..." autocomplete="off" />
			<button class="btn btn-primary" type="submit">Search</button>
		</form>
	</header>

	{#if data.q}
		{#if data.results.length}
			<p class="muted">{data.results.length} {data.results.length === 1 ? 'result' : 'results'} for "{data.q}"</p>
			<ul class="results">
				{#each data.results as r (r.href + r.title)}
					<li>
						<a href={r.href}>{r.title}</a>
						<span class="where">{r.where}</span>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="muted">Nothing found for "{data.q}". Try fewer words, or browse <a href="/docs">the guide</a> and the <a href="/faq">questions and answers</a>.</p>
		{/if}
	{/if}
</div>

<style>
	.search {
		display: flex;
		gap: 10px;
		max-width: 640px;
		margin-top: 22px;
	}
	.search input {
		min-width: 0;
		flex: 1;
		min-height: 46px;
		padding: 0 14px;
		border: 1px solid var(--color-border-control);
		border-radius: var(--radius-sm);
		background: var(--color-chrome);
		color: var(--color-text);
		font: inherit;
	}
	.results {
		list-style: none;
		margin: 18px 0 0;
		padding: 0;
		display: grid;
		gap: 4px;
		max-width: 760px;
	}
	.results li {
		display: grid;
		gap: 2px;
		padding: 12px 16px;
		border: 1px solid var(--color-border-subtle);
		border-radius: var(--radius);
		background: var(--color-chrome);
	}
	.results a {
		font-weight: 600;
		text-decoration: none;
	}
	.where {
		color: var(--color-text-3);
		font-size: 14px;
	}
	@media (max-width: 420px) { .search { flex-direction: column } }
</style>
