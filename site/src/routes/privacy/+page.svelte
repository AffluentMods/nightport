<script>
	import { SITE_URL } from '$lib/site.js';
</script>

<svelte:head>
	<title>Website privacy: Nightport</title>
	<meta name="description" content="This website has no tracking, no analytics and no cookies, and loads nothing from other sites." />
	<link rel="canonical" href={`${SITE_URL}/privacy`} />
</svelte:head>

<div class="container page">
	<article class="prose">
		<h1>Website privacy</h1>
		<p class="lead">
			This website has no tracking, no analytics and no cookies. It doesn't ask who you are, and it
			doesn't remember you between visits.
		</p>

		<h2>What this site does</h2>
		<ul>
			<li><strong>No cookies</strong> and no other storage in your browser.</li>
			<li><strong>No analytics, trackers or advertising.</strong> No counting of visits, no pixels, no fingerprinting.</li>
			<li><strong>Nothing from other sites.</strong> Fonts, images and styles all come from this site. The pages run no scripts.</li>
			<li><strong>No forms and no accounts.</strong> There is nothing to sign up for.</li>
		</ul>

		<h2>What our host sees</h2>
		<p>
			The site runs on Cloudflare. Like any web host, Cloudflare handles each request, including your
			IP address and browser details, to deliver the page and protect the site from abuse, and keeps
			its own standard logs under its own privacy policy. The site itself logs nothing beyond those
			defaults: it doesn't record which pages you visit, what you download or where you came from.
		</p>
		<p>
			To put the right download button first, the download pages read your browser's report of your
			operating system from the request. It's used for that page and then dropped, never stored.
		</p>

		<h2>The app</h2>
		<p>
			This page is about the website. For what the Nightport app keeps and sends, see
			<a href="/docs/security">privacy and security in the app</a>. In short: your keys stay in your
			computer's keychain, your chats go only to the providers you choose, and nothing goes to us.
		</p>

		<h2>Links to other sites</h2>
		<p>
			The <a href="/#support-nightport">Support Nightport</a> link goes to GitHub Sponsors, which is run
			by GitHub under its own privacy terms.
		</p>

		<h2>Who runs this site</h2>
		<p>
			Nightport and this website are made by Affluent Labs LLC.
			<!-- PLACEHOLDER: add a contact address for privacy questions before release. -->
			<span class="placeholder inline"><strong>Placeholder</strong> contact address for privacy questions</span>
		</p>
		<p class="muted small">Last updated 3 December 2026.</p>
	</article>
</div>

<style>
	.page {
		padding-top: 72px;
	}
	h1 {
		font-size: clamp(2rem, 1.6rem + 1.5vw, 2.6rem);
		margin-bottom: 14px;
	}
	.placeholder.inline {
		display: inline-flex;
		gap: 8px;
		padding: 2px 10px;
		margin-top: 8px;
		border-radius: var(--radius-sm);
	}
</style>
