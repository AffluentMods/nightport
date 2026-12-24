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
	From install to your first chat in a few minutes. All you need is one of these: Claude Code, Codex
	or Antigravity installed and signed in, an API key from one provider, or Ollama on your own computer.
	A huddle on one chat needs a second model: another of those programs, or a model profile on a key
	or Ollama. Two chats in one sidebar folder can also huddle, on the same model too. Ollama chats join
	through a model profile, not the built-in Ollama choice.
</p>

<h2 id="install">Install</h2>
<p>
	Get the installer for your system from the <a href="/download">downloads page</a>: an installer on
	Windows, and an AppImage or a <code>.deb</code> package on Linux. macOS isn't out yet. Nightport
	is free and needs no account.
</p>
<p>
	On Linux, Nightport encrypts your keys with the system keyring (for example GNOME Keyring or KWallet).
	If no keyring is running, it refuses to save a key rather than store it in plain text.
</p>

<h2 id="connection">Add a connection</h2>
<p>
	A connection is a provider plus its key. Open <strong>Settings, AIs and accounts</strong> and add
	one under <strong>API keys and model servers</strong>:
</p>
<ul>
	<li><strong>Anthropic</strong>, <strong>OpenAI</strong> or <strong>Gemini</strong>: paste the API key from that provider's console.</li>
	<li><strong>OpenRouter or another OpenAI-compatible service</strong>: enter its address and your key.</li>
	<li><strong>Ollama</strong>: no key needed. The address defaults to <code>http://127.0.0.1:11434</code>, Ollama on this computer.</li>
</ul>
<p>
	Give it a name you'll recognize, like "Work key" or "Home Ollama", and test it: Nightport makes one
	tiny request to check the key works. The key is encrypted with your operating system's own protection
	before it is saved, and is never shown again. A key is only ever sent to the address it was entered
	for, so changing a connection's address asks for the key again.
</p>
<div class="note">
	<strong>Plain http is only for your own network.</strong> An address that starts with
	<code>http://</code> must point at this computer or your local network (or your Tailscale). Anything
	on the internet has to use https.
</div>

<h2 id="profile">Make a profile</h2>
<p>
	A profile is a model the way you use it. In <strong>Settings, Model profiles</strong>, pick a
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
	Your messages in a chat go straight from your computer to the provider behind its profile. See
	<a href="/docs/security#providers">what else goes to a provider</a>.
</p>

<h2 id="project-access">Turn on project access</h2>
<p>
	A chat on a model profile (an API key, or Ollama added under API keys and model servers) can't see
	your files until you say so. To let it read a project, press <strong>Project: off</strong> next to the
	profile picker and confirm. The dialog says what this means: files the model reads are sent to that
	profile's provider. The built-in Ollama choice has no such button: it can look up your notes, past
	chats and a project's docs, and can't change files.
</p>
<ul>
	<li><strong>Read-only.</strong> The model can list, read and search files. It can't change, create or delete anything.</li>
	<li><strong>One folder.</strong> Only the chat's own project folder. Links that lead outside it are refused.</li>
	<li><strong>Secrets stay out.</strong> Files that usually hold secrets, like <code>.env</code> files and keys, can't be read.</li>
	<li><strong>Per chat.</strong> Access belongs to that chat, its folder and its connection. If any of them changes, access turns off again.</li>
	<li><strong>Limited.</strong> Each reply has a cap on tool calls and on how much it can read.</li>
</ul>
<p>
	Claude Code, Codex and Antigravity chats don't use this button. They work with their own tools: they
	can change files and run commands. New ones start on Auto, which doesn't ask before that and doesn't
	hold them to the project folder. Pick <strong>Ask first</strong> under the message box for tighter
	limits: <a href="/faq#privacy">what it does for each of them</a>.
</p>

<h2 id="huddles">Huddles and crews</h2>
<p>
	A huddle is several profiles talking a question through. In a chat, start a huddle, write the
	topic, and pick up to seven other profiles to join. They answer in rounds and see each other's
	replies, marked as input to weigh, not as instructions.
</p>
<ul>
	<li>Write into a running huddle at any time. Your words reach every member with the next round.</li>
	<li>The rounds stop when everyone agrees, after 30 minutes or 8 rounds, or when you press <strong>Stop all</strong>. In the last 5 minutes you can give it 30 more.</li>
	<li>Then the huddle waits for you. Press <strong>End huddle and create final handoff</strong> above the message box to have the result written up, or keep writing and they go on. In a huddle for a plan the button is <strong>End huddle and start the plan</strong> when they all agreed, and <strong>End huddle and create final plan</strong> when they didn't, which starts nobody.</li>
	<li>You start a huddle, or a chat asks you for one on a card. Only you can give it more time.</li>
</ul>
<p>
	A <strong>crew</strong> is a saved, ordered group of one to eight profiles. Make one in
	<strong>Settings, Model profiles</strong>, under the profiles, then pick it when you start a huddle
	instead of choosing the profiles one by one.
</p>

<h2 id="teams">Teams</h2>
<p>
	A team is for building something big together, a game for example. One chat leads and up to eight
	others build, all in one project folder. On the Crew page choose <strong>New team</strong>, or
	right-click a folder in the sidebar and choose <strong>Set up a team</strong>. The chats on it have
	to be Claude Code, Codex or Antigravity: a chat on an API key or Ollama can't change files, so it
	can't join.
</p>
<ul>
	<li>Tell the lead what to make. It splits the work into tasks, and Nightport gives each one to a builder that is free, never two at once in the same files.</li>
	<li>The lead checks every result, then accepts it or sends it back.</li>
	<li>The lead can open a short huddle with other models for ideas, up to five a day. A switch on the team turns that off.</li>
	<li><strong>Pause</strong> holds what hasn't gone out. After a restart the team waits until you say go on.</li>
	<li>Being on a team allows nothing new: every chat still asks you for what it had to ask before.</li>
</ul>

<h2 id="desktop-link">Pair a phone with Desktop link</h2>
<p>
	The free Android and iOS apps are coming soon. With Desktop link, a phone can follow and drive your
	desktop's chats and huddles, send files and images into a chat, and copy your profiles and crews.
</p>
<ol>
	<li>On the computer, open <strong>Settings, Devices and phone</strong> and turn on <strong>Let the Nightport phone app connect</strong>. It is off until you do.</li>
	<li>Pick the network it listens on: your home network, or your own Tailscale. "All networks" is there too, and says what it means.</li>
	<li>Press <strong>Show pairing code</strong> and scan the QR code in the phone app. A phone that can't scan can type the same details, shown as text.</li>
	<li>The computer shows the phone as paired, under Settings, Devices and phone.</li>
</ol>
<p>
	The QR code holds a one-time pairing code, good for 10 minutes and spent on the first try, and the
	fingerprint of your computer's own certificate. The phone only accepts that certificate, so the
	connection is encrypted end to end and nothing can stand in for your computer. Each phone gets its
	own key, and you can remove a phone in Settings, Devices and phone at any time. Do that at once if a
	phone is lost.
</p>
<div class="note">
	<strong>Keys never cross.</strong> Profiles copied to the phone ask for each connection's key on the
	phone itself. A paired phone can't see keys, change connections or change the computer's settings. It can open the
	files of a chat's project and start new chats, so pair only phones you trust.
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
