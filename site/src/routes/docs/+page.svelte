<script>
	import GetHelp from '$lib/components/GetHelp.svelte';
	import Shot from '$lib/components/Shot.svelte';
	import { GUIDE, guideHref } from '$lib/guide.js';
	import { SITE_URL } from '$lib/site.js';
</script>

<svelte:head>
	<title>Your first ten minutes with Nightport</title>
	<meta name="description" content="A short tutorial: install Nightport, connect Claude, ChatGPT, Gemini or a local model, give it a first job, check what it changed, and have two AIs agree on something." />
	<link rel="canonical" href={`${SITE_URL}/docs`} />
</svelte:head>

<h1 class="title">Your first ten minutes</h1>
<p class="lead">
	Connect one model, give it a task and review its work. You can start with a Claude, ChatGPT or Gemini plan, an API key, or a local model through Ollama.
</p>

<p>Prefer a walkthrough? <a href="/start">Copy a setup prompt for your AI</a>.</p>

<h2 id="install">1. Install it</h2>
<p>
	On the <a href="/download">downloads page</a>, choose the Windows installer or an AppImage or
	<code>.deb</code> package on Linux. On a Mac, open the disk image and drag Nightport to Applications. The first time it opens, <strong>Take the
	tour</strong> on Home shows where everything is in about a minute.
</p>

<h2 id="connection">2. Connect one AI</h2>
<p>Choose the connection you already use.</p>
<ul>
	<li><strong>Claude:</strong> install Claude Code from <a href="https://claude.com/claude-code">claude.com/claude-code</a>.</li>
	<li><strong>ChatGPT:</strong> run <code>npm install -g @openai/codex</code> in a terminal.</li>
	<li><strong>Gemini:</strong> install Google's Antigravity CLI, then run <code>agy</code> in a terminal and sign in.</li>
	<li><strong>A key, or Ollama:</strong> follow <a href={`${guideHref('start')}#api-keys`}>Use an API key or a local model</a>.</li>
</ul>
<p>
	Then open <strong>Settings</strong>, <strong>AIs and accounts</strong>. For Claude and ChatGPT, press
	<strong>Sign in</strong> and finish in the browser. Press <strong>Check all</strong>: it says who is
	signed in.
</p>

<h2 id="chat">3. Give it a job</h2>
<p>
	On <strong>Home</strong>, write what you want. Pick the project folder it should work in, or
	<strong>No project</strong> for a plain question. Pick the AI and press <strong>Start chat</strong>.
</p>
<Shot name="guide-home" alt="Home in Nightport: a job written in the box, with the project Skylark and an AI picked under it, and the Start chat button." caption="The job, the folder and the AI. That is all a chat needs." />
<div class="note">
	<strong>It works on its own at first.</strong> New Claude, Codex and Gemini chats start on Auto: they
	change files and run commands without asking. For tighter limits, pick <strong>Ask first</strong>
	under the message box. <a href={`${guideHref('chats')}#permissions`}>What each AI may do on each setting</a>.
</div>

<h2 id="changes">4. Check what it did</h2>
<p>
	You see every step while it works, and you can write more at any time. When it is done, press
	<strong>Changes</strong> at the right edge: every file it changed, line by line. Keep it with
	<strong>Commit</strong>, or put a file back with <strong>Discard</strong>. This needs a git project.
</p>
<Shot name="guide-changes" alt="A chat with the Changes panel open beside it, showing the files changed in the project Skylark and the lines added and removed." />

<h2 id="huddles">5. Have two AIs agree</h2>
<p>
	For a plan or a decision, one opinion is often not enough. Right-click a chat, choose
	<strong>Huddle</strong>, pick who joins and write the topic. They answer in rounds and read each
	other, and stop when they agree. Then <strong>End huddle</strong> gives you the result written up.
</p>
<Shot name="tab-huddles" alt="A huddle in Nightport: three AIs answering in rounds about an offline caching plan, and agreeing." />

<h2 id="help">6. Find out anything else</h2>
<p>
	Press <strong>Help</strong> at the bottom of the sidebar and write what you want to do. Every topic has
	its steps and a button that takes you to the right place. Or ask <strong>Ask Nightport</strong> at the
	top of the window (<kbd>Ctrl</kbd>+<kbd>J</kbd>): it knows the same guide and can set many things up for
	you.
</p>
<Shot name="guide-help" alt="Help in Nightport: a search for using an API key, the topics that fit, and the steps of the first one with a button that goes there." />

<h2 id="more">The whole guide</h2>
<ul class="groups">
	{#each GUIDE as g (g.id)}
		<li>
			<a href={guideHref(g.id)}>{g.title}</a>
			<span>{g.topics.map((t) => t.title).join(' · ')}</span>
		</li>
	{/each}
</ul>

<GetHelp />

<style>
	.title {
		font-size: clamp(2rem, 1.6rem + 1.5vw, 2.6rem);
		margin-bottom: 14px;
	}
	.lead {
		margin-bottom: 8px;
	}
	.groups {
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.groups li {
		padding: 14px 0;
		border-top: 1px solid var(--color-border-subtle);
	}
	.groups a {
		display: block;
		font-weight: 600;
	}
	.groups span {
		color: var(--color-text-3);
		font-size: 14.5px;
		line-height: 1.6;
	}
</style>
