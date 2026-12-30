/**
 * The current release, read from latest.json in the DOWNLOADS R2 bucket at
 * request time, so publishing a release is an upload and nothing else.
 *
 * latest.json, as scripts/release/sign-manifest.mjs makes it:
 *
 *   { "version": "1.3.0", "notes": "...", "platforms": {
 *       "windows":   { "url": ".../downloads/Nightport-1.3.0-Setup.exe", "sha256": "...", "size": 123 },
 *       "macos":     { "url": ".../downloads/Nightport-1.3.0.dmg", ... },
 *       "linux":     { "url": ".../downloads/Nightport-1.3.0-x86_64.AppImage", ... },
 *       "linux-deb": { "url": ".../downloads/nightport_1.3.0_amd64.deb", ... } },
 *     "signature": "..." }
 *
 * The site never links where the manifest points. It takes only the file name
 * from each url and links to /downloads/<that name> on this site, so a bad or
 * tampered manifest can't send anyone elsewhere. Anything missing or malformed
 * leaves that platform out, and no manifest at all gives `null`: the pages then
 * say the release is not out yet (the fallback).
 */
import { dev } from '$app/environment';

/** What the site offers, in the order the downloads page lists them. */
export const PLATFORMS = /** @type {const} */ ([
	{ id: 'windows', keys: ['windows'], os: 'Windows', label: 'Installer', ext: '.exe' },
	{ id: 'macos', keys: ['macos'], os: 'macOS', label: 'Disk image', ext: '.dmg' },
	{ id: 'linux', keys: ['linux', 'linux-appimage'], os: 'Linux', label: 'AppImage', ext: '.AppImage' },
	{ id: 'linux-deb', keys: ['linux-deb', 'deb'], os: 'Linux', label: 'Debian and Ubuntu package', ext: '.deb' }
]);

const MAX_MANIFEST_BYTES = 64 * 1024;
const FILE = /^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:[-+][0-9A-Za-z.-]{1,32})?$/;
const SHA256 = /^[0-9a-f]{64}$/;

/** @param {unknown} url */
function fileOf(url) {
	if (typeof url !== 'string' || url.length > 2048) return null;
	try {
		const name = decodeURIComponent(new URL(url, 'https://site.invalid/').pathname.split('/').pop() ?? '');
		return FILE.test(name) ? name : null;
	} catch {
		return null;
	}
}

/** @param {number} bytes */
export function formatSize(bytes) {
	if (!Number.isFinite(bytes) || bytes <= 0) return null;
	return bytes >= 1024 * 1024 * 1024
		? `${(bytes / 1024 ** 3).toFixed(1)} GB`
		: `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

/**
 * The manifest as the pages use it, or null when it's missing or unreadable.
 * @param {string} text
 */
export function parseManifest(text) {
	let raw;
	try {
		raw = JSON.parse(text);
	} catch {
		return null;
	}
	if (!raw || typeof raw !== 'object' || typeof raw.version !== 'string' || !VERSION.test(raw.version)) {
		return null;
	}
	const given = raw.platforms && typeof raw.platforms === 'object' ? raw.platforms : {};
	const files = {};
	for (const p of PLATFORMS) {
		const entry = p.keys.map((k) => given[k]).find((e) => e && typeof e === 'object');
		const file = entry ? fileOf(entry.url) : null;
		if (!file || !file.toLowerCase().endsWith(p.ext.toLowerCase())) continue;
		files[p.id] = {
			file,
			href: `/downloads/${encodeURIComponent(file)}`,
			sha256: typeof entry.sha256 === 'string' && SHA256.test(entry.sha256) ? entry.sha256 : null,
			size: typeof entry.size === 'number' ? formatSize(entry.size) : null
		};
	}
	if (Object.keys(files).length === 0) return null;
	return { version: raw.version, notes: notesOf(raw.notes), files };
}

/**
 * The manifest's notes as a list of whole lines: each "- " line is one item, never cut mid-word.
 * Capped by count and by line length (a line too long is dropped, not truncated).
 * @param {unknown} text
 * @returns {string[] | null}
 */
export function notesOf(text) {
	if (typeof text !== 'string') return null;
	const items = text
		.split(/\r?\n/)
		.map((l) => l.replace(/^\s*[-*]\s+/, '').trim())
		.filter((l) => l && l.length <= 800)
		.slice(0, 12);
	return items.length ? items : null;
}

/**
 * Reads latest.json from R2 (or, under `npm run dev` only, from downloads/).
 * @param {App.Platform | undefined} platform
 */
export async function loadRelease(platform) {
	const bucket = dev ? null : platform?.env?.DOWNLOADS;
	try {
		if (bucket) {
			const obj = await bucket.get('latest.json');
			if (!obj || obj.size > MAX_MANIFEST_BYTES) return null;
			return parseManifest(await obj.text());
		}
		if (dev) {
			const { readFile } = await import('node:fs/promises');
			return parseManifest(await readFile('downloads/latest.json', 'utf8'));
		}
	} catch {
		// No manifest, or R2 unavailable: the fallback.
	}
	return null;
}

/**
 * The visitor's desktop OS from the request, only to put that download first.
 * Read and dropped: never stored or logged.
 * @param {Headers} headers
 * @returns {'windows' | 'macos' | 'linux' | 'phone' | null}
 */
export function osOf(headers) {
	const hint = (headers.get('sec-ch-ua-platform') ?? '').replace(/"/g, '').toLowerCase();
	const ua = (headers.get('user-agent') ?? '').toLowerCase();
	if (hint === 'android' || hint === 'ios' || /android|iphone|ipad|ipod/.test(ua)) return 'phone';
	if (hint === 'windows' || ua.includes('windows')) return 'windows';
	if (hint === 'macos' || ua.includes('mac os x') || ua.includes('macintosh')) return 'macos';
	if (hint === 'linux' || hint === 'chrome os' || ua.includes('linux') || ua.includes('cros')) return 'linux';
	return null;
}
