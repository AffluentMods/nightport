<script>
	/**
	 * A small drawing of a huddle in Nightport, built in HTML with made-up demo
	 * data (profile names, topic and replies are examples, not real output).
	 */
	const profiles = {
		planner: { name: 'Planner', model: 'Demo model A', color: 'oklch(0.72 0.12 290)', shape: 'circle' },
		reviewer: { name: 'Reviewer', model: 'Demo model B', color: 'oklch(0.76 0.11 160)', shape: 'square' },
		local: { name: 'Local draft', model: 'Demo local model', color: 'oklch(0.8 0.1 75)', shape: 'triangle' }
	};

	const turns = [
		{
			who: 'you',
			text: 'Should the recipe app cache photos on disk or keep them in memory only?'
		},
		{
			who: 'planner',
			text: 'On disk, with a size cap. Photos are large and people reopen the same recipes, so a 200 MB cache with oldest-first eviction covers it.'
		},
		{
			who: 'reviewer',
			text: 'Agree on disk. I would add a check on startup that clears files the index no longer knows, so a crash never leaves orphans.'
		},
		{
			who: 'local',
			text: 'Small note: thumbnails could stay in memory, they are cheap and make scrolling feel instant.'
		}
	];
</script>

{#snippet face(p)}
	<span class="face" style:--c={p.color} aria-hidden="true">
		<svg viewBox="0 0 16 16" width="12" height="12">
			{#if p.shape === 'circle'}
				<circle cx="8" cy="8" r="6" />
			{:else if p.shape === 'square'}
				<rect x="2.5" y="2.5" width="11" height="11" rx="2" />
			{:else}
				<path d="M8 2.2 L14 13.3 H2 Z" />
			{/if}
		</svg>
	</span>
{/snippet}

<figure class="frame">
	<div class="window" role="img" aria-label="Example of a huddle in Nightport: three model profiles discuss a question about caching photos, with made-up demo text.">
		<div class="head" aria-hidden="true">
			<div class="title">
				<span class="label">Huddle</span>
				<span class="topic">Photo cache for the recipe app</span>
			</div>
			<div class="members">
				{#each Object.values(profiles) as p (p.name)}
					<span class="member">{@render face(p)}{p.name}</span>
				{/each}
			</div>
		</div>
		<div class="log" aria-hidden="true">
			{#each turns as t, i (i)}
				{#if t.who === 'you'}
					<div class="you"><p>{t.text}</p></div>
				{:else}
					{@const p = profiles[/** @type {keyof typeof profiles} */ (t.who)]}
					<div class="reply">
						<div class="who">
							{@render face(p)}
							<span class="name" style:color={p.color}>{p.name}</span>
							<span class="model">{p.model}</span>
						</div>
						<p>{t.text}</p>
					</div>
				{/if}
			{/each}
		</div>
		<div class="foot" aria-hidden="true">
			<div class="composer">Add to the huddle</div>
			<span class="status">Round 2 of 8</span>
		</div>
	</div>
	<figcaption class="muted small">Demo data. Profile names, models and replies are made up.</figcaption>
</figure>

<style>
	.frame {
		margin: 0;
		display: grid;
		gap: 10px;
	}
	figcaption {
		padding-left: 4px;
	}
	.window {
		background: var(--color-chrome);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
		overflow: hidden;
		box-shadow:
			0 30px 80px -30px oklch(0 0 0 / 0.7),
			0 2px 6px oklch(0 0 0 / 0.3);
		font-size: 14px;
		line-height: 1.5;
	}
	.head {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 10px 16px;
		padding: 14px 18px;
		border-bottom: 1px solid var(--color-border-subtle);
	}
	.title {
		display: grid;
		gap: 2px;
	}
	.label {
		font-size: 12px;
		color: var(--color-text-3);
	}
	.topic {
		font-weight: 600;
		color: var(--color-text);
	}
	.members {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.member {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		padding: 3px 10px 3px 4px;
		border-radius: 99px;
		background: var(--color-raised);
		border: 1px solid var(--color-border-subtle);
		font-size: 13px;
		color: var(--color-text-2);
	}
	.face {
		display: inline-grid;
		place-items: center;
		width: 22px;
		height: 22px;
		border-radius: 50%;
		background: color-mix(in oklch, var(--c) 18%, transparent);
		flex: none;
	}
	.face svg {
		fill: var(--c);
	}
	.log {
		display: grid;
		gap: 16px;
		padding: 18px;
		background: var(--color-page);
	}
	.you {
		justify-self: end;
		max-width: 82%;
		background: var(--color-control);
		border-radius: 12px;
		padding: 9px 13px;
		color: var(--color-text);
	}
	.reply {
		display: grid;
		gap: 4px;
		max-width: 94%;
	}
	.who {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.name {
		font-weight: 600;
		font-size: 13px;
	}
	.model {
		font-size: 12px;
		color: var(--color-text-3);
	}
	.reply p {
		color: var(--color-text-2);
		padding-left: 30px;
	}
	.foot {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 12px 14px;
		border-top: 1px solid var(--color-border-subtle);
	}
	.composer {
		flex: 1;
		padding: 9px 12px;
		border-radius: 10px;
		border: 1px solid var(--color-border);
		background: var(--color-raised);
		color: var(--color-text-3);
	}
	.status {
		font-size: 12px;
		color: var(--color-text-3);
		white-space: nowrap;
	}
</style>
