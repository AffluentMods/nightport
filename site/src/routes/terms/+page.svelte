<script>
	import ContactEmail from '$lib/components/ContactEmail.svelte';
	import { COMPANY, LEGAL_UPDATED, SITE_URL } from '$lib/site.js';
</script>

<svelte:head>
	<title>Terms: Nightport</title>
	<meta name="description" content="The terms for Nightport, its account and its relay." />
	<link rel="canonical" href={`${SITE_URL}/terms`} />
</svelte:head>

<div class="container doc">
	<article class="prose">
		<h1>Terms</h1>
		<p class="lead">
			Nightport is free and open source. These terms cover the parts that run on our server: the
			Nightport account and the relay. Neither is open yet.
		</p>

		<h2>Price</h2>
		<p>
			Nightport costs nothing: the app, the account and the relay. The AI providers you connect charge
			you themselves, under their own terms.
		</p>

		<h2>The relay</h2>
		<p>
			The relay lets your phone reach your computer away from home. It has limits on how many computers and how
			much data one account may use, so it works for everyone, and those limits may change.
		</p>

		<h2>If our service is down</h2>
		<p>
			Nightport, its chats and the phone on your home network keep working without our servers. Only
			the relay waits for them.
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
