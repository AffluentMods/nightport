<script>
	import { SITE_URL } from '$lib/site.js';
</script>

<svelte:head>
	<title>Privacy and security in Nightport</title>
	<meta name="description" content="How Nightport keeps your API keys, what it sends to providers, how read-only project access is limited, and how Desktop link pairs a phone." />
	<link rel="canonical" href={`${SITE_URL}/docs/security`} />
</svelte:head>

<h1 class="title">Privacy and security</h1>
<p class="lead">
	What Nightport keeps, what it sends and to whom, in plain words. Nightport runs on your computer and
	talks to the providers you add. We run no servers for it, and it has no analytics, telemetry or
	crash reporting.
</p>

<h2>Your API keys</h2>
<ul>
	<li>Each key is kept in your operating system's encrypted storage: the Windows account's protected storage, the macOS Keychain, or the Linux keyring. On Linux, if no real keyring is available, Nightport won't save the key at all rather than fall back to plain text.</li>
	<li>A key is never shown again after you save it, never written to logs or the database, and never synced to another device.</li>
	<li>A key is only sent to the address it was entered for, in that provider's request. Changing a connection's address asks for the key again.</li>
	<li>Nightport doesn't follow redirects to other addresses, and plain <code>http://</code> only goes to addresses that really are local.</li>
</ul>

<h2>What goes to a provider</h2>
<ul>
	<li>The messages in a chat or huddle go to the provider behind each profile taking part.</li>
	<li>Files go only when you turned on project access for that chat, and only the ones its model reads.</li>
	<li>That provider's own privacy terms apply to what you send it. Ollama on your own computer keeps everything local.</li>
</ul>

<h2>Errors you see</h2>
<p>
	When a provider returns an error, Nightport shows its own plain sentence instead of the provider's
	text, which can sometimes contain details like a key from a misconfigured proxy. That text is never
	shown, stored, logged or sent to a phone.
</p>

<h2>Project access</h2>
<ul>
	<li>Off for every chat until you turn it on, in a dialog that says what is read goes to the provider.</li>
	<li>Read-only: list, read and search. Nothing can be changed.</li>
	<li>Only inside the chat's own folder. Every path is resolved to the real file first, links that lead outside are refused, and odd paths (other drives, network or device paths) are refused outright.</li>
	<li>Files that usually hold secrets can't be read.</li>
	<li>Tied to the chat, its folder and its connection. A change to any of them turns it off.</li>
	<li>Each reply has limits: how many tool steps and calls it makes, and how much it reads.</li>
</ul>

<h2>Huddles</h2>
<p>
	Only you start a huddle, pick who joins, and give it more time. What one model says reaches the
	others marked as input to weigh, never as instructions, and a huddle always stops on its own after
	30 minutes or 8 rounds.
</p>

<h2>Desktop link</h2>
<ul>
	<li>Off until you turn it on, and it listens only on the network you pick.</li>
	<li>Always encrypted, with your computer's own certificate. The phone learns that certificate's fingerprint from the QR code and accepts nothing else.</li>
	<li>The pairing code is good for 10 minutes and one try. Repeated wrong tries from one address are locked out for a minute.</li>
	<li>Each phone has its own key. Your computer keeps only a fingerprint of it, and you can remove a phone at any time, which cuts it off at once.</li>
	<li>A phone can read and drive chats and huddles and send files into a chat. It can't see keys, change connections or change settings.</li>
	<li>Uploads from a phone are checked: the content must match the file type it claims. Calls, uploads and connections are rate limited.</li>
</ul>

<h2>Updates</h2>
<p>
	Nightport checks for updates by downloading a public, signed file from this website. The request
	carries nothing about you or your chats; like any request, it reaches our host, Cloudflare, with your
	IP address. See the <a href="/privacy">website privacy page</a>.
</p>

<h2>Found a problem?</h2>
<p>
	Nightport is open source under the GPL-3.0, so anyone can read how it works.
	<!-- PLACEHOLDER: add the security contact and the public repository link before release. -->
	<span class="placeholder inline"><strong>Placeholder</strong> security contact and repository link</span>
</p>

<style>
	.title {
		font-size: clamp(2rem, 1.6rem + 1.5vw, 2.6rem);
		margin-bottom: 14px;
	}
	.placeholder.inline {
		display: inline-flex;
		gap: 8px;
		padding: 2px 10px;
		margin-top: 8px;
		border-radius: var(--radius-sm);
	}
</style>
