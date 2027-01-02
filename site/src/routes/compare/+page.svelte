<script>
	// Eight apps, from the checked facts. The words are in $lib/compare.js.
	import { AHEAD, APPS, groupsFor, PAGES, PICK, readOn, WEAK } from '$lib/compare.js';
	import Claims from '$lib/components/Claims.svelte';
	import FactTable from '$lib/components/FactTable.svelte';
	import HowChecked from '$lib/components/HowChecked.svelte';
	import { SITE_URL } from '$lib/site.js';

	const ids = APPS.map((a) => a.id);
	const others = APPS.filter((a) => a.id !== 'nightport');
	const groups = groupsFor(ids);
	const count = groups.reduce((n, g) => n + g.rows.length, 0);
	const pages = /** @type {Record<string, { slug: string }>} */ (PAGES);
	const pick = (/** @type {string} */ id) => `Pick it if ${PICK[id][0].toLowerCase()}${PICK[id].slice(1)}`;
	const title = 'Nightport vs T3 Code, Orca and five more AI coding apps';
	const description = `Who should pick which AI coding app, and where each is ahead of Nightport: ${count} points on ${ids.length} apps, each with its source.`;
</script>

<svelte:head>
	<title>{title}</title>
	<meta name="description" content={description} />
	<meta property="og:title" content={title} />
	<meta property="og:description" content={description} />
	<meta property="og:url" content={`${SITE_URL}/compare`} />
	<meta property="og:image" content={`${SITE_URL}/og-image.jpg`} />
	<link rel="canonical" href={SITE_URL + '/compare'} />
	<!-- On a narrow page: one app beside Nightport and the groups closed. Without it everything is open. -->
	<script src="/folds.js" defer></script>
</svelte:head>

<div class="container">
	<header>
		<h1>Which app fits you?</h1>
		<p class="lead">Eight apps that put AI to work on your code: who each one suits, and where it is ahead of ours.</p>
		<p class="quiet">Checked {readOn(ids)}. We make Nightport, so every answer links to where we read it.</p>
	</header>

	<section class="pair">
		<div>
			<h2>Nightport</h2>
			<p class="pick">{pick('nightport')}</p>
			<p class="act"><a class="btn btn-primary" href="/download">Download Nightport</a></p>
		</div>
		<div>
			<h3>Know this before you pick it</h3>
			<Claims claims={WEAK} links={false} />
		</div>
	</section>

	<div class="pair">
		{#each others as a (a.id)}
			<section>
				<h2>{a.name}</h2>
				<p class="pick">{pick(a.id)}</p>
				<h3>Ahead of Nightport</h3>
				{#if pages[a.id]}
					<Claims claims={AHEAD[a.id].slice(0, 3)} links={false} />
					<p class="act"><a href={`/compare/${pages[a.id].slug}`}>All {AHEAD[a.id].length} points, and Nightport vs {a.name} side by side</a></p>
				{:else}
					<Claims claims={AHEAD[a.id]} links={false} />
				{/if}
			</section>
		{/each}
	</div>
</div>

<div class="wide">
	<h2 id="side">All eight on {count} points</h2>
	<fieldset>
		<legend>Show Nightport beside</legend>
		<label><input type="radio" name="app" value="all" checked /> All seven</label>
		{#each others as a (a.id)}
			<label><input type="radio" name="app" value={a.id} /> {a.name}</label>
		{/each}
	</fieldset>
	<nav aria-label="Groups of points">
		{#each groups as g (g.id)}<a href={`#${g.id}`}>{g.name}</a>{/each}
	</nav>
	<FactTable apps={ids} folds />
</div>
<div class="container"><HowChecked apps={ids} /></div>

<style>
	header {
		max-width: 800px;
		padding: clamp(40px, 6vw, 80px) 0 48px;
	}
	h1 {
		margin-bottom: 18px;
	}
	.quiet {
		margin-top: 14px;
		color: var(--color-text-3);
		font-size: 15px;
	}
	section {
		padding: 32px 0 40px;
		border-top: 1px solid var(--color-border);
	}
	h2 {
		font-size: clamp(1.4rem, 1.2rem + 0.8vw, 1.8rem);
	}
	h3 {
		margin: 20px 0 12px;
		font-size: 1rem;
	}
	.pick {
		margin-top: 10px;
		font-size: 1.0625rem;
		line-height: 1.55;
	}
	.act {
		margin-top: 18px;
	}
	.pair {
		display: grid;
		grid-template-columns: 1fr 1fr;
		column-gap: clamp(32px, 6vw, 88px);
	}
	section.pair h3 {
		margin-top: 6px;
	}
	#side {
		margin-top: 56px;
	}
	.wide {
		max-width: 1560px;
		margin: 0 auto;
		padding: 0 24px;
	}
	.wide:has(input:not([value='all']):checked) {
		max-width: var(--content);
	}
	fieldset {
		display: flex;
		flex-wrap: wrap;
		gap: 2px 22px;
		max-width: 1200px;
		margin: 16px 0 12px;
		padding: 0;
		border: 0;
	}
	legend {
		margin-bottom: 4px;
		padding: 0;
		color: var(--color-text-3);
	}
	label {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		min-height: 36px;
		cursor: pointer;
	}
	input {
		width: 18px;
		height: 18px;
		margin: 0;
		accent-color: var(--color-brand);
	}
	nav {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 22px;
	}
	nav a {
		display: inline-block;
		padding: 6px 0;
	}
	/* One app beside Nightport, without a script. */
	.wide:has([value='t3code']:checked) :global([data-app]:not([data-app='nightport'], [data-app='t3code'])),
	.wide:has([value='orca']:checked) :global([data-app]:not([data-app='nightport'], [data-app='orca'])),
	.wide:has([value='conductor']:checked) :global([data-app]:not([data-app='nightport'], [data-app='conductor'])),
	.wide:has([value='claude-desktop']:checked) :global([data-app]:not([data-app='nightport'], [data-app='claude-desktop'])),
	.wide:has([value='chatgpt-codex']:checked) :global([data-app]:not([data-app='nightport'], [data-app='chatgpt-codex'])),
	.wide:has([value='cursor']:checked) :global([data-app]:not([data-app='nightport'], [data-app='cursor'])),
	.wide:has([value='vscode']:checked) :global([data-app]:not([data-app='nightport'], [data-app='vscode'])) {
		display: none !important;
	}
	@media (max-width: 800px) {
		.pair {
			grid-template-columns: 1fr;
		}
		section.pair h3 {
			margin-top: 28px;
		}
	}
</style>
