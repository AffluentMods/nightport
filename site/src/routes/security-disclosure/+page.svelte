<script>
	// /security-disclosure: how to report a vulnerability. /.well-known/security.txt points here
	// (src/lib/security-txt.js): change them together.
	import ContactEmail from '$lib/components/ContactEmail.svelte';
	import Placeholder from '$lib/components/Placeholder.svelte';
	import { SECURITY_TXT_EXPIRES } from '$lib/security-txt.js';
	import { LEGAL_UPDATED, REPO_URL, SITE_URL, SOURCE_VERSION } from '$lib/site.js';
	import { LATEST_VERSION } from '$lib/latest.js';

	const steps = [
		['Acknowledgment', 'Within 5 business days of your report.'],
		['Triage', 'Within 14 days: how severe and how exploitable it is, and a plan.'],
		['Fix', 'In proportion to severity. A critical issue comes before any other work.'],
		['Disclosure', 'Coordinated with you, after a fix is out.'],
		['Credit', 'In the release notes and on this page, if you want it.']
	];

	const inScope = [
		'The Nightport desktop app, its in-app updater and its signed update file',
		'Desktop link between the phone and the computer, and the relay',
		'The Nightport account service and its sign-in, including this site\'s sign-in page',
		'The Android app, and the iPhone app once it is out',
		'This website, nightport.affluentlabs.dev'
	];

	const outScope = [
		'Problems in the AI providers, Claude Code, Codex, Antigravity or other programs Nightport runs: report those to their makers',
		'Third-party libraries: report them upstream, and tell us so we can update',
		'Attacks that need a computer or phone that is already compromised, rooted or jailbroken',
		'Denial of service, spam and load testing against our servers',
		'Social engineering, and physical attacks'
	];

	const expires = new Date(SECURITY_TXT_EXPIRES).toLocaleDateString('en-GB', {
		timeZone: 'UTC',
		day: 'numeric',
		month: 'long',
		year: 'numeric'
	});
</script>

<svelte:head>
	<title>Report a security problem: Nightport</title>
	<meta
		name="description"
		content="How to report a security vulnerability in Nightport: what to send, when you hear back, what is in scope, and safe harbor for good-faith research."
	/>
	<link rel="canonical" href={`${SITE_URL}/security-disclosure`} />
</svelte:head>

<div class="container doc">
	<article class="prose">
		<h1>Report a security problem</h1>
		<p class="lead">
			If you found a vulnerability in Nightport, please tell us privately first, so it can be fixed
			before anyone else learns of it. Good-faith research is welcome.
		</p>

		<h2 id="send">Where to send it</h2>
		<p>Email <ContactEmail subject="Nightport security report" />. Please include:</p>
		<ul>
			<li>what the problem is, and what someone could do with it;</li>
			<li>the steps to reproduce it, ideally with a proof of concept;</li>
			<li>the version, the system, and anything about the setup that matters;</li>
			<li>how you'd like us to reply, and the name you want credited, if any.</li>
		</ul>
		<p>For something especially sensitive, ask for an encryption key first and we exchange one.</p>

		<h2 id="next">What happens next</h2>
		<ol>
			{#each steps as [t, d] (t)}
				<li><strong>{t}.</strong> {d}</li>
			{/each}
		</ol>
		<p>If there is a reason to move faster, such as active exploitation, say so and we coordinate.</p>

		<h2 id="scope">Scope</h2>
		<h3>In scope</h3>
		<ul>
			{#each inScope as s (s)}<li>{s}</li>{/each}
		</ul>
		<h3>Out of scope</h3>
		<ul>
			{#each outScope as s (s)}<li>{s}</li>{/each}
		</ul>

		<h2 id="harbor">Safe harbor</h2>
		<p>We will not take legal action against researchers who:</p>
		<ul>
			<li>make a good-faith effort to avoid privacy violations, destroying data and disrupting the service;</li>
			<li>use only accounts and devices they own, or have explicit permission to test;</li>
			<li>don't read, keep or share other people's data beyond what shows the problem;</li>
			<li>report promptly, and give us reasonable time to fix it before telling anyone else.</li>
		</ul>
		<p>
			Research that follows this policy is not a breach of our <a href="/terms">terms</a>. Not sure
			whether something counts? Ask first.
		</p>

		<h2 id="rewards">Rewards</h2>
		<p>
			There is no paid bug bounty. A confirmed finding gets public credit, if you want it, and a direct
			line to us while it is fixed.
		</p>

		<h2 id="read">How it works</h2>
		<p>
			<a href="/docs/security">Privacy and security in the app</a> describes how Nightport keeps keys,
			limits what models can read, pairs a phone and uses the relay. The source is open under the
			GPL-3.0{SOURCE_VERSION === LATEST_VERSION ? '.' : `; GitHub has version ${SOURCE_VERSION} for now.`}
			{#if REPO_URL}<a href={REPO_URL} rel="noopener noreferrer">Read the source</a>.{:else}<Placeholder label="public repository link" />{/if}
		</p>

		<h2 id="acknowledgments">Acknowledgments</h2>
		<p>Thanks to the people who help keep Nightport safe. No reports have been credited here yet.</p>
		<p class="muted small">
			Machine-readable contact: <a href="/.well-known/security.txt">/.well-known/security.txt</a>, valid
			until {expires}.
		</p>
		<p class="muted small updated">Last updated {LEGAL_UPDATED}.</p>
	</article>
</div>
