// scripts/postdeploy-check.mjs
// Runs after `npm run deploy`. Asks for each page several times, as a visitor would, and fails
// loudly on any answer that is not a success. A deploy can go live half broken at Cloudflare's edge
// (about half the requests get a bare 404) while a single request per page passes; another deploy of
// the same build fixes it. So on a failure: run `npm run deploy` again.
const SITE = 'https://nightport.affluentlabs.dev';
const PATHS = [
	'/search?q=keys',
	'/',
	'/features',
	'/demo/',
	'/start',
	'/compare',
	'/llms-full.txt',
	'/knowledge/start.txt',
	'/pricing',
	'/download',
	'/changelog',
	'/docs',
	'/docs/security',
	'/faq',
	'/support',
	'/account',
	'/delete-account',
	'/security-disclosure',
	'/privacy',
	'/terms',
	'/subprocessors',
	'/signin',
	'/sitemap.xml',
	'/llms.txt',
	'/robots.txt',
	'/.well-known/security.txt'
];
const TRIES = 8;
const WAIT_MS = 15_000; // a moment for the new version to reach every edge

await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
const failures = [];
let total = 0;
for (const path of PATHS) {
	for (let i = 0; i < TRIES; i++) {
		total++;
		const url = `${SITE}${path}${path.includes('?') ? '&' : '?'}_check=${Date.now().toString(36)}${i}`;
		try {
			const res = await fetch(url, { headers: { Range: 'bytes=0-0' }, redirect: 'manual' });
			await res.body?.cancel();
			if (res.status !== 200 && res.status !== 206)
				failures.push(`${res.status} ${path} (ray ${res.headers.get('cf-ray') ?? '-'})`);
		} catch (err) {
			failures.push(`no answer ${path} (${err.message})`);
		}
	}
}
if (failures.length) {
	console.error(`[postdeploy] ${failures.length} of ${total} requests failed. Run \`npm run deploy\` again:`);
	for (const f of failures.slice(0, 20)) console.error('  ' + f);
	process.exit(1);
}
console.log(`[postdeploy] ${total} of ${total} requests answered (${PATHS.length} paths, ${TRIES} each)`);
