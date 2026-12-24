<script>
	/**
	 * One of the site's illustrations from /art, as AVIF with a WebP fallback, at the widths it was
	 * exported at (static/art/<name>-<width>.avif|webp). Decoration only unless `alt` is given.
	 *
	 * @type {{ name: string, widths: number[], width: number, height: number, sizes: string, alt?: string, class?: string, priority?: boolean }}
	 */
	let { name, widths, width, height, sizes, alt = '', class: cls = '', priority = false } = $props();

	const set = (/** @type {string} */ ext) => widths.map((w) => `/art/${name}-${w}.${ext} ${w}w`).join(', ');
</script>

<picture>
	<source type="image/avif" srcset={set('avif')} {sizes} />
	<source type="image/webp" srcset={set('webp')} {sizes} />
	<img
		class={cls}
		src="/art/{name}-{widths[0]}.webp"
		{width}
		{height}
		{alt}
		aria-hidden={alt ? undefined : 'true'}
		loading={priority ? 'eager' : 'lazy'}
		fetchpriority={priority ? 'high' : undefined}
		decoding="async"
	/>
</picture>
