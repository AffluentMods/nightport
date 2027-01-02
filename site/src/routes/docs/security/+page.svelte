<script>
	import Placeholder from '$lib/components/Placeholder.svelte';
	import { REPO_URL, SITE_URL, SOURCE_VERSION } from '$lib/site.js';
	import { HAD_IT_BEFORE, NEW_CHATS, ONLY_CLAUDE_ASKS } from '$lib/newChats.js';
	import { LATEST_VERSION } from '$lib/latest.js';
</script>

<svelte:head>
	<title>Privacy and security in Nightport</title>
	<meta name="description" content="How Nightport keeps your API keys, what it sends to providers, what an AI may do, what undo and a backup keep, how a phone is paired, and what the optional account and relay see." />
	<link rel="canonical" href={`${SITE_URL}/docs/security`} />
</svelte:head>

<h1 class="title">Privacy and security</h1>
<p class="lead">
	What Nightport keeps, what it sends and to whom, in plain words. Nightport runs on your computer and
	sends your messages to the providers you add. Besides this website, our only server is the optional
	account and relay, which can't read your chats. Nightport has no analytics, telemetry or
	crash reporting.
</p>

<h2 id="keys">Your API keys</h2>
<ul>
	<li>Each key is encrypted before it is saved in Nightport's data folder. What unlocks it is protected by your operating system: by your Windows account, the Keychain on a Mac, or the keyring on Linux. On Linux, if no real keyring is available, Nightport won't save the key at all rather than fall back to plain text.</li>
	<li>A key is never shown again after you save it, never written to logs or the database, and never synced to another device.</li>
	<li>A key is only sent to the address it was entered for, in that provider's request. Changing a connection's address asks for the key again.</li>
	<li>A request that carries a key never follows a redirect, and plain <code>http://</code> only goes to addresses that really are local.</li>
</ul>

<h2 id="providers">What goes to a provider</h2>
<ul>
	<li>Each chat starts by telling its provider what is in your About me and Rules, the notes you approved for that project, and the names and folder paths of your other projects in Nightport.</li>
	<li>After that, the messages in a chat, or in a talk between several AIs, and the files you attach go to the provider of each AI that takes part.</li>
	<li>A chat on an API key gets files from your project only after you allowed reading for that chat, and only the ones it reads.</li>
	<li>Claude, ChatGPT and Gemini chats work through their makers' programs (Claude Code, Codex and Antigravity). Those read files with their own tools, and what they read goes to their provider. They are also told the names and descriptions of your skills, and ChatGPT and Gemini where each one is kept.</li>
	<li>With each message you send to the chat that leads a project, the start of the last answer of up to six of that project's other chats goes along to the lead's provider. What a model on your own computer wrote isn't passed on to a company.</li>
	<li>Those chats can also search your other chats, with any model and in any project you haven't put away, and your notes, without asking. What they find goes to their provider.</li>
	<li>What you dictate goes to a provider only when a connection does the transcribing. <a href="#dictation">Where your voice goes</a>.</li>
	<li>That provider's own privacy terms apply to what you send it. The <a href="#free-ai">free AI on your computer</a> sends what you write nowhere.</li>
</ul>

<h2 id="free-ai">The free AI on your computer</h2>
<ul>
	<li>Nothing is downloaded before you press the button. The program is Ollama, from its maker's releases, and has to match the checksum published there. On Windows and macOS its maker's signature is checked too, before anything of it runs. On Linux there is only the checksum.</li>
	<li>It answers only to this computer, and what you write to it stays here. Like any download, getting it shows the sites it comes from your IP address.</li>
	<li>It can read a project once you allow that for the chat. It never changes a file.</li>
</ul>

<h2 id="dictation">Dictation</h2>
<p>
	The microphone is off until you press it in the message box or use its shortcut, and off again when
	you stop, or after 15 minutes. The words go into the message box, and nothing is sent to the chat until
	you send it. What turns your voice into text is set in Settings, Extra tools, beside
	<strong>Speak instead of typing</strong>:
</p>
<ul>
	<li><strong>This computer</strong> (from version 1.6.0, on Windows and Linux). Your recording is turned into text on your computer, offline, and goes to nobody. It is never written to a file.</li>
	<li><strong>A connection.</strong> When you stop, the recording goes to that OpenAI connection or speech server, under its own terms. Your project and folder names and your own word list go with it so they are spelled right.</li>
	<li><strong>If you haven't picked,</strong> a connection that can already transcribe is used: your first OpenAI connection with a key, or without one your first OpenAI-compatible service with a key. With neither, it is this computer where that works. Pick This computer to be sure your voice stays on it.</li>
	<li><strong>One never stands in for the other.</strong> If This computer fails, the recording isn't sent to a connection instead. A recording that fails stays in memory until you try again, delete it or close Nightport.</li>
	<li><strong>One download first.</strong> This computer needs a speech program from GitHub and a voice model from Hugging Face, about 200 MB together. Nightport gets them only when you press the button, and checks that each is exactly the file it expects. Like any download, it shows those sites your IP address, and nothing you say. After that, nothing is downloaded to transcribe.</li>
	<li><strong>The log</strong> keeps a recording's size, how long it took to transcribe and how many characters came out, never the sound or the words.</li>
	<li>Voice typing that belongs to Windows (Windows key+H) is Microsoft's, not ours, and may send your voice to them.</li>
</ul>
<p>
	Once you send it, dictated text is a message like any other and goes to that chat's provider. The phone
	app's microphone is on the <a href="/privacy#phone">privacy page</a>.
</p>

<h2 id="errors">Errors you see</h2>
<p>
	When a provider returns an error to a chat on an API key, Nightport shows its own plain sentence
	instead of the provider's text, which can sometimes contain details like a key from a misconfigured
	proxy. That text is never shown, stored, logged or sent to a phone. Claude, ChatGPT, Gemini
	and free AI chats can show the error those programs give, and keep it in the chat and in the
	log on your computer. Dictation, pictures and Create show the reason the provider gives, with your key
	taken out.
</p>

<h2 id="may-do">What an AI may do by itself</h2>
<p>
	Claude, ChatGPT and Gemini chats can change files and run commands. {NEW_CHATS} {ONLY_CLAUDE_ASKS} {HAD_IT_BEFORE}
	You change it for each chat under the message box.
</p>
<ul>
	<li><strong>Claude.</strong> On <strong>Asks first</strong> it asks on a card before it changes a file or runs a command that could change something, unless you allowed it. <strong>Asks when it matters</strong> lets it change files without a card. <strong>Looks only</strong> changes nothing.</li>
	<li><strong>ChatGPT.</strong> It can't ask on a card. On <strong>Stays in the folder</strong> it runs in Codex's own sandbox and writes only in the folder your project is in, the chat's own folders and temporary folders. That limits where it writes, not what it sends over the network. On Windows it doesn't stop deletes: a command can still delete files outside the folder. On <strong>Looks only</strong> it changes and deletes nothing.</li>
	<li><strong>Gemini.</strong> <strong>Works without asking</strong> is its only choice. It changes files and runs commands without asking, deletes included, and Nightport doesn't check where a command writes. It asks only before it writes a file outside the folder your project is in.</li>
	<li><strong>Auto and Full auto</strong> go further, and are under <strong>Exact levels</strong>. On Auto, Nightport answers most cards yes for you. Full auto also stops asking about your browser and tool servers. It still asks before what it can tell deletes, publishes, pays or sends a file. That comes from fixed rules that read the command, and they miss what a script does inside. ChatGPT and Gemini run their own commands without any of these questions.</li>
	<li>Claude and Gemini are told to leave files with passwords and keys alone, such as <code>.env</code>. ChatGPT can still read them, except on Looks only on Windows, and so can a command an AI runs. Keep such files outside the folder.</li>
	<li>All three save files without asking in the chat's own folder, and can write or change one of your skills. The version before is kept.</li>
</ul>

<h2 id="project-access">A chat on a key or on the free AI</h2>
<ul>
	<li>It can't see your project until you press <strong>Project: off</strong> under the message box and choose <strong>Allow reading</strong>.</li>
	<li>Read-only: list, read and search. Nothing can be changed.</li>
	<li>Only inside the chat's own folder. Every path is resolved to the real file first, links that lead outside are refused, and odd paths (other drives, network or device paths) are refused outright.</li>
	<li>Files that usually hold secrets can't be read: <code>.env</code> files, private keys, <code>credentials.json</code> and the like.</li>
	<li>Tied to the chat, its folder and its connection. A change to any of them turns it off.</li>
	<li>Each reply has limits: how many tool steps and calls it makes, and how much it reads.</li>
</ul>

<h2 id="undo">Copies for undo</h2>
<ul>
	<li>Nightport keeps copies of the files in a project before Claude, ChatGPT or Gemini changes them, so that you can take it back. They lie in Nightport's own data folder, never in the project, for up to 30 days and 5 GB for all projects together. You can change both, and delete the copies, in Settings, Storage and backup. Removing a project deletes its copies.</li>
	<li>What is in the files is encrypted, with a key your operating system protects. The list of file names is not.</li>
	<li>Files that hold keys or sign-ins by their name are never copied, so undo can't bring them back.</li>
	<li>An undo shows what it will do first, and asks about a file that you or another chat changed since.</li>
	<li>What a command changed outside the project, or sent over the network, it can't take back.</li>
</ul>

<h2 id="backup">A backup</h2>
<ul>
	<li>A backup is one file that you save where you want. In it are your chats, notes, settings, the list of projects, teams and schedules, and your colors and shortcuts.</li>
	<li>Never in it: keys, sign-ins, paired phones, the files and pictures of chats, and your projects.</li>
	<li>The file is not encrypted, so anybody who has it can read your chats. Notes that look as if they hold a key are left out and named, but that is a guess by rules.</li>
	<li>Putting one back keeps what was there before.</li>
</ul>

<h2 id="preview">The page beside a chat</h2>
<p>
	Preview runs the page or app a chat made in a view of its own, with no way to call Nightport, no camera, no downloads
	and no new windows. Such a page can use the internet and read its project's web files, so only run what you would also
	open in your browser.
</p>

<h2 id="huddles">Several AIs together</h2>
<p>
	You start a talk and pick who joins, or a chat asks you for one on a card. Only you can give it
	more time. A team's lead may open short ones for ideas without asking, up to five a day, while
	you leave that switch on, and those end by themselves. What one AI says reaches the others marked
	as input to weigh, never as instructions. The rounds stop on their own after 30 minutes or 8 rounds,
	unless you give them more time or keep writing, and nothing more is sent until you write to it.
</p>

<h2 id="desktop-link">Your phone</h2>
<ul>
	<li>Off until you turn it on, and it listens only on the network you pick.</li>
	<li>Always encrypted, with your computer's own certificate. The phone learns that certificate's fingerprint from the QR code and accepts nothing else.</li>
	<li>The pairing code is good for 10 minutes and one try. Repeated wrong tries from one address are locked out for a minute.</li>
	<li>Each phone has its own key. Your computer keeps only a fingerprint of it, and you can remove a phone at any time, which cuts it off at once.</li>
	<li>A phone can read and drive your chats and the talks between AIs, and start new ones, which can run commands on your computer as they do from the desktop. It can rename, archive and delete a chat, switch it to another AI, send files into it, open files in its project folder (files that look like secrets are refused) and see the map of your work with excerpts of your notes. So pair only phones you trust, and remove a lost one at once.</li>
	<li>It never sees a key, and can't change keys, connections or project access. It can make a chat ask more often, never less.</li>
	<li>Away from home it can say yes for you, or undo changes, only if you turned on <strong>Answer from anywhere</strong> for that phone on the computer.</li>
	<li>On the phone and on the computer, a command that isn't all on the screen has to be opened before a yes counts.</li>
	<li>Uploads from a phone are checked: the content must match the file type it claims. Calls, uploads and connections are rate limited.</li>
</ul>

<h2 id="account">The account and the relay</h2>
<ul>
	<li>Optional, and not open yet: today's version has nothing to sign in to. Nightport works fully without an account. Only the relay will need one, and it is free.</li>
	<li>Sign-in happens in your browser, with Google or Apple. Nightport sends a one-time challenge and listens on your own computer, for that one answer and for 5 minutes at most, so a sign-in can't be handed to another computer.</li>
	<li>The account's sign-in is encrypted with your operating system's own protection before it is saved in Nightport's data folder, and never shown to the app's window.</li>
	<li>Between your phone and your computer, the relay carries only end-to-end encrypted data. Each side proves it holds its own key, and a message dropped, replayed or reordered on the way ends the connection.</li>
	<li>Nothing on your computer waits on our server: when it is down, only the relay stops.</li>
</ul>
<p>What our server keeps is on the <a href="/privacy#account">privacy page</a>.</p>

<h2 id="updates">Updates</h2>
<p>
	Nightport checks for updates every six hours by downloading a public, signed file from this website.
	When there is a new version, it downloads it in the background (about 110 MB) and checks it against
	that file. It goes in when you choose Restart to update, or when you quit Nightport. The second is a
	switch in Settings, About. Nightport never restarts by itself, and says first which chats a restart
	would stop. A new AppImage takes the place of the old one. With the <code>.deb</code>, Nightport shows
	the command that installs the new one.
</p>
<p>
	These requests carry nothing about you or your chats; like any request, they reach our host,
	Cloudflare, with your IP address. See the <a href="/privacy">website privacy page</a>.
</p>

<h2 id="problems">Found a problem?</h2>
<p>
	Please tell us privately first: <a href="/security-disclosure">how to report a security problem</a>.
	Nightport is open source under the GPL-3.0{SOURCE_VERSION === LATEST_VERSION
		? ', so anyone can read how it works.'
		: `. The source on GitHub is version ${SOURCE_VERSION} for now.`}
	{#if REPO_URL}<a href={REPO_URL} rel="noopener noreferrer">Read the source</a>.{:else}<Placeholder label="public repository link" />{/if}
</p>
