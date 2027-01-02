<script>
	// A list of claims, each with links to the table rows it rests on.
	import { cell } from '$lib/compare.js';

	/** @type {{ claims: import('$lib/compare.js').Claim[], links?: boolean }} */
	let { claims, links = true } = $props();
	const rows = (/** @type {import('$lib/compare.js').Claim} */ c) =>
		[...new Map(Object.keys(c.on).map((id) => [id.split('.')[1], cell(id)?.row_label]))];
</script>

<ul>
	{#each claims as c (c.text)}
		<li>
			{c.text}
			{#if links}<span>See {#each rows(c) as [row, label], i (row)}{i ? ', ' : ''}<a href={`#row-${row}`}>{label}</a>{/each}</span>{/if}
		</li>
	{/each}
</ul>

<style>
	ul {
		display: grid;
		gap: 14px;
		margin: 0;
		padding-left: 1.1em;
		color: var(--color-text-2);
		line-height: 1.55;
	}
	li::marker {
		color: var(--color-text-3);
	}
	span {
		display: block;
		color: var(--color-text-3);
		font-size: 14px;
	}
	a {
		display: inline-block;
		min-height: 24px;
		color: inherit;
	}
</style>
