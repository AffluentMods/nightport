<script>
	import DownloadButtons from '$lib/components/DownloadButtons.svelte';
	import HuddlePreview from '$lib/components/HuddlePreview.svelte';
	import { SITE_URL, SPONSORS_URL } from '$lib/site.js';

	let { data } = $props();

	const providers = ['Anthropic', 'OpenAI', 'Google Gemini', 'OpenRouter', 'Any OpenAI-compatible service', 'Ollama'];
</script>

<svelte:head>
	<title>Nightport: several AI models in one desktop app, on your own keys</title>
	<meta
		name="description"
		content="Nightport is a free, open-source desktop app for working with Anthropic, OpenAI, Gemini, OpenRouter and Ollama models on your own API keys. Keys stay in your OS keychain. No servers of ours."
	/>
	<link rel="canonical" href={SITE_URL} />
</svelte:head>

<section class="hero">
	<div class="container hero-grid">
		<div class="hero-copy">
			<h1>Several AI models, one calm desktop app.</h1>
			<p class="lead">
				Nightport is a free, open-source app for Windows, macOS and Linux. Chat with the models you
				already pay for, on your own API keys, and let them talk a question through together. Your
				keys stay in your computer's keychain, and nothing goes through a server of ours.
			</p>
			<DownloadButtons release={data.release} os={data.os} />
		</div>
		<div class="hero-art">
			<HuddlePreview />
		</div>
	</div>
</section>

<section class="section" aria-labelledby="what">
	<div class="container">
		<h2 id="what">What it does</h2>
		<dl class="features">
			<div class="feature">
				<dt>Your models, your keys</dt>
				<dd>
					<p>
						Add a connection for each provider you use. A connection is a provider plus its key, and
						the key is kept in your operating system's encrypted storage. It is never shown again,
						never logged and never synced.
					</p>
					<ul class="chips" aria-label="Supported providers">
						{#each providers as p (p)}<li>{p}</li>{/each}
					</ul>
				</dd>
			</div>
			<div class="feature">
				<dt>Named model profiles</dt>
				<dd>
					<p>
						A profile is a model the way you use it: a connection, a model, a name, a plain icon and a
						color. Five keys for the same provider can be five profiles in five colors, and the name and
						color show wherever that profile speaks.
					</p>
				</dd>
			</div>
			<div class="feature">
				<dt>Huddles and crews</dt>
				<dd>
					<p>
						Start a huddle in a chat and up to seven other profiles join it. They answer in rounds, see
						each other's replies, and you can add to the conversation at any point. A huddle runs for
						30 minutes or 8 rounds and stops when you press Stop. A crew is a saved, ordered set of
						profiles, so the same group is one click away.
					</p>
				</dd>
			</div>
			<div class="feature">
				<dt>Project access, read-only and off by default</dt>
				<dd>
					<p>
						A chat can't see your files until you turn on project access for that chat. Then its model
						can list, read and search inside that one folder, and nothing outside it. It can't change a
						file. The dialog says plainly that what it reads is sent to the provider you picked, and
						files that usually hold secrets stay out of reach.
					</p>
				</dd>
			</div>
			<div class="feature">
				<dt>Free phone apps, with Desktop link</dt>
				<dd>
					<p>
						Free Android and iOS apps are on the way. They chat on your keys by themselves, and Desktop
						link pairs a phone with your computer by QR code, over an encrypted connection pinned to
						your computer's own certificate, on your home network or your own Tailscale. Keys are
						typed on each device and never cross between them.
					</p>
				</dd>
			</div>
		</dl>
	</div>
</section>

<section class="section" aria-labelledby="shots">
	<div class="container">
		<h2 id="shots">Screenshots</h2>
		<p class="muted section-intro">Real screenshots of the app go here before release.</p>
		<div class="shots">
			<!-- PLACEHOLDER: replace with a real screenshot of a chat on a model profile. -->
			<div class="placeholder shot-main">
				<strong>Placeholder</strong>
				<span>Screenshot: a chat on a model profile, with the profile picker open</span>
			</div>
			<!-- PLACEHOLDER: replace with a real screenshot of a huddle. -->
			<div class="placeholder">
				<strong>Placeholder</strong>
				<span>Screenshot: a huddle with three profiles</span>
			</div>
			<!-- PLACEHOLDER: replace with a real screenshot of Settings, Connections. -->
			<div class="placeholder">
				<strong>Placeholder</strong>
				<span>Screenshot: Settings, Connections</span>
			</div>
		</div>
	</div>
</section>

<section class="section" aria-labelledby="leaves">
	<div class="container leaves">
		<div>
			<h2 id="leaves">What leaves your computer</h2>
			<p class="lead">
				Nightport talks to the providers you add, and to nobody else on your behalf. There is no account
				to make and no server of ours in the middle.
			</p>
			<p><a href="/docs/security">Privacy and security in the app</a></p>
		</div>
		<div class="leaves-lists">
			<div>
				<h3>Sent to the provider you picked</h3>
				<ul>
					<li>The messages in that chat or huddle</li>
					<li>Files it reads, only when you turned on project access for that chat</li>
					<li>Its own key, only to the address you entered it for</li>
				</ul>
			</div>
			<div>
				<h3>Never sent anywhere</h3>
				<ul>
					<li>Your keys, to anyone but their own provider</li>
					<li>Usage data, analytics or crash reports: there are none</li>
					<li>Anything about you to us. Checking for updates only downloads a public file from this site</li>
				</ul>
			</div>
		</div>
	</div>
</section>

<section class="section" id="support-nightport" aria-labelledby="support-title">
	<div class="container">
		<div class="support">
			<div>
				<h2 id="support-title">Support Nightport</h2>
				<p class="lead">
					Nightport is free, on every platform, with nothing locked behind a purchase. If it is useful to
					you and you'd like to help it keep going, you can sponsor it on GitHub. It is entirely
					optional.
				</p>
			</div>
			<a class="btn btn-primary" href={SPONSORS_URL} rel="noopener noreferrer">Sponsor Nightport on GitHub</a>
		</div>
	</div>
</section>

<style>
	.hero {
		padding: 88px 0 72px;
	}
	.hero-grid {
		display: grid;
		grid-template-columns: minmax(0, 5fr) minmax(0, 6fr);
		gap: 56px;
		align-items: center;
	}
	.hero-copy {
		display: grid;
		gap: 24px;
		align-content: center;
	}
	.hero-copy .lead {
		max-width: 520px;
	}
	@media (max-width: 920px) {
		.hero {
			padding: 56px 0 40px;
		}
		.hero-grid {
			grid-template-columns: 1fr;
			gap: 48px;
		}
	}

	.section {
		padding: 72px 0;
		border-top: 1px solid var(--color-border-subtle);
	}
	.section h2 {
		margin-bottom: 12px;
	}
	.section-intro {
		margin-bottom: 28px;
	}

	.features {
		margin: 32px 0 0;
		display: grid;
	}
	.feature {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
		gap: 12px 48px;
		padding: 28px 0;
		border-top: 1px solid var(--color-border-subtle);
	}
	.feature:first-child {
		border-top: 0;
		padding-top: 8px;
	}
	.feature dt {
		font-weight: 600;
		font-size: 1.125rem;
		letter-spacing: -0.01em;
	}
	.feature dd {
		margin: 0;
		display: grid;
		gap: 16px;
		color: var(--color-text-2);
		max-width: var(--prose);
	}
	@media (max-width: 720px) {
		.feature {
			grid-template-columns: 1fr;
		}
	}
	.chips {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.chips li {
		padding: 4px 12px;
		border-radius: 99px;
		border: 1px solid var(--color-border);
		font-size: 14px;
		color: var(--color-text-2);
	}

	.shots {
		display: grid;
		grid-template-columns: 2fr 1fr;
		grid-template-rows: 1fr 1fr;
		gap: 16px;
		min-height: 420px;
	}
	.shot-main {
		grid-row: span 2;
	}
	@media (max-width: 720px) {
		.shots {
			grid-template-columns: 1fr;
			grid-template-rows: none;
		}
		.shots .placeholder {
			min-height: 180px;
		}
		.shot-main {
			grid-row: auto;
			min-height: 240px;
		}
	}

	.leaves {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: 48px;
	}
	.leaves > div:first-child {
		display: grid;
		gap: 14px;
		align-content: start;
	}
	.leaves-lists {
		display: grid;
		gap: 28px;
	}
	.leaves-lists h3 {
		margin-bottom: 10px;
		font-size: 1rem;
	}
	.leaves-lists ul {
		margin: 0;
		padding-left: 1.2em;
		color: var(--color-text-2);
	}
	.leaves-lists li {
		margin: 6px 0;
	}
	@media (max-width: 820px) {
		.leaves {
			grid-template-columns: 1fr;
		}
	}

	.support {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 24px 48px;
		padding: 32px;
		border: 1px solid var(--color-border-subtle);
		border-radius: var(--radius-lg);
		background: var(--color-chrome);
	}
	.support > div {
		max-width: 600px;
		display: grid;
		gap: 10px;
	}
</style>
