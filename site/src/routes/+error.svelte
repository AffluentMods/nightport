<script>
	import { page } from '$app/state';
	import { DISCORD_URL } from '$lib/site.js';
</script>

<svelte:head>
	<title>{page.status === 404 ? 'Page not found' : 'Something went wrong'}: Nightport</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<section class="err">
	<div class="container">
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
		<p class="say">
			Still not right? <a href={DISCORD_URL} rel="noopener noreferrer">Tell us on Discord</a> or see
			<a href="/support">support</a>.
		</p>
	</div>
</section>

<style>
	/* The harbour at night, as on Home. Dark enough under the words on every width. */
	.err {
		min-height: 620px;
		margin-bottom: calc(-1 * clamp(56px, 4vw + 32px, 96px));
		padding: clamp(64px, 9vw, 128px) 0;
		background:
			linear-gradient(90deg, rgb(10 12 25 / 0.86), rgb(10 12 25 / 0.72) 50%, rgb(10 12 25 / 0.1) 76%),
			#0a0c19 url('/art/harbor-night.webp') 72% 100% / auto 780px no-repeat;
		image-rendering: pixelated;
	}
	h1 {
		max-width: 13em;
		letter-spacing: -0.045em;
	}
	.lead {
		margin-top: 18px;
		color: #e3e5f2;
	}
	.ways {
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
		margin: 26px 0;
	}
	.say {
		color: #e3e5f2;
	}
	@media (max-width: 760px) {
		.err {
			background:
				linear-gradient(rgb(10 12 25 / 0.78), rgb(10 12 25 / 0.78) 70%, rgb(10 12 25 / 0.3)),
				#0a0c19 url('/art/harbor-night.webp') 68% 100% / auto 780px no-repeat;
		}
	}
</style>
