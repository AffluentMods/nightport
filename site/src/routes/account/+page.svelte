<script>
	// /account: what the Nightport account is, and how to sign in from the app.
	// Follows electron/account (sign-in through /signin with PKCE and a one-time loopback, tokens in
	// the OS's encrypted storage) and src/components/AccountSettings.tsx.
	import { SITE_URL } from '$lib/site.js';
</script>

<svelte:head>
	<title>Your Nightport account</title>
	<meta
		name="description"
		content="What the Nightport account is for, how to sign in from the desktop app, and how to sign out. It is free. Sign-in isn't open yet."
	/>
	<link rel="canonical" href={`${SITE_URL}/account`} />
</svelte:head>

<div class="container doc">
	<article class="prose">
		<h1>Your Nightport account</h1>
		<p class="lead">
			You don't need an account to use Nightport. It exists for one thing: the relay that
			lets your phone reach your computer away from home. It is free, and everything else works without signing in.
		</p>
		<div class="note">
			<strong>Not open yet.</strong> In today's version, Settings, Devices and phone shows
			<strong>Sign in (coming soon)</strong>. The steps on this page are for when it opens.
		</div>

		<h2 id="what">What the account is</h2>
		<ul>
			<li>You sign in with <strong>Google</strong> or <strong>Apple</strong>. There is no password of ours to make or remember.</li>
			<li>Our server knows your account by the sign-in's own ID, not by your email address.</li>
			<li>Your chats, keys, profiles, notes and settings are never part of the account. They stay on your computer.</li>
			<li>One account works on every device you sign in on.</li>
		</ul>
		<p>What is stored, and where, is on the <a href="/privacy#account">privacy page</a>.</p>

		<h2 id="sign-in">Sign in from the desktop app</h2>
		<ol>
			<li>In Nightport, open <strong>Settings, Devices and phone</strong>. Under <strong>Nightport account</strong>, choose <strong>Sign in</strong>.</li>
			<li>Your browser opens this site's sign-in page. Continue with Google or Apple.</li>
			<li>The browser hands the sign-in back to Nightport on your own computer and says you can close the tab.</li>
		</ol>
		<p>
			The handover is one-time and only works on the computer that asked for it, and only for 5
			minutes. The sign-in page stores nothing in your browser. Nightport encrypts its sign-in with your
			operating system's own protection before saving it.
		</p>
		<div class="note">
			<strong>Only sign in from Nightport.</strong> The sign-in page only works when the app opens it.
			If you reach it any other way, it tells you to open it from Nightport. We never ask you to sign in
			from a link in an email.
		</div>

		<h2 id="phone">Sign in on your phone</h2>
		<p>
			The phone apps sign in with the same Google or Apple account, in the app itself. The phone apps are not out yet.
		</p>

		<h2 id="sign-out">Sign out</h2>
		<p>
			In <strong>Settings, Devices and phone</strong>, choose <strong>Sign out</strong>. The relay stops
			on that computer at once, and its sign-in is removed from it. Signing out doesn't
			delete the account.
		</p>

		<h2 id="delete">Delete the account</h2>
		<p>
			To remove the account and what our server holds for it, see
			<a href="/delete-account">delete your account</a>.
		</p>

		<h2 id="help">Problems signing in</h2>
		<ul>
			<li><strong>The browser didn't come back to Nightport:</strong> choose Cancel sign-in in Nightport and start again. A sign-in waits 5 minutes.</li>
			<li><strong>A pop-up was blocked:</strong> allow pop-ups for this site, or try another browser.</li>
		</ul>
		<p>Still stuck? See <a href="/support">support</a>.</p>
	</article>
</div>
