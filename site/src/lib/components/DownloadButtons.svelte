<script>
	/**
	 * One button per desktop OS. The visitor's own OS comes first and is the
	 * primary button. With no release in latest.json yet, each button goes to
	 * that OS's row on the downloads page instead of a file.
	 *
	 * @type {{ release: null | { version: string, files: Record<string, { href: string, size: string | null }> }, os: string | null }}
	 */
	let { release, os } = $props();

	const all = [
		{ id: 'windows', name: 'Windows', file: 'windows' },
		{ id: 'macos', name: 'macOS', file: 'macos' },
		{ id: 'linux', name: 'Linux', file: 'linux' }
	];

	const ordered = $derived(os && all.some((o) => o.id === os) ? [all.find((o) => o.id === os), ...all.filter((o) => o.id !== os)] : all);
	const primary = $derived(os && all.some((o) => o.id === os) ? os : 'windows');
</script>

<div class="downloads">
	<div class="buttons">
		{#each ordered as o (o.id)}
			{@const f = release?.files[o.file]}
			<a
				class="btn"
				class:btn-primary={o.id === primary}
				href={f ? f.href : `/download#${o.id}`}
				download={f ? '' : undefined}
			>
				<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
					<path d="M8 2v8m0 0L4.8 6.8M8 10l3.2-3.2M3 13h10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
				</svg>
				{f ? `Download for ${o.name}` : o.name}
			</a>
		{/each}
	</div>
	<p class="status small muted">
		{#if release}
			Version {release.version}. Free, no account. <a href="/download">All downloads and checksums</a>
		{:else}
			The first public release is not out yet. <a href="/download">See what's coming</a>
		{/if}
	</p>
</div>

<style>
	.downloads {
		display: grid;
		gap: 14px;
	}
	.buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
	}
</style>
