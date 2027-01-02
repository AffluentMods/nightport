<script>
	// /download: the reader's own system first and large, the others in plain sight under it. Each says what the
	// system may warn about, what to press, and has its checksum.
	import GetHelp from '$lib/components/GetHelp.svelte';
	import { REPO_URL, SITE_URL, SOURCE_VERSION } from '$lib/site.js';
	import { NEW_CHATS, ONLY_CLAUDE_ASKS } from '$lib/newChats.js';
	import { LATEST_VERSION } from '$lib/latest.js';

	let { data } = $props();

	const PLAY = 'https://play.google.com/store/apps/details?id=com.affluentlabs.nightport';
	const groups = [
		{ id: 'windows', os: 'Windows', needs: 'Windows 10 or 11, 64-bit', items: [{ key: 'windows', label: 'Installer', kind: '.exe' }] },
		{ id: 'macos', os: 'macOS', needs: 'macOS 13 or later, on Apple silicon or Intel', items: [{ key: 'macos', label: 'Disk image', kind: '.dmg' }] },
		{
			id: 'linux',
			os: 'Linux',
			needs: 'Most distributions. The package is for Debian and Ubuntu',
			items: [
				{ key: 'linux', label: 'AppImage', kind: '.AppImage' },
				{ key: 'linux-deb', label: 'Debian package', kind: '.deb' }
			]
		}
	];

	const mine = $derived(groups.find((g) => g.id === data.os));
	const ordered = $derived(mine ? [mine, ...groups.filter((g) => g !== mine)] : groups);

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

{#snippet press(/** @type {string} */ id)}
	{#if id === 'windows'}
		<ol>
			<li>Open the file you downloaded. Your browser may say that it isn’t downloaded often: choose to keep it.</li>
			<li>
				Windows may show a blue box, <strong>Windows protected your PC</strong>. Press <strong>More info</strong>. If the
				publisher is <strong>Affluent Labs LLC</strong>, press <strong>Run anyway</strong>.
			</li>
			<li>Follow the installer. Nightport opens when it is done.</li>
		</ol>
		<p>Another publisher, or none? Don’t open it. Delete the file and download it here again.</p>
	{:else if id === 'macos'}
		<ol>
			<li>Open the disk image and drag Nightport to Applications.</li>
			<li>Open it from Applications. Your Mac asks once if you want to open an app from the internet: press <strong>Open</strong>.</li>
		</ol>
		<p>
			It is signed by Affluent Labs LLC and checked by Apple. If your Mac says it can’t be checked, don’t open it. Delete
			the file and download it here again.
		</p>
	{:else}
		<ol>
			<li><strong>AppImage:</strong> allow it to run, in the file’s Properties or with <code>chmod +x the-file.AppImage</code>. Then open it.</li>
			<li><strong>.deb:</strong> install it with <code>sudo apt install ./the-file.deb</code>.</li>
		</ol>
		<p>
			Linux shows no warning, and these files aren’t signed, so compare the checksum below. To save an API key, Nightport
			needs a keyring such as GNOME Keyring or KWallet.
		</p>
	{/if}
{/snippet}

{#snippet sums(/** @type {typeof groups[number]} */ g)}
	{#each g.items as item (item.key)}
		{@const f = data.release?.files[item.key]}
		{#if f}
			<div class="sum">
				<p class="file">{f.file}</p>
				{#if f.sha256}
					<p>
						<span>SHA-256</span> <span class="mono">{f.sha256}</span>
						<button type="button" class="copy" data-copy={f.sha256} hidden aria-label={`Copy the SHA-256 of ${f.file}`}>Copy</button>
					</p>
				{/if}
			</div>
		{/if}
	{/each}
{/snippet}

{#snippet buttons(/** @type {typeof groups[number]} */ g, /** @type {boolean} */ big)}
	<div class="buttons">
		{#each g.items as item, i (item.key)}
			{@const f = data.release?.files[item.key]}
			{#if f}
				<a class="btn" class:btn-lg={big} class:btn-primary={big && i === 0} href={f.href} download>
					{big && i === 0 ? `Download for ${g.os}` : `Download ${item.kind}`}
				</a>
				<span class="size">{item.label}{#if f.size}, {f.size}{/if}</span>
			{:else}
				<span class="btn" aria-disabled="true">{!data.release ? 'Unavailable right now' : 'Not published yet'}</span>
				<a class="size" href={REPO_URL} rel="noopener noreferrer">{build}</a>
			{/if}
		{/each}
	</div>
{/snippet}

<div class="container">
	<header class="page-head">
		<h1>Get Nightport</h1>
		{#if data.release}
			<p class="lead">Version {data.release.version} for {systems}. Free, with no account to make.</p>
		{:else}
			<p class="lead">The downloads can't be listed right now. Try again in a few minutes, or <a href="/support">ask us for help</a>.</p>
		{/if}
		{#if data.os === 'phone'}
			<p class="lead">Nightport runs on a computer. Open this page there, or get <a href="#phones">the phone app</a> that goes with it.</p>
		{/if}
	</header>

	{#each ordered as g (g.id)}
		<section class:mine={g === mine} id={g.id} aria-labelledby={`${g.id}-title`}>
			<div class="what">
				<h2 id={`${g.id}-title`}>{g.os}</h2>
				<p class="needs">{g === mine ? 'This is your system. ' : ''}{g.needs}.</p>
				{@render buttons(g, g === mine)}
			</div>
			<div class="then">
				{#if g === mine}
					<h3>Then</h3>
					{@render press(g.id)}
					<details class="opens">
						<summary>Checksum</summary>
						{@render sums(g)}
					</details>
				{:else}
					<details class="opens">
						<summary>What you’ll see, and what to press</summary>
						{@render press(g.id)}
					</details>
					<details class="opens">
						<summary>{g.items.length > 1 ? 'Checksums' : 'Checksum'}</summary>
						{@render sums(g)}
					</details>
				{/if}
			</div>
		</section>
	{/each}

	<section id="phones" aria-labelledby="phones-title">
		<div class="what">
			<h2 id="phones-title">Your phone</h2>
			<p class="needs">It goes with the app on your computer. On its own it can chat on your API keys.</p>
		</div>
		<dl class="then phones">
			<div>
				<dt>Android</dt>
				<dd><a class="btn" href={PLAY} rel="noopener noreferrer">Get it on Google Play</a></dd>
			</div>
			<div>
				<dt>iPhone and iPad</dt>
				<dd>Coming soon</dd>
			</div>
		</dl>
	</section>

	{#if data.release?.notes}
		<section class="wide" aria-labelledby="new-title">
			<details class="opens whats-new" data-testid="whats-new">
				<summary id="new-title">
					<span>What’s new in {data.release.version} <small>{data.release.notes.length} {data.release.notes.length === 1 ? 'change' : 'changes'}</small></span>
				</summary>
				<ul>
					{#each data.release.notes as line, i (i)}<li>{line}</li>{/each}
				</ul>
				<p class="on"><a href={`/changelog#v${data.release.version}`}>Everything in this version</a></p>
			</details>
		</section>
	{/if}

	<div class="sec two">
		<h2 id="after-title">Once it’s installed</h2>
		<div class="text">
			<ol>
				<li><strong>Connect one AI.</strong> <a href="/start#connect">A plan, a key or a free AI on your computer</a>, with every step.</li>
				<li><strong>Write what you want</strong> on Home. Pick <strong>No project</strong> for a plain question, or a folder on your computer.</li>
				<li><strong>Start with something small,</strong> such as a summary of a file. {NEW_CHATS} {ONLY_CLAUDE_ASKS} <a href="/docs/guide/chats#permissions">What each AI may do</a></li>
			</ol>
			<p class="on"><a href="/start">Never used an AI? Start here</a></p>
		</div>
	</div>

	<div class="sec two">
		<h2 id="check-title">Check a download</h2>
		<div class="text">
			<p>
				A checksum is a file’s fingerprint. If yours matches the one on this page, the file arrived exactly as we made it.
				Run the line for your system, with the name of your file:
			</p>
			<ul>
				<li><strong>Windows</strong> (PowerShell): <code>Get-FileHash .\the-file.exe</code></li>
				{#if macos}<li><strong>macOS</strong>: <code>shasum -a 256 the-file.dmg</code></li>{/if}
				<li><strong>Linux</strong>: <code>sha256sum the-file.AppImage</code></li>
			</ul>
		</div>
	</div>

	<div class="sec two">
		<h2 id="updates-title">Updates</h2>
		<div class="text">
			<p>
				Nightport checks this site for a new version every six hours. When there is one, it downloads it in
				the background, checks it and says Update ready at the top. Restart when it suits you,
				or leave it: it goes in when you quit. With the <code>.deb</code>, it shows the command that installs
				the new one.
			</p>
			<p class="on"><a href="/changelog">What changed in each version</a> <a href={REPO_URL} rel="noopener noreferrer">Read the source</a></p>
		</div>
	</div>

	<GetHelp title="Install not working?" />
</div>

<style>
	section {
		display: grid;
		gap: 20px clamp(32px, 6vw, 88px);
		padding: clamp(28px, 3.4vw, 44px) 0;
		border-top: 1px solid var(--color-border);
		scroll-margin-top: 64px;
	}
	section h2 {
		font-size: 1.5rem;
		letter-spacing: -0.03em;
	}
	.mine h2 {
		font-size: clamp(1.75rem, 1.3rem + 1.5vw, 2.5rem);
	}
	.needs {
		margin-top: 6px;
		color: var(--color-text-2);
	}
	.buttons {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 10px 14px;
		margin-top: 20px;
	}
	.size {
		flex-basis: 100%;
		margin-bottom: 8px;
		font-size: 0.9375rem;
		color: var(--color-text-3);
	}
	.then {
		min-width: 0;
		color: var(--color-text-2);
	}
	h3 {
		font-size: 1.125rem;
		color: var(--color-text);
	}
	ol,
	ul {
		margin: 12px 0 16px;
		padding-left: 1.3em;
	}
	li {
		max-width: 40em;
	}
	li + li {
		margin-top: 8px;
	}
	li::marker {
		color: var(--color-text-3);
	}
	strong {
		color: var(--color-text);
		font-weight: 600;
	}
	.then p {
		max-width: 40em;
	}
	summary {
		color: var(--color-text);
	}
	.then .opens > summary {
		min-height: 52px;
		font-size: 1rem;
	}
	.then .opens > :global(:last-child) {
		margin-bottom: 20px;
	}
	.mine .opens {
		margin-top: 18px;
		border-top: 1px solid var(--color-border-subtle);
	}
	.sum {
		font-size: 0.9375rem;
		overflow-wrap: anywhere;
	}
	.sum + .sum {
		margin-top: 16px;
	}
	.file {
		color: var(--color-text);
	}
	.copy {
		min-height: 32px;
		margin-left: 6px;
		padding: 0 12px;
		border: 1px solid var(--color-border-control);
		border-radius: 8px;
		background: var(--color-raised);
		color: var(--color-text);
		font: inherit;
		font-size: 0.875rem;
		cursor: pointer;
	}
	.copy:hover {
		background: var(--color-overlay);
	}
	[hidden] {
		display: none;
	}
	.phones {
		margin: 0;
	}
	.phones div {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 8px 20px;
		min-height: 52px;
	}
	.phones div + div {
		margin-top: 8px;
		padding-top: 8px;
		border-top: 1px solid var(--color-border-subtle);
	}
	dt {
		color: var(--color-text);
		font-weight: 550;
	}
	dd {
		margin: 0;
	}
	.wide {
		padding: 0;
	}
	.whats-new small {
		margin-left: 10px;
		font-size: 0.9375rem;
		font-weight: 400;
		color: var(--color-text-3);
	}
	.whats-new ul {
		color: var(--color-text-2);
	}
	.whats-new li {
		max-width: 46em;
	}
	.two {
		display: grid;
		gap: 18px clamp(32px, 6vw, 96px);
	}
	.text {
		color: var(--color-text-2);
	}
	.text > :first-child {
		margin-top: 0;
	}
	.text p {
		max-width: 40em;
	}
	@media (min-width: 821px) {
		section:not(.wide) {
			grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);
		}
		.two {
			grid-template-columns: minmax(0, 4fr) minmax(0, 8fr);
		}
	}
	@media (max-width: 460px) {
		.mine .btn-primary {
			width: 100%;
		}
	}
</style>
