// Pure security policy: no Electron imports, so it can be unit tested on plain Node.
import path from 'node:path';

export const APP_SCHEME = 'app';
export const APP_HOST = 'switchboard';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
export const APP_ENTRY = `${APP_ORIGIN}/index.html`;
/** A page a chat made, shown with its own scripts on (the viewer's "Run its scripts"). */
export const PREVIEW_SCHEME = 'nppreview';
export const PREVIEW_ORIGIN = `${PREVIEW_SCHEME}://page`;

export const PROD_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  // File previews use local audio and video data URLs.
  "media-src 'self' data:",
  "font-src 'self'",
  "worker-src 'self' blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  // Only in-memory documents the app made itself: a PDF in Chromium's own viewer (a blob: URL), and
  // a page shown with its scripts on (nppreview:, a sandboxed frame with the network off).
  `frame-src blob: ${PREVIEW_SCHEME}:`,
  "frame-ancestors 'none'",
].join('; ');

/** Vite's dev server needs the React refresh inline preamble and its hot-reload websocket. Dev builds only. */
export function devCsp(devServerUrl: string): string {
  const { host } = new URL(devServerUrl);
  return PROD_CSP.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'").replace(
    "connect-src 'self'",
    `connect-src 'self' ws://${host}`,
  );
}

/** True for the app's own pages: app://switchboard/..., or the Vite dev server in dev builds. */
export function isAppUrl(url: string, devServerUrl?: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol === `${APP_SCHEME}:` && u.host === APP_HOST) return true;
    if (devServerUrl) return u.origin === new URL(devServerUrl).origin;
    return false;
  } catch {
    return false;
  }
}

/** A blob: URL the app's own page made (blob:app://switchboard/<id>), never one from elsewhere. */
export function isOwnBlobUrl(url: string, devServerUrl?: string): boolean {
  if (!url.startsWith('blob:')) return false;
  return isAppUrl(url.slice('blob:'.length), devServerUrl);
}

/**
 * The microphone, for speech to text in the message box: audio only (never the camera or the
 * screen), and only for the app's own page. Anything else a page asks for stays refused.
 */
export function isOwnMicrophoneRequest(
  permission: string,
  url: string,
  mediaTypes: readonly string[] | undefined,
  devServerUrl?: string,
): boolean {
  if (permission !== 'media' || !isAppUrl(url, devServerUrl)) return false;
  return Array.isArray(mediaTypes) && mediaTypes.length > 0 && mediaTypes.every((t) => t === 'audio');
}

/** Only plain web links may leave the app, and only to the default browser after a confirm. */
export function isExternalWebUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname !== '';
  } catch {
    return false;
  }
}

/**
 * An email link, as only its address (`mailto:me@example.com`): a subject, a body or an attachment
 * a model wrote into the link never reaches the mail app. Null for anything else.
 */
export function mailLink(url: string): string | null {
  const m = /^mailto:([^?#]+)/i.exec(url);
  if (!m) return null;
  let to = m[1]!;
  try {
    to = decodeURIComponent(to);
  } catch {
    return null;
  }
  return /^[\w.+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(to) ? `mailto:${to}` : null;
}

/** Maps an app:// request to a file inside the renderer folder, or null if it points anywhere else. */
export function resolveAppPath(root: string, requestUrl: string): string | null {
  let u: URL;
  try {
    u = new URL(requestUrl);
  } catch {
    return null;
  }
  if (u.protocol !== `${APP_SCHEME}:` || u.host !== APP_HOST) return null;
  let rel: string;
  try {
    rel = decodeURIComponent(u.pathname);
  } catch {
    return null;
  }
  // No NUL, and no backslash: the app's own files never have one, and on Windows it's a separator.
  if (rel.includes('\0') || rel.includes('\\')) return null;
  if (rel === '' || rel === '/') rel = '/index.html';
  const base = path.resolve(root);
  const full = path.resolve(base, `.${rel}`);
  if (!full.startsWith(base + path.sep)) return null;
  return full;
}

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.map': 'application/json; charset=utf-8',
};

export function contentTypeFor(file: string): string {
  return CONTENT_TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
}

/**
 * A preview page with its scripts on: its own inline scripts and styles, pictures and fonts inside
 * the page, and nothing from anywhere else. No fetch, no websockets, no forms, no frames, no
 * workers, no web fonts or pictures: the network is off. It runs in a frame sandboxed without
 * same-origin, so it can't reach the app, its storage or Nightport's API either.
 */
export const PREVIEW_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval' data: blob:",
  "style-src 'unsafe-inline' data: blob:",
  'img-src data: blob:',
  'font-src data: blob:',
  'media-src data: blob:',
  "connect-src 'none'",
  "frame-src 'none'",
  "child-src 'none'",
  "worker-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "manifest-src 'none'",
].join('; ');

/** The page with the preview policy as its first tag too (after a doctype, so it stays standards mode). */
export function withPreviewCsp(html: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}">`;
  const m = /^\s*<!doctype[^>]*>/i.exec(html);
  return m ? `${m[0]}${meta}${html.slice(m[0].length)}` : `${meta}${html}`;
}

/** The token of a preview page's URL (nppreview://page/<token>), or null for anything else. */
export function previewToken(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== `${PREVIEW_SCHEME}:` || u.host !== 'page') return null;
    const m = /^\/([A-Za-z0-9_-]{16,64})$/.exec(u.pathname);
    return m ? m[1]! : null;
  } catch {
    return null;
  }
}

/**
 * True for where a preview page's frame may go: another preview page only. Not data: or blob: (a
 * page made there would no longer be known as a preview, so the network guard wouldn't see it).
 */
export const isPreviewSafeUrl = (url: string): boolean => previewToken(url) !== null;
