<script>
	// /privacy: this website, the sign-in page, the optional Nightport account, the relay and
	// purchases. Keep it in step with what the account server stores (no activity logs, no IP addresses).
	// The app itself is /docs/security.
	import ContactEmail from '$lib/components/ContactEmail.svelte';
	import { COMPANY, LEGAL_UPDATED, SITE_URL } from '$lib/site.js';
</script>

<svelte:head>
	<title>Privacy: Nightport</title>
	<meta
		name="description"
		content="What this website, the optional Nightport account and the relay keep and see. No analytics, no tracking, no cookies."
	/>
	<link rel="canonical" href={`${SITE_URL}/privacy`} />
</svelte:head>

<div class="container doc">
	<article class="prose">
		<h1>Privacy</h1>
		<p class="lead">
			Nightport runs on your computer, and what you do in it never reaches us. You only share anything
			with us if you make a Nightport account for Pro, and then as little as it needs. No analytics, no
			tracking, no advertising, anywhere.
		</p>

		<h2 id="short">In short</h2>
		<ul>
			<li><strong>No account needed.</strong> Nightport works fully without one.</li>
			<li><strong>Your chats, keys, files and notes never reach us,</strong> with or without an account. Chats go from your computer to the providers you pick.</li>
			<li><strong>The account</strong> is for Pro and the relay. Our server knows it by a sign-in ID, not by your email address.</li>
			<li><strong>The relay can't read</strong> what passes between your phone and your computer: it is end-to-end encrypted.</li>
			<li><strong>No analytics, telemetry, crash reports or tracking,</strong> in the app or on this site.</li>
		</ul>

		<h2 id="website">This website</h2>
		<ul>
			<li><strong>No cookies</strong> and no other storage in your browser.</li>
			<li><strong>No analytics, trackers or advertising.</strong> No counting of visits, no pixels, no fingerprinting.</li>
			<li><strong>Nothing from other sites.</strong> Fonts, images and styles all come from this site. The pages run no scripts, except the sign-in page below and a small one of ours on the download page that copies a checksum.</li>
		</ul>
		<p>
			The site runs on Cloudflare. Like any web host, Cloudflare handles each request, including your
			IP address and browser details, to deliver the page and protect the site from abuse, and keeps
			its own standard logs under its own privacy policy. The site itself logs nothing beyond those
			defaults: it doesn't record which pages you visit, what you download or where you came from.
		</p>
		<p>
			To put the right download button first, the home and download pages read your browser's report
			of your operating system from the request. It's used for that page and then dropped, never stored.
		</p>

		<h2 id="signin">The sign-in page</h2>
		<p>
			Nightport opens <code>/signin</code> when you sign in from the desktop app. It is the one page
			that loads a script from someone else: Google's Firebase sign-in code, from Google's servers. It
			opens Google's or Apple's own sign-in window, whichever you choose. It keeps nothing in your browser: the
			sign-in is held in memory, signed out again as soon as Nightport has it, and the details in the
			address are removed from the address bar and your history as the page opens.
		</p>

		<h2 id="account">The Nightport account</h2>
		<p>
			The account is optional, only for Pro and the relay, and not open yet. You sign in with Google or Apple through
			Firebase Authentication, Google's sign-in service, which keeps your email address, name, the ID
			of the Google or Apple account you used, and when you signed in.
		</p>
		<p>Our own server keeps only:</p>
		<ul>
			<li>your account: a random ID, the Firebase sign-in ID it belongs to, the day it was made, and whether you have Pro;</li>
			<li>each signed-in device: whether it is a computer or a phone, a scrambled (hashed) copy of its sign-in token, the day it signed in, and when that sign-in ends;</li>
			<li>the computers you use the relay with, up to three, each by a random ID and the day it was added;</li>
			<li>with Pro, if you turn wake-ups on in the phone app: each phone's message token, whether it is Android or iOS, and when it was added or last refreshed;</li>
			<li>how many bytes the relay carried for your account each day and each month, to keep it within its limits;</li>
			<li>a list of payment events already handled (each one's ID, type and time), which names no account.</li>
		</ul>
		<p>
			It keeps no email address, no IP addresses, no record of when you were online, and no log of
			what you did. Sign-in codes used to hand a sign-in to the desktop app last a few minutes and are
			then deleted.
		</p>
		<p>
			On your computer, Nightport saves its sign-in encrypted with your operating system's own protection.
			Signing out removes it there and ends that sign-in on our server.
		</p>

		<h2 id="relay">The relay</h2>
		<p>
			With Pro, your phone reaches your computer through our relay when it isn't on your network.
			Everything between them is end-to-end encrypted with keys that only your phone and your computer
			hold, so the relay passes along data it can't read: your chats, files and approvals stay
			between your own devices. The relay sees which account and which computer a connection belongs
			to, and how many bytes pass, and keeps only the byte counts above.
		</p>
		<p>
			When a chat on your computer needs you and your phone isn't connected, your computer can ask
			our server to wake the phone. The wake-up goes through Firebase Cloud Messaging and says only
			"wake", never what the chat is about.
		</p>

		<h2 id="purchases">Purchases</h2>
		<p>
			Pro bought on the desktop goes through RevenueCat's checkout, with Stripe taking the payment. On
			a phone, Google Play or the App Store takes it. They see what is needed to bill you; we never see
			your card. RevenueCat tells our server whether your account has Pro, and that is what we keep.
		</p>

		<h2 id="app">The app</h2>
		<p>
			What Nightport keeps and sends on your computer is on
			<a href="/docs/security">privacy and security in the app</a>. In short: your keys stay on your
			computer, encrypted, your chats go only to the providers you choose, and its logs stay on your
			computer. Checking for updates downloads public files from this site and sends nothing about you.
		</p>

		<h2 id="services">Outside services</h2>
		<p>
			Every company involved, what it does and what it sees, is on
			<a href="/subprocessors">outside services</a>. The <a href="/support#sponsor">sponsor</a> link
			goes to GitHub Sponsors, which is run by GitHub under its own privacy terms.
		</p>

		<h2 id="keep">How long we keep it</h2>
		<p>
			We keep the account until you ask us to delete it. A device's sign-in ends when you sign out or
			when it expires. Byte counts are used only to check the day's and the month's limits. See
			<a href="/delete-account">delete your account</a> for what deletion removes.
		</p>

		<h2 id="rights">Your choices</h2>
		<p>
			You can ask us what we keep about you, ask us to correct it, or ask us to delete it, by writing
			to <ContactEmail subject="Nightport privacy" />. We never sell your information, and we don't
			share it with anyone except the services listed above, as needed to run Nightport.
		</p>

		<h2 id="who">Who runs this</h2>
		<p>
			Nightport, this website, the account service and the relay are made and run by {COMPANY}. If
			this page changes, the new version goes here with a new date.
		</p>
		<p class="muted small updated">Last updated {LEGAL_UPDATED}.</p>
	</article>
</div>
