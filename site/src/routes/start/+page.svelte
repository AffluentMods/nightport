<script>
	import GetHelp from '$lib/components/GetHelp.svelte';
	import { SITE_URL } from '$lib/site.js';
	import { GUIDE, guideHref } from '$lib/guide.js';
	import { prompt, handoff } from '$lib/assistant.js';
</script>

<svelte:head>
	<title>Set up Nightport with your AI</title>
	<meta name="description" content="Copy a setup prompt for your AI. Connect one model, bring your workflow into Ask Nightport and browse the desktop help library." />
	<link rel="canonical" href={SITE_URL + '/start'} />
	<script src="/copy.js" defer></script>
</svelte:head>

<div class="container">
	<header class="page-head">
		<p class="eyebrow">Guided setup</p>
		<h1>Start with the AI you already use.</h1>
		<p class="lead">Give your AI the prompt below. It’ll explain Nightport, ask what you use and help you connect your first model.</p>
	</header>
	<div class="steps">
		<section class="box">
			<div class="row">
				<h2>Your setup prompt</h2>
				<button class="btn btn-primary" hidden data-copy={prompt} aria-live="polite">Copy prompt</button>
			</div>
			<p>Paste it into your usual AI chat. If it can’t browse, share the <a href="/knowledge/start.txt">getting started text</a>.</p>
			<details>
				<summary>Read or select the prompt</summary>
				<p class="text">{prompt}</p>
			</details>
		</section>
		<div>
			<h2>What happens next</h2>
			<ol>
				<li><strong>Choose a setup.</strong> Tell your AI about your computer, tools and first task. Keep keys and sign-in details private.</li>
				<li><strong><a href="/download">Install Nightport</a>.</strong> Connect one AI in Settings under AIs and accounts. Select <strong>Check all</strong> for signed-in tools. For an API or local model, use <strong>Test</strong> and <a href="/docs/guide/start#api-keys">create a profile</a>.</li>
				<li><strong>Bring the note over.</strong> Review the handoff your AI writes. Press <kbd>Ctrl+J</kbd> in Nightport and paste it into <a href="/docs/guide/anywhere#ask-nightport">Ask Nightport</a>. Review each proposed change. New chats can start on Auto. Select <strong>Ask first</strong> under the message box before sending work if you want tighter limits. <a href="/docs/guide/chats#permissions">What each AI may do</a>.</li>
			</ol>
			<a href="/docs">Follow the manual setup guide</a>
		</div>
	</div>
	<section class="example">
		<h2>What a handoff looks like</h2>
		<blockquote>{handoff}</blockquote>
	</section>
	<section id="library">
		<p class="eyebrow">Knowledge base</p>
		<h2>Read just the part you need.</h2>
		<p>Each section comes from Nightport’s in-app Help. Open a topic or give its plain text link to your AI.</p>
		<div class="links">
			{#each GUIDE as group}
				<div class="row">
					<a href={guideHref(group.id)}>{group.title}</a>
					<a class="raw" aria-label={'Plain text for ' + group.title} href={'/knowledge/' + group.id + '.txt'}>Plain text</a>
				</div>
			{/each}
		</div>
		<p><a href="/llms.txt">AI index</a> &nbsp; / &nbsp; <a href="/llms-full.txt">All desktop help in one file</a> &nbsp; / &nbsp; <a href="/compare">Compare apps</a></p>
	</section>
	<GetHelp title="Setup not working?" />
</div>

<style>
	.container { max-width: 1080px; line-height: 1.65; color:var(--color-text-2) }
	h1,h2,strong,summary { color:var(--color-text) }
	h2 { font-size:1.45rem; letter-spacing:-.035em; line-height:1.2 }
	.steps,.links { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:clamp(24px,5vw,64px); align-items:start }
	.box { padding:clamp(20px,3vw,32px); border:1px solid var(--color-brand-line); border-radius:18px; background:linear-gradient(135deg,var(--color-raised),var(--color-chrome)) }
	.row { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px }
	[hidden] { display:none }
	summary { cursor:pointer; padding:12px 0 }
	details { border-top:1px solid var(--color-border); margin-top:20px }
	.text { white-space:pre-wrap; overflow-wrap:anywhere; user-select:all; font-size:.93rem }
	ol { padding-left:1.35em; margin-bottom:16px }
	li,p { margin-top:14px }
	li::marker,kbd { color:var(--color-brand) }
	.example { margin:48px 0; padding:28px 0; border-block:1px solid var(--color-border) }
	blockquote { margin:16px 0 0; padding-left:20px; border-left:3px solid var(--color-brand); max-width:78ch }
	.links { margin:24px 0; row-gap:0 }
	.links .row { padding:14px 0; border-bottom:1px solid var(--color-border) }
	.raw { font-size:.88rem; color:var(--color-text-2) }
	@media(max-width:780px) { .steps,.links { grid-template-columns:1fr } }
</style>
