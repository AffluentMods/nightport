<script>
	// Nightport beside one other app. Every line about the other app comes from the pages in
	// `sources`; when you change one, read them again and move REVIEWED.
	import { SITE_URL } from '$lib/site.js';

	/** @type {{ slug: 'orca' | 't3-code' }} */
	let { slug } = $props();

	const REVIEWED = 'December 31, 2026';

	/** What Nightport does, in the order of `rows`. */
	const OURS = [
		'Windows and Linux. macOS is not out yet.',
		'Android is on Google Play. iOS is coming soon.',
		'Claude Code, Codex and Antigravity, your own API keys, or a local model through Ollama.',
		'A chat can work in its own Git copy. Compare gives one task to two to four AIs, each in its own copy.',
		'Huddles: several models answer in rounds, read each other and write up the result.',
		'Free. GPL-3.0.'
	];
	const ROWS = ['Computers', 'Phone', 'AIs you can use', 'Separate copies', 'Stands out for', 'Price and license'];

	const APPS = {
		orca: {
			name: 'Orca',
			home: 'https://orca.dev/',
			description: 'Compare Nightport and Orca on platforms, phone apps, worktrees and price, then try both on fixing a duplicate order.',
			lead: 'Do you want models to argue about the plan, or a bot that picks up the ticket?',
			ours: ['You want a decision first', 'Give several models one goal, read where they disagree, then hand the plan to a chat to build.'],
			theirs: ['You want to delegate from where you talk', 'Ask a bot in Slack, Linear or GitHub to fix a bug, then open the work in Orca. It also has a Mac app and phone apps today.'],
			rows: [
				'macOS, Windows and Linux.',
				'iOS and Android apps are out.',
				'Claude Code, Codex and other coding agents, on your own subscriptions.',
				'Each agent works in its own Git worktree.',
				'Bots you can ask in Slack, Linear or GitHub, and a chat view or the raw command line for any agent.',
				'Free. MIT.'
			],
			sources: [['orca.dev', 'https://orca.dev/'], ['the Orca README', 'https://github.com/stablyai/orca']],
			trial: 'One click. Two orders.',
			steps: [
				'In a sample checkout, double-click Buy. Ask a Nightport huddle what happens if the first request succeeds but the browser times out.',
				'In either app, try a button lock in one copy and a server-side duplicate check in another. Replay the request. Which fix still works after a reload?'
			],
			shot: ['tab-huddles', 'Enlarge a Nightport huddle where three models agree on a plan']
		},
		't3-code': {
			name: 'T3 Code',
			home: 'https://t3.codes/',
			description: 'Compare Nightport and T3 Code on platforms, phone apps, worktrees and price, then try both on a code review you leave half finished.',
			lead: 'Do you want the reasoning kept beside the project, or your agents within reach from any device?',
			ours: ['You want to keep the reasoning', 'Notes and decisions stay in Markdown on your computer. Open the changes beside the chat and ask another model for a second opinion.'],
			theirs: ['You work from several devices', 'Follow agents on different computers from one place, including your phone. It also has a Mac app today.'],
			rows: [
				'macOS, Windows and Linux, and a web app.',
				'iOS and Android apps are out.',
				'Claude Code, Codex, OpenCode, Grok Build, Muse Code and Antigravity.',
				'A thread can have its own Git worktree and branch.',
				'One inbox for agents on several computers, with a terminal on your phone.',
				'Free. MIT source code.'
			],
			sources: [['t3.codes', 'https://t3.codes/'], ['the T3 Code documentation', 'https://github.com/pingdotgg/t3code/blob/main/docs/user/README.md']],
			trial: 'Resume a review tomorrow.',
			steps: [
				'Give each app the same small patch. Ask for the riskiest line and one test that would catch a mistake. Leave the review unfinished.',
				'Come back the next day. Can you find the exact concern? Time how long it takes to explain the decision to a fresh agent.'
			],
			shot: ['guide-changes', 'Enlarge a Nightport chat with its changed files open beside it']
		}
	};

	const app = $derived(APPS[slug]);
	const url = $derived(`${SITE_URL}/compare/${slug}`);
	const title = $derived(`Nightport vs ${app.name} | Compare AI coding workflows`);
</script>

<svelte:head>
	<title>{title}</title>
	<meta name="description" content={app.description} />
	<meta property="og:title" content={title} />
	<meta property="og:description" content={app.description} />
	<meta property="og:url" content={url} />
	<meta property="og:image" content={`${SITE_URL}/og-image.jpg`} />
	<link rel="canonical" href={url} />
</svelte:head>

<div class="container">
	<header class="page-head">
		<a href="/compare" class="eyebrow">All comparisons</a>
		<h1>Nightport vs {app.name}</h1>
		<p class="lead">{app.lead}</p>
	</header>

	<div class="pair">
		<section>
			<p class="who">Choose Nightport if</p>
			<h2>{app.ours[0]}</h2>
			<p>{app.ours[1]}</p>
			<a class="btn btn-primary" href="/download">Download Nightport</a>
		</section>
		<section>
			<p class="who">Choose {app.name} if</p>
			<h2>{app.theirs[0]}</h2>
			<p>{app.theirs[1]}</p>
			<a class="btn" href={app.home} rel="noopener noreferrer">Visit {app.name} <span aria-hidden="true">↗</span></a>
		</section>
	</div>

	<!-- On a phone each row folds into a block. The roles keep it a table for screen readers there. -->
	<h2 id="side">Side by side</h2>
	<!-- svelte-ignore a11y_no_redundant_roles -->
	<table role="table" aria-labelledby="side">
		<thead role="rowgroup">
			<tr role="row">
				<td role="cell"></td>
				<th role="columnheader" scope="col">Nightport</th>
				<th role="columnheader" scope="col">{app.name}</th>
			</tr>
		</thead>
		<tbody role="rowgroup">
			{#each ROWS as row, i (row)}
				<tr role="row">
					<th role="rowheader" scope="row">{row}</th>
					<td role="cell"><span class="cell-name" aria-hidden="true">Nightport</span>{OURS[i]}</td>
					<td role="cell"><span class="cell-name" aria-hidden="true">{app.name}</span>{app.rows[i]}</td>
				</tr>
			{/each}
		</tbody>
	</table>
	<p class="sources">
		Checked {REVIEWED} against <a href="/features">Nightport features</a>{#each app.sources as [label, href], i (href)}{i === app.sources.length - 1 ? ' and ' : ', '}<a {href} rel="noopener noreferrer">{label}</a>{/each}.
		Both apps change often, and your AI provider may still charge you.
	</p>

	<div class="trial">
		<div>
			<h2>{app.trial}</h2>
			<p class="who">Try both on the same task</p>
			<ol>
				{#each app.steps as step (step)}<li>{step}</li>{/each}
			</ol>
			<a href="/start">Set up Nightport with your AI</a>
		</div>
		<a href={`/media/${app.shot[0]}-2400.webp`}><img src={`/media/${app.shot[0]}-1600.webp`} alt={app.shot[1]} width="1600" height="1000" loading="lazy" /></a>
	</div>
</div>

<style>
	.pair {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 20px;
	}
	.pair section {
		display: grid;
		align-content: start;
		justify-items: start;
		gap: 10px;
		padding: clamp(22px, 3vw, 36px);
		border: 1px solid var(--color-border);
		border-radius: var(--radius-lg);
		background: var(--color-chrome);
	}
	.pair section:first-child {
		border-color: var(--color-brand-line);
		background: var(--color-raised);
	}
	.pair .btn {
		margin-top: 10px;
	}
	.who {
		color: var(--color-brand-text);
		font-size: 15px;
	}
	.pair p:not(.who),
	.trial li {
		color: var(--color-text-2);
		line-height: 1.65;
	}
	.pair h2,
	.trial h2,
	#side {
		font-size: clamp(1.4rem, 2vw, 1.75rem);
	}
	#side {
		margin: 64px 0 16px;
	}
	table {
		width: 100%;
		border-collapse: collapse;
		table-layout: fixed;
	}
	th,
	td {
		padding: 16px 24px 16px 0;
		border-bottom: 1px solid var(--color-border);
		text-align: left;
		vertical-align: top;
		line-height: 1.55;
	}
	tr > :first-child {
		width: 22%;
	}
	th {
		font-weight: 600;
	}
	td {
		color: var(--color-text-2);
	}
	.cell-name {
		display: none;
	}
	.sources {
		margin-top: 18px;
		color: var(--color-text-3);
		font-size: 14px;
	}
	.trial {
		display: grid;
		grid-template-columns: 2fr 3fr;
		align-items: center;
		gap: 6%;
		margin-top: 72px;
	}
	.trial .who {
		margin-top: 8px;
	}
	.trial ol {
		display: grid;
		gap: 12px;
		margin: 18px 0;
		padding-left: 1.3em;
	}
	img {
		display: block;
		width: 100%;
		height: auto;
		border: 1px solid var(--color-border);
		border-radius: var(--radius);
	}
	@media (max-width: 800px) {
		.pair,
		.trial {
			grid-template-columns: 1fr;
		}
		.trial {
			gap: 28px;
		}
	}
	@media (max-width: 640px) {
		table,
		tbody,
		tr,
		tbody th,
		td {
			display: block;
		}
		thead {
			display: none;
		}
		tbody tr {
			padding: 18px 0;
			border-bottom: 1px solid var(--color-border);
		}
		tbody th,
		tbody td {
			width: auto;
			padding: 0;
			border: 0;
		}
		tr > :first-child {
			width: auto;
		}
		tbody td {
			margin-top: 10px;
		}
		.cell-name {
			display: block;
			color: var(--color-text-3);
			font-size: 14px;
		}
	}
</style>
