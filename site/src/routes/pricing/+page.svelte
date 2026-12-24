<script>
	// /pricing: Free and Pro. What Pro unlocks follows electron/account: the relay and the phone being
	// woken, nothing else. The price is one payment, kept for good, for both apps; each store shows its
	// own price string.
	import { PRO_PRICE, PURCHASE_HOST, SITE_URL } from '$lib/site.js';

	const HIGHLIGHTS = ['No account needed for the desktop app', 'Your keys stay encrypted on your computer', 'Pro is paid once, never a subscription'];

	const free = [
		'The whole desktop app on Windows and Linux',
		'Claude Code, Codex and Antigravity on the plans you already have',
		'API keys for Anthropic, OpenAI, Gemini, OpenRouter and any OpenAI-compatible service',
		'Ollama and other models on your own computer',
		'Huddles, crews, profiles, the Brain, notes, skills, reminders and tool servers',
		'Your phone on your home network or your own Tailscale, once the phone apps are out',
		'No limits on chats'
	];
	const pro = [
		"Reach your computer from your phone away from home, through our relay. What passes through it is end-to-end encrypted: the relay can't read it",
		'Your phone is woken when a chat on your computer needs you',
		'A Nightport account, signed in with Google or Apple',
		'Pro on every device you sign in on with the same account'
	];

	/** @type {{ feature: string, free: string | boolean, pro: string | boolean }[]} */
	const COMPARE = [
		{ feature: 'Desktop app on Windows and Linux', free: true, pro: true },
		{ feature: 'Your plans and API keys, any number', free: true, pro: true },
		{ feature: 'Local models with Ollama', free: true, pro: true },
		{ feature: 'Huddles, crews and profiles', free: true, pro: true },
		{ feature: 'Notes, the Brain, skills, reminders and tool servers', free: true, pro: true },
		{ feature: 'Phone on your home network or Tailscale, once the apps are out', free: true, pro: true },
		{ feature: 'Phone away from home, through the relay', free: false, pro: 'End-to-end encrypted' },
		{ feature: 'Phone woken when a chat needs you', free: false, pro: true },
		{ feature: 'Account', free: 'Not needed', pro: 'Google or Apple sign-in' },
		{ feature: 'Price', free: 'US$0', pro: `${PRO_PRICE} once` }
	];
</script>

<svelte:head>
	<title>Pricing: Nightport</title>
	<meta
		name="description"
		content={`Nightport is free. Pro, ${PRO_PRICE} once with no subscription, adds the relay that lets your phone reach your computer away from home. It isn't on sale yet.`}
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
		<h1>Free on your computer. <span class="soft">Pro only for the relay.</span></h1>
		<p class="lead">
			Everything Nightport does on your computer is free and stays free. Pro is optional: it adds the one
			thing that needs a server of ours, the relay that lets your phone reach your computer away from home.
		</p>
		<ul class="highlights">
			{#each HIGHLIGHTS as h (h)}<li>{@render check()}{h}</li>{/each}
		</ul>
	</header>

	<div class="plans">
		<section class="plan" aria-labelledby="free-title">
			<h2 id="free-title">Free</h2>
			<p class="price"><span class="amount">US$0</span><span class="per">forever</span></p>
			<p class="sub">Free and open source under the GPL-3.0.</p>
			<a class="btn btn-lg wide" href="/download">Download Nightport</a>
			<p class="list-title">Includes</p>
			<ul>
				{#each free as f (f)}<li>{@render check()}<span>{f}</span></li>{/each}
			</ul>
		</section>
		<section class="plan pro" aria-labelledby="pro-title">
			<h2 id="pro-title">Pro <span class="optional">Optional</span></h2>
			<p class="price"><span class="amount">{PRO_PRICE}</span><span class="per">once</span></p>
			<p class="sub">One payment, kept for good. No subscription, nothing renews.</p>
			<a class="btn btn-primary btn-lg wide" href="#buy">How Pro will work</a>
			<p class="list-title">Everything in Free, plus</p>
			<ul>
				{#each pro as f (f)}<li>{@render check()}<span>{f}</span></li>{/each}
			</ul>
			<p class="note-small">Pro isn't on sale yet, and the phone apps it is for are not out yet.</p>
		</section>
	</div>

	<div class="trust">
		<article class="trust-card" id="buy" aria-labelledby="buy-title">
			<h2 id="buy-title">How Pro will work</h2>
			<p>
				<strong>Pro isn't on sale yet.</strong> On your computer you will sign in under Settings, Devices and
				phone, and pay once: RevenueCat's checkout (<code>{PURCHASE_HOST}</code>) opens tied to your account,
				and Stripe takes the payment. We never see your card.
			</p>
			<p>Once the phone apps are out: <strong>on Android</strong> through Google Play, and <strong>on iPhone and iPad</strong> through the App Store, in the Nightport app.</p>
			<p>
				Pro belongs to your account, so it works on every device you sign in on, and the same purchase
				unlocks Pro in WeldBox too.
			</p>
		</article>
		<article class="trust-card" id="refunds" aria-labelledby="refunds-title">
			<h2 id="refunds-title">Nothing to cancel, and refunds</h2>
			<p>
				Pro is one payment. It never renews, so you are never charged again and there is nothing to cancel.
				On a new phone or computer, sign in with the same account, or use Restore purchases in the phone app.
			</p>
			<p>
				Nothing is refunded automatically. Store purchases follow Apple's and Google's refund policies; for a
				desktop purchase, write to us. The full <a href="/terms">terms</a> and <a href="/account">your account</a>.
			</p>
		</article>
		<article class="trust-card" id="no-pro" aria-labelledby="no-pro-title">
			<h2 id="no-pro-title">Without Pro</h2>
			<p>
				Nothing on your computer changes. Your chats, keys, profiles and settings stay where they are, and the
				phone keeps working on your home network. Only the relay stops.
			</p>
		</article>
	</div>

	<section class="compare" aria-labelledby="compare-title">
		<h2 id="compare-title">Compare features</h2>
		<div class="table-wrap">
			<table>
				<thead>
					<tr>
						<th scope="col"><span class="visually-hidden">Feature</span></th>
						<th scope="col">Free</th>
						<th scope="col">Pro</th>
					</tr>
				</thead>
				<tbody>
					{#each COMPARE as row (row.feature)}
						<tr>
							<th scope="row">{row.feature}</th>
							{#each [row.free, row.pro] as v, i (i)}
								<td data-label={i === 0 ? 'Free' : 'Pro'}>
									{#if v === true}<span class="yes">{@render check()}<span class="visually-hidden">Included</span></span>
									{:else if v === false}<span class="no">Not included</span>
									{:else}{v}{/if}
								</td>
							{/each}
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
	</section>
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
	.plan.pro {
		border-color: var(--color-brand-line);
		background:
			radial-gradient(80% 60% at 100% 0%, rgb(123 131 255 / 0.12), transparent 70%),
			var(--color-chrome);
	}
	.plan h2 {
		display: flex;
		align-items: center;
		gap: 10px;
		font-size: 1.4rem;
	}
	.optional {
		padding: 2px 9px;
		border-radius: 999px;
		background: var(--color-brand-soft);
		color: var(--color-brand-text);
		font-size: 13px;
		font-weight: 600;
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
	.per,
	.sub {
		color: var(--color-text-3);
	}
	.wide {
		width: 100%;
		margin: 6px 0 4px;
	}
	.list-title {
		margin-top: 6px;
		color: var(--color-text-3);
		font-size: 13px;
		font-weight: 600;
		letter-spacing: 0.08em;
		text-transform: uppercase;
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
	.note-small {
		margin-top: auto;
		padding-top: 12px;
		color: var(--color-text-3);
		font-size: 14px;
	}

	.trust {
		display: grid;
		grid-template-columns: 1.15fr 1.15fr 0.9fr;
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
	.trust-card ul {
		margin: 0;
		padding-left: 18px;
		display: grid;
		gap: 6px;
	}
	.trust-card strong {
		color: var(--color-text);
		font-weight: 600;
	}

	.compare {
		margin-top: var(--section-sm);
	}
	.compare h2 {
		font-size: var(--fs-2xl);
		letter-spacing: -0.03em;
		margin-bottom: 18px;
	}
	.table-wrap {
		border: 1px solid var(--color-border-subtle);
		border-radius: var(--radius-lg);
		overflow: hidden;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 15px;
	}
	th,
	td {
		padding: 14px 20px;
		text-align: left;
		border-top: 1px solid var(--color-border-subtle);
		color: var(--color-text-2);
	}
	thead th {
		border-top: 0;
		background: var(--color-chrome);
		color: var(--color-text);
		font-weight: 600;
	}
	tbody th {
		font-weight: 500;
		color: var(--color-text);
		width: 46%;
	}
	tbody tr:hover {
		background: var(--color-hover);
	}
	.yes {
		display: inline-flex;
	}
	.no {
		color: var(--color-text-4);
	}

	@media (max-width: 900px) {
		.plans,
		.trust {
			grid-template-columns: 1fr;
		}
	}
	@media (max-width: 600px) {
		thead {
			display: none;
		}
		table,
		tbody,
		tr,
		th,
		td {
			display: block;
		}
		tbody tr {
			padding: 12px 16px;
			border-top: 1px solid var(--color-border-subtle);
		}
		tbody tr:first-child {
			border-top: 0;
		}
		tbody th,
		tbody td {
			width: auto;
			padding: 3px 0;
			border: 0;
		}
		tbody td::before {
			content: attr(data-label) ': ';
			color: var(--color-text-3);
		}
	}
</style>
