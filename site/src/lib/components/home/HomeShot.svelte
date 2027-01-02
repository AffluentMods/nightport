<script>
	/**
	 * A picture of the app on the home page, from static/media/home (scripts/home-pictures.mjs). On a phone the
	 * same moment in a narrow window takes its place, so the words in it stay large enough to read.
	 *
	 * @type {{ name: string, sizes: [number, number][], narrow?: [number, number], show: string, alt: string, dialog?: boolean }}
	 */
	let { name, sizes, narrow, show, alt, dialog = false } = $props();
	const first = $derived(sizes[0]);
</script>

<picture class:dialog>
	{#if narrow}
		<source media="(max-width: 640px)" srcset={`/media/home/${name}-narrow-${narrow[0]}.webp`} width={narrow[0]} height={narrow[1]} />
	{/if}
	<img
		src={`/media/home/${name}-${first[0]}.webp`}
		srcset={sizes.map(([w]) => `/media/home/${name}-${w}.webp ${w}w`).join(', ')}
		sizes={`(max-width: 960px) calc(100vw - 48px), ${show}`}
		width={first[0]}
		height={first[1]}
		loading="lazy"
		decoding="async"
		{alt}
	/>
</picture>

<style>
	picture {
		display: block;
	}
	.dialog {
		max-width: 440px;
	}
	img {
		display: block;
		width: 100%;
		height: auto;
		border: 1px solid var(--color-border);
		border-radius: 12px;
		background: #0e0f13;
	}
</style>
