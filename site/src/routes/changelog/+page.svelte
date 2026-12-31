<script>
	import { SITE_URL } from '$lib/site.js';
	import { HEADLINES, kindOf } from '$lib/latest.js';

	let { data } = $props();

	const categories = ['New', 'Improved', 'Fixed'];
	function groups(r) {
		const buckets = new Map(categories.map(k => [k, []]));
		for (const line of r.items) {
			const category = /^(Open the usage panel|Review long builder commands)/.test(line) ? 'Fixed'
				: /^(Set up optional local Drive|Search chats, projects|Save 100 free|Use three new)/.test(line) ? 'New'
				: kindOf(line);
			buckets.get(category).push(line);
		}
		return [...buckets].filter(([, lines]) => lines.length);
	}
	/** "2026-12-12" as "12 December 2026". */
	const when = (/** @type {string} */ d) => {
		const t = Date.parse(`${d}T12:00:00Z`);
		return Number.isNaN(t)
			? d
			: new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
	};
</script>

<svelte:head>
	<title>Changelog: Nightport</title>
	<meta name="description" content="Release notes for Nightport. Every version listed newest first in plain language." />
	<link rel="canonical" href={`${SITE_URL}/changelog`} />
	<script src="/releases.js" defer></script>
</svelte:head>

<div class="container">
	<header class="mast">
		<div><p class="eyebrow">Changelog</p><h1>What’s new in<br/>Nightport</h1></div>
		<div class="aside"><p>Explore every release, from new tools to small fixes. Choose a version to read the details.</p>
			<a href="/download">Download the latest version →</a>
		</div>
	</header>
	<div class="journal">
		<nav aria-label="Versions">
			{#each data.releases as r,i}
				<a aria-current={i === 0 ? "location" : undefined} href={'#v'+r.version}>{r.version}<small>{when(r.date)}</small></a>
			{/each}
		</nav>
		<div class="entries">
			{#each data.releases as r,i}
				{@const sections = groups(r)}
				<details id={'v'+r.version} open={i===0}>
					<summary>
						<span class="stamp"><strong>{r.version}</strong>{#if !i}<b>Latest</b>{/if}<time datetime={r.date}>{when(r.date)}</time></span>
						{#if HEADLINES[r.version]}<span class="headline">{HEADLINES[r.version]}</span>{/if}
						<span class="counts">{#each sections as [name,lines]}<span class={name}>{lines.length} {name}</span>{/each}</span>
					</summary>
					{#each sections as [name,lines]}
						<section class={name}><h2>{name}</h2>
							<ul>{#each lines as line}<li>{line}</li>{/each}</ul>
						</section>
					{/each}
					<a class="permalink" href={'#v'+r.version}>Link to {r.version} ↗</a>
				</details>
			{/each}
		</div>
	</div>
</div>
<style>
	.mast { display:grid;grid-template-columns:1.3fr 1fr;gap:32px;align-items:end;padding:clamp(48px,7vw,110px) 0 54px;border-bottom:1px solid var(--color-border) }
	h1 { font-size:clamp(44px,6vw,86px);line-height:1;letter-spacing:-.058em;margin:0;font-weight:620 }
	.aside {max-width:400px;color:var(--color-text-2);font-size:18px;line-height:1.55}
	.aside p {margin:0 0 16px}
	.aside a,.permalink {font-size:15px;font-weight:550}
	.journal {display:grid;grid-template-columns:196px minmax(0,1fr);gap:36px;padding:44px 0 100px}
	nav {position:sticky;top:98px;max-height:calc(100vh - 122px);overflow:auto;scrollbar-width:thin;align-self:start}
	nav a {display:block;border-left:2px solid var(--color-border);padding:5px 16px;margin-bottom:5px;text-decoration:none;color:var(--color-text-2);font-weight:600;font-variant-numeric:tabular-nums}
	nav a:is(:hover,[aria-current]) {color:var(--color-brand);border-color:currentColor;background:linear-gradient(90deg,#91afff12,transparent)}
	small {display:block;font-size:12px;color:var(--color-text-3);font-weight:400}
	details {scroll-margin-top:100px;border:1px solid var(--color-border);background:var(--color-chrome);border-radius:18px;margin-bottom:14px;padding:0 clamp(16px,2vw,32px)}
	details[open] {background:linear-gradient(120deg,#171d2b,#101219 70%);border-color:#343e55;padding-bottom:22px}
	summary {list-style:none;cursor:pointer;position:relative;padding:24px 25px 24px 0}
	summary::-webkit-details-marker {display:none}
	summary::after {content:'';position:absolute;right:4px;top:32px;width:9px;height:9px;border:solid var(--color-brand);border-width:0 2px 2px 0;transform:rotate(45deg)}
	details[open] summary::after {transform:rotate(225deg)}
	.stamp,.counts {display:flex;gap:10px;align-items:center;flex-wrap:wrap}
	strong {font-size:25px;letter-spacing:-.035em}
	time {font-size:14px;color:var(--color-text-3)}
	b,.counts span {padding:3px 10px;border-radius:99px;font-size:12px;font-weight:620}
	b {background:var(--color-brand);color:#101629}
	.headline {display:block;font-size:18px;margin-top:8px;font-weight:520}
	.counts {margin-top:14px;gap:6px}
	.New {--ink:#75e3be}.Improved {--ink:#a9c6ff}.Fixed {--ink:#ffc184}
	.counts span {color:var(--ink);background:color-mix(in srgb,var(--ink) 9%,transparent);border:1px solid color-mix(in srgb,var(--ink) 20%,transparent)}
	section {padding:15px 18px;border-left:2px solid var(--ink);margin-bottom:14px;background:linear-gradient(90deg,color-mix(in srgb,var(--ink) 5%,transparent),transparent)}
	h2 {font-size:15px;letter-spacing:0;color:var(--ink);margin:0 0 8px}
	ul {padding-left:18px;margin:0;list-style:disc}
	li {font-size:15px;line-height:1.6;color:var(--color-text-2);padding-left:3px;overflow-wrap:anywhere}
	li+li {margin-top:8px}li::marker {color:var(--ink)}
	@media(max-width:760px){
		.mast,.journal {grid-template-columns:minmax(0,1fr);gap:20px;padding:34px 0}
		.aside {font-size:16px}
		nav {position:static;display:flex;overflow:auto}
		nav a {border-left:none;border-bottom:2px solid var(--color-border);padding:10px 14px}
		small {display:none}
		section {padding:12px}
		time {font-size:13px}
	}
</style>
