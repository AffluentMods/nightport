<script>
	import { SITE_URL } from '$lib/site.js';

	let { data } = $props();

	const groups = [
		{
			id: 'windows',
			os: 'Windows',
			items: [{ key: 'windows', label: 'Windows installer', kind: '.exe', how: 'Run it and follow the installer.' }]
		},
		{
			id: 'macos',
			os: 'macOS',
			items: [{ key: 'macos', label: 'macOS disk image', kind: '.dmg', how: 'Open it and drag Nightport to Applications.' }]
		},
		{
			id: 'linux',
			os: 'Linux',
			items: [
				{ key: 'linux', label: 'AppImage', kind: '.AppImage', how: 'Make it executable, then run it. Works on most distributions.' },
				{ key: 'linux-deb', label: 'Debian and Ubuntu package', kind: '.deb', how: 'Install it with your package manager.' }
			]
		}
	];

	const ordered = $derived(
		data.os && groups.some((g) => g.id === data.os)
			? [groups.find((g) => g.id === data.os), ...groups.filter((g) => g.id !== data.os)]
			: groups
	);
</script>

<svelte:head>
	<title>Download Nightport for Windows, macOS and Linux</title>
	<meta name="description" content="Download Nightport, the free and open-source desktop app for AI models on your own API keys. Windows installer, macOS disk image, Linux AppImage and .deb." />
	<link rel="canonical" href={`${SITE_URL}/download`} />
</svelte:head>

<div class="container page">
	<header class="intro">
		<h1>Download Nightport</h1>
		{#if data.release}
			<p class="lead">
				Version {data.release.version}. Free, with no account and nothing to buy.
			</p>
			{#if data.release.notes}<p class="notes">{data.release.notes}</p>{/if}
		{:else}
			<p class="lead">
				The first public release is being prepared. The downloads below appear here as soon as it is
				published.
			</p>
		{/if}
	</header>

	<div class="groups">
		{#each ordered as g (g.id)}
			<section class="group" id={g.id} aria-labelledby={`${g.id}-title`}>
				<h2 id={`${g.id}-title`}>{g.os}{#if g.id === data.os}<span class="yours">Your system</span>{/if}</h2>
				<ul class="rows">
					{#each g.items as item (item.key)}
						{@const f = data.release?.files[item.key]}
						<li class="row">
							<div class="what">
								<h3>{item.label} <span class="kind">{item.kind}</span></h3>
								<p class="muted small">{item.how}</p>
								{#if f}
									<p class="meta small">
										<span class="mono">{f.file}</span>{#if f.size}<span>{f.size}</span>{/if}
									</p>
									{#if f.sha256}
										<p class="sha small"><span class="muted">SHA-256</span> <span class="mono">{f.sha256}</span></p>
									{/if}
								{/if}
							</div>
							{#if f}
								<a class="btn" class:btn-primary={g.id === data.os} href={f.href} download>Download {item.kind}</a>
							{:else}
								<span class="btn" aria-disabled="true">Not published yet</span>
							{/if}
						</li>
					{/each}
				</ul>
			</section>
		{/each}

		<section class="group" id="phones" aria-labelledby="phones-title">
			<h2 id="phones-title">Android and iOS</h2>
			<p class="muted group-intro">
				Free apps that chat on your own keys and pair with the desktop app through Desktop link. No
				in-app purchases.
			</p>
			<ul class="rows">
				<li class="row">
					<div class="what">
						<h3>Android</h3>
						<p class="muted small">Google Play</p>
					</div>
					<span class="btn" aria-disabled="true">Coming soon</span>
				</li>
				<li class="row">
					<div class="what">
						<h3>iPhone and iPad</h3>
						<p class="muted small">App Store</p>
					</div>
					<span class="btn" aria-disabled="true">Coming soon</span>
				</li>
			</ul>
		</section>
	</div>

	<section class="check prose" aria-labelledby="check-title">
		<h2 id="check-title">Check a download</h2>
		<p>
			Each file's SHA-256 {data.release ? 'is' : 'will be'} listed above. To compare it with the file you downloaded, run one of these
			and check that the result matches:
		</p>
		<ul>
			<li><strong>Windows</strong> (PowerShell): <code>Get-FileHash .\the-file.exe</code></li>
			<li><strong>macOS</strong>: <code>shasum -a 256 the-file.dmg</code></li>
			<li><strong>Linux</strong>: <code>sha256sum the-file.AppImage</code></li>
		</ul>
		<p>
			On Linux, an AppImage needs to be made executable first: <code>chmod +x the-file.AppImage</code>.
			A <code>.deb</code> installs with <code>sudo apt install ./the-file.deb</code>.
		</p>
		<p>
			Nightport checks for updates by downloading a small public file from this site, and tells you
			when a new version is out. Next: <a href="/docs">getting started</a>.
		</p>
	</section>
</div>

<style>
	.page {
		padding-top: 72px;
	}
	.intro {
		display: grid;
		gap: 14px;
		max-width: var(--prose);
		margin-bottom: 48px;
	}
	.notes {
		color: var(--color-text-2);
		border-left: 2px solid var(--color-border);
		padding-left: 14px;
	}
	.groups {
		display: grid;
		gap: 40px;
	}
	.group h2 {
		display: flex;
		align-items: center;
		gap: 12px;
		font-size: 1.25rem;
		margin-bottom: 12px;
	}
	.group-intro {
		margin: -4px 0 12px;
		max-width: var(--prose);
	}
	.yours {
		font-size: 13px;
		font-weight: 500;
		letter-spacing: 0;
		padding: 2px 10px;
		border-radius: 99px;
		background: var(--color-brand-soft);
		color: var(--color-brand-text);
	}
	.rows {
		list-style: none;
		margin: 0;
		padding: 0;
		border: 1px solid var(--color-border-subtle);
		border-radius: var(--radius-lg);
		background: var(--color-chrome);
		overflow: hidden;
	}
	.row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px 32px;
		padding: 20px 22px;
	}
	.row + .row {
		border-top: 1px solid var(--color-border-subtle);
	}
	.what {
		display: grid;
		gap: 4px;
		min-width: 0;
	}
	.what h3 {
		font-size: 1rem;
	}
	.kind {
		font-weight: 400;
		color: var(--color-text-3);
		font-family: var(--font-mono);
		font-size: 0.875em;
		margin-left: 4px;
	}
	.meta {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 14px;
		color: var(--color-text-2);
	}
	.sha {
		color: var(--color-text-2);
		overflow-wrap: anywhere;
	}
	.sha .mono {
		font-size: 12.5px;
	}
	@media (max-width: 640px) {
		.row {
			flex-direction: column;
			align-items: stretch;
		}
	}
	.check {
		margin-top: 72px;
	}
</style>
