<script>
	// How the facts were read, and the version of each app.
	import { appName, day, FACTS, groupsFor, readOn, RENAMED, version } from '$lib/compare.js';

	/** @type {{ apps: string[] }} */
	let { apps } = $props();
	const rows = $derived(groupsFor(apps).flatMap((g) => g.rows.map((r) => r.row)));
	const shown = $derived(FACTS.filter((f) => apps.includes(f.app) && rows.includes(f.row)));
	const missing = $derived(shown.filter((f) => f.verdict === 'not found').length);
</script>

<section>
	<h2 id="how">How we checked</h2>
	<div>
		<p>
			We read each maker’s own pages, documentation and public source on {readOn(apps)}. We did not install or test the
			other apps for this, so these are the makers’ words and not a test. Apps change every week.
		</p>
		<p>
			<strong>Not found is not a no.</strong> It means the pages we read don’t say. {missing} of the {shown.length} answers
			on this page are like that.
		</p>
		<ul>
			{#each apps as a (a)}
				<li><strong>{appName(a)}</strong>: {version(/** @type {any} */ (shown.find((f) => f.app === a)))}, read {readOn([a], true)}{#if RENAMED[a]}.
					<a href={RENAMED[a].url} rel="noopener noreferrer">{RENAMED[a].was} got this name on {day(RENAMED[a].since)}</a>. On {day(RENAMED[a].looked)} some of its
					own pages and its download still said {RENAMED[a].was}, so sources are on both sites.{/if}</li>
			{/each}
		</ul>
		<p>Is something wrong or out of date? <a href="/support">Tell us</a> and we will read it again.</p>
	</div>
</section>

<style>
	section {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
		gap: 20px clamp(32px, 5vw, 72px);
		margin-top: 80px;
		padding-top: 40px;
		border-top: 1px solid var(--color-border);
	}
	h2 {
		font-size: clamp(1.4rem, 1.2rem + 0.8vw, 1.8rem);
	}
	div {
		display: grid;
		gap: 16px;
		color: var(--color-text-2);
		line-height: 1.6;
	}
	strong {
		color: var(--color-text);
		font-weight: 600;
	}
	ul {
		display: grid;
		gap: 6px;
		margin: 0;
		padding-left: 1.1em;
	}
	@media (max-width: 800px) {
		section {
			grid-template-columns: 1fr;
		}
	}
</style>
