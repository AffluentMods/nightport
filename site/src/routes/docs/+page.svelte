<script>
	import GetHelp from '$lib/components/GetHelp.svelte';
	import HomeShot from '$lib/components/home/HomeShot.svelte';
	import { GUIDE, guideHref } from '$lib/guide.js';
	import { SITE_URL } from '$lib/site.js';
	import { HAD_IT_BEFORE, NEW_CHATS, ONLY_CLAUDE_ASKS } from '$lib/newChats.js';
</script>

<svelte:head>
	<title>Your first ten minutes with Nightport</title>
	<meta name="description" content="A short tutorial: install Nightport, connect Claude, ChatGPT, Gemini or a free AI on your computer, give it a first job, check what it changed, and have two AIs agree on something." />
	<link rel="canonical" href={`${SITE_URL}/docs`} />
</svelte:head>

<h1 class="title">Your first ten minutes</h1>
<p class="lead">
	Connect one AI, give it a job and look at what it did. You can start with a Claude, ChatGPT or Gemini account, an API key, or a free AI on your own computer.
</p>

<p>Prefer a walkthrough? <a href="/start">Copy a setup prompt for your AI</a>.</p>

<h2 id="install">1. Install it</h2>
<p>
	On the <a href="/download">downloads page</a>, choose the Windows installer or an AppImage or
	<code>.deb</code> package on Linux. On a Mac, open the disk image and drag Nightport to Applications. The first time it opens, you can
	practice on made-up files in about a minute: ask for a change, look at it, and take it back. That needs no AI.
</p>

<h2 id="connection">2. Connect one AI</h2>
<p>
	Press <strong>Set it up now</strong> and pick the one you have. Your browser opens, you sign in, and Nightport says
	hello to see that it answers. Claude, ChatGPT and Gemini each need a small program from their maker first:
</p>
<ul>
	<li><strong>Claude:</strong> install Claude Code from <a href="https://claude.com/claude-code">claude.com/claude-code</a>.</li>
	<li><strong>ChatGPT:</strong> run <code>npm install -g @openai/codex</code> in a terminal.</li>
	<li><strong>Gemini:</strong> install Google's Antigravity CLI. <a href="/start#connect">The line for your system</a>.</li>
	<li><strong>None of these:</strong> Nightport downloads <a href={`${guideHref('start')}#free-ai`}>a free AI</a>, about 6 GB, that runs on your computer. It answers and writes, but never changes a file.</li>
	<li><strong>A key:</strong> see <a href={`${guideHref('start')}#api-keys`}>Use an API key or your own server</a>.</li>
</ul>
<p>
	You can add another one later in <strong>Settings</strong>, <strong>Your AIs</strong>. Each one says there whether it is
	<strong>Ready</strong>.
</p>

<h2 id="chat">3. Give it a job</h2>
<p>
	On <strong>Home</strong>, write what you want. Pick the project folder it should work in, or
	<strong>No project</strong> for a plain question. Pick the AI, see beside it what it may do by
	itself, and press <strong>Start</strong>.
</p>
<div class="shot">
	<HomeShot name="first-question" sizes={[[812, 350], [1400, 604]]} narrow={[700, 700]} show="680px" alt="Home in Nightport: a question written in the box, with the project Skylark and the AI Claude picked under it, and the Start button." />
	<p>The job, the folder and the AI. That is all a chat needs.</p>
</div>
<div class="note">
	<strong>What it may do by itself.</strong> {NEW_CHATS} {ONLY_CLAUDE_ASKS} {HAD_IT_BEFORE}
	You can change it for each chat under the message box. The free AI and an AI on a key only read and answer. <a href={`${guideHref('chats')}#permissions`}>What each AI may do on each setting</a>.
</div>

<h2 id="changes">4. Check what it did</h2>
<p>
	You can write more at any time while it works. When it is done, press <strong>Changes</strong> at the top right: one
	line for each file, and <strong>Show the code</strong> has the lines. Happy with it? Press
	<strong>Keep changes</strong>. Not happy? <strong>Undo</strong> puts a file back.
</p>
<p>
	Nightport saves copies of your files before the AI changes them, in any folder, for 30 days.
	<a href={`${guideHref('chats')}#bring-back`}>What undo can bring back, and what not</a>.
</p>
<div class="shot">
	<HomeShot name="job-change" sizes={[[936, 668], [1500, 1068]]} narrow={[700, 1308]} show="680px" alt="A chat with the Changes panel open beside it, showing the two files changed in the project Skylark and the lines added and removed." />
</div>

<h2 id="huddles">5. Have two AIs agree</h2>
<p>
	For a plan or a decision, one opinion is often not enough. Press <strong>More</strong> at the bottom of the sidebar,
	then <strong>Team up</strong>, and choose <strong>Talk it over</strong>. Write the question, pick who joins and press
	<strong>Start talking</strong>. They answer in rounds, read each other and stop when they agree. The answer is then on
	top of the page.
</p>
<div class="shot">
	<HomeShot name="huddle" sizes={[[826, 672], [1240, 1010]]} narrow={[606, 1438]} show="680px" alt="Talk it over in Nightport: three AIs answering in rounds about an offline caching plan, and agreeing." />
</div>

<h2 id="help">6. Find out anything else</h2>
<p>
	Press <strong>Help</strong> at the bottom of the sidebar and write what you want to do. Every topic has
	its steps and a button that takes you to the right place. Or press <strong>Ask</strong> at the
	top of the window (<kbd>Ctrl</kbd>+<kbd>J</kbd>): it knows the same guide and can set many things up for
	you.
</p>
<div class="shot">
	<HomeShot name="help" sizes={[[828, 700], [1500, 1268]]} narrow={[700, 1318]} show="680px" alt="Help in Nightport: a search for using an API key, the topics that fit, and the steps of the first one with a button that goes there." />
</div>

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
	.shot {
		margin: 24px 0 28px;
	}
	.shot p {
		margin: 10px 0 0;
		font-size: 0.9375rem;
		color: var(--color-text-3);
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
