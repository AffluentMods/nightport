// What the page beside a chat ("See it running") may do. No Electron here, so it is tested on plain Node.
// The page is not trusted: it is whatever an AI or a package just wrote. It gets a view and a session of its own,
// no preload, no Node, no permissions, no downloads and no windows, and it stays on this computer's own addresses.
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { isPhoneSecretPath } from '../link/phone-safe';

/** A page of the project that needs no server: npproject://<token>/index.html, out of the chat's folder only. */
export const PROJECT_SCHEME = 'npproject';

/** Its message is shown as it is. */
export class PreviewError extends Error {}

const LOOPBACK = /^(?:localhost|(?:[a-z0-9-]+\.)+localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i;

/**
 * Where AI programs answer on this computer, whoever started them: Ollama (the free AI) and ComfyUI. Ollama takes
 * orders from any page of localhost, whatever it is told at its start, so the page beside a chat never gets to it: it
 * could delete models, fetch new ones or use the graphics card.
 */
const AI_PORTS: ReadonlySet<number> = new Set([11434, 8188]);

/**
 * Whether an address leads to Nightport itself (`own`: the ports it listens on) or to an AI program here. By the port
 * alone: 127.0.0.1 has many spellings, and a name of somebody's own can lead to this computer as well.
 */
export function keptPort(url: string | URL, own: ReadonlySet<number>): 'nightport' | 'ai' | null {
  const u = typeof url === 'string' ? new URL(url) : url;
  const port = Number(u.port) || (/^(?:https|wss):$/.test(u.protocol) ? 443 : 80);
  return AI_PORTS.has(port) ? 'ai' : own.has(port) ? 'nightport' : null;
}

/** An address on this computer, as it is opened, or null for anything else. Never one with a sign-in in it. */
export function localAddress(text: string): string | null {
  const typed = text.trim();
  const full = /^\d{2,5}$/.test(typed)
    ? `http://localhost:${typed}`
    : /^[a-z]+:\/\//i.test(typed)
      ? typed
      : `http://${typed}`;
  try {
    const u = new URL(full);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!LOOPBACK.test(u.hostname) || u.username || u.password) return null;
    return u.href;
  } catch {
    return null;
  }
}

/** Where the page itself may go: this computer's addresses and its own project pages, never Nightport or an AI program. */
export function mayShow(url: string, token: string, own: ReadonlySet<number>): boolean {
  if (url === 'about:blank') return true;
  try {
    const u = new URL(url);
    if (u.protocol === `${PROJECT_SCHEME}:`) return u.hostname === token;
    return localAddress(url) !== null && !keptPort(u, own);
  } catch {
    return false;
  }
}

/** What a page may load: the web and its own folder, never Nightport's pages or ports, an AI program, nor files of this PC. */
export function mayLoad(url: string, token: string, ownPorts: ReadonlySet<number>): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  switch (u.protocol) {
    case 'data:':
    case 'blob:':
    case 'about:':
      return true;
    case `${PROJECT_SCHEME}:`:
      return u.hostname === token;
    case 'http:':
    case 'https:':
    case 'ws:':
    case 'wss:':
      return !keptPort(u, ownPorts);
    default:
      return false;
  }
}

/**
 * Whether a project's file goes to who asks for it: `frames` are the addresses of the frame that asks and of all
 * around it. A page may show an outside one in a frame (a map, a video), and that one is told the project's address
 * (location.ancestorOrigins), so the address alone proves nothing.
 */
export function asksForItself(frames: readonly string[], token: string): boolean {
  const mine = `${PROJECT_SCHEME}://${token}/`;
  return frames.every((url) => /^(?:about|data):/.test(url) || url.replace(/^blob:/, '').startsWith(mine));
}

export const projectUrl = (token: string, file: string): string =>
  `${PROJECT_SCHEME}://${token}/${file.split(/[\\/]/).map(encodeURIComponent).join('/')}`;

/** The file a project address means, inside `root`, or null: nothing hidden, and nothing that may hold a key. */
export function projectFile(root: string, token: string, requestUrl: string): string | null {
  let rel: string;
  try {
    const u = new URL(requestUrl);
    if (u.protocol !== `${PROJECT_SCHEME}:` || u.hostname !== token) return null;
    rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
  } catch {
    return null;
  }
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';
  return inFolder(root, rel);
}

/** A path inside the folder, by its name alone: nothing hidden, nothing that may hold a key, no way out. */
function inFolder(root: string, rel: string): string | null {
  // A drive, a stream of a file (a.txt:b) or a backslash is never part of a page's own address.
  if (/[\0\\:]/.test(rel)) return null;
  const parts = rel.split('/');
  if (parts.some((p) => p === '' || p.startsWith('.') || /[. ]$/.test(p)) || isPhoneSecretPath(rel)) return null;
  const full = path.resolve(root, ...parts);
  return full.startsWith(path.resolve(root) + path.sep) ? full : null;
}

/**
 * The same file as it lies on the disk, or null. A link inside the folder that leads out of it, or to something kept
 * back, is not part of the page, and neither is a second name Windows gives a file (KEY~1.JSO).
 */
export async function servedFile(root: string, token: string, requestUrl: string): Promise<string | null> {
  const file = projectFile(root, token, requestUrl);
  if (!file) return null;
  const [real, top] = await Promise.all([realpath(file), realpath(root)]);
  const inside = path.relative(top, real).split(path.sep).join('/');
  // Not as an address again: that would take the ".." off a way out of the folder, and call it inside.
  return !path.isAbsolute(inside) && inFolder(top, inside) ? real : null;
}

/** A start page that only works once a program has built it: shown as it is, it would be an empty window. */
export const needsItsProgram = (html: string): boolean =>
  /<script[^>]+src=["'][^"']+\.(?:tsx?|jsx|vue|svelte)["']/i.test(html) || /%PUBLIC_URL%|%sveltekit\.|<%=/.test(html);

/** What a page is made of, and nothing else: a page gets no source, no notes, no table and no database of the project. */
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.geojson': 'application/geo+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.apng': 'image/apng',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.cur': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.ogv': 'video/ogg',
  '.webm': 'video/webm',
  '.vtt': 'text/vtt; charset=utf-8',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
};
/** Settings of programs, which are JSON as well and can hold a password. */
const PROGRAM_SETTINGS = /^(?:appsettings(?:\..+)?|local\.settings|(?:.+[._-])?secrets?)\.json$/i;

/** What kind of file it is for a page, or null when it is none a page gets. */
export const pageType = (file: string): string | null =>
  PROGRAM_SETTINGS.test(path.basename(file)) ? null : (TYPES[path.extname(file).toLowerCase()] ?? null);

/** Whether a file can be opened as the page itself. */
export const isPage = (file: string): boolean => /\.html?$/i.test(file);

/** Control marks, marks nobody can see or that turn text around, and backticks. */
const UNSEEN = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff`]+/g;
/** What a page calls its parts, cut and on one line: it goes into my message as words, never as markup. */
export const pageWords = (v: unknown, max: number): string => {
  if (typeof v !== 'string') return '';
  const flat = v.slice(0, 5000).replace(UNSEEN, ' ').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max).trimEnd()}...` : flat;
};
