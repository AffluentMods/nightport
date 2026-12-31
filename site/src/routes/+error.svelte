<script>
	import { page } from '$app/state';
	import { DISCORD_URL } from '$lib/site.js';
</script>

<svelte:head>
	<title>{page.status === 404 ? 'Page not found' : 'Something went wrong'}: Nightport</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<div class="container err">
	<h1>{page.status === 404 ? 'This page is not here.' : 'Something went wrong on our side.'}</h1>
	<p class="lead">
		{page.status === 404
			? 'It may have moved, or the address has a typo.'
			: 'Please try again in a moment.'}
	</p>
	<p class="ways">
		<a class="btn btn-primary" href="/">Go to the home page</a>
		<a class="btn" href="/search">Search the docs</a>
	</p>
	<p class="muted">
		Still not right? <a href={DISCORD_URL} rel="noopener noreferrer">Tell us on Discord</a> or see
		<a href="/support">support</a>.
	</p>
</div>

<style>
	.err {
		padding-top: 120px;
		display: grid;
		gap: 18px;
		max-width: 680px;
	}
	.ways {
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
	}
</style>
