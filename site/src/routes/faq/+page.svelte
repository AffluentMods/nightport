<script>
	// /faq: common questions, answered from what the app and the account really do
	// (electron/account, the docs pages).
	import GetHelp from '$lib/components/GetHelp.svelte';
	import { SITE_URL } from '$lib/site.js';
	import { FAQ_GROUPS as groups } from '$lib/faq.js';
</script>

<svelte:head>
	<title>Questions and answers: Nightport</title>
	<meta
		name="description"
		content="Answers about Nightport: accounts, which models it works with, where keys are kept, privacy, the phone apps and what it costs."
	/>
	<link rel="canonical" href={`${SITE_URL}/faq`} />
</svelte:head>

<div class="container">
	<header class="page-head">
		<h1>Questions and answers</h1>
		<p class="lead">
			The questions people ask most. If yours isn't here, see <a href="/support">support</a>.
		</p>
	</header>

	{#each groups as g (g.id)}
		<section aria-labelledby={g.id}>
			<h2 id={g.id}>{g.title}</h2>
			<div>
				{#each g.items as item (item.q)}
					<details class="opens">
						<summary><h3>{item.q}</h3></summary>
						<p>{item.a}</p>
					</details>
				{/each}
			</div>
		</section>
	{/each}

	<p class="more">
		More detail: <a href="/pricing">pricing</a>, <a href="/account">your account</a>,
		<a href="/docs/security">privacy and security in the app</a>.
	</p>
	<GetHelp title="Question not here?" />
</div>

<style>
	section {
		display: grid;
		gap: 16px clamp(32px, 6vw, 96px);
		padding: clamp(28px, 4vw, 56px) 0;
		border-top: 1px solid var(--color-border);
	}
	h2 {
		font-size: clamp(1.5rem, 1.35rem + 0.5vw, 1.75rem);
		letter-spacing: -0.03em;
	}
	h3 {
		font: inherit;
		letter-spacing: -0.01em;
	}
	.opens:last-child {
		border: 0;
	}
	details p {
		max-width: 42.4em;
		padding-bottom: 24px;
		color: var(--color-text-2);
	}
	.more {
		margin-top: 12px;
		color: var(--color-text-2);
	}
	@media (min-width: 961px) {
		section {
			grid-template-columns: minmax(0, 4fr) minmax(0, 8fr);
		}
		h2 {
			padding-top: 14px;
		}
	}
</style>
