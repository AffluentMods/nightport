#!/usr/bin/env node
/**
 * Upload installers and latest.json from downloads/ to the site's R2 bucket (the DOWNLOADS binding in
 * wrangler.jsonc). Uses this folder's wrangler, so run
 * `npx wrangler login` once first.
 *
 *   npm run upload -- Nightport-1.2.58-Setup-x64.exe latest.json   upload these
 *   npm run upload -- --all                                        upload everything in downloads/
 *
 * Uploading a file that is already there replaces it.
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = resolve(import.meta.dirname, '..');
const DIR = join(ROOT, 'downloads');
const WRANGLER = join(ROOT, 'node_modules', 'wrangler', 'bin', 'wrangler.js');

const TYPES = {
	exe: 'application/vnd.microsoft.portable-executable',
	msi: 'application/x-msi',
	dmg: 'application/x-apple-diskimage',
	zip: 'application/zip',
	gz: 'application/gzip',
	appimage: 'application/vnd.appimage',
	deb: 'application/vnd.debian.binary-package',
	json: 'application/json',
	yml: 'text/yaml',
	blockmap: 'application/octet-stream'
};

export function bucketName() {
	// wrangler.jsonc allows // comments; strip them before parsing.
	const text = readFileSync(join(ROOT, 'wrangler.jsonc'), 'utf8').replace(/^\s*\/\/.*$/gm, '');
	const bucket = JSON.parse(text).r2_buckets?.find((b) => b.binding === 'DOWNLOADS')?.bucket_name;
	if (!bucket) throw new Error('No DOWNLOADS bucket in wrangler.jsonc');
	return bucket;
}

/** Upload files (names in downloads/, or paths) to R2. Returns false if any failed. */
export function upload(names) {
	const bucket = bucketName();
	let ok = true;
	for (const name of names) {
		const file = existsSync(name) ? resolve(name) : join(DIR, basename(name));
		if (!existsSync(file)) {
			console.error(`  missing: ${file}`);
			ok = false;
			continue;
		}
		const key = basename(file);
		const type = TYPES[key.split('.').pop().toLowerCase()] ?? 'application/octet-stream';
		const mb = (statSync(file).size / 1e6).toFixed(1);
		console.log(`\n> ${key} (${mb} MB) -> r2://${bucket}/${key}`);
		const res = spawnSync(
			process.execPath,
			[WRANGLER, 'r2', 'object', 'put', `${bucket}/${key}`, '--file', file, '--content-type', type, '--remote'],
			{ stdio: 'inherit', cwd: ROOT }
		);
		if (res.status !== 0) ok = false;
	}
	return ok;
}

if (process.argv[1]?.endsWith('upload-downloads.mjs')) {
	const args = process.argv.slice(2);
	const names = args.includes('--all') ? readdirSync(DIR).filter((f) => statSync(join(DIR, f)).isFile()) : args;
	if (!names.length) {
		console.log('Usage: npm run upload -- <file> [file...]   or   npm run upload -- --all');
		process.exit(1);
	}
	console.log(`Uploading ${names.length} file(s) to R2 bucket "${bucketName()}"`);
	process.exit(upload(names) ? 0 : 1);
}
