<script>
	import { SITE_URL } from '$lib/site.js';

	const choices = [
		['Nightport', 'Keep decisions with the work', 'Ask several models to discuss a plan in a huddle, keep the decision in Markdown and review changes beside the chat. You can also connect a local model through Ollama.', '/features', 'Nightport features'],
		['Orca', 'Delegate from an issue or conversation', 'Ask a bot in Slack, Linear or GitHub to work on a pull request. Open the work in Orca to take over, switching between chat and the underlying CLI.', 'https://github.com/stablyai/orca', 'Orca features'],
		['T3 Code', 'Manage agents across computers', 'Connect subscriptions you already use and work with agents on different computers from one interface. Try this if you regularly move between machines.', 'https://t3.codes/', 'T3 Code overview'],
		['Vibe Kanban', 'Start from a task board', 'Prioritize issues, assign work and give an agent a workspace with a branch, terminal and development server. Review the diff and leave inline feedback.', 'https://github.com/BloopAI/vibe-kanban', 'Vibe Kanban overview'],
		['VS Code with Copilot', 'Stay close to your editor', 'Use the editor for hands-on changes and the agents interface for parallel sessions, worktrees and pull request review. Try this first if your team already works in VS Code.', 'https://code.visualstudio.com/docs/copilot/overview', 'VS Code documentation'],
		['Cursor', 'Mix code completion and agent work', 'Use Tab completion for small edits, then move a larger task into an agent workflow. Compare its worktrees and cloud agents if you often delegate longer changes.', 'https://cursor.com/docs', 'Cursor documentation'],
		['OpenAI desktop app', 'Keep Codex projects together', 'Move between parallel projects, create and review files and follow long-running tasks. Try this if you mostly use Codex and want to stay in OpenAI’s own app.', 'https://developers.openai.com/codex/app/', 'OpenAI documentation']
	];
</script>

<svelte:head>
	<title>Nightport vs Orca, T3 Code and other AI coding apps</title>
	<meta name="description" content="Compare Nightport with Orca, T3 Code, Vibe Kanban, VS Code, Cursor and OpenAI for everyday coding workflows." />
	<link rel="canonical" href={SITE_URL + '/compare'} />
</svelte:head>

<div class="container">
	<header class="page-head">
		<p class="eyebrow">Compare apps</p>
		<h1>Where does your work start?</h1>
		<p class="lead">A conversation, a ticket or a line of code? Pick the workflow you repeat every day and see which app makes it easiest.</p>
	</header>
	{#each choices as [name, task, detail, href, source], index}
		<article class:ours={index === 0}>
			<h2>{name}</h2>
			<div>
				<h3>{task}</h3>
				<p>{detail}</p>
				<a href={href}>{source} <span aria-hidden="true">↗</span></a>
			</div>
		</article>
	{/each}
	<p class="note">Reviewed December 29, 2026. These examples draw on each product’s documentation. Features overlap, and availability can vary by platform and plan.</p>
	<section>
		<h2>Try the same task in two apps.</h2>
		<p>Ask each to explain a small project, propose one change and wait for approval. Come back tomorrow. Can you find the reasoning, see what changed and ask a second model to review it?</p>
		<a class="btn btn-primary" href="/start">Set up Nightport with your AI</a>
		<a href="/docs/security">Review privacy and permissions</a>
	</section>
</div>

<style>
	.container { max-width:1024px }
	article { display:grid; grid-template-columns: minmax(160px,1fr) 2.3fr; gap:24px; padding:32px clamp(16px,3vw,36px); border-bottom:1px solid var(--color-border) }
	.ours { background:linear-gradient(110deg,var(--color-raised),var(--color-chrome)); border:1px solid var(--color-brand-line); border-radius:18px }
	h2 { font-size:1.55rem; line-height:1.22; letter-spacing:-.035em }
	h3 { font-size:1.12rem }
	p { color:var(--color-text-2); line-height:1.65; margin:8px 0 14px }
	.note { font-size:.9rem; color:var(--color-text-3); margin-top:20px }
	section { margin-top:56px; max-width:70ch }
	.btn { margin:8px 20px 8px 0 }
	@media(max-width:640px) { article { grid-template-columns:1fr; gap:12px } }
</style>
