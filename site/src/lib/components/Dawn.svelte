<script>
	// The end of a page: the harbour at first light, with the one next step. The same scene closes Home.
	import { DEMO_URL, HAS_DEMO } from '$lib/demo.js';

	/** @type {{ title?: string, text?: string, children?: import('svelte').Snippet }} */
	let { title = 'Get Nightport', text = 'Free, for Windows, macOS and Linux.', children } = $props();
</script>

<section class="dawn" aria-labelledby="dawn-title">
	<div class="container">
		<h2 id="dawn-title" class="sec-title">{title}</h2>
		<p>{text}</p>
		<div class="ways">
			{#if children}
				{@render children()}
			{:else}
				<a class="btn btn-primary btn-lg" href="/download">Download</a>
				{#if HAS_DEMO}<a class="btn btn-lg over" href={DEMO_URL} rel="external">Try it here</a>{/if}
			{/if}
		</div>
	</div>
</section>

<style>
	.dawn {
		margin: clamp(72px, 9vw, 136px) 0 calc(-1 * clamp(56px, 4vw + 32px, 96px));
		padding: clamp(120px, 11vw, 160px) 0 88px;
		background:
			linear-gradient(var(--color-page), transparent 42%),
			linear-gradient(90deg, rgb(20 24 54 / 0.86), rgb(20 24 54 / 0.66) 45%, transparent 64%),
			#1b2148 url('/art/harbor-dawn.webp') 72% 100% / auto 700px no-repeat;
		image-rendering: pixelated;
	}
	p {
		margin-top: 12px;
		font-size: 1.0625rem;
		color: #e6e8f6;
	}
	.ways {
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
		margin-top: 24px;
	}
	.ways :global(.over) {
		background: #10142a;
		border-color: #8c94c4;
	}
	.ways :global(.over:hover) {
		background: #1c2242;
		border-color: #b9c0ea;
	}
	@media (max-width: 1160px) {
		.dawn {
			background:
				linear-gradient(var(--color-page), transparent 36%),
				linear-gradient(90deg, rgb(20 24 54 / 0.84), rgb(20 24 54 / 0.8) 70%, rgb(20 24 54 / 0.3)),
				#1b2148 url('/art/harbor-dawn.webp') 55% 100% / auto 700px no-repeat;
		}
	}
	@media (max-width: 640px) {
		.dawn {
			background:
				linear-gradient(var(--color-page), transparent 30%),
				linear-gradient(rgb(20 24 54 / 0.76), rgb(20 24 54 / 0.76)),
				#1b2148 url('/art/harbor-dawn.webp') 62% 100% / auto 700px no-repeat;
		}
	}
</style>
