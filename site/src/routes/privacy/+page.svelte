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
			with us if you make a Nightport account for the relay, and then as little as it needs. No analytics, no
			tracking, no advertising, anywhere.
		</p>

		<h2 id="short">In short</h2>
		<ul>
			<li><strong>No account needed.</strong> Nightport works fully without one.</li>
			<li><strong>Your chats, keys, files and notes never reach us,</strong> with or without an account. Chats go from your computer or phone to the providers you pick. The one exception is yours to make: an AI answer you choose to report from the phone app.</li>
			<li><strong>The account</strong> is for the relay. Our server knows it by a sign-in ID, not by your email address.</li>
			<li><strong>The relay can't read</strong> what passes between your phone and your computer: it is end-to-end encrypted.</li>
			<li><strong>No analytics, telemetry, crash reports or tracking,</strong> in the app or on this site.</li>
		</ul>

		<h2 id="website">This website</h2>
		<ul>
			<li><strong>No cookies</strong> and no other storage in your browser.</li>
			<li><strong>No analytics, trackers or advertising.</strong> No counting of visits, no pixels, no fingerprinting.</li>
			<li><strong>Nothing from other sites,</strong> except on the <a href="#signin">sign-in page</a> below. Fonts, images and styles all come from this site.</li>
			<li><strong>Most pages run no script.</strong> A few have a small one of ours: it copies text for you on <a href="/download">Download</a> and <a href="/start">Get started</a>, folds the <a href="/compare">comparison</a> on a narrow screen, and opens the version you picked in the <a href="/changelog">changelog</a>. The <a href="/demo/" rel="external">live demo</a> is the app itself running on a page, so it is all script. None of these sends anything or keeps anything in your browser.</li>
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
			The account is optional, only for the relay, and not open yet. You sign in with Google or Apple through
			Firebase Authentication, Google's sign-in service, which keeps your email address, name, the ID
			of the Google or Apple account you used, and when you signed in.
		</p>
		<p>Our own server keeps only:</p>
		<ul>
			<li>your account: a random ID, the Firebase sign-in ID it belongs to, and the day it was made;</li>
			<li>each signed-in device: whether it is a computer or a phone, a scrambled (hashed) copy of its sign-in token, the day it signed in, and when that sign-in ends;</li>
			<li>the computers you use the relay with, up to three, each by a random ID and the day it was added;</li>
			<li>if you turn wake-ups on in the phone app: each phone's message token, whether it is Android or iOS, and when it was added or last refreshed;</li>
			<li>how many bytes the relay carried for your account each day and each month, to keep it within its limits.</li>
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
			The relay isn't open yet. With it, your phone reaches your computer when it isn't on your network.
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
		<p>Nightport sells nothing, so there is no payment and no payment data.</p>

		<h2 id="app">The app</h2>
		<p>
			What Nightport keeps and sends on your computer is on
			<a href="/docs/security">privacy and security in the app</a>. In short: your keys stay on your
			computer, encrypted, your chats go only to the providers you choose, and its logs stay on your
			computer. Checking for updates downloads public files from this site and sends nothing about you.
			Your voice never reaches us either: <a href="/docs/security#dictation">where it goes when you dictate</a>.
		</p>

		<h2 id="phone">The phone app</h2>
		<ul>
			<li><strong>Chats on the phone</strong> go straight from it to the AI provider or server you set up, with your own key. The app tells you where before the first message. The chats stay on the phone, and your keys in its Keychain or Keystore.</li>
			<li><strong>Paired with your computer,</strong> it talks to that computer alone, over your own network.</li>
			<li><strong>The camera</strong> is used to scan the pairing code and for a photo you add to a chat. The app only gets the photos and files you pick.</li>
			<li><strong>The microphone</strong> is optional, and on Android 12 and newer only. If your phone supports it, the app asks for permission when you first tap the microphone in a message box, unless it already has it, and never before that. It listens only until you stop talking, finish, cancel, leave the chat or leave the app. Android's own speech recognition on the phone turns your voice into text. Nightport asks for that kind alone: where a phone doesn't have it, dictation in the app isn't available, and your voice isn't sent to an online service instead. Nightport never stores or sends the sound, and ignores any of it that Android hands back with the text. You can take the permission back in Android's settings, and everything else goes on working.</li>
			<li><strong>What you dictate</strong> goes into the message box for you to read, and is never sent by itself. From there it is like text you typed. Not sent yet, it stays on the phone: in a chat on the phone it is kept with that chat, and in a chat on your computer for up to 30 days. Sent, it goes where that chat's messages go: to the AI provider you set up, or to your computer and the provider that chat uses.</li>
			<li><strong>Your keyboard's microphone</strong> is not ours. It belongs to the keyboard app, on Android and iPhone alike, and what it does with your voice is up to that app and its privacy policy. Nightport gets only the text.</li>
			<li><strong>Reporting an answer.</strong> If you report something an AI wrote, that answer, the model's and the provider's name, the app's version, the reason you pick and what you type reach us as an email. Not your question, not your key, and nothing that says who you are. We use it only to look into the report.</li>
			<li><strong>Deleting the app</strong> deletes its chats and settings. Saved keys are cleared too, on iPhone the next time the app is installed and opened.</li>
		</ul>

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
