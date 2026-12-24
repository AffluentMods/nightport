<script>
	// The tour: five parts of the app, each a real screenshot of Nightport on made-up demo projects.
	// The list sits on the left, the picture on the right; on a phone the list stacks above it. Radio buttons choose
	// the view, so it works with no script, and the arrow keys move between them.
	const VIEWS = [
		{
			id: 'huddles',
			title: 'Huddles and crews',
			line: "Several models answer in rounds and see each other's answers until they agree.",
			alt: 'A huddle in Nightport: Claude, GPT and Gemini each agree in round 2, with a button to end it and write the final handoff.'
		},
		{
			id: 'brain',
			title: 'The 3D Brain',
			line: 'Every project and chat on one map, lighting up as your models work.',
			alt: "Nightport's Brain: a 3D map of eleven demo projects and their chats, with the project list beside it."
		},
		{
			id: 'accounts',
			title: 'Accounts and profiles',
			line: 'Each plan and key becomes a named profile with its own shape and color.',
			alt: 'Model profiles in Nightport settings: Claude, GPT, Gemini and a local Llama 3.1, and a review crew of three.'
		},
		{
			id: 'access',
			title: 'Project access',
			line: 'For chats on a model profile (an API key or Ollama): off until you allow it, read-only, and secret files stay blocked.',
			alt: 'Nightport asking whether a chat may read the project folder, saying it cannot change files and secret files stay blocked.'
		},
		{
			id: 'local',
			title: 'Local models',
			line: 'Ollama on your own computer answers like any other model, with nothing sent out.',
			alt: 'A chat in Nightport answered by Llama 3.1 running locally through Ollama.'
		}
	];
</script>

<div class="tour grid-12">
	{#each VIEWS as v, n (v.id)}
		<input class="tour-radio visually-hidden" type="radio" name="tour" id="tour-{v.id}" checked={n === 0} />
	{/each}

	<div class="list" role="presentation">
		{#each VIEWS as v (v.id)}
			<label for="tour-{v.id}" class="item item-{v.id}">
				<span class="t-body strong">{v.title}</span>
				<span class="t-body">{v.line}</span>
			</label>
		{/each}
	</div>

	<div class="stage">
		{#each VIEWS as v, n (v.id)}
			<figure class="view view-{v.id}">
				<picture>
					<source
						type="image/webp"
						srcset="/media/tab-{v.id}-1600.webp 1600w, /media/tab-{v.id}-2400.webp 2400w"
						sizes="(min-width: 1200px) 680px, (min-width: 900px) 58vw, 100vw"
					/>
					<img
						src="/media/tab-{v.id}-1600.webp"
						alt={v.alt}
						width="1600"
						height="1000"
						loading={n === 0 ? 'eager' : 'lazy'}
						decoding="async"
					/>
				</picture>
			</figure>
		{/each}
	</div>
</div>

<style>
	.tour {
		align-items: start;
		row-gap: 24px;
	}
	.list {
		grid-column: 1 / span 5;
		display: grid;
		border-top: 1px solid var(--color-border-subtle);
	}
	.item {
		position: relative;
		display: grid;
		gap: 4px;
		padding: 18px 16px 18px 20px;
		border-bottom: 1px solid var(--color-border-subtle);
		cursor: pointer;
	}
	.item .t-body:not(.strong) {
		display: none;
	}
	.item:hover .strong {
		color: var(--color-text);
	}
	.item .strong {
		color: var(--t-lead);
	}
	/* The active tab: its line shows, and a 2px accent bar marks it. */
	.item::before {
		content: '';
		position: absolute;
		left: 0;
		top: 18px;
		bottom: 18px;
		width: 2px;
		border-radius: 2px;
		background: transparent;
	}
	.stage {
		grid-column: 6 / span 7;
	}
	.view {
		display: none;
		margin: 0;
	}
	.view img {
		display: block;
		width: 100%;
		height: auto;
		border: 1px solid rgb(255 255 255 / 0.08);
		border-radius: 12px;
		background: var(--color-chrome);
	}

	#tour-huddles:checked ~ .stage .view-huddles,
	#tour-brain:checked ~ .stage .view-brain,
	#tour-accounts:checked ~ .stage .view-accounts,
	#tour-access:checked ~ .stage .view-access,
	#tour-local:checked ~ .stage .view-local {
		display: block;
	}
	#tour-huddles:checked ~ .list .item-huddles,
	#tour-brain:checked ~ .list .item-brain,
	#tour-accounts:checked ~ .list .item-accounts,
	#tour-access:checked ~ .list .item-access,
	#tour-local:checked ~ .list .item-local {
		background: var(--color-hover);
	}
	#tour-huddles:checked ~ .list .item-huddles::before,
	#tour-brain:checked ~ .list .item-brain::before,
	#tour-accounts:checked ~ .list .item-accounts::before,
	#tour-access:checked ~ .list .item-access::before,
	#tour-local:checked ~ .list .item-local::before {
		background: var(--color-brand);
	}
	#tour-huddles:checked ~ .list .item-huddles .t-body,
	#tour-brain:checked ~ .list .item-brain .t-body,
	#tour-accounts:checked ~ .list .item-accounts .t-body,
	#tour-access:checked ~ .list .item-access .t-body,
	#tour-local:checked ~ .list .item-local .t-body {
		display: block;
	}
	#tour-huddles:checked ~ .list .item-huddles .strong,
	#tour-brain:checked ~ .list .item-brain .strong,
	#tour-accounts:checked ~ .list .item-accounts .strong,
	#tour-access:checked ~ .list .item-access .strong,
	#tour-local:checked ~ .list .item-local .strong {
		color: var(--color-text);
	}
	/* The hidden radio has the keyboard focus: ring its label. */
	#tour-huddles:focus-visible ~ .list .item-huddles,
	#tour-brain:focus-visible ~ .list .item-brain,
	#tour-accounts:focus-visible ~ .list .item-accounts,
	#tour-access:focus-visible ~ .list .item-access,
	#tour-local:focus-visible ~ .list .item-local {
		outline: 2px solid var(--color-brand);
		outline-offset: -2px;
	}

	@media (max-width: 900px) {
		.list,
		.stage {
			grid-column: 1 / -1;
		}
	}
</style>
