<script>
	// /pricing: there is one price, nothing. What a person does pay for is their own AI. Prices of others were read
	// on their own pages on 31 December 2026, as on /start.
	import Dawn from '$lib/components/Dawn.svelte';
	import { REPO_URL, SITE_URL, SPONSORS_URL } from '$lib/site.js';
</script>

<svelte:head>
	<title>Pricing: Nightport</title>
	<meta
		name="description"
		content="Nightport is free and open source, all of it. There is no paid plan. You pay your AI providers directly, as you do now."
	/>
	<link rel="canonical" href={`${SITE_URL}/pricing`} />
</svelte:head>

<div class="container">
	<header class="page-head">
		<h1>Nightport is free. The AI is what you pay for, or not.</h1>
		<p class="lead">There is no paid version, no trial and no account to make. Everybody has the same app.</p>
		<p class="act"><a class="btn btn-primary btn-lg" href="/download">Download Nightport</a></p>
	</header>

	<section aria-labelledby="yours-title">
		<h2 id="yours-title" class="sec-title">What the AI costs</h2>
		<p class="say">
			You need one of these three, and you can use them side by side. You pay the company itself. We get nothing from it.
		</p>
		<dl class="lines">
			<div>
				<dt>A plan you have</dt>
				<dd>Claude, ChatGPT or Google AI. What a chat does in Nightport counts towards your plan as it does in the company’s own app. When it is used up, it stops until the plan fills again.</dd>
				<dd class="pay">
					<strong>What you pay now</strong>
					Claude from $20 a month, ChatGPT Plus $20, Gemini free to start
				</dd>
			</div>
			<div>
				<dt>An API key</dt>
				<dd>From Anthropic, OpenAI, Google, OpenRouter or a compatible service. Set a limit on the company’s site first. With a Claude key you can set a monthly cap in Nightport too.</dd>
				<dd class="pay"><strong>By use</strong> Billed by the company whose key it is</dd>
			</div>
			<div>
				<dt>A free AI</dt>
				<dd>It runs on your own computer, as often as you like, without an account. Nightport sets it up: a download of about 6 GB, and it needs 8 GB of memory. Good for questions and writing. It never changes a file.</dd>
				<dd class="pay"><strong>Free</strong></dd>
			</div>
		</dl>
		<p class="quiet">
			Prices in US dollars, without tax, read on 31 December 2026 on the pages of
			<a href="https://claude.com/pricing" rel="noopener noreferrer">Claude</a>,
			<a href="https://chatgpt.com/pricing" rel="noopener noreferrer">ChatGPT</a> and
			<a href="https://antigravity.google/pricing" rel="noopener noreferrer">Google</a>.
		</p>
		<p class="on"><a href="/start#choose">Which one should I take?</a></p>
	</section>

	<section class="sec" aria-labelledby="free-title">
		<h2 id="free-title">What you get for nothing</h2>
		<ul class="all">
			<li>The whole app for Windows, macOS and Linux, and the Android app.</li>
			<li>As many chats, projects and AIs as you want. We set no limit.</li>
			<li>AIs that talk it over, teams, undo, notes, skills and schedules. Nothing is held back.</li>
			<li>Every update, for as long as we make them.</li>
			<li>Your chats and notes as files on your own computer. They are there without us.</li>
		</ul>
		<p class="on"><a href="/features">Everything it does, and doesn’t</a></p>
	</section>

	<section class="sec asked" aria-labelledby="asked-title">
		<h2 id="asked-title">Is there a catch?</h2>
		<div>
			<h3 id="open-title">What if you change your mind later?</h3>
			<p>
				The <a href={REPO_URL} rel="noopener noreferrer">source</a> is under the GPL-3.0. Whatever we do later, you can go on
				using, changing and sharing the version you have.
			</p>
			<h3 id="relay-title">Will the phone cost something, away from home?</h3>
			<p>
				No. Today the phone works on your home network, or from anywhere with Tailscale. A relay of ours will let it reach
				your computer from anywhere, end-to-end encrypted. It isn’t open yet. It will be free, with a free account so it
				knows which computer is yours, and a fair limit on data.
			</p>
			<h3 id="sponsor-title">How can I help?</h3>
			<p>
				You can <a href={SPONSORS_URL} rel="noopener noreferrer">sponsor the work on GitHub</a>. It unlocks nothing: everyone
				has the same app.
			</p>
		</div>
	</section>
</div>

<Dawn />

<style>
	.act {
		margin-top: 26px;
	}
	.say {
		margin-top: 14px;
	}
	dl {
		margin-top: 32px;
	}
	dl > div {
		display: grid;
		gap: 8px clamp(24px, 4vw, 56px);
	}
	dt {
		font-size: 1.25rem;
		font-weight: 600;
		letter-spacing: -0.015em;
	}
	dd {
		max-width: 38em;
		margin: 0;
		color: var(--color-text-2);
	}
	.pay strong {
		display: block;
		color: var(--color-text);
		font-weight: 600;
	}
	.quiet {
		margin: 18px 0 8px;
		font-size: 0.9375rem;
		color: var(--color-text-3);
	}
	.quiet a {
		color: inherit;
	}
	.all {
		margin: 22px 0 12px;
		padding-left: 1.15em;
		font-size: 1.0625rem;
		color: var(--color-text-2);
	}
	.all li + li {
		margin-top: 10px;
	}
	.all li::marker {
		color: var(--color-text-3);
	}
	.asked {
		display: grid;
		gap: 24px clamp(32px, 6vw, 96px);
	}
	.asked h3 {
		scroll-margin-top: 88px;
	}
	.asked h3:not(:first-child) {
		margin-top: 30px;
	}
	.asked p {
		max-width: 38.5em;
		margin-top: 8px;
		color: var(--color-text-2);
	}
	@media (min-width: 961px) {
		dl > div {
			grid-template-columns: minmax(0, 3fr) minmax(0, 6fr) minmax(0, 3fr);
			align-items: baseline;
		}
		.asked {
			grid-template-columns: minmax(0, 4fr) minmax(0, 8fr);
		}
	}
</style>
