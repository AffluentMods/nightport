<script>
	import GetHelp from '$lib/components/GetHelp.svelte';
	import { REPO_URL, SITE_URL, SOURCE_VERSION } from '$lib/site.js';
	import { LATEST_VERSION } from '$lib/latest.js';

	let { data } = $props();

	const groups = [
		{
			id: 'windows',
			os: 'Windows',
			items: [{ key: 'windows', label: 'Windows installer', kind: '.exe', how: 'Check the SHA-256 below before opening the installer. For version 1.8.0, verify that Windows shows Affluent Labs LLC as the publisher. SmartScreen may still warn you.' }]
		},
		{
			id: 'macos',
			os: 'macOS',
			items: [{ key: 'macos', label: 'macOS disk image', kind: '.dmg', how: 'For macOS 13 or later on Apple silicon or Intel. Open the disk image and drag Nightport to Applications.' }]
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

	// macOS is offered only while the release has a file for it. Until then its own row says it isn't out.
	const macos = $derived(Boolean(data.release?.files.macos));
	const systems = $derived(macos ? 'Windows, macOS and Linux' : 'Windows and Linux');

	// The source on GitHub can be older than the app offered here. 1.2.53 is from before the public
	// source could use Claude Code, Codex and Antigravity.
	const build = $derived(
		SOURCE_VERSION === (data.release?.version ?? LATEST_VERSION)
			? 'Or build it from source'
			: `Or build version ${SOURCE_VERSION} from source${SOURCE_VERSION === '1.2.53' ? ' (API keys and Ollama only)' : ''}`
	);
</script>

<svelte:head>
	<title>Download Nightport for {systems}</title>
	<meta
		name="description"
		content={`Download Nightport, the free and open-source desktop app for AI models, on the plans you have or your own API keys. Windows installer, ${macos ? 'macOS disk image, ' : ''}Linux AppImage and .deb.`}
	/>
	<link rel="canonical" href={`${SITE_URL}/download`} />
	<!-- The one script on this page: it shows the Copy buttons beside each SHA-256 and copies on a
	     click. Without it the hashes stay plain text you can select. -->
	<script src="/copy.js" defer></script>
</svelte:head>

<div class="container editorial">
	<header class="page-head">
		<p class="t-meta">Download</p>
		<h1>Get Nightport</h1>
		{#if data.release}
			<p class="lead">Version {data.release.version} for {systems}. Choose an installer below.</p>
		{:else}
			<p class="lead">The downloads can't be listed right now. Try again in a few minutes, or <a href="/support">ask us for help</a>.</p>
		{/if}
		{#if data.release?.notes}
			<!-- Folded, so the download for this computer is the first thing under the title. -->
			<details class="whats-new" data-testid="whats-new">
				<summary>
					<span class="t-meta">What's new in {data.release.version}</span>
					<span class="new-count"
						>{data.release.notes.length} {data.release.notes.length === 1 ? 'change' : 'changes'}</span
					>
				</summary>
				<ul class="new-list">
					{#each data.release.notes as line, i (i)}<li>{line}</li>{/each}
				</ul>
				<a class="link-quiet" href={`/changelog#v${data.release.version}`}>Everything in this version</a>
			</details>
		{/if}
	</header>

	<div class="groups">
		{#each ordered as g (g.id)}
			<section class="group" class:preferred={g.id === data.os} id={g.id} aria-labelledby={`${g.id}-title`}>
				<h2 id={`${g.id}-title`}>{g.os}{#if g.id === data.os}<span class="yours t-meta">Your system</span>{/if}</h2>
				<ul class="rows">
					{#each g.items as item (item.key)}
						{@const f = data.release?.files[item.key]}
						<li class="row">
							<div class="what">
								<h3>{item.label} <span class="kind">{item.kind}</span></h3>
								{#if f}<p class="muted small">{item.how}</p>{/if}
								{#if f}
									<p class="meta small">
										<span class="mono">{f.file}</span>{#if f.size}<span>{f.size}</span>{/if}
									</p>
									{#if f.sha256}
										<p class="sha small">
											<span class="muted">SHA-256</span>
											<span class="mono">{f.sha256}</span>
											<button type="button" class="copy" data-copy={f.sha256} hidden aria-label={`Copy the SHA-256 of ${f.file}`}>Copy</button>
										</p>
									{/if}
								{/if}
							</div>
							{#if f}
								<a class="btn" class:btn-primary={g.id === data.os} href={f.href} download>Download {item.kind}</a>
							{:else}
								<span class="unpub">
									<span class="btn" aria-disabled="true">{!data.release ? 'Unavailable right now' : 'Not published yet'}</span>
									<a class="small" href={REPO_URL} rel="noopener noreferrer">{build}</a>
								</span>
							{/if}
						</li>
					{/each}
				</ul>
			</section>
		{/each}

		<section class="group" id="phones" aria-labelledby="phones-title">
			<h2 id="phones-title">Android and iOS</h2>
			<p class="muted group-intro">
				Free apps that chat on your own keys and pair with the desktop app through Desktop link.
			</p>
			<ul class="rows">
				<li class="row">
					<div class="what">
						<h3>Android</h3>
						<p class="muted small">Google Play</p>
					</div>
					<a class="btn" href="https://play.google.com/store/apps/details?id=com.affluentlabs.nightport">Get it on Google Play</a>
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

	<section class="after" aria-labelledby="after-title">
		<h2 id="after-title">Once it's installed</h2>
		<ol>
			<li><strong>Connect one AI.</strong> <a href="/docs#connection">Use a plan you have, a key or Ollama</a>.</li>
			<li><strong>Pick a project folder</strong> on Home and choose who answers.</li>
			<li><strong>Ask for something small,</strong> such as a summary of the README. For tighter limits, choose <strong>Ask first</strong> under the message box. <a href="/docs/guide/chats#permissions">What each AI may do</a></li>
		</ol>
	</section>

	<section class="check prose" aria-labelledby="check-title">
		<h2 id="check-title">Check a download</h2>
		<p>
			Each file's SHA-256 {data.release ? 'is' : 'will be'} listed above. To compare it with the file you downloaded, run one of these
			and check that the result matches:
		</p>
		<ul>
			<li><strong>Windows</strong> (PowerShell): <code>Get-FileHash .\the-file.exe</code></li>
			{#if macos}<li><strong>macOS</strong>: <code>shasum -a 256 the-file.dmg</code></li>{/if}
			<li><strong>Linux</strong>: <code>sha256sum the-file.AppImage</code></li>
		</ul>
		<p>
			On Linux, an AppImage needs to be made executable first: <code>chmod +x the-file.AppImage</code>.
			A <code>.deb</code> installs with <code>sudo apt install ./the-file.deb</code>.
		</p>
		<p>
			Nightport checks this site for a new version every six hours. When there is one, it downloads it in
			the background (about 110 MB), checks it and says Update ready at the top. Restart when it suits you,
			or leave it: it goes in when you quit. With the <code>.deb</code>, it shows the command that installs
			the new one. See what changed in the <a href="/changelog">changelog</a>, or read
			<a href="/docs">your first ten minutes</a>.
		</p>
	</section>

	<GetHelp title="Install not working?" />
</div>

<style>
	/* The editorial set on this page: no accent glow behind the title, and links that read as text.
	   The accent stays on the download button for this computer and on focus rings. */
	.editorial :global(.page-head::before) {
		display: none;
	}
	.editorial :global(a:not(.btn)) {
		color: var(--color-text);
		text-decoration-color: rgb(255 255 255 / 0.25);
	}
	.editorial :global(a:not(.btn):hover) {
		text-decoration-color: currentColor;
	}
	.whats-new {
		max-width: 720px;
		margin-top: 24px;
		border: 1px solid var(--color-border-subtle);
		border-radius: var(--radius);
		background: var(--color-chrome);
	}
	.whats-new summary {
		display: flex;
		align-items: center;
		gap: 12px;
		min-height: 44px;
		padding: 10px 18px;
		cursor: pointer;
		list-style: none;
	}
	.whats-new summary::-webkit-details-marker {
		display: none;
	}
	/* A small chevron that turns when it opens. */
	.whats-new summary::after {
		content: '';
		width: 7px;
		height: 7px;
		margin-left: auto;
		border-right: 1.5px solid var(--t-meta);
		border-bottom: 1.5px solid var(--t-meta);
		transform: rotate(45deg) translateY(-2px);
		transition: transform 150ms var(--ease);
	}
	.whats-new[open] summary::after {
		transform: rotate(225deg) translateY(-2px);
	}
	.new-count {
		font-size: 0.9375rem;
		color: var(--t-body);
	}
	.whats-new .new-list {
		margin: 4px 18px 0;
	}
	.whats-new > a {
		display: inline-block;
		margin: 12px 18px 16px;
	}
	.new-list {
		display: grid;
		gap: 8px;
		padding-left: 1.1em;
		font-size: 0.9375rem;
		line-height: 1.6;
		color: var(--t-body);
	}
	.new-list li::marker {
		color: var(--t-meta);
	}
	.copy {
		margin-left: 6px;
		min-height: 26px;
		padding: 0 10px;
		border: 1px solid var(--color-border);
		border-radius: 7px;
		background: var(--color-raised);
		color: var(--color-text-2);
		font: inherit;
		font-size: 12.5px;
		font-weight: 550;
		cursor: pointer;
	}
	.copy:hover {
		color: var(--color-text);
		border-color: var(--color-border-control);
	}
	.unpub {
		display: grid;
		justify-items: end;
		gap: 6px;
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
		font-weight: 400;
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
	.after {
		margin-top: 72px;
	}
	.after h2 {
		font-size: 1.5rem;
	}
	.after ol {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 16px 40px;
		margin: 20px 0 0;
		padding-left: 1.2em;
		color: var(--color-text-2);
	}
	.after strong {
		color: var(--color-text);
	}
	@media (max-width: 760px) {
		.after ol {
			grid-template-columns: 1fr;
		}
	}
	.check {
		margin-top: 72px;
	}

	.preferred .rows { background:linear-gradient(125deg,#192a54,#101a32); border-color:#465c98 }
	.yours { font-size:12px; letter-spacing:.04em; background:#acbcff1a; color:#c2cfff; padding:4px 10px; border-radius:30px }
	.group { scroll-margin-top:100px }
	.meta .mono { overflow-wrap:anywhere }
	@media(max-width:460px) { .row { padding:18px 14px } .group h2 { flex-wrap:wrap } }
</style>
