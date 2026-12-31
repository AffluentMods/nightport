<script>
	// /pricing: there is one price, nothing. What a person does pay for is their own AI providers.
	import { REPO_URL, SITE_URL, SPONSORS_URL } from '$lib/site.js';

	const HIGHLIGHTS = ['No account needed', 'No paid plan or trial', 'Open source under the GPL-3.0'];

	const app = [
		'The whole desktop app on Windows, macOS and Linux',
		'Claude Code, Codex and Antigravity on the plans you already have',
		'API keys for Anthropic, OpenAI, Gemini, OpenRouter and any OpenAI-compatible service',
		'Ollama and other models on your own computer',
		'Huddles, crews, profiles, the Brain, notes, skills, reminders and tool servers',
		'Access from your phone over a home network or Tailscale with a compatible companion app',
		'No limits on chats'
	];
	const yours = [
		'A Claude, ChatGPT or Google AI plan, if you use one, at the price you pay now',
		'Or API use on your own keys, billed to you by each provider',
		'Nothing at all for models that run on your own computer'
	];
</script>

<svelte:head>
	<title>Pricing: Nightport</title>
	<meta
		name="description"
		content="Nightport is free and open source, all of it. There is no paid plan. You pay your AI providers directly, as you do now."
	/>
	<link rel="canonical" href={`${SITE_URL}/pricing`} />
</svelte:head>

{#snippet check()}
	<svg class="ck" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"
		><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg
	>
{/snippet}

<div class="container">
	<header class="page-head center">
		<p class="eyebrow">Pricing</p>
		<h1>Nightport is free.</h1>
		<p class="lead">
			Bring your existing AI plans or API keys. You pay providers directly for what you use.
		</p>
		<ul class="highlights">
			{#each HIGHLIGHTS as h (h)}<li>{@render check()}{h}</li>{/each}
		</ul>
	</header>

	<div class="plans">
		<section class="plan" aria-labelledby="free-title">
			<h2 id="free-title">Nightport</h2>
			<p class="price"><span class="amount">$0</span></p>
			<a class="btn btn-primary btn-lg wide" href="/download">Download Nightport</a>
			<ul>
				{#each app as f (f)}<li>{@render check()}<span>{f}</span></li>{/each}
			</ul>
		</section>
		<section class="plan" aria-labelledby="yours-title">
			<h2 id="yours-title">Your AI providers</h2>
			<p class="sub">Choose how to connect. You can mix these options in one project.</p>
			<ul>
				{#each yours as f (f)}<li>{@render check()}<span>{f}</span></li>{/each}
			</ul>
		</section>
	</div>

	<div class="trust">
		<article class="trust-card" aria-labelledby="relay-title">
			<h2 id="relay-title">Your phone away from home</h2>
			<p>
				A relay of ours will let your phone reach your computer from anywhere, end-to-end encrypted. It isn't
				open yet. It will be free, with a free account so it knows which computer is yours and a fair limit on
				data.
			</p>
		</article>
		<article class="trust-card" aria-labelledby="open-title">
			<h2 id="open-title">Yours to keep</h2>
			<p>
				The <a href={REPO_URL}>source</a> is under the GPL-3.0. Whatever we do later, you can go on using,
				changing and sharing the version you have.
			</p>
		</article>
		<article class="trust-card" aria-labelledby="sponsor-title">
			<h2 id="sponsor-title">If you want to help</h2>
			<p>
				You can <a href={SPONSORS_URL}>sponsor the work on GitHub</a>. It unlocks nothing: everyone has the
				same app.
			</p>
		</article>
	</div>
</div>

<style>
	.highlights {
		display: flex;
		flex-wrap: wrap;
		justify-content: center;
		gap: 10px 24px;
		margin: 24px 0 0;
		padding: 0;
		list-style: none;
		color: var(--color-text-2);
		font-size: 15px;
	}
	.highlights li {
		display: inline-flex;
		align-items: center;
		gap: 8px;
	}
	.ck {
		flex: none;
		color: var(--color-ok);
	}

	.plans {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 20px;
		max-width: 1040px;
		margin: 16px auto 0;
	}
	.plan {
		display: flex;
		flex-direction: column;
		gap: 14px;
		padding: clamp(24px, 3.5vw, 40px);
		border: 1px solid var(--color-border-subtle);
		border-radius: var(--radius-xl);
		background: var(--color-chrome);
	}
	.plan h2 {
		display: flex;
		align-items: center;
		gap: 10px;
		font-size: 1.4rem;
	}
	.price {
		display: flex;
		align-items: baseline;
		gap: 10px;
	}
	.amount {
		font-size: clamp(2.75rem, 2rem + 2.6vw, 4rem);
		font-weight: 650;
		letter-spacing: -0.045em;
		line-height: 1;
		font-variant-numeric: tabular-nums;
	}
	.sub {
		color: var(--color-text-3);
	}
	.wide {
		width: 100%;
		margin: 6px 0 4px;
	}
	.plan ul {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 10px;
	}
	.plan li {
		display: flex;
		gap: 10px;
		color: var(--color-text-2);
		line-height: 1.5;
	}
	.plan li .ck {
		margin-top: 4px;
	}

	.trust {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 16px;
		margin-top: var(--section-sm);
	}
	.trust-card {
		display: grid;
		gap: 12px;
		align-content: start;
		padding: 24px;
		border: 1px solid var(--color-border-subtle);
		border-radius: var(--radius-lg);
		background: var(--color-chrome);
		scroll-margin-top: 88px;
		color: var(--color-text-2);
		font-size: 15px;
		line-height: 1.55;
	}
	.trust-card h2 {
		font-size: 1.15rem;
		color: var(--color-text);
	}


	@media (max-width: 900px) {
		.plans,
		.trust {
			grid-template-columns: 1fr;
		}
	}

	.plan:first-child { background:linear-gradient(150deg,#1f3063,#0d162c 75%); border-color:#405791 }
	.plan:first-child .amount { color:#c7d5ff }
	@media(max-width:420px) { .plan { padding:18px } .plan .wide { white-space:normal; text-align:center } }
</style>
