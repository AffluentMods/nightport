<script>
	// /delete-account: how to delete a Nightport account and what that removes. Store listings
	// (Google Play's account deletion URL) point here: keep it current.
	//
	// Two ways: Delete account in the phone app, or by email. Keep the list of what is removed in step
	// with what the account server stores.
	import ContactEmail from '$lib/components/ContactEmail.svelte';
	import { LEGAL_UPDATED, SITE_URL } from '$lib/site.js';
</script>

<svelte:head>
	<title>Delete your Nightport account</title>
	<meta
		name="description"
		content="How to delete your Nightport account and the data our server holds for it, what is deleted, what is kept, and what stays on your own devices."
	/>
	<link rel="canonical" href={`${SITE_URL}/delete-account`} />
</svelte:head>

<div class="container doc">
	<article class="prose">
		<h1>Delete your account</h1>
		<p class="lead">
			You can have your Nightport account and everything our server holds for it deleted at any time.
			This page says how, what goes, and what stays. It covers the same account in Nightport and
			WeldBox, on every platform.
		</p>

		<h2 id="pro-first">If you bought Pro</h2>
		<p>
			Pro is a one-time purchase, so there's nothing to cancel and nothing is charged again. It belongs
			to the account: deleting the account removes it, and nothing is refunded. See
			<a href="/account#pro">your account</a>.
		</p>

		<h2 id="in-app">In the phone app</h2>
		<p>
			Once the phone apps are out, open Settings, then Nightport account, then
			<strong>Delete account</strong>, and confirm. The account and everything below are deleted right
			away, and the phone is signed out.
		</p>
		<p>
			The app also removes your sign-in record at Firebase Authentication. Firebase sometimes refuses
			that when you last signed in long ago; if you want to be sure it is gone too, write to us as
			below and we remove it.
		</p>

		<h2 id="how">Or ask by email</h2>
		<ol>
			<li>Write to <ContactEmail subject="Delete my Nightport account" /> from the email address of the Google or Apple account you sign in with.</li>
			<li>Say that you want your Nightport account deleted. Nothing else is needed.</li>
			<li>We confirm the request comes from you, delete the account as below, and write back when it is done.</li>
		</ol>
		<p>
			We delete it within 30 days of confirming the request.
		</p>
		<div class="note">
			<strong>Signed in with Apple's hidden email?</strong> Write from any address and tell us which
			Apple ID you used. We may ask you to sign in once more so we can be sure it is you.
		</div>

		<h2 id="deleted">What is deleted</h2>
		<p>From our server, in one step:</p>
		<ul>
			<li>your account: its ID, the sign-in ID it is tied to, the day it was made, and your Pro status;</li>
			<li>every sign-in session, on every device;</li>
			<li>the computers registered for the relay;</li>
			<li>the phone wake-up tokens;</li>
			<li>the relay's counters of how many bytes your account carried each day and month.</li>
		</ul>
		<p>
			And your sign-in record at Firebase Authentication (Google's sign-in service), which holds your
			email address, name and the Google or Apple ID you signed in with.
		</p>

		<h2 id="kept">What is kept, and why</h2>
		<ul>
			<li>
				<strong>Purchase records.</strong> RevenueCat, Stripe, Google Play and the App Store keep their
				own records of what was bought, when and for how much, as tax and accounting rules require and
				under their own policies.
			</li>
			<li>
				<strong>A list of payment events we already handled.</strong> It holds each event's ID, its
				type and its time, so the same event is never applied twice. It names no account and no person.
			</li>
		</ul>
		<p>A deleted account can't be brought back, and Pro bought with it doesn't move to a new account.</p>

		<h2 id="devices">Your devices</h2>
		<ul>
			<li><strong>Your computer:</strong> chats, keys, profiles, notes and settings were never on our server, so deleting the account doesn't touch them. Nightport goes on working without an account.</li>
			<li><strong>To remove them too,</strong> uninstall Nightport and delete its data folder (the Nightport folder in your user's app data) and the Nightport folder in your home folder, which holds your notes.</li>
			<li><strong>Your phone:</strong> deleting the account in the app signs it out; your chats and keys on the phone stay until you uninstall it.</li>
		</ul>
		<p>
			There is nothing else to delete: Nightport has no analytics, telemetry or crash reports. Your other
			rights are on the <a href="/privacy">privacy page</a>.
		</p>

		<p class="muted small updated">Last updated {LEGAL_UPDATED}.</p>
	</article>
</div>
