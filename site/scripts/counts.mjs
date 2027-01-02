// How many guides and skills come with Nightport, counted in the app's own source while the site is built, so a page
// can't name a number of another day. vite.config.js hands them to src/lib/counts.js.
import { buildSync } from 'esbuild';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const electron = path.join(import.meta.dirname, '..', '..', 'electron');

function guides() {
	const packs = path.join(electron, 'knowledge', 'packs');
	const ids = new Set();
	for (const file of readdirSync(packs).filter((f) => f.endsWith('.json')))
		for (const entry of JSON.parse(readFileSync(path.join(packs, file), 'utf8').replace(/^\uFEFF/, ''))) ids.add(entry.id);
	return ids.size;
}

/** The skills every chat can have. Those for Roblox come only to a project that turned Roblox on. */
async function skills() {
	const built = buildSync({
		entryPoints: [path.join(electron, 'skills', 'builtin.ts')],
		bundle: true,
		write: false,
		format: 'esm',
		platform: 'node',
		logLevel: 'error'
	});
	const code = Buffer.from(built.outputFiles[0].contents).toString('base64');
	return (await import(`data:text/javascript;base64,${code}`)).BUILTIN_SKILLS.length;
}

export async function readCounts() {
	const counts = { guides: guides(), skills: await skills() };
	for (const [name, n] of Object.entries(counts)) if (!(n > 0)) throw new Error(`No ${name} were found in electron/, so the site can't say how many there are.`);
	return counts;
}
