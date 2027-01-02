<script>
	// The home page: what Nightport is, and the app itself, before anything else. Every picture is the real app on a
	// made-up project (scripts/demo-pictures.mjs, home-pictures.mjs); the harbour is the app's own scene, and its
	// lamp means what it means there (scripts/harbor-scenes.mjs).
	import GetHelp from '$lib/components/GetHelp.svelte';
	import HomeShot from '$lib/components/home/HomeShot.svelte';
	import { HAD_IT_BEFORE, NEW_CHATS } from '$lib/newChats.js';
	import { DEMO_URL, HAS_DEMO } from '$lib/demo.js';
	import { LATEST_VERSION } from '$lib/latest.js';
	import { REPO_URL, SITE_URL } from '$lib/site.js';

	let { data } = $props();
	const SYSTEMS = [
		{ id: 'windows', name: 'Windows', kind: 'Installer' },
		{ id: 'macos', name: 'macOS', kind: 'Disk image' },
		{ id: 'linux', name: 'Linux', kind: 'AppImage' }
	];
	const mine = $derived(SYSTEMS.find((s) => s.id === data.os));
	const file = $derived(mine ? data.release?.files[mine.id] : null);
	const version = $derived(data.release?.version ?? LATEST_VERSION);

	const title = 'Nightport: Claude, ChatGPT and Gemini in one app';
	const description =
		'A free desktop app that puts Claude, ChatGPT, Gemini and a free AI of your own to work on your projects. Ask one or several, see every change, and take back what you don’t like.';

	const ASKED = [
		{
			q: 'Do I have to know how to code?',
			a: 'No. You write what you want in plain words, and an AI can explain, summarise and write as well as code. When it changes code, you can ask it to explain the change before you keep it.'
		},
		{
			q: 'Do I need an account?',
			a: 'Not with us. You sign in to the AI you use, as you do now, or you let Nightport set up a free one on your computer.'
		},
		{
			q: 'Where do my chats go?',
			a: 'They are kept on your computer. What you write goes straight from there to the company behind the AI you picked, and not through a server of ours. With the free AI on your computer it stays there.',
			more: ['/docs/security', 'What leaves your computer']
		},
		{
			q: 'Which AIs work with it?',
			a: 'Claude, ChatGPT and Gemini on the plan you have. Anthropic, OpenAI, Google, OpenRouter and compatible services with an API key. And a free AI that runs on your own computer, which Nightport sets up for you.'
		},
		{
			q: 'Is there an iPhone app?',
			a: 'Not yet. Android is on Google Play, and iOS is coming soon.'
		}
	];
</script>

<svelte:head>
	<title>{title}</title>
	<meta name="description" content={description} />
	<meta property="og:title" content={title} />
	<meta property="og:description" content={description} />
	<meta property="og:type" content="website" />
	<meta property="og:url" content={SITE_URL} />
	<meta property="og:image" content={`${SITE_URL}/og-image.jpg`} />
	<meta name="twitter:card" content="summary_large_image" />
	<link rel="canonical" href={SITE_URL} />
</svelte:head>

{#snippet download()}
	<a class="btn btn-primary btn-lg" href={file?.href ?? '/download'} download={file ? '' : undefined}>
		{file && mine ? `Download for ${mine.name}` : data.os === 'phone' ? 'Get it for your computer' : 'Download'}
	</a>
{/snippet}

{#snippet heroPicture()}
	<picture>
		<source media="(max-width: 640px)" srcset="/media/home/hero-narrow-780.webp" width="780" height="1306" type="image/webp" />
		<img
			src="/media/home/hero-1280.webp"
			srcset="/media/home/hero-1280.webp 1280w, /media/home/hero-2048.webp 2048w"
			sizes="(max-width: 1296px) calc(100vw - 48px), 1248px"
			width="1280"
			height="800"
			fetchpriority="high"
			alt="Nightport with one job given to Claude and ChatGPT. Both are finished with their tests passing, and each has a button: Keep this one."
		/>
	</picture>
{/snippet}

<section class="hero" aria-labelledby="hero-title">
	<div class="container">
		<h1 id="hero-title">Claude, ChatGPT and Gemini, working on your project in one app.</h1>
		<p class="sub">Ask one, or give several the same job. You see every change, and you can take it back.</p>
		<div class="actions">
			{@render download()}
			{#if HAS_DEMO}<a class="btn btn-lg over" href={DEMO_URL} rel="external">Try it here</a>{/if}
		</div>
		<p class="facts">Free and open source. For Windows, macOS and Linux.</p>

		<figure class="window">
			{#if HAS_DEMO}
				<a href={DEMO_URL} rel="external" aria-label="Try Nightport in your browser">{@render heroPicture()}</a>
			{:else}
				{@render heroPicture()}
			{/if}
		</figure>
		<p class="under">
			{#if HAS_DEMO}
				Press the picture to use the real app in your browser, on a made-up project. Its answers were written
				beforehand.
				<noscript>The demo needs JavaScript. The rest of this site works without it.</noscript>
			{:else}
				The real app, on a made-up project.
			{/if}
		</p>
	</div>
</section>

<section class="jobs container" id="tour" aria-labelledby="jobs-title">
	<div class="head">
		<h2 id="jobs-title">Say what you want done</h2>
		<p>Three jobs on a small weather app, each from the question to the result.</p>
	</div>

	<article class="job wide">
		<div class="words">
			<h3>Change something, and check it</h3>
			<p>
				The unit was wrong for every city but one. Claude found out why, changed two files and ran the tests. What it
				did to each file is next to the chat, with the code one press away.
			</p>
		</div>
		<HomeShot
			name="job-change"
			sizes={[[936, 668], [1500, 1068]]}
			narrow={[700, 1308]}
			show="800px"
			alt="A chat with Claude that ends with both tests passing. Beside it, what changed in units.ts, with its lines in red and green and the buttons Keep and Undo."
		/>
	</article>

	<div class="pair">
		<article class="job">
			<h3>Get something written</h3>
			<p>ChatGPT looked up what had changed since the last version and wrote it down for people who use the app.</p>
			<HomeShot
				name="job-write"
				sizes={[[580, 474], [1040, 850]]}
				narrow={[700, 1008]}
				show="520px"
				alt="Asked for short release notes, ChatGPT answers with three lines about the radar, the widget and the hourly strip."
			/>
		</article>
		<article class="job">
			<h3>Hand over something bigger</h3>
			<p>One chat leads. It split the plan into three tasks, gave them to two others and checked what came back.</p>
			<HomeShot
				name="job-team"
				sizes={[[806, 676], [1300, 1090]]}
				narrow={[700, 1374]}
				show="680px"
				alt="The lead chat reports that all three tasks are done. Under it, the list: three tasks, two builders called Storage and Wording, all done."
			/>
		</article>
	</div>
	<p class="on"><a href="/features">Everything you can do with it</a></p>
</section>

<section class="several" aria-labelledby="several-title">
	<div class="container split">
		<div class="words">
			<h2 id="several-title">Ask more than one</h2>
			<p>
				Let them talk it over: two to six AIs answer the same question, read each other and answer again. You see where
				they disagree, and you can step in at any time.
			</p>
			<p>
				Or try it side by side: two to four AIs get the same job, each in its own copy of the project. You keep the one
				you like best.
			</p>
			<p class="small-print">Each AI uses its own plan or key, so asking three uses three.</p>
			<p class="on"><a href="/docs/guide/together#huddle">How they talk it over</a></p>
		</div>
		<HomeShot
			name="huddle"
			sizes={[[826, 672], [1240, 1010]]}
			narrow={[606, 1438]}
			show="740px"
			alt="Claude, GPT and Gemini talking over an offline plan. All three agree, and the answer is on top."
		/>
	</div>
</section>

<section class="charge" id="security-title" aria-labelledby="charge-title">
	<div class="scene">
		<div class="container">
			<h2 id="charge-title">You stay in charge</h2>
			<p>
				This harbour is on the app’s Home page. Every boat is a chat at work, and the lamp turns amber when one of them
				waits for you.
			</p>
		</div>
	</div>
	<div class="container rows">
		<div class="row">
			<div>
				<h3>It can ask you first</h3>
				<p>
					{NEW_CHATS} A card then says what it wants to do, whether that can be undone and why it asks. ChatGPT and
					Gemini can’t ask like that, so look at
					<a href="/docs/guide/chats#permissions">what each AI may do</a> before you start. {HAD_IT_BEFORE}
				</p>
			</div>
			<HomeShot
				name="ask"
				sizes={[[904, 372], [1400, 576]]}
				narrow={[700, 776]}
				show="640px"
				alt="A card in the chat: Claude wants to check that it still works. It says what can be undone, why it asks and the exact command, with the buttons No, and say why, and Run the tests."
			/>
		</div>
		<div class="row">
			<div>
				<h3>You can take it back</h3>
				<p>
					Nightport keeps a copy of your files before Claude, ChatGPT or Gemini changes them, in any folder. “Undo to an
					earlier point” shows what would go back first, and you can take the undo back too. It can’t reach what a command
					changed outside the project’s folder, or what was sent online.
				</p>
			</div>
			<HomeShot
				name="undo"
				sizes={[[1064, 792]]}
				dialog
				show="440px"
				alt="Undo to an earlier point: the two files that go back, and the buttons Cancel and Undo to here."
			/>
		</div>
		<div class="row last">
			<div>
				<h3>Your files stay where they are</h3>
				<p>
					Nightport works in the folder you choose, on your computer. Chats, notes and settings are on your computer
					too, and we have no server that they pass through.
				</p>
			</div>
			<div class="goes">
				<p><strong>Claude, ChatGPT, Gemini or an API key</strong> What you send goes to that company, on your own plan.</p>
				<p><strong>The free AI on your computer</strong> Nothing you send leaves your computer.</p>
				<p><a href="/docs/security">The full list of what leaves, and when</a></p>
			</div>
		</div>
	</div>
</section>

<section class="phone container" aria-labelledby="phone-title">
	<div class="words">
		<h2 id="phone-title">Answer from the sofa</h2>
		<p>
			Pair the phone with your computer by scanning a code. It shows what waits for you, and you can say yes or no, read
			the chats and start new ones. Once you allow it on the computer, you can undo a change from there too.
		</p>
		<p>
			This works on your home network, or anywhere with Tailscale. The app is out for Android. iOS is coming soon.
		</p>
		<p class="on">
			<a href="https://play.google.com/store/apps/details?id=com.affluentlabs.nightport" rel="noopener noreferrer"
				>Nightport on Google Play</a
			>
		</p>
	</div>
	<div class="phones">
		<img src="/media/home/phone-home-620.webp" width="620" height="1342" loading="lazy" alt="The phone app's Home: Claude wants to delete the build folder and run more, a talk is finished, and a chat is at work." />
		<img src="/media/home/phone-ask-620.webp" width="620" height="1342" loading="lazy" alt="The question in full on the phone: the exact command, that Undo can't bring it back, and where, with the buttons No, and say why, and Delete build and go on." />
	</div>
</section>

<section class="cost container" id="pricing-title" aria-labelledby="cost-title">
	<div class="head">
		<h2 id="cost-title">Nightport is free. The AI is what you bring.</h2>
		<p>You need one of these three. You can add the others later and use them side by side.</p>
	</div>
	<dl>
		<div>
			<dt>A plan you already have</dt>
			<dd>
				Claude, ChatGPT or Google AI. You sign in once through the company’s own program, and your plan counts as it
				does now.
			</dd>
			<dd class="pay">Nothing extra</dd>
		</div>
		<div>
			<dt>An API key</dt>
			<dd>
				A long code you get from the company’s website, for people who would rather pay by use than by month. You paste
				it in once.
			</dd>
			<dd class="pay">You pay the company for what you use</dd>
		</div>
		<div>
			<dt>A free AI on your computer</dt>
			<dd>
				Nightport sets it up for you: a download of about 6 GB for the small one, on a computer with 8 GB of memory or
				more. It is good for questions and writing, and weaker on big jobs. It can’t change files.
			</dd>
			<dd class="pay">Free</dd>
		</div>
	</dl>
	<p class="on"><a href="/start">Never used one? Start here</a> <a href="/pricing">More about the price</a></p>
</section>

<section class="other container" aria-labelledby="other-title">
	<h2 id="other-title">When another app fits better</h2>
	<ul>
		<li><strong>You use one AI, now and then.</strong> Its own app is enough.</li>
		<li>
			<strong>You need an iPhone app today.</strong> <a href="/compare/t3-code">T3 Code</a> and
			<a href="/compare/orca">Orca</a> both have one.
		</li>
		<li><strong>You hand out work from Slack, Linear or GitHub.</strong> <a href="/compare/orca">Orca</a> has bots for that.</li>
		<li>
			<strong>You want several AIs to talk a plan through,</strong> and your notes kept as files on your computer. That is
			what Nightport is for.
		</li>
	</ul>
	<p class="on"><a href="/compare">All comparisons</a></p>
</section>

<section class="asked container" aria-labelledby="asked-title">
	<h2 id="asked-title">Questions people ask</h2>
	<div>
		{#each ASKED as item (item.q)}
			<details>
				<summary>{item.q}</summary>
				<p>
					{item.a}
					{#if item.more}<a href={item.more[0]}>{item.more[1]}</a>{/if}
				</p>
			</details>
		{/each}
		<p class="on"><a href="/faq">More questions</a></p>
	</div>
</section>

<section class="get" aria-labelledby="get-title">
	<div class="container">
		<h2 id="get-title">Get Nightport</h2>
		<ul>
			{#each SYSTEMS as s (s.id)}
				{@const f = data.release?.files[s.id]}
				<li class:mine={s.id === mine?.id}>
					<a href={f?.href ?? `/download#${s.id}`} download={f ? '' : undefined}>
						<strong>{s.name}</strong>
						<span>{s.kind}{f?.size ? `, ${f.size}` : ''}</span>
					</a>
				</li>
			{/each}
		</ul>
		<p>
			Version {version}. <a href="/download">Other files, checksums and what you need</a>.
			<a href={REPO_URL} rel="noopener noreferrer">Read the source</a>.
		</p>
	</div>
</section>
<div class="container help"><GetHelp /></div>

<style>
	h1,
	h2 {
		letter-spacing: -0.035em;
		font-weight: 600;
	}
	h2 {
		font-size: clamp(1.9rem, 1.3rem + 2vw, 2.9rem);
		line-height: 1.1;
	}
	h3 {
		font-size: clamp(1.25rem, 1.1rem + 0.5vw, 1.5rem);
		line-height: 1.25;
	}
	p,
	li,
	dd {
		color: var(--color-text-2);
	}
	.head p,
	.words p,
	.row p,
	.job p {
		font-size: 1.0625rem;
		max-width: 38.5em;
	}
	.on {
		display: flex;
		flex-wrap: wrap;
		gap: 0 28px;
	}
	.on a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
		font-weight: 550;
	}
	/* The night, drawn by the app. One pixel of it is three of the page. */
	.hero {
		position: relative;
		isolation: isolate;
		overflow: hidden;
		padding: clamp(40px, 4.4vw, 64px) 0 clamp(40px, 4vw, 56px);
		background: var(--color-page);
	}
	.hero::before {
		content: '';
		position: absolute;
		z-index: -1;
		inset: 0 0 auto;
		height: 770px;
		background:
			linear-gradient(transparent 60%, var(--color-page) 99%),
			linear-gradient(90deg, rgb(10 12 25 / 0.8), rgb(10 12 25 / 0.5) 42%, transparent 62%),
			#0a0c19 url('/art/harbor-night.webp') 72% 100% / auto 870px no-repeat;
		image-rendering: pixelated;
	}
	h1 {
		max-width: 15.7em;
		font-size: clamp(2.3rem, 1.3rem + 2.9vw, 3.6rem);
		line-height: 1.06;
		letter-spacing: -0.045em;
	}
	.sub {
		margin-top: 18px;
		max-width: 29.2em;
		font-size: clamp(1.0625rem, 1rem + 0.35vw, 1.25rem);
		line-height: 1.5;
		color: #e3e5f2;
	}
	.actions {
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
		margin-top: 26px;
	}
	.over {
		background: #10142a;
		border-color: #8c94c4;
	}
	.over:hover {
		background: #1c2242;
		border-color: #b9c0ea;
	}
	.facts {
		margin-top: 14px;
		font-size: 0.9375rem;
		color: #d4d7ea;
	}
	.window {
		margin: clamp(28px, 3vw, 40px) 0 0;
	}
	.window a {
		display: block;
		border-radius: 14px;
	}
	.window img {
		display: block;
		width: 100%;
		height: auto;
		border: 1px solid #3a3d5c;
		border-radius: 14px;
		background: #0e0f13;
	}
	.under {
		margin-top: 16px;
		font-size: 0.9375rem;
	}

	.jobs {
		padding-top: clamp(32px, 4vw, 56px);
		scroll-margin-top: 72px;
	}
	.head {
		display: grid;
		gap: 14px;
		margin-bottom: clamp(32px, 4vw, 56px);
	}
	.job p {
		margin: 10px 0 22px;
	}
	.pair {
		display: grid;
		gap: clamp(48px, 6vw, 72px) clamp(28px, 4vw, 56px);
		margin: clamp(56px, 7vw, 96px) 0 24px;
	}

	.several {
		margin-top: clamp(72px, 8vw, 120px);
		padding: clamp(56px, 7vw, 104px) 0;
		background: var(--color-chrome);
	}
	.split {
		display: grid;
		gap: 36px clamp(32px, 5vw, 72px);
		align-items: center;
	}
	.words h2 + p,
	.words p + p {
		margin-top: 18px;
	}
	.words .small-print {
		font-size: 0.9375rem;
		color: var(--color-text-3);
	}

	.scene {
		display: grid;
		align-items: start;
		min-height: 520px;
		padding: clamp(56px, 6vw, 88px) 0;
		background:
			linear-gradient(90deg, rgb(10 12 25 / 0.78), rgb(10 12 25 / 0.45) 45%, transparent 64%),
			#0a0c19 url('/art/harbor-asking.webp') 74% 100% / auto 520px no-repeat;
		image-rendering: pixelated;
	}
	.scene p {
		margin-top: 16px;
		max-width: 26.5em;
		font-size: 1.125rem;
		color: #e3e5f2;
	}
	.rows {
		padding-top: clamp(24px, 3vw, 40px);
	}
	.row {
		display: grid;
		gap: 24px clamp(32px, 5vw, 72px);
		align-items: center;
		padding: clamp(28px, 3.6vw, 48px) 0;
		border-bottom: 1px solid var(--color-border-subtle);
	}
	.row p {
		margin-top: 10px;
	}
	.row.last {
		align-items: start;
		border: 0;
	}
	.goes strong {
		display: block;
		color: var(--color-text);
		font-weight: 600;
	}
	.goes p:first-child {
		margin-top: 0;
	}
	.goes p + p {
		margin-top: 16px;
	}

	.phone {
		display: grid;
		gap: 40px;
		align-items: center;
		padding-top: clamp(64px, 8vw, 120px);
	}
	.phones {
		display: flex;
		justify-content: center;
		gap: clamp(12px, 2vw, 28px);
	}
	.phones img {
		width: min(50%, 290px);
		height: auto;
		border: 1px solid var(--color-border);
		border-radius: clamp(18px, 2.4vw, 32px);
	}
	.phones img + img {
		margin-top: clamp(28px, 5vw, 72px);
		margin-bottom: calc(-1 * clamp(28px, 5vw, 72px));
	}

	.cost {
		padding-top: clamp(112px, 13vw, 200px);
	}
	.cost h2 {
		max-width: 15.0em;
	}
	.cost dl {
		margin: 0 0 16px;
		border-top: 1px solid var(--color-border);
	}
	.cost dl > div {
		display: grid;
		gap: 6px clamp(24px, 4vw, 56px);
		padding: 24px 0;
		border-bottom: 1px solid var(--color-border-subtle);
	}
	.cost dt {
		font-size: 1.25rem;
		font-weight: 600;
		letter-spacing: -0.015em;
	}
	.cost dd {
		margin: 0;
		max-width: 39.8em;
	}
	.cost .pay {
		color: var(--color-text);
		font-weight: 600;
	}

	.other,
	.asked {
		display: grid;
		gap: 28px clamp(32px, 6vw, 96px);
		padding-top: clamp(72px, 9vw, 136px);
	}
	.other ul {
		margin: 0;
		padding: 0;
		list-style: none;
	}
	.other li {
		max-width: 42.4em;
		font-size: 1.0625rem;
	}
	.other li + li {
		margin-top: 18px;
	}
	.other strong {
		color: var(--color-text);
		font-weight: 600;
	}
	details {
		border-bottom: 1px solid var(--color-border-subtle);
	}
	summary {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 20px;
		min-height: 60px;
		padding: 12px 0;
		font-size: 1.125rem;
		font-weight: 550;
		cursor: pointer;
		list-style: none;
	}
	summary::-webkit-details-marker {
		display: none;
	}
	summary::after {
		content: '';
		flex: none;
		width: 9px;
		height: 9px;
		margin-right: 6px;
		border-right: 2px solid var(--color-text-3);
		border-bottom: 2px solid var(--color-text-3);
		transform: translateY(-3px) rotate(45deg);
	}
	details[open] summary::after {
		transform: translateY(2px) rotate(225deg);
	}
	summary:hover {
		color: #fff;
	}
	details p {
		max-width: 42.4em;
		padding: 0 0 22px;
	}
	.asked .on {
		margin-top: 12px;
	}

	/* Where the night ends. */
	.get {
		margin-top: clamp(80px, 10vw, 152px);
		padding: clamp(120px, 12vw, 168px) 0 96px;
		background:
			linear-gradient(var(--color-page), transparent 42%),
			linear-gradient(90deg, rgb(20 24 54 / 0.86), rgb(20 24 54 / 0.66) 45%, transparent 64%),
			#1b2148 url('/art/harbor-dawn.webp') 72% 100% / auto 700px no-repeat;
		image-rendering: pixelated;
	}
	.get ul {
		display: grid;
		max-width: 620px;
		margin: 28px 0 20px;
		padding: 0;
		list-style: none;
		background: #11142a;
		border: 1px solid #5d6490;
		border-radius: 14px;
		overflow: hidden;
	}
	.get li + li {
		border-top: 1px solid #353b62;
	}
	.get li a {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 2px 16px;
		min-height: 64px;
		padding: 12px 20px;
		color: var(--color-text);
		text-decoration: none;
	}
	.get li a:hover {
		background: #1c2142;
	}
	.get li a:focus-visible {
		outline-offset: -3px;
		border-radius: 12px;
	}
	.get li strong {
		font-size: 1.125rem;
		font-weight: 600;
	}
	.get li span {
		color: #cdd1ea;
	}
	.get .mine a {
		background: var(--color-brand);
		color: var(--color-on-brand);
	}
	.get .mine span {
		color: #1b2148;
	}
	.get .mine a:hover {
		background: var(--color-brand-hover);
	}
	.get p {
		color: #e6e8f6;
	}
	.get p a {
		color: #d3dcff;
	}
	.help {
		padding-block: 24px;
	}

	@media (min-width: 961px) {
		.job.wide {
			display: grid;
			grid-template-columns: minmax(0, 4fr) minmax(0, 9fr);
			gap: clamp(32px, 4vw, 56px);
			align-items: center;
		}
		.pair {
			grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);
		}
		.split {
			grid-template-columns: minmax(0, 8fr) minmax(0, 5fr);
		}
		.split .words {
			order: 1;
		}
		.row {
			grid-template-columns: minmax(0, 5fr) minmax(0, 6fr);
		}
		.phone {
			grid-template-columns: minmax(0, 5fr) minmax(0, 7fr);
		}
		.cost dl > div {
			grid-template-columns: minmax(0, 3fr) minmax(0, 6fr) minmax(0, 3fr);
			align-items: baseline;
		}
		.other,
		.asked {
			grid-template-columns: minmax(0, 4fr) minmax(0, 8fr);
		}
		.other .on {
			grid-column: 2;
		}
	}
	/* Narrower, the words reach the moon: a darker ground under them. */
	@media (max-width: 1160px) {
		.hero::before {
			background:
				linear-gradient(transparent 60%, var(--color-page) 99%),
				linear-gradient(90deg, rgb(10 12 25 / 0.8), rgb(10 12 25 / 0.72) 58%, rgb(10 12 25 / 0.2) 84%),
				#0a0c19 url('/art/harbor-night.webp') 78% 100% / auto 870px no-repeat;
		}
		.get {
			background:
				linear-gradient(var(--color-page), transparent 36%),
				linear-gradient(90deg, rgb(20 24 54 / 0.84), rgb(20 24 54 / 0.8) 70%, rgb(20 24 54 / 0.3)),
				#1b2148 url('/art/harbor-dawn.webp') 55% 100% / auto 700px no-repeat;
		}
		.scene {
			min-height: 690px;
			background:
				linear-gradient(#0a0c19 170px, transparent 260px),
				#0a0c19 url('/art/harbor-asking.webp') 74% 100% / auto 520px no-repeat;
		}
	}
	@media (max-width: 640px) {
		.hero::before {
			height: 720px;
			background:
				linear-gradient(rgb(10 12 25 / 0.3), rgb(10 12 25 / 0.66) 34%, rgb(10 12 25 / 0.66) 70%, var(--color-page) 99%),
				#0a0c19 url('/art/harbor-night.webp') 68% 0 / auto 720px no-repeat;
		}
		.get {
			background:
				linear-gradient(var(--color-page), transparent 30%),
				linear-gradient(rgb(20 24 54 / 0.76), rgb(20 24 54 / 0.76)),
				#1b2148 url('/art/harbor-dawn.webp') 62% 100% / auto 700px no-repeat;
		}
		.actions .btn {
			flex: 1 1 150px;
		}
		.scene {
			min-height: 640px;
			background:
				linear-gradient(#0a0c19 250px, transparent 320px),
				#0a0c19 url('/art/harbor-asking.webp') 72% 100% / auto 390px no-repeat;
		}
	}
</style>
