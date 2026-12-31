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

<div class="container doc">
	<article class="prose">
		<h1>Questions and answers</h1>
		<p class="lead">
			The questions people ask most. If yours isn't here, see <a href="/support">support</a>.
		</p>

		{#each groups as g (g.id)}
			<h2 id={g.id}>{g.title}</h2>
			{#each g.items as item (item.q)}
				<h3>{item.q}</h3>
				<p>{item.a}</p>
			{/each}
		{/each}

		<p class="more">
			More detail: <a href="/pricing">pricing</a>, <a href="/account">your account</a>,
			<a href="/docs/security">privacy and security in the app</a>.
		</p>
		<GetHelp title="Question not here?" />
	</article>
</div>

<style>
	.more {
		margin-top: 48px;
	}
</style>
