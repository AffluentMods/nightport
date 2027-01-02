<script>
	// The checked facts as tables, one for each group. On a narrow page a row becomes a heading with its answers
	// under it; the roles keep it a table for screen readers there.
	import { appName, cell, day, groupsFor, host, pageDay, version } from '$lib/compare.js';

	/**
	 * full: each cell says its version and day, not only the column. folds: each group can be closed. All are open as
	 * sent, so nothing hides without a script; on a narrow page /folds.js closes all but the first.
	 * @type {{ apps: string[], full?: boolean, folds?: boolean }}
	 */
	let { apps, full = false, folds = false } = $props();
	const groups = $derived(groupsFor(apps));
	const fact = (/** @type {string} */ id) => /** @type {any} */ (cell(id));
	const mark = (/** @type {string} */ v) => v.replace(' ', '-');
	const word = (/** @type {string} */ v) => v[0].toUpperCase() + v.slice(1);
</script>

<svg class="sr" aria-hidden="true">
	<symbol id="v-yes" viewBox="0 0 16 16"><circle cx="8" cy="8" r="8" fill="currentColor" /><path d="M4.6 8.3l2.3 2.3 4.5-4.9" fill="none" stroke="#090a0e" stroke-width="1.8" /></symbol>
	<symbol id="v-partly" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" stroke-width="2" /><path d="M8 1a7 7 0 0 1 0 14z" fill="currentColor" /></symbol>
	<symbol id="v-no" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" stroke-width="2" /><path d="M5.3 5.3l5.4 5.4M10.7 5.3l-5.4 5.4" stroke="currentColor" stroke-width="1.8" /></symbol>
	<symbol id="v-not-found" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="2.6 2.1" /></symbol>
</svg>

{#snippet facts(/** @type {typeof groups[number]} */ g)}
	<!-- svelte-ignore a11y_no_redundant_roles -->
	<table role="table" aria-labelledby={g.id}>
		<thead role="rowgroup">
			<tr role="row">
				<th role="columnheader" scope="col"><span class="sr">What</span></th>
				{#each apps as a (a)}
					<th role="columnheader" scope="col" data-app={a}>
						{appName(a)}
						{#if !full}<small>{version(fact(`${a}.${g.rows[0].row}`))}</small>{/if}
					</th>
				{/each}
			</tr>
		</thead>
		<tbody role="rowgroup">
			{#each g.rows as r (r.row)}
				<tr role="row" id={`row-${r.row}`}>
					<th role="rowheader" scope="row">{r.label}</th>
					{#each apps as a (a)}
						{@const f = fact(`${a}.${r.row}`)}
						<td role="cell" data-app={a} data-fact={f.id}>
							<span class="app" aria-hidden="true">{f.app_name}</span>
							<strong class={mark(f.verdict)}><svg width="14" height="14" aria-hidden="true"><use href={`#v-${mark(f.verdict)}`} /></svg>{word(f.verdict)}</strong>
							<p>{f.answer}</p>
							<small>
								<a href={f.url} rel="noopener noreferrer">{host(f.url)}<span class="sr">, source for {r.label}, {f.app_name}</span></a>{#if pageDay(f)}, page of {pageDay(f)}{/if}{#if full}, {version(f)}, read {day(f.read_on, true)}{/if}
							</small>
						</td>
					{/each}
				</tr>
			{/each}
		</tbody>
	</table>
{/snippet}

<div class:many={apps.length > 2}>
	{#each groups as g (g.id)}
		{#if folds}
			<details open>
				<summary><h3 id={g.id}>{g.name}</h3></summary>
				{@render facts(g)}
			</details>
		{:else}
			<h3 id={g.id}>{g.name}</h3>
			{@render facts(g)}
		{/if}
	{/each}
</div>

<style>
	.sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	h3 {
		margin: 56px 0 4px;
		font-size: 1.35rem;
		scroll-margin-top: 72px;
	}
	summary {
		display: flex;
		align-items: flex-end;
		justify-content: space-between;
		gap: 16px;
		cursor: pointer;
		list-style: none;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	summary::after {
		content: '';
		flex: none;
		width: 9px;
		height: 9px;
		margin: 0 8px 14px 0;
		border: solid var(--color-text-3);
		border-width: 0 2px 2px 0;
		transform: rotate(45deg);
	}
	details[open] > summary::after {
		transform: translateY(5px) rotate(225deg);
	}
	table {
		position: relative;
		width: 100%;
		border-collapse: separate;
		border-spacing: 0;
		table-layout: fixed;
	}
	th,
	td {
		position: relative;
		padding: 16px 24px 16px 0;
		border-bottom: 1px solid var(--color-border-subtle);
		text-align: left;
		vertical-align: top;
		line-height: 1.5;
		overflow-wrap: break-word;
	}
	th {
		font-weight: 600;
	}
	thead th {
		position: sticky;
		top: 64px;
		z-index: 1;
		padding-block: 12px;
		border-color: var(--color-border);
		background: var(--color-page);
	}
	tr {
		scroll-margin-top: 130px;
	}
	tr:target > * {
		background: var(--color-chrome);
	}
	@media (min-width: 701px) {
		th:first-child {
			width: 21%;
		}
	}
	strong {
		display: flex;
		align-items: center;
		gap: 7px;
		font-weight: 600;
	}
	strong svg {
		flex: none;
	}
	.yes {
		color: oklch(0.82 0.09 160);
	}
	.partly {
		color: oklch(0.84 0.09 80);
	}
	.no {
		color: oklch(0.77 0.11 25);
	}
	.not-found {
		color: var(--color-text-3);
	}
	p {
		margin: 4px 0 6px;
		color: var(--color-text-2);
	}
	small {
		display: block;
		color: var(--color-text-3);
		font-size: 13px;
		font-weight: 400;
		line-height: 1.45;
	}
	small a {
		display: inline-block;
		min-height: 24px;
		color: inherit;
	}
	.app {
		display: none;
		font-weight: 600;
	}
	@media (min-width: 1280px) {
		.many :is(th, td) {
			padding-right: 14px;
			font-size: 14px;
		}
		.many th:first-child {
			width: 128px;
		}
		.many tr {
			scroll-margin-top: 180px;
		}
	}
	/* Folded: eight apps under 1280 px, two on a phone. Keep the two lists the same. */
	@media (max-width: 1279px) {
		summary {
			align-items: center;
			min-height: 64px;
			border-bottom: 1px solid var(--color-border);
		}
		summary h3 {
			margin: 0;
		}
		summary::after {
			margin-bottom: 4px;
		}
		.many :is(table, tbody, tbody th, .app) {
			display: block;
		}
		.many thead {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}
		.many tbody tr {
			display: grid;
			grid-template-columns: repeat(auto-fill, minmax(min(100%, 220px), 1fr));
			gap: 20px 28px;
			padding: 24px 0;
			border-bottom: 1px solid var(--color-border);
			scroll-margin-top: 80px;
		}
		.many tbody :is(th, td) {
			width: auto;
			padding: 0;
			border: 0;
		}
		.many tbody td {
			display: flex;
			flex-wrap: wrap;
			align-content: start;
			justify-content: space-between;
			column-gap: 12px;
		}
		.many td :is(p, small) {
			width: 100%;
		}
		.many tbody th {
			grid-column: 1 / -1;
			font-size: 1.1rem;
		}
	}
	@media (max-width: 700px) {
		:is(table, tbody, tbody th, .app) {
			display: block;
		}
		thead {
			position: absolute;
			width: 1px;
			height: 1px;
			overflow: hidden;
			clip-path: inset(50%);
		}
		tbody tr {
			display: grid;
			gap: 16px;
			padding: 24px 0;
			border-bottom: 1px solid var(--color-border);
			scroll-margin-top: 80px;
		}
		tbody :is(th, td) {
			width: auto;
			padding: 0;
			border: 0;
		}
		tbody td {
			display: flex;
			flex-wrap: wrap;
			justify-content: space-between;
			column-gap: 12px;
		}
		td :is(p, small) {
			width: 100%;
		}
		tbody th {
			font-size: 1.1rem;
		}
	}
</style>
