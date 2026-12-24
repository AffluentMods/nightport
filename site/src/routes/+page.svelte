<script>
	// nightport.affluentlabs.dev home, set on a 12-column grid with five text styles (app.css, "The
	// editorial set") and the accent spent only on the download button and the tour's active tab.
	// The claim, then the real app at work, the numbers, a tour of real screens, where data goes,
	// the two plans, and one closing call to download. Every picture and the clip are the real app
	// on made-up demo projects; every number is true today.
	import AppTour from '$lib/components/home/AppTour.svelte';
	import DataFlow from '$lib/components/home/DataFlow.svelte';
	import Art from '$lib/components/Art.svelte';
	import { PRO_PRICE, REPO_URL, SITE_URL, SOURCE_VERSION, SPONSORS_URL } from '$lib/site.js';
	import { LATEST_VERSION } from '$lib/latest.js';

	let { data } = $props();

	const OS_NAMES = /** @type {Record<string, string>} */ ({ windows: 'Windows', macos: 'macOS', linux: 'Linux' });
	// The download button for this visitor's desktop, named only while the release has a file for it.
	// A phone gets the downloads page (the desktop app is what's out), and a system the request
	// doesn't name gets a plain Download free.
	const os = $derived(data.os && OS_NAMES[data.os] ? data.os : null);
	const onPhone = $derived(data.os === 'phone');
	const file = $derived(os ? (data.release?.files[os] ?? null) : null);
	const cta = $derived(
		os
			? { label: file ? `Download for ${OS_NAMES[os]}` : 'See the downloads', href: file ? file.href : `/download#${os}`, direct: Boolean(file) }
			: { label: onPhone ? 'See the desktop downloads' : 'Download free', href: '/download', direct: false }
	);

	// The source on GitHub can be older than the app offered here: then the page says which version it is.
	const olderSource = $derived(SOURCE_VERSION !== (data.release?.version ?? LATEST_VERSION));

	// The test count is what anyone can count in the source on GitHub: 1,810 unit tests and 13
	// end-to-end ones in 1.2.95. The rest follow the privacy page.
	const STATS = $derived([
		{ value: '1,800+', label: 'Automated tests', note: 'Unit and end-to-end' },
		{
			value: 'GPL-3.0',
			label: 'Open source',
			note: olderSource ? `Version ${SOURCE_VERSION} is on GitHub for now` : 'Every line of the app, on GitHub'
		},
		{ value: '0', label: 'Middleman servers', note: 'Each message goes straight to the provider you picked' },
		{ value: '0', label: 'Trackers', note: 'No analytics or crash reporting, in the app or on this site' },
		{ value: '$0', label: 'Desktop app', note: 'Windows and Linux, with no account' }
	]);

	const FREE = [
		'The whole desktop app on Windows and Linux',
		'Claude Code, Codex and Antigravity on the plans you have, or your own API keys',
		'Ollama and other models on your own computer',
		'Huddles, crews, profiles, notes, the Brain and reminders',
		'Your phone on your home network or Tailscale, once the phone apps are out'
	];
	const PRO = [
		'Reach your computer from your phone away from home, through our relay',
		"End-to-end encrypted: the relay can't read what it carries",
		'Your phone is woken when a chat needs you',
		'One Pro for Nightport and WeldBox, on every device you sign in on'
	];
</script>

<svelte:head>
	<title>Nightport: one calm workstation for every AI model you pay for</title>
	<meta
		name="description"
		content="Nightport is a free, open-source desktop app for Claude, Codex, Gemini, OpenRouter and local Ollama, on the plans you already pay for or your own API keys. Your keys are kept encrypted on your computer, with no server of ours in between."
	/>
	<meta property="og:title" content="Nightport: one calm workstation for every AI model you pay for" />
	<meta property="og:type" content="website" />
	<meta property="og:url" content={SITE_URL} />
	<meta property="og:image" content={`${SITE_URL}/og-image.jpg`} />
	<meta property="og:image:width" content="1200" />
	<meta property="og:image:height" content="630" />
	<meta name="twitter:card" content="summary_large_image" />
	<link rel="canonical" href={SITE_URL} />
	<link rel="preload" as="image" href="/media/hero-poster.webp" type="image/webp" />
</svelte:head>

<!-- Hero: the claim on the left, the pitch and one action on the right, bottom-aligned. -->
<section class="hero" aria-labelledby="hero-title">
	<div class="container grid-12 head">
		<h1 id="hero-title" class="t-display claim">One calm workstation for every AI model you pay for.</h1>
		<div class="pitch">
			<p class="t-lead">
				Claude, Codex, Gemini, OpenRouter and Ollama in one app, on the plans you already pay for or your own
				API keys. Your keys are kept encrypted on your computer, with no server of ours in between.
			</p>
			<div class="actions">
				<a class="btn btn-primary btn-lg" href={cta.href} download={cta.direct ? '' : undefined}>{cta.label}</a>
				<a class="btn btn-ghost btn-lg" href="#tour">See how it works</a>
			</div>
			<p class="t-meta">Windows · Linux · GPL-3.0</p>
			{#if onPhone}
				<p class="t-body">Nightport is a desktop app. The iPhone and Android apps are coming.</p>
			{/if}
			{#if !data.release}
				<p class="t-body">The first public build isn't out yet. <a class="link-quiet" href="/download">See what's coming</a></p>
			{/if}
		</div>
	</div>

	<!-- The real app at work: the Brain, a huddle agreeing, then a project's overview. -->
	<div class="container">
		<figure class="showcase">
			<video class="clip" autoplay loop muted playsinline preload="metadata" poster="/media/hero-poster.webp" width="1600" height="1000" aria-label="Nightport at work: the Brain, then three models agreeing in a huddle, then a project's overview with an agent writing.">
				<source src="/media/hero.webm" type="video/webm" />
				<source src="/media/hero.mp4" type="video/mp4" />
			</video>
			<!-- With reduced motion the clip stays still: its first frame instead. -->
			<img class="still" src="/media/hero-poster.webp" alt="Nightport's Brain: a 3D map of demo projects and their chats." width="1600" height="1000" />
			<figcaption class="t-meta">The real app on made-up demo projects</figcaption>
		</figure>
	</div>
</section>

<!-- Numbers -->
<section class="stats-band" aria-label="Nightport in numbers">
	<div class="container stats">
		{#each STATS as s (s.label)}
			<div class="stat">
				<p class="t-heading">{s.value}</p>
				<p class="t-body strong">{s.label}</p>
				<p class="t-body">{s.note}</p>
			</div>
		{/each}
	</div>
</section>

<!-- Tour -->
<section class="section" aria-labelledby="tour-title">
	<div class="container">
		<!-- The link target is the heading, not the section: landing on the section's top showed the
		     last line of the numbers above in the strip under the header. -->
		<header class="section-head" id="tour">
			<p class="t-meta">Tour</p>
			<h2 id="tour-title" class="t-heading">The whole workstation, in one window.</h2>
			<p class="t-lead">
				Chats, huddles, accounts, project files and local models share one app. Pick a part to see the real
				screen.
			</p>
		</header>
		<AppTour />
	</div>
</section>

<!-- Security -->
<section class="section security" aria-labelledby="security-title">
	<div class="container">
		<div class="sec-head">
			<header class="section-head">
				<p class="t-meta">Privacy</p>
				<h2 id="security-title" class="t-heading">Your keys stay home. Your messages go straight out.</h2>
				<p class="t-lead">
					Your messages go only to the providers you add. Nightport also checks this site for updates, and
					connects to the tool servers you choose. You don't need an account, and our optional relay for your
					phone can't read what it carries.
				</p>
			</header>
			<div class="sec-art">
				<Art name="computer-dome" widths={[800, 1400]} width={2336} height={1752} sizes="(min-width: 900px) 420px, 90vw" />
			</div>
		</div>
		<div class="sec-grid">
			<DataFlow />
			<div class="sec-cards">
				<article class="sec-card">
					<h3 class="t-body strong">Encrypted keys</h3>
					<p class="t-body">
						Each key is encrypted with your operating system's own protection, sent only to the address you
						entered it for, and never shown again, logged or synced.
					</p>
				</article>
				<article class="sec-card">
					<h3 class="t-body strong">What a chat can touch</h3>
					<p class="t-body">
						On a model profile (an API key or Ollama), a chat sees no files until you turn on project access for
						it. Then it can list, read and search that one folder and change nothing, and <code>.env</code> files
						and your SSH keys stay out. Claude Code, Codex and Antigravity chats can change files and run
						commands, also outside the project folder. New ones start on Auto, which doesn't stop to ask.
						<a href="/faq#privacy">Ask first</a> sets tighter limits.
					</p>
				</article>
				<article class="sec-card">
					<h3 class="t-body strong">GPL-3.0 source on GitHub</h3>
					<p class="t-body">
						Don't take our word for any of this: the source is on GitHub{olderSource ? `, at version ${SOURCE_VERSION} for now,` : ''}
						and you can build it yourself.
					</p>
					<a class="link-quiet t-body" href={REPO_URL} rel="noopener noreferrer">Read the source</a>
				</article>
			</div>
		</div>
		<p class="more t-body"><a class="link-quiet" href="/docs/security">Privacy and security in the app, in full</a></p>
	</div>
</section>

<!-- Pricing -->
<section class="section pricing" aria-labelledby="pricing-title">
	<div class="container">
		<header class="section-head">
			<p class="t-meta">Pricing</p>
			<h2 id="pricing-title" class="t-heading">Free on your computer. Pro only for the relay.</h2>
			<p class="t-lead">
				Everything Nightport does on your computer is free and stays free. You pay your providers as you do
				now, and nothing on top for the app.
			</p>
		</header>
		<div class="plans">
			<article class="plan" aria-labelledby="plan-free">
				<h3 id="plan-free" class="t-body strong">Free</h3>
				<p class="price"><span class="t-heading">$0</span> <span class="t-meta">forever</span></p>
				<ul>
					{#each FREE as f (f)}<li class="t-body">{f}</li>{/each}
				</ul>
				<a class="btn" href="/download">Download Nightport</a>
			</article>
			<article class="plan" aria-labelledby="plan-pro">
				<h3 id="plan-pro" class="t-body strong">Pro <span class="t-meta">· optional</span></h3>
				<p class="price"><span class="t-heading">{PRO_PRICE}</span> <span class="t-meta">once, no subscription</span></p>
				<ul>
					{#each PRO as f (f)}<li class="t-body">{f}</li>{/each}
				</ul>
				<a class="btn" href="/pricing">See how Pro will work</a>
				<p class="t-body">Pro isn't on sale yet.</p>
			</article>
		</div>

		<div class="compare">
			<h3 class="t-body strong">A year, side by side</h3>
			<div class="table-wrap">
				<table class="t-body">
					<thead>
						<tr>
							<th scope="col"><span class="visually-hidden">What</span></th>
							<th scope="col">Nightport</th>
							<th scope="col">A closed AI wrapper subscription</th>
						</tr>
					</thead>
					<tbody>
						<tr>
							<th scope="row">The app, for a year</th>
							<td data-label="Nightport" class="good">$0</td>
							<td data-label="A closed AI wrapper">A monthly fee, for as long as you use it</td>
						</tr>
						<tr>
							<th scope="row">Your phone away from home</th>
							<td data-label="Nightport">{PRO_PRICE} once with Pro, which isn't on sale yet</td>
							<td data-label="A closed AI wrapper">Part of its plan, or not offered</td>
						</tr>
						<tr>
							<th scope="row">Model usage</th>
							<td data-label="Nightport">Your plans and keys, billed by each provider directly</td>
							<td data-label="A closed AI wrapper">Inside its subscription, with its own limits</td>
						</tr>
						<tr>
							<th scope="row">A server between you and the model</th>
							<td data-label="Nightport" class="good">None</td>
							<td data-label="A closed AI wrapper">Theirs</td>
						</tr>
						<tr>
							<th scope="row">Source code</th>
							<td data-label="Nightport" class="good">GPL-3.0, {olderSource ? `version ${SOURCE_VERSION} on GitHub` : 'on GitHub'}</td>
							<td data-label="A closed AI wrapper">Closed</td>
						</tr>
					</tbody>
				</table>
			</div>
		</div>
	</div>
</section>

<!-- Closing -->
<section class="cta" aria-labelledby="cta-title">
	<div class="container">
		<div class="cta-band">
			<div class="cta-art" aria-hidden="true">
				<Art name="pairing-cube" widths={[800, 1400]} width={2336} height={1752} sizes="(min-width: 900px) 560px, 100vw" />
			</div>
			<div class="cta-words">
				<h2 id="cta-title" class="t-heading">Start free. Keep your keys.</h2>
				<p class="t-lead">
					Download Nightport, add the plans and keys you already have, and start a chat. No account, no
					card, nothing between you and your models.
				</p>
				<div class="cta-actions">
					<a class="btn btn-primary btn-lg" href="/download">Download free</a>
					<a class="btn btn-ghost btn-lg" href={REPO_URL} rel="noopener noreferrer">Source on GitHub</a>
					<p class="t-body">
						Find it useful? <a class="link-quiet" href={SPONSORS_URL} rel="noopener noreferrer">Sponsor it on GitHub</a>, if you like.
					</p>
				</div>
			</div>
		</div>
	</div>
</section>

<style>
	.container {
		max-width: var(--grid-max);
	}

	/* Hero */
	.hero {
		padding-top: clamp(64px, 8vw, 128px);
	}
	.head {
		align-items: end;
		row-gap: 32px;
	}
	.claim {
		grid-column: 1 / span 7;
		text-wrap: balance;
	}
	.pitch {
		grid-column: 8 / span 5;
		display: grid;
		gap: 24px;
		justify-items: start;
		padding-bottom: 6px;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
	}
	.showcase {
		margin: clamp(56px, 6vw, 88px) 0 0;
		display: grid;
		gap: 14px;
	}
	.clip,
	.still {
		display: block;
		width: 100%;
		height: auto;
		aspect-ratio: 16 / 10;
		border: 1px solid rgb(255 255 255 / 0.08);
		border-radius: 14px;
		background: var(--color-chrome);
	}
	.still {
		display: none;
	}
	@media (prefers-reduced-motion: reduce) {
		.clip {
			display: none;
		}
		.still {
			display: block;
		}
	}

	/* Numbers: a quiet row under a hairline, no cards. */
	.stats-band {
		padding-top: var(--section-gap);
	}
	.stats {
		display: grid;
		grid-template-columns: repeat(5, minmax(0, 1fr));
		gap: var(--grid-gutter);
		padding-top: 32px;
		border-top: 1px solid var(--color-border-subtle);
	}
	.stat {
		display: grid;
		align-content: start;
		gap: 6px;
	}
	.stat .t-heading {
		font-variant-numeric: tabular-nums;
		margin-bottom: 6px;
	}

	/* Sections */
	.section {
		padding-top: var(--section-gap);
	}
	#tour {
		scroll-margin-top: 40px;
	}
	.section-head {
		display: grid;
		gap: 16px;
		max-width: 760px;
		margin-bottom: 48px;
	}

	/* Security */
	.sec-head {
		display: grid;
		grid-template-columns: minmax(0, 7fr) minmax(0, 4fr);
		align-items: center;
		gap: var(--grid-gutter);
		margin-bottom: 48px;
	}
	.sec-head .section-head {
		margin-bottom: 0;
	}
	.sec-art :global(img) {
		display: block;
		width: 100%;
		height: auto;
		border-radius: var(--radius-xl);
		-webkit-mask-image: radial-gradient(56% 56% at 50% 50%, #000 30%, transparent 100%);
		mask-image: radial-gradient(56% 56% at 50% 50%, #000 30%, transparent 100%);
	}
	.sec-grid {
		display: grid;
		grid-template-columns: minmax(0, 7fr) minmax(0, 4fr);
		gap: var(--grid-gutter);
		align-items: stretch;
	}
	.sec-cards {
		display: grid;
		gap: 12px;
	}
	.sec-card {
		display: grid;
		gap: 8px;
		align-content: start;
		padding: 20px;
		border: 1px solid var(--color-border-subtle);
		border-radius: var(--radius-lg);
		background: var(--color-chrome);
	}
	.more {
		margin-top: 24px;
	}

	/* Pricing */
	.plans {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
		gap: var(--grid-gutter);
	}
	.plan {
		display: grid;
		gap: 18px;
		align-content: start;
		padding: clamp(24px, 3vw, 32px);
		border: 1px solid var(--color-border-subtle);
		border-radius: var(--radius-xl);
		background: var(--color-chrome);
	}
	.price {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 4px 12px;
	}
	.plan ul {
		margin: 0;
		padding: 0;
		list-style: none;
		display: grid;
		gap: 10px;
	}
	.plan li {
		position: relative;
		padding-left: 24px;
	}
	.plan li::before {
		content: '';
		position: absolute;
		left: 2px;
		top: 0.55em;
		width: 10px;
		height: 6px;
		border-left: 1.5px solid var(--t-body);
		border-bottom: 1.5px solid var(--t-body);
		transform: rotate(-45deg);
	}
	.plan .btn {
		width: fit-content;
	}

	.compare {
		margin-top: 32px;
		padding: clamp(20px, 3vw, 28px);
		border: 1px solid var(--color-border-subtle);
		border-radius: var(--radius-xl);
	}
	.compare h3 {
		margin-bottom: 14px;
	}
	.table-wrap {
		overflow-x: auto;
	}
	table {
		width: 100%;
		border-collapse: collapse;
	}
	th,
	td {
		text-align: left;
		vertical-align: top;
		padding: 12px 14px 12px 0;
		border-top: 1px solid var(--color-border-subtle);
	}
	thead th {
		border-top: 0;
		color: var(--color-text);
		font-weight: 600;
	}
	tbody th {
		font-weight: 400;
		width: 32%;
	}
	td.good {
		color: var(--color-text);
		font-weight: 600;
	}

	/* Closing */
	.cta {
		padding: var(--section-gap) 0 0;
	}
	.cta-band {
		position: relative;
		isolation: isolate;
		overflow: hidden;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		align-items: center;
		padding: clamp(28px, 5vw, 56px);
		border: 1px solid var(--color-brand-line);
		border-radius: var(--radius-xl);
		background:
			radial-gradient(70% 90% at 0% 0%, rgb(123 131 255 / 0.14), transparent 70%),
			var(--color-chrome);
	}
	.cta-band h2 {
		margin-bottom: 14px;
	}
	.cta-words {
		max-width: 560px;
	}
	.cta-art {
		position: absolute;
		inset: 0 0 0 auto;
		width: min(58%, 640px);
		z-index: -1;
		-webkit-mask-image: linear-gradient(90deg, transparent 0%, #000 35%);
		mask-image: linear-gradient(90deg, transparent 0%, #000 35%);
	}
	.cta-art :global(img) {
		width: 100%;
		height: 100%;
		object-fit: cover;
		object-position: 50% 62%;
	}
	.cta-actions {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		margin-top: 24px;
	}
	.cta-actions p {
		flex-basis: 100%;
	}

	@media (max-width: 1080px) {
		.stats {
			grid-template-columns: repeat(3, minmax(0, 1fr));
			row-gap: 32px;
		}
	}
	@media (max-width: 900px) {
		.claim,
		.pitch {
			grid-column: 1 / -1;
		}
		.sec-grid,
		.plans,
		.cta-band,
		.sec-head {
			grid-template-columns: 1fr;
		}
		.sec-art {
			max-width: 420px;
		}
		.cta-art {
			width: 100%;
			opacity: 0.35;
		}
	}
	@media (max-width: 600px) {
		/* The table becomes one small card per row: the question, then each side with its name. */
		table,
		tbody,
		tr,
		th,
		td {
			display: block;
		}
		thead {
			display: none;
		}
		tbody tr {
			padding: 12px 0;
			border-top: 1px solid var(--color-border-subtle);
		}
		tbody th,
		tbody td {
			width: auto;
			padding: 4px 0;
			border: 0;
		}
		tbody th {
			color: var(--color-text);
			font-weight: 600;
		}
		tbody td::before {
			content: attr(data-label) ': ';
			color: var(--t-meta);
			font-weight: 400;
		}
		.stats {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
</style>
