import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const CANDIDATE_PATHS = [
	fileURLToPath(new URL('../../../../release/notes.json', import.meta.url)),
	path.resolve(process.cwd(), '..', 'release', 'notes.json'),
	path.resolve(process.cwd(), 'release', 'notes.json')
];

/**
 * Reads release/notes.json at build time for the prerendered /changelog page.
 * Validates the shape and returns entries newest first.
 *
 * @param {string} [filePath]
 * @returns {{ version: string, date: string, items: string[] }[]}
 */
export function loadChangelog(filePath) {
	const resolved = filePath ?? CANDIDATE_PATHS.find((p) => existsSync(p));
	if (!resolved || !existsSync(resolved)) {
		throw new Error('Could not find release/notes.json for the changelog page.');
	}
	const raw = JSON.parse(readFileSync(resolved, 'utf8'));
	if (!Array.isArray(raw)) return [];
	return raw
		.filter(
			(entry) =>
				entry &&
				typeof entry === 'object' &&
				typeof entry.version === 'string' &&
				typeof entry.date === 'string' &&
				Array.isArray(entry.items)
		)
		.map((entry) => ({
			version: entry.version.trim(),
			date: entry.date.trim(),
			items: entry.items
				.filter((line) => typeof line === 'string')
				.map((line) => line.trim())
				.filter(Boolean)
		}))
		.filter((entry) => entry.version && entry.items.length > 0);
}
