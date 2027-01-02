<script>
	// /subprocessors: every outside service, from the one list in src/lib/services.js.
	import { SERVICES } from '$lib/services.js';
	import { SITE_URL } from '$lib/site.js';

	const ours = SERVICES.filter((s) => s.terms === 'ours');
	const theirs = SERVICES.filter((s) => s.terms === 'theirs');
</script>

<svelte:head>
	<title>Outside services: Nightport</title>
	<meta
		name="description"
		content="Every outside service Nightport's website, account and relay rely on: what each does and what it sees."
	/>
	<link rel="canonical" href={`${SITE_URL}/subprocessors`} />
</svelte:head>

<div class="container doc">
	<article class="prose wide">
		<h1>Outside services</h1>
		<p class="lead">
			The companies whose services this website, the Nightport account and the relay rely on, what
			each one does, and what it sees. Apart from checking this site for updates and downloading them,
			and the voice model below if you ask for it, Nightport on your computer uses none of them unless you
			sign in.
		</p>

		<h2 id="ours">Working for us</h2>
		<p>These process personal information only to provide their service to us.</p>
		<table>
			<thead>
				<tr><th scope="col">Service</th><th scope="col">What it does</th><th scope="col">What it sees</th></tr>
			</thead>
			<tbody>
				{#each ours as s (s.id)}
					<tr>
						<th scope="row">{s.name}<span class="co">{s.company}</span></th>
						<td>{s.does}</td>
						<td>{s.sees}</td>
					</tr>
				{/each}
			</tbody>
		</table>

		<h2 id="yours">Ones you choose</h2>
		<p>You deal with these companies yourself, when you choose to, under their own privacy policies.</p>
		<table>
			<thead>
				<tr><th scope="col">Service</th><th scope="col">What it does</th><th scope="col">What it sees</th></tr>
			</thead>
			<tbody>
				{#each theirs as s (s.id)}
					<tr>
						<th scope="row">{s.name}<span class="co">{s.company}</span></th>
						<td>{s.does}</td>
						<td>{s.sees}</td>
					</tr>
				{/each}
			</tbody>
		</table>

		<h2 id="voice-model">The voice model for dictation</h2>
		<p>
			From version 1.6.0, Nightport on Windows and Linux can turn your voice into text on your own computer.
			That needs one download, about 200 MB, made only when you press <strong>Download</strong> beside <strong>Speak instead of typing</strong> in Settings, Extra tools:
		</p>
		<ul>
			<li><strong>GitHub</strong> (GitHub, Inc.) has the speech program, whisper.cpp.</li>
			<li><strong>Hugging Face</strong> (Hugging Face, Inc.) has the voice model, Whisper.</li>
		</ul>
		<p>
			Each sees the request for its file, with your IP address, under its own privacy policy. Neither gets
			your voice, your text or anything from your chats. After the download, dictation on your computer works
			offline and contacts neither of them.
		</p>

		<h2 id="providers">AI providers</h2>
		<p>
			The AI providers you add in Nightport (Anthropic, OpenAI, Google, OpenRouter and others) and the
			programs it runs for you (Claude Code, Codex, Antigravity) are not on this list. Nightport sends
			your messages to them straight from your computer, on your own keys or sign-ins, never through
			us, and their own terms apply. Ollama on your own computer sends nothing anywhere.
		</p>

		<h2 id="changes">Changes</h2>
		<p>A new service is added to this page before it is used.</p>
		<ul>
			<li><strong>With version 1.6.0:</strong> GitHub and Hugging Face added, for the voice model you can download for dictation.</li>
			<li><strong>30 December 2026:</strong> Cloudflare Email Routing added, for AI answers reported in the phone app.</li>
			<li><strong>13 December 2026:</strong> this list published.</li>
		</ul>
	</article>
</div>

<style>
	.wide {
		max-width: 900px;
	}
	.co {
		display: block;
		font-weight: 400;
		font-size: 13px;
		color: var(--color-text-3);
	}
	th[scope='row'] {
		width: 26%;
	}
	@media (max-width: 640px) {
		table,
		thead,
		tbody,
		tr,
		th,
		td {
			display: block;
		}
		thead {
			display: none;
		}
		th[scope='row'] {
			width: auto;
			padding-top: 14px;
		}
		td {
			border-top: 0;
			padding-top: 4px;
		}
	}
</style>
