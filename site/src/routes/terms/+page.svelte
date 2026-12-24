<script>
	import ContactEmail from '$lib/components/ContactEmail.svelte';
	import { COMPANY, LEGAL_UPDATED, PRO_PRICE, SITE_URL } from '$lib/site.js';
</script>

<svelte:head>
	<title>Terms: Nightport</title>
	<meta name="description" content="The terms for Nightport Pro: what it includes, what it costs, and refunds." />
	<link rel="canonical" href={`${SITE_URL}/terms`} />
</svelte:head>

<div class="container doc">
	<article class="prose">
		<h1>Terms</h1>
		<p class="lead">
			Nightport is free and open source. These terms cover Nightport Pro, the optional one-time
			purchase, and the Nightport account it needs.
		</p>

		<h2>What Pro includes</h2>
		<ul>
			<li>Reaching your PC from your phone away from home, through our encrypted relay.</li>
			<li>Your phone being woken when a chat on your PC needs you.</li>
			<li>Pro in Nightport and in WeldBox, on every device you sign in on. One purchase covers both apps.</li>
		</ul>
		<p>
			Everything else in Nightport stays free and works without an account, including the phone on
			your home network.
		</p>

		<h2>Price</h2>
		<p>
			Pro isn't on sale yet. It costs {PRO_PRICE}, paid once. It is not a subscription: it never renews and you are never
			charged again. The store or checkout shows the exact price in your currency, with any tax,
			before you buy, and that is the price you pay. Pro is kept for good: once bought, it stays on
			your account. See <a href="/pricing">pricing</a>.
		</p>

		<h2>Refunds</h2>
		<p>
			Nothing is refunded automatically. Purchases
			in the App Store and Google Play are refunded under Apple's and Google's own policies. For
			purchases made on the desktop, write to us at <ContactEmail subject="Nightport Pro refund" /> and
			we'll look at each request.
		</p>

		<h2>If our service is down</h2>
		<p>
			Nightport, its chats and the phone on your home network keep working without our servers. Only
			the relay waits for them, and Pro stays as it was last confirmed.
		</p>

		<h2>Your account</h2>
		<p>
			You sign in with Google or Apple. Keep that sign-in secure; you're responsible for what's done
			with your account. We may end an account that abuses the relay. You can have your account
			deleted at any time: see <a href="/delete-account">delete your account</a>.
		</p>

		<h2>The software</h2>
		<p>
			Nightport is licensed under the GPL-3.0 and provided as is, without warranty, as that licence
			says. The AI providers you connect are bound by their own terms.
		</p>

		<h2>Changes and contact</h2>
		<p>
			If these terms change, the new version goes on this page with a new date. Nightport is made by
			{COMPANY}. Questions about these terms: <ContactEmail subject="Nightport terms" />.
		</p>
		<p class="muted small updated">Last updated {LEGAL_UPDATED}.</p>
	</article>
</div>
