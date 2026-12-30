<script>
	import AppTour from '$lib/components/home/AppTour.svelte';
	import { REPO_URL, SITE_URL, SOURCE_VERSION } from '$lib/site.js';
	import { LATEST_VERSION } from '$lib/latest.js';

	let { data } = $props();
	const systems = { windows: 'Windows', macos: 'macOS', linux: 'Linux' };
	const os = $derived(data.os && systems[data.os] ? data.os : null);
	const file = $derived(os ? data.release?.files[os] : null);
	const version = $derived(data.release?.version ?? LATEST_VERSION);
	const title = 'Nightport | One desktop for your AI team';
	const description = 'Bring Claude, Codex, Gemini and local models into the same project. Compare ideas, review changes and keep your notes on your computer. Free and open source.';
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
	<link rel="preload" as="image" href="/art/night-harbor.svg" />
</svelte:head>

{#snippet download()}
	<a class="btn btn-primary btn-lg" href={file?.href ?? '/download'} download={file ? '' : undefined}>
		<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg>
		{file && os ? `Download for ${systems[os]}` : data.os === 'phone' ? 'Desktop downloads' : 'Download Nightport'}
	</a>
{/snippet}

<section class="harbor" aria-labelledby="hero-title">
	<div class="intro">
		<div class="sky"></div>
		<a class="news" href="/changelog">Nightport {version}<span class="divider"></span>What’s new <span aria-hidden="true">→</span></a>
		<h1 id="hero-title">One project. <em>Many models.</em></h1>
		<p>Ask Claude to plan a change, Codex to build it and Gemini to review the diff. Follow every step in one desktop app.</p>
		<div class="actions">
			{@render download()}
			<a class="btn btn-lg explore" href="#tour">Take the tour <span aria-hidden="true">↓</span></a>
		</div>
		<div class="platform">Free and open source <b>·</b> {data.release?.files.macos ? 'Windows, macOS & Linux' : 'Windows & Linux'}</div>
	</div>
	<figure class="demo">
		<!-- svelte-ignore a11y_media_has_caption (silent product demo with an equivalent text tour below) -->
		<video controls muted playsinline preload="none" poster="/media/hero-poster.webp" width="1600" height="1000" aria-label="Watch Nightport map projects, run a huddle and show an agent working on a demo project">
			<source src="/media/hero.webm" type="video/webm" />
			<source src="/media/hero.mp4" type="video/mp4" />
		</video>
	</figure>
</section>

<div class="container">
	<section id="tour" aria-labelledby="tour-title">
		<p class="eyebrow">Product tour</p>
		<h2 id="tour-title">See how your team works.</h2>
		<AppTour />
		<a class="more" href="/features">Browse all features <span aria-hidden="true">→</span></a>
	</section>
	<section class="story">
		<div>
			<p class="eyebrow">Code review</p>
			<h2>See what changed.</h2>
			<p>Open the diff next to the conversation. Leave a comment on the exact line that needs work, then ask another model for a second opinion.</p>
			<a class="more" href="/docs">Read the getting started guide <span aria-hidden="true">→</span></a>
		</div>
		<a class="screen" href="/media/guide-changes-2400.webp"><img src="/media/guide-changes-1600.webp" alt="Open the full-size view of a chat with its project changes in Nightport" width="1600" height="1000" loading="lazy" /></a>
	</section>
	<section class="answers">
		<div id="security-title">
			<p class="eyebrow">Privacy</p>
			<h2>Where does my work go?</h2>
			<p>Your chats and notes live on your computer. Cloud models receive the messages and context you send them. Choose Ollama to run a model locally.</p>
			<a class="more" href="/docs/security">How Nightport handles data <span aria-hidden="true">→</span></a>
		</div>
		<div id="pricing-title">
			<p class="eyebrow">Pricing</p>
			<h2>What does it cost?</h2>
			<p>Nightport is free. Connect a subscription you already use, bring your own API key or run a local model. Your provider bills you for any paid usage.</p>
			<a class="more" href="/pricing">See what’s included <span aria-hidden="true">→</span></a>
		</div>
	</section>
</div>
<section class="end">
	<h2>Start with one project.</h2>
	<a class="more" href="/start">Let your AI walk you through setup &rarr;</a>
	<div class="actions">{@render download()}<a class="btn btn-lg explore" href={REPO_URL}>View source{SOURCE_VERSION !== version ? ` v${SOURCE_VERSION}` : ''} ↗</a></div>
</section>

<style>
	.harbor { position:relative; isolation:isolate; overflow:hidden; text-align:center }
	.sky { position:absolute; z-index:-1; inset:0 0 auto; height:clamp(800px,63vw,1080px); background:url('/art/night-harbor.svg') center top / 100% 100% no-repeat }
	.intro { position:relative; padding:clamp(62px,5.2vw,96px) 22px 0 }
	.news { display:inline-flex; gap:10px; align-items:center; font-size:13px; color:#e2e6ff; text-decoration:none; min-height:44px; padding:0 12px; border-radius:8px; transition:background .2s }
	.news:hover,.explore:hover { background:#35457d }
	.divider { height:13px; width:1px; background:#a6b7ff55 }
	h1,h2 { color:#fafbff; font-weight:620; letter-spacing:-.055em; line-height:1.08; margin:0 }
	h1 { font-size:clamp(52px,5.55vw,100px); margin:12px auto 19px }
	em { font-style:normal; color:#b9caff }
	.intro p { color:#d0dbf6; margin:auto; font-size:clamp(18px,1.4vw,23px); letter-spacing:-.018em; line-height:1.5; max-width:31em; text-wrap:balance }
	.actions { display:flex; align-items:center; justify-content:center; gap:12px; flex-wrap:wrap; margin-top:30px }
	.explore { background:#101c39d9; border-color:#bbcaff52 }
	.explore span { font-size:20px }
	.platform { color:#e3eaff; font-size:14px; margin:16px auto 0; text-shadow:0 1px 6px #132045 }
	b { margin:0 5px }
	.demo { width:min(72%,1150px); margin:clamp(50px,4.3vw,88px) auto 0; padding:8px; border:1px solid #b8ccff66; border-radius:22px; background:linear-gradient(#a4bcff40,#6980ca17); box-shadow:0 20px 80px #04091788,0 0 38px #8495ff30 }
	video,.screen img { display:block; width:100%; height:auto; aspect-ratio:1.6; border-radius:14px; background:#0a0e18 }
	#tour,.story,.answers { padding:clamp(62px,7vw,110px) 0; scroll-margin-top:60px }
	.eyebrow { color:#a5b5ff; font-weight:600; margin:0 0 14px; font-size:14px; letter-spacing:.1em; text-transform:uppercase }
	h2 { font-size:clamp(36px,3.6vw,58px); text-wrap:balance }
	#tour h2 { margin-bottom:44px }
	.story,.answers { display:grid; grid-template-columns: 4fr 6fr; align-items:center; gap:7%; border-top:1px solid var(--color-border) }
	.story p:not(.eyebrow),.answers p:not(.eyebrow) { color:#b9c4db; font-size:18px; margin:20px 0 0; line-height:1.6 }
	.screen { border:1px solid var(--color-border); border-radius:15px; overflow:hidden }
	.more { display:inline-block; margin-top:22px; text-decoration:none; font-weight:550 }
	.more:hover { text-decoration:underline }
	.answers { grid-template-columns:1fr 1fr; align-items:start }
	.answers h2 { font-size:clamp(30px,2.65vw,42px) }
	.end { padding:90px 24px 108px; text-align:center; background:radial-gradient(ellipse at bottom,#233773,transparent 73%) }
	@media(max-width:1050px) { .sky { background-size:105% 100%; background-position:center top } .intro p { max-width:29em } .demo { width:83% } }
	@media(min-width:761px) and (max-width:960px) { .sky { background-size:100% 82%; height:960px } .intro p { max-width:23em } }
	@media(max-width:760px) {
		.intro { padding-top:42px }
		h1 { font-size:clamp(43px,10vw,65px); max-width:9em }
		em { display:block }
		.intro p { font-size:17px; max-width:25em }
		.sky { background-size:970px 660px; background-position:90% top; height:660px; top:calc(100% - 166px); mask-image:linear-gradient(transparent,#000 32%,#000 65%,transparent) }
		.demo { margin-top:158px; width:94%; padding:4px; border-radius:13px }
		video { border-radius:9px }
		.actions { margin-top:22px; gap:10px }
		.actions .btn { min-height:46px; font-size:14px; padding:0 14px }
		.story,.answers { grid-template-columns:1fr; gap:38px }
		#tour h2 { margin-bottom:30px }
		.platform { font-size:13px }
	}
	@media(max-width:405px) { .intro { padding-inline:12px } .intro .btn { padding:0 10px; font-size:13px } }
	@media(forced-colors:active) { em { -webkit-text-fill-color:currentColor } }

	@media(max-width:360px) { .intro .actions { flex-direction:column } .intro .btn { width:215px } }
</style>
