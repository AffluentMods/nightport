<script>
	import { SITE_URL } from '$lib/site.js';
</script>

<svelte:head>
	<title>Getting started with Nightport</title>
	<meta name="description" content="Install Nightport, add a connection with your API key, make a model profile, start a chat, turn on project access, run huddles and crews, and pair a phone with Desktop link." />
	<link rel="canonical" href={`${SITE_URL}/docs`} />
</svelte:head>

<h1 class="title">Getting started</h1>
<p class="lead">
	From install to your first huddle in a few minutes. All you need is an API key from one provider,
	or Ollama running on your own computer.
</p>

<h2 id="install">Install</h2>
<p>
	Get the installer for your system from the <a href="/download">downloads page</a>: an installer on
	Windows, a disk image on macOS, and an AppImage or a <code>.deb</code> package on Linux. Nightport
	is free and needs no account.
</p>
<p>
	On Linux, Nightport keeps your keys in the system keyring (for example GNOME Keyring or KWallet).
	If no keyring is running, it refuses to save a key rather than store it in plain text.
</p>

<h2 id="connection">Add a connection</h2>
<p>
	A connection is a provider plus its key. Open <strong>Settings, Connections</strong> and add one:
</p>
<ul>
	<li><strong>Anthropic</strong>, <strong>OpenAI</strong> or <strong>Gemini</strong>: paste the API key from that provider's console.</li>
	<li><strong>OpenRouter or another OpenAI-compatible service</strong>: enter its address and your key.</li>
	<li><strong>Ollama</strong>: no key needed. The address defaults to <code>http://127.0.0.1:11434</code>, Ollama on this computer.</li>
</ul>
<p>
	Give it a name you'll recognize, like "Work key" or "Home Ollama", and test it: Nightport makes one
	tiny request to check the key works. The key goes into your operating system's encrypted storage and
	is never shown again. A key is only ever sent to the address it was entered for, so changing a
	connection's address asks for the key again.
</p>
<div class="note">
	<strong>Plain http is only for your own network.</strong> An address that starts with
	<code>http://</code> must point at this computer or your local network (or your Tailscale). Anything
	on the internet has to use https.
</div>

<h2 id="profile">Make a profile</h2>
<p>
	A profile is a model the way you use it. In <strong>Settings, Model Profiles</strong>, pick a
	connection and one of its models, then give it:
</p>
<ul>
	<li>a <strong>name</strong>, like "Planner" or "Quick answers",</li>
	<li>an <strong>icon</strong>, a plain shape,</li>
	<li>a <strong>color</strong>,</li>
	<li>and, for models that have one, an <strong>effort</strong> level.</li>
</ul>
<p>
	The name and color are what tell profiles apart, so make them distinct. You can have as many as you
	like, several on the same connection too. Removing a profile keeps the chats that used it; they ask
	for a new profile next time.
</p>

<h2 id="chat">Start a chat</h2>
<p>
	Start a new chat and pick the profile that answers in the picker next to the message box. If the
	chat is about a project, choose its folder before your first message: it is fixed once the chat
	has started.
</p>
<p>
	Your messages in a chat go to the provider behind its profile, and nowhere else.
</p>

<h2 id="project-access">Turn on project access</h2>
<p>
	A chat can't see your files until you say so. To let it read a project, use the
	<strong>Project</strong> button next to the profile picker and confirm. The dialog says what this
	means: files the model reads are sent to that profile's provider.
</p>
<ul>
	<li><strong>Read-only.</strong> The model can list, read and search files. It can't change, create or delete anything.</li>
	<li><strong>One folder.</strong> Only the chat's own project folder. Links that lead outside it are refused.</li>
	<li><strong>Secrets stay out.</strong> Files that usually hold secrets, like <code>.env</code> files and keys, can't be read.</li>
	<li><strong>Per chat.</strong> Access belongs to that chat, its folder and its connection. If any of them changes, access turns off again.</li>
	<li><strong>Limited.</strong> Each reply has a cap on tool calls and on how much it can read.</li>
</ul>

<h2 id="huddles">Huddles and crews</h2>
<p>
	A huddle is several profiles talking a question through. In a chat, start a huddle, write the
	topic, and pick up to seven other profiles to join. They answer in rounds and see each other's
	replies, marked as input to weigh, not as instructions.
</p>
<ul>
	<li>Write into a running huddle at any time. Your words reach every member with the next round.</li>
	<li>A huddle stops after 30 minutes or 8 rounds, whichever comes first, or when you press <strong>Stop</strong>. In its last 5 minutes you can give it 30 more.</li>
	<li>Only you start or extend a huddle. A model can't.</li>
</ul>
<p>
	A <strong>crew</strong> is a saved, ordered group of one to eight profiles. Make one in
	<strong>Settings, Crews</strong>, then pick it when you start a huddle instead of choosing the
	profiles one by one.
</p>

<h2 id="desktop-link">Pair a phone with Desktop link</h2>
<p>
	The free Android and iOS apps are coming soon. With Desktop link, a phone can follow and drive your
	desktop's chats and huddles, send files and images into a chat, and copy your profiles and crews.
</p>
<ol>
	<li>On the computer, open <strong>Settings, Phone</strong> and turn on <strong>Desktop link</strong>. It is off until you do.</li>
	<li>Pick the network it listens on: your home network, or your own Tailscale. "All networks" is there too, and says what it means.</li>
	<li>In the phone app, scan the QR code. A phone that can't scan can type the same details, shown as text.</li>
	<li>The computer shows the phone as paired, under Settings, Phone.</li>
</ol>
<p>
	The QR code holds a one-time pairing code, good for 10 minutes and spent on the first try, and the
	fingerprint of your computer's own certificate. The phone only accepts that certificate, so the
	connection is encrypted end to end and nothing can stand in for your computer. Each phone gets its
	own key, and you can remove a phone in Settings, Phone at any time. Do that at once if a phone is
	lost.
</p>
<div class="note">
	<strong>Keys never cross.</strong> Profiles copied to the phone ask for each connection's key on the
	phone itself. A paired phone can't see keys, change connections or change the computer's settings.
	There is no server of ours in between: the phone talks straight to your computer.
</div>

<p class="next">
	Next: <a href="/docs/security">privacy and security in the app</a>.
</p>

<style>
	.title {
		font-size: clamp(2rem, 1.6rem + 1.5vw, 2.6rem);
		margin-bottom: 14px;
	}
	.lead {
		margin-bottom: 8px;
	}
	.next {
		margin-top: 48px;
	}
</style>
