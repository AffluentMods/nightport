<script>
	// /features: what Nightport does, one page. Each entry is something that has shipped;
	// nothing here is planned work except where it says "coming soon".
	import { SITE_URL } from '$lib/site.js';
	import Art from '$lib/components/Art.svelte';

	/** Pictures for two of the groups: a decoration, so the words carry everything. */
	const ART = /** @type {Record<string, { name: string, widths: number[], width: number, height: number, pos: string }>} */ ({
		together: { name: 'huddle-table', widths: [700, 1200], width: 2048, height: 2048, pos: '50% 50%' },
		knowledge: { name: 'brain', widths: [900, 1600], width: 2496, height: 1664, pos: '50% 50%' }
	});

	/** @type {{ id: string, title: string, items: { name: string, text: string }[] }[]} */
	const sections = [
		{
			id: 'models',
			title: 'Your models',
			items: [
				{
					name: 'The plans you already have',
					text: 'Nightport uses Claude Code, OpenAI\'s Codex and Google\'s Antigravity if you have them installed and signed in, so the subscriptions you pay for work here as they are. Nightport never reads or copies those sign-ins.'
				},
				{
					name: 'Or your own keys',
					text: 'Anthropic, OpenAI, Google Gemini, OpenRouter or any OpenAI-compatible service, on API keys encrypted with your operating system\'s own protection. And Ollama on your own computer, with no key at all.'
				},
				{
					name: 'Profiles and crews',
					text: 'A profile is a model the way you use it, with its own name, plain shape and color, so five keys for one provider are five profiles you tell apart at a glance. A crew is a saved, ordered group of up to eight profiles.'
				}
			]
		},
		{
			id: 'together',
			title: 'Models working together',
			items: [
				{
					name: 'Huddles',
					text: 'Start a huddle and several models talk a question through in rounds, seeing each other\'s answers, until they agree or the time is up. You can write into it at any point, pause it or stop it. The rounds run for up to 30 minutes, with 30 more if you want them, and then it waits for you to end it.'
				},
				{
					name: 'Teams',
					text: 'Put a team on a project, a game for example. One chat leads: it splits the work, hands each part to a chat that is free, and checks what comes back. The others build in the same folder, never two at once in the same files. Its chats are Claude Code, Codex or Antigravity ones, since they have to change files.'
				},
				{
					name: 'One chat leads each project',
					text: 'The sidebar has one row for each project. Press it and you are in the chat that leads it, and the arrow shows the rest. With each message you send, the lead hears in a few lines what the other chats finished, and it can ask them for more. What needs your OK in any of them shows on the row.'
				},
				{
					name: 'Set up a workspace',
					text: 'Nightport sees whether a project is an app, a site, a server, a game, VR, AI or data work, and suggests chats with the right jobs and what they need to know. You read every change first and leave out what you don\'t want, and a setup can be taken back.'
				},
				{
					name: 'Project checks',
					text: 'Run a project\'s own type check, lint, tests and build from Nightport, and see what failed by file and line. It shows the exact commands and asks you each time.'
				},
				{
					name: 'Tabs, and two chats side by side',
					text: 'The chats you have open are tabs at the top, and two of them can share the window, each with its own message box. The sidebar can show only the ones that are working or need you, and a chat can be snoozed until later.'
				},
				{
					name: 'Tasks',
					text: 'One page with what every AI is doing now, what waits to start and what finished today. Stop one of them, or all of them.'
				},
				{
					name: 'Compare models',
					text: 'Give one task to two to four AIs, each in its own copy of your project. See what each one changed, keep the best and drop the rest.'
				},
				{
					name: 'A terminal under the chat',
					text: 'A real shell in the chat\'s own folder, with several tabs. Run your own commands beside the work, and put what they print into the message box with one button. Chats have no way into it.'
				},
				{
					name: 'A copy of the project per chat',
					text: 'Let a chat work in its own copy of a Git project, then review, merge or discard what it changed. Checkpoints put files back to how they were before a message.'
				},
				{
					name: 'Changes and pull requests',
					text: 'See every file a chat changed, line by line, in one column or side by side. Write comments on the lines and send them to the chat in one message, then commit the work or put it back. Open a pull request on GitHub from the same place, watch its checks and reviews, and send them back to the chat to fix.'
				},
				{
					name: 'Needs you',
					text: 'Anything a chat is waiting on you for, a step to allow or a note to approve, shows up in one place, with the whole command and the files. Risky ones carry a label that comes from fixed rules, never from the AI. That step waits until you answer.'
				},
				{
					name: 'Ask Nightport',
					text: 'A box in the top bar for questions about Nightport itself. It can change a setting or set something up for you, and shows you what it will do before it does it.'
				},
				{
					name: 'Reminders and schedules',
					text: 'Have a message go into a chat later, once or on a schedule. They go while Nightport is open, and one missed while it was closed goes as soon as it opens.'
				}
			]
		},
		{
			id: 'knowledge',
			title: 'What your models know',
			items: [
				{
					name: 'Development guides',
					text: 'Browse Knowledge in the Brain or ask a chat to look up a specific section. Check the sources and review dates before relying on changing platform requirements.'
				},
				{
					name: 'Roblox projects',
					text: 'Preview a game before enabling Roblox checks. Add the optional knowledge pack separately. Static checks can flag problems in project files, but playing in Studio still takes a separate test.'
				},
				{
					name: 'Notes in plain Markdown',
					text: 'Every chat has a folder on your computer with its transcript, your notes, the files you attach and what the models make. Your notes are plain Markdown files you own, and Claude Code, Codex, Antigravity and the built-in Ollama can search them.'
				},
				{
					name: 'Memory and rules',
					text: 'Two short files every chat starts with: who you are and how you like to work, and what every model must and must not do. A model asks you before it changes one, though Codex can\'t always ask. The version before is kept.'
				},
				{
					name: 'The Brain',
					text: 'Your projects, chats and notes drawn as one map, to see how they connect and what was active when.'
				},
				{
					name: 'Skills and tool servers',
					text: 'Nightport comes with 35 skills, such as planning first, fixing a bug and reviewing changes, and your Claude Code, Codex and Antigravity chats find the one that fits. Write your own beside them, and connect tool servers (MCP), with sign-in for the services that need one.'
				}
			]
		},
		{
			id: 'games',
			title: 'Making games',
			items: [
				{
					name: 'Checks by the game\'s own engine',
					text: 'For Unreal, Unity and Godot. Nightport compiles, validates and tests the game with the engine on your computer, and names each error by file and line. It can do that after every change and send the errors back to the chat that made it.'
				},
				{
					name: 'A team for a game',
					text: 'A lead that plans, and others for gameplay, the world, review and playtesting. You read the plan before anything is built. Any folder can be a game, an empty one too. Whether it is fun is still yours to say.'
				},
				{
					name: 'Proof before it counts as done',
					text: 'What the work has to show is written down first: a check by the engine, a picture of it running, the speed it holds or your own word. The page says who each yes comes from, and names what could not be shown here.'
				},
				{
					name: 'Shared assets',
					text: 'One folder on your computer for pictures, models, sounds and videos that all your local chats can use. They copy from it into the project, and are told never to change what is there.'
				}
			]
		},
		{
			id: 'devices',
			title: 'Your phone and your browser',
			items: [
				{
					name: 'Phone apps, coming soon',
					text: 'Free Android and iOS apps that chat on your own keys, and pair with your computer by QR code to follow and drive its chats, on your home network or your own Tailscale.'
				},
				{
					name: 'Away from home, coming later',
					text: 'The relay lets your phone reach your computer from anywhere, end-to-end encrypted so the relay can\'t read it, and wakes your phone when a chat needs you. It will be free.'
				},
				{
					name: 'The browser extension',
					text: 'Off by default. Pair it once and your Claude Code, Codex and Antigravity chats can use your browser, in a tab group of their own. They ask before they open or act on a site you haven\'t listed. A chat on Auto asks once, and after your yes it can use any page until the chat closes. You can also ask about the page you have open yourself, or point at one part of it for a chat to look at.'
				}
			]
		},
		{
			id: 'comfort',
			title: 'Everyday comfort',
			items: [
				{
					name: 'Help that takes you there',
					text: 'Write what you want to do and get the steps, with a button that opens the right page and keeps the steps beside it. A one minute tour shows where everything is.'
				},
				{
					name: 'Speech to text and Quick Ask',
					text: 'Talk instead of typing in the message box. From version 1.6.0 it can run on your own computer (Windows and Linux), offline and without a key, after one download. Your own OpenAI key or a speech server you run works too. And ask a quick question from anywhere with a keyboard shortcut.'
				},
				{
					name: 'Recording mode',
					text: 'For a screenshot, a stream or a demo: Nightport shows stand-ins for project, folder and chat names, paths and accounts.'
				},
				{
					name: 'Your own keys, and a computer that stays awake',
					text: 'Ctrl+/ shows every keyboard shortcut, and you can choose other keys for them. While a chat works, your computer doesn\'t go to sleep, so a long job can finish. One press turns that off.'
				},
				{
					name: 'Dark themes',
					text: 'Seven dark themes and two densities, all checked for readable contrast.'
				},
				{
					name: 'Signed updates',
					text: 'Nightport looks for a new version every six hours, downloads it in the background (about 110 MB) and checks its signature. Restart to update when it suits you, or let it go in when you quit.'
				}
			]
		}
	];
</script>

<svelte:head>
	<title>Features: Nightport</title>
	<meta
		name="description"
		content="What Nightport does: Claude Code, Codex, Antigravity and API keys in one app, profiles and crews, huddles, one chat that leads each project, notes and memory, the Brain, reminders, the phone apps and the browser extension."
	/>
	<link rel="canonical" href={`${SITE_URL}/features`} />
</svelte:head>

<div class="container doc">
	<header class="intro">
		<p class="eyebrow">Features</p>
		<h1>From the first idea to the final review.</h1>
		<p class="lead">
			Choose your models, bring them into a project and decide what they can access.
		</p>
		<nav aria-label="Feature groups" class="jump">{#each sections as s (s.id)}<a href={'#'+s.id}>{s.title}</a>{/each}</nav>
	</header>

	{#each sections as s (s.id)}
		<section class="group" aria-labelledby={s.id}>
			<div class="group-head">
				<h2 id={s.id}>{s.title}</h2>
				{#if ART[s.id]}
					{@const a = ART[s.id]}
					<div class="group-art" style="--pos: {a.pos}">
						<Art name={a.name} widths={a.widths} width={a.width} height={a.height} sizes="300px" />
					</div>
				{/if}
			</div>
			<dl>
				{#each s.items as item (item.name)}
					<div class="item">
						<dt>{item.name}</dt>
						<dd>{item.text}</dd>
					</div>
				{/each}
			</dl>
		</section>
	{/each}

	<div class="next">
		<a class="btn btn-primary" href="/download">Download Nightport</a>
		<a class="btn" href="/docs">Your first ten minutes</a>
	</div>
</div>

<style>
	.intro {
		max-width: var(--prose);
		margin-bottom: 24px;
		display: grid;
		gap: 14px;
	}
	.group {
		padding: 40px 0 8px;
		border-top: 1px solid var(--color-border-subtle);
		margin-top: 32px;
	}
	.group-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 24px;
	}
	.group-art {
		flex: none;
		width: clamp(150px, 22vw, 280px);
		aspect-ratio: 3 / 2;
		-webkit-mask-image: radial-gradient(56% 56% at 50% 50%, #000 30%, transparent 100%);
		mask-image: radial-gradient(56% 56% at 50% 50%, #000 30%, transparent 100%);
	}
	.group-art :global(img) {
		display: block;
		width: 100%;
		height: 100%;
		object-fit: cover;
		object-position: var(--pos);
	}
	.group h2 {
		font-size: 1.5rem;
		margin-bottom: 8px;
	}
	dl {
		margin: 0;
	}
	.item {
		display: grid;
		grid-template-columns: minmax(0, 1fr) minmax(0, 2fr);
		gap: 8px 48px;
		padding: 18px 0;
	}
	.item + .item {
		border-top: 1px solid var(--color-border-subtle);
	}
	dt {
		font-weight: 600;
	}
	dd {
		margin: 0;
		color: var(--color-text-2);
		max-width: var(--prose);
	}
	@media (max-width: 720px) {
		.item {
			grid-template-columns: 1fr;
		}
	}
	.next {
		display: flex;
		flex-wrap: wrap;
		gap: 12px;
		margin-top: 48px;
	}

	.jump { display:flex; flex-wrap:wrap; gap:8px; margin-top:28px }
	.jump a { text-decoration:none; font-size:14px; border:1px solid var(--color-border); padding:8px 14px; border-radius:24px; background:var(--color-chrome) }
	.jump a:hover { background:var(--color-overlay); color:white }
	.group h2 { scroll-margin-top:100px }
</style>
