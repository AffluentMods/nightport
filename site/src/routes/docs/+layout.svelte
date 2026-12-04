<script>
	import { page } from '$app/state';

	let { children } = $props();

	const sections = [
		{
			href: '/docs',
			label: 'Getting started',
			parts: [
				['install', 'Install'],
				['connection', 'Add a connection'],
				['profile', 'Make a profile'],
				['chat', 'Start a chat'],
				['project-access', 'Turn on project access'],
				['huddles', 'Huddles and crews'],
				['desktop-link', 'Pair a phone']
			]
		},
		{ href: '/docs/security', label: 'Privacy and security', parts: [] }
	];
</script>

<div class="container docs">
	<aside class="side">
		<nav aria-label="Docs">
			<ul>
				{#each sections as s (s.href)}
					{@const here = page.url.pathname === s.href}
					<li>
						<a class="top" href={s.href} aria-current={here ? 'page' : undefined}>{s.label}</a>
						{#if here && s.parts.length}
							<ul class="parts">
								{#each s.parts as [id, label] (id)}
									<li><a href={`#${id}`}>{label}</a></li>
								{/each}
							</ul>
						{/if}
					</li>
				{/each}
				<li><a class="top" href="/#support-nightport">Support Nightport</a></li>
			</ul>
		</nav>
	</aside>
	<article class="prose body">
		{@render children()}
	</article>
</div>

<style>
	.docs {
		display: grid;
		grid-template-columns: 220px minmax(0, 1fr);
		gap: 56px;
		padding-top: 64px;
	}
	.side nav {
		position: sticky;
		top: 88px;
	}
	.side ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 2px;
	}
	.side a {
		display: block;
		padding: 7px 10px;
		border-radius: var(--radius-sm);
		color: var(--color-text-2);
		text-decoration: none;
		font-size: 15px;
	}
	.side a:hover {
		background: var(--color-hover);
		color: var(--color-text);
	}
	.side a[aria-current='page'] {
		color: var(--color-text);
		background: var(--color-hover);
		font-weight: 550;
	}
	.parts {
		margin: 4px 0 8px 10px !important;
		padding-left: 10px !important;
		border-left: 1px solid var(--color-border-subtle);
	}
	.parts a {
		font-size: 14px;
		padding: 5px 10px;
		color: var(--color-text-3);
	}
	@media (max-width: 860px) {
		.docs {
			grid-template-columns: 1fr;
			gap: 32px;
			padding-top: 40px;
		}
		.side nav {
			position: static;
		}
		.parts {
			display: none !important;
		}
		.side > nav > ul {
			display: flex;
			flex-wrap: wrap;
			gap: 6px;
		}
		.side a.top {
			border: 1px solid var(--color-border-subtle);
		}
	}
</style>
