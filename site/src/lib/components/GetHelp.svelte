<script>
	// Where to ask when something doesn't work: Discord for anything public, mail for the rest.
	import ContactEmail from './ContactEmail.svelte';
	import { DISCORD_URL } from '$lib/site.js';

	/** @type {{ title?: string }} */
	let { title = 'Stuck? Ask us.' } = $props();
</script>

<section class="get-help" aria-labelledby="get-help-title">
	<div>
		<h2 id="get-help-title">{title}</h2>
		<p>
			Ask in the Affluent Labs Discord. For anything private, write to
			<ContactEmail subject="Nightport support" />.
		</p>
	</div>
	<div class="ways">
		<a class="btn" href={DISCORD_URL} rel="noopener noreferrer">Join Discord</a>
		<a class="all" href="/support">All support options</a>
	</div>
</section>

<style>
	.get-help {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 20px 40px;
		margin-top: 56px;
		padding: clamp(20px, 3vw, 32px);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
		background: var(--color-chrome);
	}
	.get-help > div:first-child {
		flex: 1 1 280px;
		min-width: 0;
	}
	.get-help h2 {
		margin: 0;
		font-size: 1.3rem;
	}
	.get-help p {
		margin: 6px 0 0;
		max-width: 60ch;
		color: var(--color-text-2);
		overflow-wrap: anywhere;
	}
	.ways {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 8px 20px;
	}
	.all {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
</style>
