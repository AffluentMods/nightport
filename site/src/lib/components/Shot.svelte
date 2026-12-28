<script>
	// A picture of the app in the docs: static/media/<name>-1600.webp and -2400.webp (scripts/site-media.mjs).
	let { name, alt, caption = '' } = $props();
</script>

<figure>
	<!-- Pressing it opens the large one: on a phone the words in it are too small. -->
	<a href={`/media/${name}-2400.webp`} aria-label={`Open the large picture: ${alt}`}><img
		src={`/media/${name}-1600.webp`}
		srcset={`/media/${name}-1600.webp 1600w, /media/${name}-2400.webp 2400w`}
		sizes="(max-width: 820px) 92vw, 720px"
		width="1600"
		height="1000"
		loading="lazy"
		decoding="async"
		{alt}
	/></a>
	{#if caption}<figcaption>{caption}</figcaption>{/if}
</figure>

<style>
	figure {
		margin: 22px 0 28px;
	}
	img {
		display: block;
		width: 100%;
		height: auto;
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
	}
	figcaption {
		margin-top: 10px;
		color: var(--color-text-3);
		font-size: 14.5px;
	}
</style>
