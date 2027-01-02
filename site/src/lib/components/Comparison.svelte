<script>
	// Nightport beside one other app, from the checked facts. The words are in $lib/compare.js.
	import { AHEAD, appName, groupsFor, PAGES, readOn, WEAK } from '$lib/compare.js';
	import { SITE_URL } from '$lib/site.js';
	import Claims from './Claims.svelte';
	import FactTable from './FactTable.svelte';
	import HowChecked from './HowChecked.svelte';

	/** @type {{ app: 'orca' | 't3code' }} */
	let { app } = $props();
	const page = $derived(PAGES[app]);
	const name = $derived(appName(app));
	const apps = $derived(['nightport', app]);
	const groups = $derived(groupsFor(apps));
	const count = $derived(groups.reduce((n, g) => n + g.rows.length, 0));
	const url = $derived(`${SITE_URL}/compare/${page.slug}`);
	const title = $derived(`Nightport vs ${name}: ${count} points, each with its source`);
</script>

<svelte:head>
	<title>{title}</title>
	<meta name="description" content={page.description} />
	<meta property="og:title" content={title} />
	<meta property="og:description" content={page.description} />
	<meta property="og:url" content={url} />
	<meta property="og:image" content={`${SITE_URL}/og-image.jpg`} />
	<link rel="canonical" href={url} />
</svelte:head>

<div class="container">
	<header>
		<p><a href="/compare">All comparisons</a></p>
		<h1>Nightport vs {name}</h1>
		<p class="lead">{page.lead}</p>
		<p class="quiet">Checked {readOn(apps)}. We make Nightport, so every answer links to where we read it.</p>
	</header>

	<div class="two">
		<section>
			<h2>Pick {name} if</h2>
			<Claims claims={page.theirs} links={false} />
			<p><a class="btn" href={page.home} rel="noopener noreferrer">Visit {name}</a></p>
		</section>
		<section>
			<h2>Pick Nightport if</h2>
			<Claims claims={page.ours} links={false} />
			<p><a class="btn btn-primary" href="/download">Download Nightport</a></p>
		</section>
	</div>

	<section class="split">
		<div>
			<h2>Where {name} is ahead</h2>
			<p class="quiet">{AHEAD[app].length} points today.</p>
		</div>
		<Claims claims={AHEAD[app]} />
	</section>
	<section class="split">
		<h2>Where Nightport is ahead</h2>
		<Claims claims={page.best} />
	</section>
	<section class="split">
		<h2>About the same</h2>
		<p class="same">{page.same.text}</p>
	</section>
	<section class="split">
		<div>
			<h2>Know this before you pick Nightport</h2>
			<p class="quiet">Limits that may surprise you.</p>
		</div>
		<Claims claims={WEAK} />
	</section>

	<section class="all">
		<h2 id="side">All {count} points</h2>
		<nav aria-label="Groups of points">
			{#each groups as g (g.id)}<a href={`#${g.id}`}>{g.name}</a>{/each}
		</nav>
		<FactTable {apps} full />
	</section>
	<HowChecked {apps} />
</div>

<style>
	header {
		max-width: 800px;
		padding: clamp(40px, 6vw, 80px) 0 48px;
	}
	h1 {
		margin: 12px 0 18px;
	}
	.quiet {
		margin-top: 14px;
		color: var(--color-text-3);
		font-size: 15px;
	}
	h2 {
		font-size: clamp(1.4rem, 1.2rem + 0.8vw, 1.8rem);
	}
	.two {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 40px clamp(32px, 6vw, 88px);
		padding-top: 40px;
		border-top: 1px solid var(--color-border);
	}
	.two h2 {
		margin-bottom: 18px;
	}
	.two p {
		margin-top: 24px;
	}
	.split {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
		gap: 20px clamp(32px, 5vw, 72px);
		margin-top: 56px;
		padding-top: 40px;
		border-top: 1px solid var(--color-border);
	}
	.same {
		color: var(--color-text-2);
		line-height: 1.65;
	}
	.all {
		margin-top: 96px;
	}
	nav {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 22px;
		margin-top: 12px;
	}
	nav a {
		display: inline-block;
		padding: 6px 0;
	}
	@media (max-width: 800px) {
		.two,
		.split {
			grid-template-columns: 1fr;
		}
	}
</style>
