/**
 * Installers, served from Cloudflare R2 (the DOWNLOADS bucket in wrangler.jsonc)
 * at /downloads/<file>. They live in R2 because Workers static assets stop at
 * 25 MB per file.
 *
 * Only installer types are served, from one flat folder. Range requests and
 * If-None-Match work, so download managers and resumed downloads behave.
 * Under `npm run dev` only, files come from the local downloads/ folder.
 */
import { error } from '@sveltejs/kit';
import { dev } from '$app/environment';
import { unmetConditionStatus } from '$lib/server/conditional.js';

const TYPES = {
	exe: 'application/vnd.microsoft.portable-executable',
	dmg: 'application/x-apple-diskimage',
	appimage: 'application/vnd.appimage',
	deb: 'application/vnd.debian.binary-package'
};

/** @param {string} key */
const typeFor = (key) => TYPES[/** @type {keyof TYPES} */ (key.split('.').pop()?.toLowerCase() ?? '')];

/** @param {string | undefined} file */
function keyFor(file) {
	if (
		!file ||
		file.length > 128 ||
		!/^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(file) ||
		!typeFor(file)
	) {
		error(404, 'Not found');
	}
	return file;
}

/** @param {string} key @param {number} size */
function baseHeaders(key, size) {
	return {
		'Content-Type': typeFor(key),
		'Content-Disposition': `attachment; filename="${key}"`,
		'Accept-Ranges': 'bytes',
		// Revalidate every time (a cheap 304 when unchanged), so a stale installer never wins.
		'Cache-Control': 'public, no-cache',
		'Content-Length': String(size)
	};
}

/** @type {import('./$types').RequestHandler} */
export async function GET({ params, request, platform }) {
	const key = keyFor(params.file);
	const bucket = dev ? null : platform?.env?.DOWNLOADS;
	if (!bucket) return dev ? fromDisk(key) : error(404, 'Not found');

	let obj;
	try {
		obj = await bucket.get(key, { range: request.headers, onlyIf: request.headers });
	} catch {
		// A Range header R2 can't satisfy.
		return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */*' } });
	}
	if (!obj) error(404, 'Not found');

	const headers = new Headers(baseHeaders(key, obj.size));
	headers.set('ETag', obj.httpEtag);
	headers.set('Last-Modified', obj.uploaded.toUTCString());

	if (!('body' in obj)) {
		headers.delete('Content-Length');
		return new Response(null, {
			status: unmetConditionStatus(request.headers, obj.httpEtag, obj.uploaded),
			headers
		});
	}

	const range = /** @type {{ offset?: number, length?: number, suffix?: number } | undefined} */ (obj.range);
	if (range && request.headers.has('range')) {
		const offset = range.offset ?? (range.suffix != null ? obj.size - range.suffix : 0);
		const length = range.length ?? range.suffix ?? obj.size - offset;
		headers.set('Content-Range', `bytes ${offset}-${offset + length - 1}/${obj.size}`);
		headers.set('Content-Length', String(length));
		return new Response(obj.body, { status: 206, headers });
	}
	return new Response(obj.body, { headers });
}

/** @type {import('./$types').RequestHandler} */
export async function HEAD({ params, platform }) {
	const key = keyFor(params.file);
	if (dev) {
		const { stat } = await import('node:fs/promises');
		const file = await stat(`downloads/${key}`).catch(() => null);
		return file?.isFile()
			? new Response(null, { headers: baseHeaders(key, file.size) })
			: new Response(null, { status: 404 });
	}
	const obj = platform?.env?.DOWNLOADS ? await platform.env.DOWNLOADS.head(key) : null;
	if (!obj) return new Response(null, { status: 404 });
	const headers = new Headers(baseHeaders(key, obj.size));
	headers.set('ETag', obj.httpEtag);
	headers.set('Last-Modified', obj.uploaded.toUTCString());
	return new Response(null, { headers });
}

/** `npm run dev` only: serve from the local downloads/ folder. Never part of the build's path. */
async function fromDisk(/** @type {string} */ key) {
	const { readFile } = await import('node:fs/promises');
	try {
		const data = await readFile(`downloads/${key}`);
		return new Response(data, { headers: baseHeaders(key, data.byteLength) });
	} catch {
		error(404, 'Not found');
	}
}
