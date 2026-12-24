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
					name: 'Needs you',
					text: 'Anything a chat is waiting on you for, a step to allow or a note to approve, shows up in one place, one card each. Nothing moves until you answer.'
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
					text: 'Give your Claude Code, Codex and Antigravity chats skills you write once, and connect tool servers (MCP), with sign-in for the services that need one.'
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
					name: 'Away from home, with Pro',
					text: 'The relay lets your phone reach your computer from anywhere, end-to-end encrypted so the relay can\'t read it, and wakes your phone when a chat needs you. Pro isn\'t on sale yet.'
				},
				{
					name: 'The browser extension',
					text: 'Off by default. Pair it once and your Claude Code, Codex and Antigravity chats can use your browser, in a tab group of their own. They ask before they open or act on a site you haven\'t listed. A chat on Auto asks once, and after your yes it can use any page until the chat closes.'
				}
			]
		},
		{
			id: 'comfort',
			title: 'Everyday comfort',
			items: [
				{
					name: 'Speech to text and Quick Ask',
					text: 'Talk instead of typing in the message box, with your own OpenAI key or a speech server you run, and ask a quick question from anywhere with a keyboard shortcut.'
				},
				{
					name: 'Recording mode',
					text: 'For a screenshot, a stream or a demo: Nightport shows stand-ins for project, folder and chat names, paths and accounts.'
				},
				{
					name: 'Dark themes',
					text: 'Seven dark themes and two densities, all checked for readable contrast.'
				},
				{
					name: 'Signed updates',
					text: 'Nightport checks this site for a new version about once a day, downloads it in the background (about 110 MB) and tells you. The update is signed and checked first, and nothing is installed until you choose Install.'
				}
			]
		}
	];
</script>

<svelte:head>
	<title>Features: Nightport</title>
	<meta
		name="description"
		content="What Nightport does: Claude Code, Codex, Antigravity and API keys in one app, profiles and crews, huddles, notes and memory, the Brain, reminders, the phone apps and the browser extension."
	/>
	<link rel="canonical" href={`${SITE_URL}/features`} />
</svelte:head>

<div class="container doc">
	<header class="intro">
		<h1>Features</h1>
		<p class="lead">
			Everything below is free in Nightport. What your models charge is between you and their providers.
			Only the relay for your phone away from home needs <a href="/pricing">Pro</a>.
		</p>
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
		<a class="btn" href="/docs">Getting started</a>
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
</style>
