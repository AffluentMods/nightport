<script>
	import { guideHref, words } from '$lib/guide.js';
	import { SITE_URL } from '$lib/site.js';

	let { data } = $props();
	const group = $derived(data.group);
</script>

<svelte:head>
	<title>{group.title}: the Nightport guide</title>
	<meta name="description" content={`How to, step by step: ${group.topics.map((t) => t.title).join('. ')}.`} />
	<link rel="canonical" href={`${SITE_URL}${guideHref(group.id)}`} />
</svelte:head>

<h1 class="title">{group.title}</h1>
<p class="lead">
	The same guide is in the app: press <strong>Help</strong> at the bottom of the sidebar, and
	<strong>Take me there</strong> opens the right place with the steps beside it.
</p>

{#each group.topics as t (t.id)}
	<section>
		<h2 id={t.id}>{t.title}</h2>
		<!-- eslint-disable-next-line svelte/no-at-html-tags: the app's own guide, escaped in guide.js -->
		<p>{@html words(t.what)}</p>
		<ol>
			{#each t.steps as s (s)}
				<li>{@html words(s)}</li>
			{/each}
		</ol>
		{#if t.notes}
			<ul class="notes">
				{#each t.notes as n (n)}
					<li>{@html words(n)}</li>
				{/each}
			</ul>
		{/if}
	</section>
{/each}

<nav class="turn" aria-label="More of the guide">
	{#if data.before}<a href={guideHref(data.before.id)}><span>Before this</span>{data.before.title}</a>{/if}
	{#if data.after}<a class="after" href={guideHref(data.after.id)}><span>Next</span>{data.after.title}</a>{/if}
</nav>

<style>
	section:first-of-type {
		margin-top: 40px;
	}
	section + section {
		margin-top: 44px;
		padding-top: 32px;
		border-top: 1px solid var(--color-border-subtle);
	}
	ol li + li {
		margin-top: 8px;
	}
	.notes {
		color: var(--color-text-2);
		font-size: 0.95em;
	}
	.turn {
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
		margin-top: 56px;
	}
	.turn a {
		flex: 1 1 220px;
		padding: 14px 18px;
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
		text-decoration: none;
		font-weight: 600;
	}
	.turn a:hover {
		background: var(--color-hover);
	}
	.turn .after {
		text-align: right;
	}
	.turn span {
		display: block;
		color: var(--color-text-3);
		font-size: 14px;
		font-weight: 400;
	}
</style>
