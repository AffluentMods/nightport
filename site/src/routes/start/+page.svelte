<script>
	// /start: from nothing to a first answer, for somebody who never used an AI tool. One path; the three kinds of
	// AI with what they cost; then the setup prompt the app itself points to, and the help as plain text.
	// Prices and install commands were read on the makers' own pages on 31 December 2026: read them again
	// before changing one.
	import GetHelp from '$lib/components/GetHelp.svelte';
	import HomeShot from '$lib/components/home/HomeShot.svelte';
	import { prompt, handoff } from '$lib/assistant.js';
	import { GUIDE, guideHref } from '$lib/guide.js';
	import { SITE_URL } from '$lib/site.js';
	import { ONLY_CLAUDE_ASKS } from '$lib/newChats.js';

	const CLAUDE_WIN = 'irm https://claude.ai/install.ps1 | iex';
	const CLAUDE_UNIX = 'curl -fsSL https://claude.ai/install.sh | bash';
	const GEMINI_WIN = 'irm https://antigravity.google/cli/install.ps1 | iex';
	const GEMINI_UNIX = 'curl -fsSL https://antigravity.google/cli/install.sh | bash';
	const CODEX = 'npm install -g @openai/codex';
</script>

<svelte:head>
	<title>Get started with Nightport, from nothing to a first answer</title>
	<meta
		name="description"
		content="Never used an AI tool? Pick an AI, see what it costs, install Nightport, connect the two and get your first answer. Each step in plain words, with pictures."
	/>
	<link rel="canonical" href={SITE_URL + '/start'} />
	<script src="/copy.js" defer></script>
</svelte:head>

{#snippet command(/** @type {string} */ label, /** @type {string} */ text)}
	<div class="command">
		<span>{label}</span>
		<code>{text}</code>
		<button type="button" class="btn btn-small" data-copy={text} hidden aria-live="polite" aria-label={`Copy the command for ${label}`}>Copy</button>
	</div>
{/snippet}

<div class="container">
	<header class="page-head">
		<h1>From nothing to your first answer</h1>
		<p class="lead">
			An AI is a program you write to in your own words, and it answers or does the work. Nightport is the window you
			use it in. You need both, and this page takes you through it in four steps.
		</p>
		<p class="on"><a href="#prompt">Already using an AI? Let it set this up</a></p>
	</header>

	<section id="choose" aria-labelledby="choose-title">
		<h2 id="choose-title" class="sec-title">1. Choose your AI</h2>
		<p class="say">
			Nightport is free and works with the AI you pick. There are three ways. Already paying for Claude, ChatGPT or
			Google AI? Take that one.
		</p>
		<dl class="lines">
			<div>
				<dt>A plan</dt>
				<dd>
					<p>You sign in with an account, like you do for a music service, and you get an amount to use. This is the easiest way, and the AI can work on your files.</p>
					<p>When the amount is used up, you wait until it fills again. Nothing extra is charged unless you chose that with the company.</p>
				</dd>
				<dd class="pay">
					<strong>Gemini: free to start</strong> with a Google account, for an amount that fills again every week.
					<strong>Claude: $20 a month</strong> or $200 a year. Its free plan doesn’t work here.
					<strong>ChatGPT: $20 a month</strong> for Plus. The free plan has a little Codex too, but OpenAI doesn’t say whether that counts here.
				</dd>
			</div>
			<div>
				<dt>An API key</dt>
				<dd>
					<p>A long secret code from the company’s website. You pay for what you use, a little for each message, instead of by month.</p>
					<p>For people who are at home with such things. With a key, the AI can read your files when you allow it, but not change them.</p>
				</dd>
				<dd class="pay"><strong>By use.</strong> The price depends on the model and on how much you write. Set a limit on the company’s site first.</dd>
			</div>
			<div>
				<dt>A free AI on your computer</dt>
				<dd>
					<p>No account and no key. What you write stays on your computer, and it works without internet. Nightport sets it up for you.</p>
					<p>It is a download of about 6 GB and needs 8 GB of memory. It is good for questions and writing, and weaker on big jobs. It reads a project when you allow it, and never changes a file.</p>
				</dd>
				<dd class="pay"><strong>Free</strong></dd>
			</div>
		</dl>
		<p class="advice">
			<strong>Not sure?</strong> Start with Gemini if it should work on your files, or with the free one for questions.
			Neither costs anything to try, and you can add another one later.
		</p>
		<p class="quiet">Prices in US dollars, without tax, read on the companies’ own pages on 31 December 2026: <a href="https://claude.com/pricing" rel="noopener noreferrer">Claude</a>, <a href="https://chatgpt.com/pricing" rel="noopener noreferrer">ChatGPT</a>, <a href="https://antigravity.google/pricing" rel="noopener noreferrer">Google</a>.</p>
	</section>

	<section class="sec" id="install" aria-labelledby="install-title">
		<h2 id="install-title">2. Install Nightport</h2>
		<p class="say">
			Download it, open the file and follow the steps. Your computer may ask whether you trust it: the download page says
			what you’ll see on your system and what to press. There is no account to make.
		</p>
		<p class="act"><a class="btn btn-primary btn-lg" href="/download">Download Nightport</a></p>
	</section>

	<section class="sec" id="connect" aria-labelledby="connect-title">
		<h2 id="connect-title">3. Connect the two</h2>
		<p class="say">
			When you open Nightport, press <strong>Set it up now</strong>. It asks which AI you would like to use and helps you
			sign in. The free one needs nothing else. Claude, ChatGPT and Gemini work through a small program from their
			maker, which you install once with one line in a terminal, a window where you type commands.
		</p>
		<div class="how">
			<h3>How to open a terminal</h3>
			<ul>
				<li><strong>Windows:</strong> press the Windows key, type <kbd>PowerShell</kbd> and press Enter.</li>
				<li><strong>Mac:</strong> press Command and the space bar, type <kbd>Terminal</kbd> and press Enter.</li>
				<li><strong>Linux:</strong> open Terminal from your list of apps.</li>
			</ul>
			<p>Paste the line for your system, press Enter and wait until it is done.</p>
		</div>

		<div class="ais">
			<details class="opens" open>
				<summary>Gemini</summary>
				<div class="inside">
					{@render command('Windows', GEMINI_WIN)}
					{@render command('Mac and Linux', GEMINI_UNIX)}
					<ol>
						<li>In Nightport, pick <strong>Gemini</strong>. Later it is under <strong>Settings</strong>, <strong>Your AIs</strong>, with <strong>Sign in</strong> beside it.</li>
						<li>Sign in with your Google account in the browser window that opens, and come back.</li>
						<li>Nightport says hello to it. When it answers, you are ready.</li>
					</ol>
					<p class="quiet">Google calls this program <a href="https://antigravity.google/docs" rel="noopener noreferrer">Antigravity CLI</a>.</p>
				</div>
			</details>
			<details class="opens">
				<summary>Claude</summary>
				<div class="inside">
					{@render command('Windows', CLAUDE_WIN)}
					{@render command('Mac and Linux', CLAUDE_UNIX)}
					<ol>
						<li>In Nightport, pick <strong>Claude</strong>. Later it is under <strong>Settings</strong>, <strong>Your AIs</strong>, with <strong>Sign in</strong> beside it.</li>
						<li>Sign in with your account in the browser window that opens, and come back.</li>
						<li>Nightport says hello to it. When it answers, you are ready.</li>
					</ol>
					<p class="quiet">Anthropic calls this program <a href="https://code.claude.com/docs/en/setup" rel="noopener noreferrer">Claude Code</a>.</p>
				</div>
			</details>
			<details class="opens">
				<summary>ChatGPT</summary>
				<div class="inside">
					<p>This one needs Node.js first. Get it from <a href="https://nodejs.org" rel="noopener noreferrer">nodejs.org</a>, install it, then open a new terminal.</p>
					{@render command('Every system', CODEX)}
					<ol>
						<li>In Nightport, pick <strong>ChatGPT</strong>. Later it is under <strong>Settings</strong>, <strong>Your AIs</strong>, with <strong>Sign in</strong> beside it.</li>
						<li>Sign in with your account in the browser window that opens, and come back.</li>
						<li>Nightport says hello to it. When it answers, you are ready.</li>
					</ol>
					<p class="quiet">OpenAI calls this program <a href="https://learn.chatgpt.com/docs/codex/cli" rel="noopener noreferrer">Codex CLI</a>.</p>
				</div>
			</details>
			<details class="opens">
				<summary>The free AI on your computer</summary>
				<div class="inside">
					<p>No terminal and no account.</p>
					<ol>
						<li>In Nightport, pick <strong>I have none of these</strong>. Later it is under <strong>Settings</strong>, <strong>Your AIs</strong>: <strong>Set up</strong> beside <strong>An AI on this computer</strong>.</li>
						<li>Wait for the download, about 6 GB.</li>
						<li>On Home it is called <strong>Private AI</strong>.</li>
					</ol>
				</div>
			</details>
			<details class="opens">
				<summary>An API key</summary>
				<div class="inside">
					<p>No terminal needed.</p>
					<ol>
						<li>Make a key on the company’s website and copy it. Show it to nobody: whoever has it can spend your money.</li>
						<li>In Nightport, open <strong>Settings</strong>, then <strong>Your AIs</strong>, and press <strong>Add</strong> beside <strong>Add a key or your own server</strong>.</li>
						<li>Say whose key it is, paste it and press <strong>Test and save</strong>.</li>
						<li>Pick a model and press <strong>Use this model</strong>.</li>
					</ol>
				</div>
			</details>
		</div>

		<div class="picture">
			<HomeShot
				name="setup"
				sizes={[[1008, 780], [1500, 1160]]}
				narrow={[700, 1092]}
				show="697px"
				alt="The first start of Nightport asks: Which AI would you like to use? Claude, ChatGPT, Gemini, or: I have none of these, begin free and private on this computer."
			/>
			<p>
				The first start asks which AI you would like to use. One is enough. Then it asks how much that AI may do by
				itself, and you can change that later, for each chat.
			</p>
		</div>
	</section>

	<section class="sec" id="ask" aria-labelledby="ask-title">
		<h2 id="ask-title">4. Ask your first question</h2>
		<div class="picture">
			<HomeShot
				name="first-question"
				sizes={[[812, 350], [1400, 604]]}
				narrow={[700, 700]}
				show="697px"
				alt="Home in Nightport. In the box: Explain what this project does, in five sentences, for somebody who can’t code. Under it, the folder Skylark, the AI Claude, what it may do and the button Start."
			/>
			<ol>
				<li>Open <strong>Home</strong> and write what you want, as you would to a person.</li>
				<li>Under the box, pick <strong>No project</strong> for a plain question, or add a folder if it is about your files.</li>
				<li>Pick your AI, see beside it what it may do by itself, and press <strong>Start</strong>.</li>
			</ol>
		</div>
		<div class="picture">
			<HomeShot
				name="first-answer"
				sizes={[[800, 472], [1400, 826]]}
				narrow={[700, 1080]}
				show="697px"
				alt="A first answer from Gemini: asked why a map is slow and to change nothing yet, it searched the code and answers in two sentences and a small table."
			/>
			<div>
				<p>
					That’s it. Here somebody asked why a map was slow. The answer comes in the same place, and you can keep asking. An AI can be wrong and sound sure, so
					check what matters.
				</p>
				<p>
					<strong>Before you let it work on your files:</strong> on a new install, Claude starts on
					<strong>Asks first</strong> and waits for your yes. {ONLY_CLAUDE_ASKS} Say “change nothing yet”, as here, or read
					<a href="/docs/guide/chats#permissions">what each AI may do</a>.
				</p>
			</div>
		</div>
		<h3 class="try">Good things to try first</h3>
		<ul class="first">
			<li>“Explain this letter to me in plain words.” Press <strong>Add</strong> for the file.</li>
			<li>“What is in this folder, and what could I delete? Only tell me, change nothing.”</li>
			<li>“I want to make a small website for my choir. Ask me what you need to know first.”</li>
		</ul>
		<p class="on"><a href="/docs">Go on: your first ten minutes</a> <a href="/features">What else it can do</a></p>
	</section>

	<section class="sec" id="prompt" aria-labelledby="prompt-title">
		<h2 id="prompt-title">Let an AI you know set it up</h2>
		<p class="say">
			Copy this text into the AI you use now. It explains Nightport, asks what you have, and helps you connect it, one
			step at a time. If it can’t open web pages, give it the
			<a href="/knowledge/start.txt">getting started text</a> too.
		</p>
		<p class="act"><button class="btn btn-primary btn-lg" hidden data-copy={prompt} aria-live="polite">Copy the setup prompt</button></p>
		<details class="opens">
			<summary>Read or select the prompt</summary>
			<p class="text">{prompt}</p>
		</details>
		<details class="opens">
			<summary>What you get back</summary>
			<div class="inside">
				<p>
					At the end your AI writes a short note. Read it, press <kbd>Ctrl+J</kbd> in Nightport and paste it into
					<a href="/docs/guide/anywhere#ask-nightport">Ask Nightport</a>, which sets up the rest and shows you each
					change first. It looks like this:
				</p>
				<blockquote>{handoff}</blockquote>
			</div>
		</details>
	</section>

	<section class="sec" id="library" aria-labelledby="library-title">
		<h2 id="library-title">Read just the part you need</h2>
		<p class="say">The help in the app, by topic. Each part is also there as plain text, to give to an AI.</p>
		<ul class="lines topics">
			{#each GUIDE as group (group.id)}
				<li>
					<a href={guideHref(group.id)}>{group.title}</a>
					<a class="raw" aria-label={'Plain text for ' + group.title} href={'/knowledge/' + group.id + '.txt'}>Plain text</a>
				</li>
			{/each}
		</ul>
		<p class="on">
			<a href="/llms.txt">AI index</a> <a href="/llms-full.txt">All desktop help in one file</a>
			<a href="/compare">Compare apps</a>
		</p>
	</section>
	<GetHelp title="Setup not working?" />
</div>

<style>
	h3 {
		font-size: 1.125rem;
	}
	.say {
		margin-top: 14px;
	}
	.act {
		margin-top: 22px;
	}
	.quiet {
		margin-top: 12px;
		font-size: 0.9375rem;
		color: var(--color-text-3);
	}
	.quiet a {
		color: inherit;
	}
	[hidden] {
		display: none;
	}
	strong {
		color: var(--color-text);
		font-weight: 600;
	}
	#choose dl {
		margin-top: 32px;
	}
	#choose dl > div {
		display: grid;
		gap: 10px clamp(24px, 4vw, 56px);
	}
	dt {
		font-size: 1.25rem;
		font-weight: 600;
		letter-spacing: -0.015em;
	}
	dd {
		max-width: 38em;
		margin: 0;
		color: var(--color-text-2);
	}
	dd p + p {
		margin-top: 10px;
	}
	.pay strong {
		display: block;
	}
	.pay strong:not(:first-child) {
		margin-top: 10px;
	}
	.advice {
		margin-top: 28px;
		font-size: 1.125rem;
		color: var(--color-text-2);
	}
	.how {
		max-width: 46em;
		margin-top: 26px;
		padding: 20px 22px;
		border-radius: 12px;
		background: var(--color-chrome);
		color: var(--color-text-2);
	}
	.how ul,
	.first {
		margin: 10px 0;
		padding-left: 1.15em;
	}
	ol {
		margin: 16px 0 0;
		padding-left: 1.3em;
		color: var(--color-text-2);
	}
	li + li {
		margin-top: 8px;
	}
	li::marker {
		color: var(--color-text-3);
	}
	kbd {
		padding: 0.1em 0.45em;
		border: 1px solid var(--color-border);
		border-radius: 6px;
		background: var(--color-raised);
		font-family: var(--font-ui);
		font-weight: 550;
	}
	.ais {
		max-width: 46em;
		margin: 24px 0 0;
		border-top: 1px solid var(--color-border);
	}
	.inside {
		padding: 2px 0 26px;
		color: var(--color-text-2);
	}
	.inside > p:first-child {
		margin-bottom: 14px;
	}
	.command {
		display: grid;
		grid-template-columns: minmax(0, 1fr) auto;
		gap: 6px 12px;
		align-items: center;
		margin-bottom: 14px;
	}
	.command span {
		grid-column: 1 / -1;
		font-size: 0.9375rem;
	}
	.command code {
		grid-column: 1;
		padding: 11px 14px;
		border-radius: 10px;
		color: var(--color-text);
		overflow-wrap: anywhere;
		user-select: all;
	}
	.picture {
		display: grid;
		gap: 22px clamp(28px, 4vw, 56px);
		align-items: center;
		margin-top: clamp(32px, 4vw, 56px);
		font-size: 1.0625rem;
		color: var(--color-text-2);
	}
	.picture ol {
		margin: 0;
	}
	.picture p + p {
		margin-top: 14px;
	}
	.try {
		margin-top: 44px;
	}
	.first {
		max-width: 44em;
		color: var(--color-text-2);
	}
	#prompt .opens:first-of-type {
		margin-top: 24px;
		border-top: 1px solid var(--color-border);
	}
	#prompt .opens {
		max-width: 46em;
	}
	.text {
		padding-bottom: 24px;
		color: var(--color-text-2);
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		user-select: all;
	}
	blockquote {
		margin: 16px 0 0;
		padding: 16px 18px;
		border-radius: 12px;
		background: var(--color-chrome);
		color: var(--color-text);
	}
	.topics {
		display: grid;
		column-gap: clamp(32px, 5vw, 72px);
		margin: 26px 0 14px;
	}
	.topics li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		margin: 0;
		padding: 4px 0;
	}
	.topics a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		font-weight: 550;
	}
	.topics .raw {
		flex: none;
		font-size: 0.9375rem;
		font-weight: 400;
		color: var(--color-text-3);
	}
	@media (min-width: 701px) {
		.topics {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	@media (min-width: 961px) {
		#choose dl > div {
			grid-template-columns: minmax(0, 2fr) minmax(0, 6fr) minmax(0, 4fr);
		}
		.picture {
			grid-template-columns: minmax(0, 7fr) minmax(0, 5fr);
		}
	}
</style>
