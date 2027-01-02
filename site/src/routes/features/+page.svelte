<script>
	// /features: what a person can do with Nightport, each with what it can't do. Everything here has shipped; the
	// limits are the app's own guide (electron/shared/guide.ts). Pictures: the real app on a made-up project.
	import { COUNTS } from '$lib/counts.js';
	import Dawn from '$lib/components/Dawn.svelte';
	import HomeShot from '$lib/components/home/HomeShot.svelte';
	import { SITE_URL } from '$lib/site.js';
	import { HAD_IT_BEFORE, NEW_CHATS } from '$lib/newChats.js';

	/**
	 * @type {{ id: string, title: string, short: string, text: string, can: string[], cant: string[], more: [string, string],
	 *   shot?: { name: string, sizes: [number, number][], narrow?: [number, number], alt: string } }[]}
	 */
	const WANTS = [
		{
			id: 'models',
			short: 'Use the AI you have',
			title: 'Use the AI you already have, or a free one',
			text: 'Press Sign in, finish in your browser, and Nightport says hello to the AI to see that it answers. A plan you pay for works here as it is. Nightport never sees your password.',
			can: [
				'Use Claude, ChatGPT and Gemini on your own plan, through the maker’s own program on your computer.',
				'Have Nightport set up a free AI on your computer, about 6 GB for the small one. What you write to it stays there.',
				'Use an API key from Anthropic, OpenAI, Google, OpenRouter or a compatible service, or your own server. Keys are encrypted on your computer.',
				'Make your own version of an AI, such as “Careful reviewer”: a name, how hard it thinks and what it should always do.',
				'Keep a work and a private account of Claude or ChatGPT side by side.'
			],
			cant: [
				'The free AI and a chat on a key only read your files, and only after you allow it. They can’t change them.',
				'The free AI needs 8 GB of memory or more, and is weaker than the paid ones on big jobs.',
				'Gemini has room for one account on a computer.'
			],
			more: ['/docs/guide/start#connect-ai', 'How to connect one'],
			shot: {
				name: 'accounts',
				sizes: [[698, 360], [1396, 720]],
				narrow: [700, 640],
				alt: 'Your AIs in Settings: Claude, ChatGPT and Gemini, each with a made-up account that is ready.'
			}
		},
		{
			id: 'change',
			short: 'Change something',
			title: 'Change something in your project',
			text: 'Say what is wrong or what you want. The AI works in the folder you picked. Changes then says what happened to each file, with the code one press away.',
			can: [
				'Keep the changes, or undo one file or all of it. This works with and without Git.',
				'Open Preview to see your page or app beside the chat, and point at the part that should be different.',
				'Write a comment on any line and send all your comments in one message.',
				'Give a chat its own copy of a Git project, and merge it when you like it.',
				'Open a pull request on GitHub, and have the chat fix the checks that failed.'
			],
			cant: [
				'Saving a version you can find later, and a chat’s own copy, need Git. Without it, the page shows what the last answer changed.',
				'Pull requests work with GitHub only, through GitHub’s own gh program.',
				'Files open to read. To type in one yourself, use your own editor.'
			],
			more: ['/docs/guide/projects#changes', 'How to check changes'],
			shot: {
				name: 'job-change',
				sizes: [[936, 668], [1500, 1068]],
				narrow: [700, 1308],
				alt: 'A chat with Claude that ends with both tests passing. Beside it, what changed in units.ts, with its lines in red and green and the buttons Keep and Undo.'
			}
		},
		{
			id: 'undo',
			short: 'Take it back',
			title: 'Take back what an AI changed',
			text: 'Nightport keeps a copy of your files before Claude, ChatGPT or Gemini changes them, in any folder. “Undo to an earlier point”, in the chat’s menu, shows what would go back before it does anything.',
			can: [
				'Go back to any earlier point of a chat, or put back a single file.',
				'Take the undo back too: how your files are now is saved first.',
				'Undo from your phone, once you turned on “Answer from anywhere” for it on the computer.',
				'Choose how long copies stay and how much room they take, and delete them, in Settings.'
			],
			cant: [
				'It can’t reach what a command changed outside the project’s folder, or what was sent or published online.',
				'Files that hold keys by their name, such as .env, are never copied. When something has no copy, the app says so.',
				'Copies stay 30 days and take 5 GB at most for all projects together, unless you change that.'
			],
			more: ['/docs/guide/chats#bring-back', 'How to bring something back'],
			shot: {
				name: 'undo',
				sizes: [[1064, 792]],
				alt: 'Undo to an earlier point: the two files that go back, and the buttons Cancel and Undo to here.'
			}
		},
		{
			id: 'control',
			short: 'Stay in charge',
			title: 'Decide how much it may do',
			text: `A button under the message box says how much a chat does by itself. The choices are not the same for every AI. ${NEW_CHATS} ${HAD_IT_BEFORE}`,
			can: [
				'Claude: “Asks first” shows each change and command and waits for your yes. “Asks when it matters” changes files by itself and still asks before commands. “Looks only” changes nothing.',
				'ChatGPT: “Stays in the folder” or “Looks only”.',
				'Read on each card what the AI wants, whether it can be undone, why it asks, and the exact command. Say no with a reason, and the AI gets it.',
				'See everything that waits for you, from every chat, on one page: Needs you.'
			],
			cant: [
				'ChatGPT can’t stop to ask you. It writes only in the folder your project is in, in the chat’s own folder and in temporary folders, but on Windows its commands can still delete files outside them.',
				'Gemini has one choice, “Works without asking”. It changes files and runs commands without asking, deletes included. It asks only before it writes a file outside the folder your project is in.',
				'Nightport goes by what a command says. It can miss what a script does inside.'
			],
			more: ['/docs/guide/chats#permissions', 'What each AI may do'],
			shot: {
				name: 'ask',
				sizes: [[904, 372], [1400, 576]],
				narrow: [700, 776],
				alt: 'A card in the chat: Claude wants to check that it still works. It says what can be undone, why it asks and the exact command, with the buttons No, and say why, and Run the tests.'
			}
		},
		{
			id: 'together',
			short: 'Ask more than one',
			title: 'Get more than one opinion',
			text: 'With Talk it over, two to six AIs answer the same question, read each other and answer again, until they agree or the time is up. You see who agrees, and what is still open. It was called Huddle.',
			can: [
				'Write to them while they talk, or settle the open point yourself.',
				'Have one of them disagree on purpose, to test the others.',
				'Press Build it at the end, to go on with the answer in a chat.'
			],
			cant: [
				'It stops after 30 minutes or 8 rounds. You can give it more time.',
				'Each AI uses its own plan or key, so asking three uses three.',
				'That they agree doesn’t make it true. It is still yours to check.'
			],
			more: ['/docs/guide/together#huddle', 'How they talk it over'],
			shot: {
				name: 'huddle',
				sizes: [[826, 672], [1240, 1010]],
				narrow: [606, 1438],
				alt: 'Claude, GPT and Gemini talking over an offline plan. All three agree, and the answer is on top.'
			}
		},
		{
			id: 'compare',
			short: 'Try it side by side',
			title: 'Give several the same job, and keep the best',
			text: 'Two to four AIs make their own version of the same job, each in its own copy of your project. You read what each one changed, side by side, and keep one. It was called Compare.',
			can: [
				'Have each one run the tests when it is done, and see whose passed.',
				'Put the one you picked in your project with one button.',
				'Add one more AI to the same job later.'
			],
			cant: [
				'The project has to use Git and have at least one commit. Changes you haven’t committed aren’t seen.',
				'Only Claude, ChatGPT and Gemini can take part.'
			],
			more: ['/docs/guide/together#compare', 'How to try it side by side'],
			shot: {
				name: 'compare',
				sizes: [[832, 648], [1500, 1168]],
				narrow: [700, 1286],
				alt: 'Try it side by side: a job about finding a city by name, the project Skylark, and two AIs picked, Claude and ChatGPT.'
			}
		},
		{
			id: 'team',
			short: 'Hand over more',
			title: 'Hand over something bigger',
			text: 'With Split the work, one chat leads. It splits the job into tasks, gives them to the others, and checks each result before it counts as done. It was called Team, Hivemind and Crew.',
			can: [
				'Read the plan first, and change it before anything is built.',
				'Have up to 20 others in a team, eight of them working at the same time.',
				'Follow it on one page, and stop one of them or all.',
				'Have the team pause when a weekly plan gets as full as you say.'
			],
			cant: [
				'Only Claude, ChatGPT and Gemini can lead or build. The free AI and chats on a key can’t change files.',
				'Eight AIs at once use up your plans quickly.',
				'After a restart a team waits until you press Go on.'
			],
			more: ['/docs/guide/together#team', 'How to set up a team'],
			shot: {
				name: 'job-team',
				sizes: [[806, 676], [1300, 1090]],
				narrow: [700, 1374],
				alt: 'The lead chat reports that all three tasks are done. Under it, the list: three tasks, two builders called Storage and Wording, all done.'
			}
		},
		{
			id: 'knowledge',
			short: 'Not repeat yourself',
			title: 'Stop explaining the same thing twice',
			text: 'The Library has what your AIs remember: who you are, what they must never do, and facts about each project. Your notes are plain Markdown files on your computer, and chats can search them.',
			can: [
				'Read and forget what they remember, and say yes or no to what a chat wants to add.',
				`Look something up in ${COUNTS.guides} built-in guides about building software and games, as your chats do.`,
				`Use the ${COUNTS.skills} skills that come with it, such as planning first or fixing a bug, or write your own.`,
				'See your projects, chats and notes as a map. It was called the Brain.',
				'Connect other tools through tool servers (MCP).'
			],
			cant: [
				'What a chat finds in your notes goes to the company behind that AI, unless the AI runs on your computer.',
				'A chat asks before it changes what it knows about you, but ChatGPT can’t always ask. The version before is kept.',
				'A built-in guide can be out of date. Each one shows when it was last checked, and its sources.'
			],
			more: ['/docs/guide/knowledge', 'What the AIs know'],
			shot: {
				name: 'find',
				sizes: [[822, 342], [1500, 624]],
				narrow: [700, 878],
				alt: 'The Library: a search box, and under it What they remember, Skills, Guides and the map of your work.'
			}
		},
		{
			id: 'later',
			short: 'Have it done later',
			title: 'Have it done later',
			text: 'Write when and what in plain words: “Every Monday at 9:00, build the app and tell me what broke.” You check it before it is saved.',
			can: [
				'Send a message into a chat once, or again and again.',
				'Say whether a job only looks or may also change files.',
				'Keep the computer awake while a chat works.'
			],
			cant: [
				'It runs only while Nightport is open. What was missed goes out when you open it again.',
				'Nothing runs on a server of ours, so a computer that is off does nothing.'
			],
			more: ['/docs/guide/tools#reminders', 'How to set one'],
			shot: {
				name: 'schedules',
				sizes: [[1064, 1104]],
				narrow: [700, 990],
				alt: 'New schedule: “Every Monday at 9:00, tell me what changed in the project last week”. Under it, when it runs, who does it, and whether it may change files.'
			}
		},
		{
			id: 'games',
			short: 'Make a game',
			title: 'Make a game',
			text: 'For Unreal, Unity and Godot, Nightport has the engine on your computer build and test the game, and names each error by file and line.',
			can: [
				'Run that check after every change, and send the errors back to the chat that made them.',
				'Set up a team for a game: one plans, others build, review and play it.',
				'Say first what has to be shown before something counts as done.',
				'Look at a Roblox project, and turn on checks for it.'
			],
			cant: [
				'The engine has to be installed on your computer.',
				'For Roblox it checks the project’s files. Playing it in Studio is a separate test.',
				'Whether it is fun is still yours to say.'
			],
			more: ['/docs/guide/projects#game-checks', 'How the checks work']
		},
		{
			id: 'devices',
			short: 'Phone and browser',
			title: 'Use it from your phone, and in your browser',
			text: 'Scan a code to pair the Android app with your computer. And with the browser extension, a chat can read pages and fill things in, in your own Chrome, Edge or Brave.',
			can: [
				'Say yes or no to what waits for you, with a reason if you like, read the chats and start new ones.',
				'Read what a chat changed, and keep it or undo it if your computer lets this phone.',
				'Chat on the phone alone, on your own API keys.',
				'Point at one part of a web page and have a chat look at it.'
			],
			cant: [
				'There is no iPhone app yet. iOS is coming soon.',
				'The phone reaches your computer on your home network, or from anywhere with Tailscale. Our own relay isn’t open yet.',
				'The computer has to be on, with Nightport open.',
				'The extension is off until you pair it. In a chat on Auto, your first yes covers every page until that chat closes.'
			],
			more: ['/docs/guide/anywhere#phone', 'How to pair a phone']
		}
	];

	const ALSO = [
		['Practice first', 'Ask for a change on made-up files, look at it, keep it and take it back. It takes about a minute, and no AI is connected.'],
		['A backup you can put back', 'One file with your chats, notes, settings and colors. Never in it: keys, sign-ins, the files and pictures of chats, and your projects. It is not encrypted, so keep it somewhere safe.'],
		['Ask Nightport', 'A box at the top for questions about the app. It can change a setting or set something up for you, and shows what it will do first.'],
		['A terminal under the chat', 'Your own shell in the chat’s folder. One button puts what it printed into the message box. Chats have no way into it.'],
		['Project checks', 'Run the project’s own type check, lint, tests and build, and see what failed by file and line. It asks you each time.'],
		['Two chats side by side', 'Open chats are tabs, and two can share the window. Snooze one until later.'],
		['Talk instead of typing', 'On Windows and Linux your voice can become text on your own computer, offline, after one download of about 200 MB. With a key it works on any system.'],
		['Quick question', 'A question from anywhere on your computer, with a keyboard shortcut and a piece of your screen if you like.'],
		['Hide names', 'For a screenshot or a stream: made-up names take the place of your projects, folders and accounts.'],
		['Help that takes you there', 'Write what you want to do and get the steps, with a button that opens the right page.'],
		['Dark or light', 'Seven dark themes and a light one, three text sizes and two densities.'],
		['Simple to start with', 'A new install shows four places. More, at the bottom of the sidebar, shows the rest, and everything has its old name in the search.'],
		['Updates', 'It looks for a new version every six hours, checks its signature, and goes in when you restart.']
	];
</script>

<svelte:head>
	<title>Features: Nightport</title>
	<meta
		name="description"
		content="What you can do with Nightport, with a picture of each and what it can’t do: use the AI plans you have, change a project, ask several AIs, hand work to a team, and stay in charge."
	/>
	<link rel="canonical" href={`${SITE_URL}/features`} />
</svelte:head>

<div class="container">
	<header class="page-head">
		<h1>What you can do with it, and what you can’t</h1>
		<p class="lead">Every picture is the real app, on a made-up weather project called Skylark.</p>
		<nav aria-label="On this page">
			{#each WANTS as w (w.id)}<a href={`#${w.id}`}>{w.short}</a>{/each}
			<a href="#comfort">And the small things</a>
		</nav>
	</header>

	{#each WANTS as w (w.id)}
		<section class="want" id={w.id} aria-labelledby={`${w.id}-title`}>
			<div class="top" class:plain={!w.shot && w.id !== 'devices'}>
				<div class="words">
					<h2 id={`${w.id}-title`}>{w.title}</h2>
					<p class="say">{w.text}</p>
				</div>
				{#if w.shot}
					<HomeShot name={w.shot.name} sizes={w.shot.sizes} narrow={w.shot.narrow} show="740px" alt={w.shot.alt} />
				{:else if w.id === 'devices'}
					<div class="phones">
						<img src="/media/home/phone-home-620.webp" width="620" height="1342" loading="lazy" alt="The phone app’s Home: Claude wants to delete the build folder and run more, a talk is finished, and a chat is at work." />
						<img src="/media/home/phone-ask-620.webp" width="620" height="1342" loading="lazy" alt="The question in full on the phone: the exact command, that Undo can’t bring it back, and where, with the buttons No, and say why, and Delete build and go on." />
					</div>
				{/if}
			</div>
			<div class="lists">
				<div>
					<h3>What you can do</h3>
					<ul>{#each w.can as c (c)}<li>{c}</li>{/each}</ul>
				</div>
				<div>
					<h3>What it can’t do</h3>
					<ul>{#each w.cant as c (c)}<li>{c}</li>{/each}</ul>
				</div>
			</div>
			<p class="on"><a href={w.more[0]}>{w.more[1]}</a></p>
		</section>
	{/each}

	<section class="want" id="comfort" aria-labelledby="comfort-title">
		<h2 id="comfort-title">And the small things</h2>
		<dl>
			{#each ALSO as [name, text] (name)}
				<div>
					<dt>{name}</dt>
					<dd>{text}</dd>
				</div>
			{/each}
		</dl>
		<p class="on"><a href="/docs">The whole guide</a> <a href="/compare">How other apps compare</a></p>
	</section>
</div>

<Dawn />

<style>
	nav {
		display: flex;
		flex-wrap: wrap;
		gap: 0 26px;
		margin-top: 26px;
	}
	nav a {
		display: inline-flex;
		align-items: center;
		min-height: 44px;
	}
	.want {
		padding: clamp(48px, 6vw, 88px) 0 clamp(28px, 3vw, 40px);
		border-top: 1px solid var(--color-border);
		scroll-margin-top: 64px;
	}
	h2 {
		font-size: clamp(1.75rem, 1.3rem + 1.5vw, 2.5rem);
		line-height: 1.12;
		letter-spacing: -0.035em;
	}
	.say {
		margin-top: 14px;
	}
	.top {
		display: grid;
		gap: 28px clamp(32px, 4vw, 56px);
		align-items: center;
	}
	.lists {
		display: grid;
		gap: 28px clamp(32px, 4vw, 56px);
		margin: clamp(28px, 3vw, 44px) 0 12px;
	}
	h3 {
		font-size: 1rem;
	}
	ul {
		margin: 10px 0 0;
		padding-left: 1.15em;
		color: var(--color-text-2);
	}
	li {
		max-width: 38em;
	}
	li + li {
		margin-top: 8px;
	}
	li::marker {
		color: var(--color-text-3);
	}
	.phones {
		display: flex;
		justify-content: center;
		gap: clamp(12px, 2vw, 28px);
	}
	.phones img {
		width: min(50%, 250px);
		height: auto;
		border: 1px solid var(--color-border);
		border-radius: clamp(18px, 2.4vw, 30px);
	}
	dl {
		display: grid;
		gap: 26px clamp(32px, 4vw, 56px);
		margin: 32px 0 20px;
	}
	dt {
		font-weight: 600;
	}
	dd {
		max-width: 38em;
		margin: 4px 0 0;
		color: var(--color-text-2);
	}
	@media (min-width: 701px) {
		.lists,
		dl {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	@media (min-width: 961px) {
		.top:not(.plain) {
			grid-template-columns: minmax(0, 4fr) minmax(0, 7fr);
		}
	}
</style>
