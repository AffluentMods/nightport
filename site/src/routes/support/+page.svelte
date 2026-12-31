<script>
	// /support: how to reach us, where the app's logs are, and what it runs on.
	// Logs: electron/log.ts (redacted JSON lines, rotated at 5 MB, 3 old files kept) in the data
	// folder's logs/ (electron/main.ts), plus each chat's own logs/ (electron/chat/folders.ts).
	import ContactEmail from '$lib/components/ContactEmail.svelte';
	import Placeholder from '$lib/components/Placeholder.svelte';
	import { DISCORD_URL, REPO_URL, SITE_URL, SOURCE_VERSION, SPONSORS_URL } from '$lib/site.js';
	import { guideHref } from '$lib/guide.js';
	import { LATEST_VERSION } from '$lib/latest.js';
</script>

<svelte:head>
	<title>Support: Nightport</title>
	<meta
		name="description"
		content="Get help with Nightport: ask on Discord, write to us, fix a common problem, and see where the app keeps its logs and what it runs on."
	/>
	<link rel="canonical" href={`${SITE_URL}/support`} />
</svelte:head>

<div class="container doc">
	<header class="intro">
		<h1>Support</h1>
		<p class="lead">
			Nightport is made by Affluent Labs, and every message is read by a person. Here is where to look
			first and how to reach us.
		</p>
	</header>

	<ul class="ways">
		<li class="ask">
			<h2>Ask on Discord</h2>
			<p>Best for how-to questions, ideas and bugs you can describe in public. Leave out account details, keys and logs.</p>
			<a class="btn btn-primary" href={DISCORD_URL} rel="noopener noreferrer">Join Discord</a>
		</li>
		<li class="ask">
			<h2>Write to us</h2>
			<p>Best for your account, billing, a log, or anything you'd rather not post in public.</p>
			<span class="mail"><ContactEmail subject="Nightport support" /></span>
		</li>
		<li>
			<h2>Something isn't working</h2>
			<p>An AI that isn't signed in, a plan that is used up, or files a chat can't see.</p>
			<a href={guideHref('trouble')}>Open the fixes</a>
		</li>
		<li>
			<h2>Your first ten minutes</h2>
			<p>From install to your first huddle, step by step.</p>
			<a href="/docs">Open the guide</a>
		</li>
		<li>
			<h2>Questions and answers</h2>
			<p>Keys, sign-ins, huddles, the phone and what it costs.</p>
			<a href="/faq">Read the answers</a>
		</li>
		<li>
			<h2>A security problem</h2>
			<p>Please tell us privately first. We read every report.</p>
			<a href="/security-disclosure">How to report it</a>
		</li>
	</ul>


	<article class="prose more">
		<h2 id="before">Before you write</h2>
		<ul>
			<li>Say which version you have (Settings, About and updates) and which system it runs on.</li>
			<li>Say what you did, what you expected, and what happened instead. A screenshot helps. Turn on <strong>Recording mode</strong> (Settings, Recording and privacy) first if it would show names or folders you'd rather keep to yourself.</li>
			<li>Never send a password, an API key or a card number.</li>
		</ul>

		<h2 id="logs">Where the logs are</h2>
		<p>
			Nightport writes a log on your computer and never sends it anywhere. Keys and other secrets are
			taken out before a line is written. It is a set of text files in the <code>logs</code> folder of
			Nightport's data folder:
		</p>
		<ul>
			<li><strong>Windows:</strong> <code>%APPDATA%\Nightport\logs</code></li>
			<li><strong>Linux:</strong> <code>~/.config/Nightport/logs</code></li>
		</ul>
		<p>
			The newest is <code>main.log</code>. Each file is kept to about 5 MB, with the three before it
			beside it. Each chat also keeps a log of its own tool steps in its own folder, under
			<code>logs</code>. If we ask for a log, read it before you send it: it can name your chats,
			folders and files.
		</p>

		<h2 id="runs-on">What Nightport runs on</h2>
		<ul>
			<li><strong>Windows:</strong> 64-bit Windows 10 or 11, with the installer.</li>
			<li><strong>macOS:</strong> In final testing for macOS 13 or later on Apple silicon or Intel.</li>
			<li><strong>Linux:</strong> the AppImage on most distributions, or the <code>.deb</code> on Debian and Ubuntu. Saving a key needs a running keyring, such as GNOME Keyring or KWallet: without one, Nightport refuses to save keys rather than keep them in plain text.</li>
			<li><strong>Models:</strong> an API key from at least one provider, Ollama on your own computer, or Claude Code, Codex or Antigravity installed and signed in.</li>
			<li><strong>Phones:</strong> Get <a href="/download#phones">Nightport for Android</a> and pair over your home network or Tailscale. iOS is coming soon.</li>
		</ul>

		<h2 id="source">Source code</h2>
		<p>
			Nightport is open source under the GPL-3.0{SOURCE_VERSION === LATEST_VERSION
				? ', so anyone can read how it works.'
				: `. The source on GitHub is version ${SOURCE_VERSION} for now.`}
			{#if REPO_URL}<a href={REPO_URL} rel="noopener noreferrer">Read the source</a>.{:else}<Placeholder label="public repository link" />{/if}
		</p>

		<h2 id="sponsor">Support Nightport</h2>
		<p>
			If Nightport is useful to you and you'd like to help it keep going, you can
			<a href={SPONSORS_URL} rel="noopener noreferrer">sponsor it on GitHub</a>. It is entirely optional.
		</p>
	</article>
</div>

<style>
	.intro {
		max-width: var(--prose);
		margin-bottom: 36px;
		display: grid;
		gap: 14px;
	}
	.ways {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 16px;
		max-width: 920px;
	}
	@media (max-width: 720px) {
		.ways {
			grid-template-columns: 1fr;
		}
	}
	.ways li {
		display: grid;
		gap: 8px;
		align-content: start;
		padding: 22px 24px;
		border: 1px solid var(--color-border-subtle);
		border-radius: var(--radius-lg);
		background: var(--color-chrome);
	}
	.ways .ask {
		border-color: var(--color-brand-line);
		background: var(--color-raised);
	}
	.ways a {
		justify-self: start;
	}
	.mail {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
	.ways h2 {
		font-size: 1.1rem;
	}
	.ways p {
		color: var(--color-text-2);
		font-size: 15px;
	}
	.more {
		margin-top: 64px;
	}
</style>
