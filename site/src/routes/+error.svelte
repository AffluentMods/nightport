<script>
	import { page } from '$app/state';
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
	<p><a class="btn" href="/">Go to the home page</a></p>
</div>

<style>
	.err {
		padding-top: 120px;
		display: grid;
		gap: 18px;
		max-width: 680px;
	}
</style>
