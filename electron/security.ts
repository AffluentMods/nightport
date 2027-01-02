import { app, protocol, shell, type Session } from 'electron';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Logger } from './log';
import { PROJECT_SCHEME } from './preview/policy';
import { isPreviewPage } from './preview/service';
import {
  APP_SCHEME,
  PREVIEW_CSP,
  PREVIEW_ORIGIN,
  PREVIEW_SCHEME,
  PROD_CSP,
  contentTypeFor,
  devCsp,
  isAppUrl,
  isExternalWebUrl,
  isOwnBlobUrl,
  isOwnMicrophoneRequest,
  isPreviewSafeUrl,
  mailLink,
  previewToken,
  resolveAppPath,
  withPreviewCsp,
} from './security-policy';

/** Must run before the app is ready. */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
    // Preview pages: standard so the policy header applies, nothing else (no fetch, no CORS).
    { scheme: PREVIEW_SCHEME, privileges: { standard: true, secure: true } },
    // A project's own page beside a chat. Served only in that page's session (preview/service.ts), never in the window's.
    { scheme: PROJECT_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

/** Pages shown with their scripts on, by token: the last few only, in memory. */
const previews = new Map<string, string>();
const MAX_PREVIEWS = 8;

/** Keeps a page to show with its scripts on; its nppreview: URL, for a sandboxed frame. */
export function addPreviewPage(html: string): string {
  const token = randomBytes(18).toString('base64url');
  previews.set(token, withPreviewCsp(html));
  while (previews.size > MAX_PREVIEWS) previews.delete(previews.keys().next().value!);
  return `${PREVIEW_ORIGIN}/${token}`;
}

/** Serves those pages, each with the preview policy (network off) on its response. */
export function servePreviews(log: Logger): void {
  protocol.handle(PREVIEW_SCHEME, (request) => {
    const token = previewToken(request.url);
    const html = token ? previews.get(token) : undefined;
    if (!html) {
      log.warn('preview_refused');
      return new Response('Not found', { status: 404 });
    }
    return new Response(html, {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': PREVIEW_CSP,
        'x-content-type-options': 'nosniff',
        'cache-control': 'no-store',
        'referrer-policy': 'no-referrer',
      },
    });
  });
}

/** Serves the built renderer from app://switchboard/ with the production CSP on every response. */
export function serveRenderer(root: string, log: Logger): void {
  protocol.handle(APP_SCHEME, async (request) => {
    const file = resolveAppPath(root, request.url);
    if (!file) {
      log.warn('app_protocol_refused', { url: request.url });
      return new Response('Not found', { status: 404 });
    }
    try {
      const body = await readFile(file);
      return new Response(new Uint8Array(body), {
        headers: {
          'content-type': contentTypeFor(file),
          'content-security-policy': PROD_CSP,
          'x-content-type-options': 'nosniff',
          'cache-control': 'no-cache',
        },
      });
    } catch {
      return new Response('Not found', { status: 404 });
    }
  });
}

const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write']);

export function hardenSession(ses: Session, log: Logger, devServerUrl?: string): void {
  ses.setPermissionRequestHandler((_contents, permission, callback, details) => {
    const mediaTypes = 'mediaTypes' in details ? details.mediaTypes : undefined;
    const ok =
      ALLOWED_PERMISSIONS.has(permission) ||
      isOwnMicrophoneRequest(permission, details.requestingUrl, mediaTypes, devServerUrl);
    if (!ok) log.warn('permission_denied', { permission });
    callback(ok);
  });
  ses.setPermissionCheckHandler(
    (_contents, permission, origin, details) =>
      ALLOWED_PERMISSIONS.has(permission) ||
      isOwnMicrophoneRequest(
        permission,
        details.requestingUrl ?? origin,
        details.mediaType ? [details.mediaType] : undefined,
        devServerUrl,
      ),
  );
  ses.on('will-download', (event, item) => {
    // The one download allowed: the PDF viewer's own button saving a PDF the app showed from memory
    // (a blob: URL of the app's own origin). Electron asks where to save it.
    if (isOwnBlobUrl(item.getURL(), devServerUrl)) {
      log.info('pdf_download');
      return;
    }
    event.preventDefault();
    log.warn('download_blocked');
  });
  // A preview page with its scripts on never reaches the network, whatever its policy lets through:
  // any web request from its frame is cancelled.
  ses.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] },
    (details, callback) => {
      let from = '';
      try {
        from = details.frame?.url ?? '';
      } catch {
        // The frame is gone.
      }
      const blocked =
        from.startsWith(`${PREVIEW_SCHEME}:`) || (details.referrer ?? '').startsWith(`${PREVIEW_SCHEME}:`);
      if (blocked) log.warn('preview_request_blocked');
      callback({ cancel: blocked });
    },
  );
  if (devServerUrl) {
    const csp = devCsp(devServerUrl);
    const origin = new URL(devServerUrl).origin;
    ses.webRequest.onHeadersReceived({ urls: [`${origin}/*`] }, (details, callback) => {
      callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp] } });
    });
  }
}

async function openExternalWeb(url: string, log: Logger): Promise<void> {
  log.info('external_link_opened', { url });
  try {
    await shell.openExternal(url);
  } catch (e) {
    log.warn('external_link_failed', { url, error: e instanceof Error ? e.message : String(e) });
  }
}

/** Blocks navigation away from the app, new windows and webviews, for every web contents. */
export function installContentsGuards(log: Logger, devServerUrl?: string): void {
  app.on('web-contents-created', (_event, contents) => {
    const guard = (event: { preventDefault(): void }, url: string) => {
      // The page beside a chat has stricter guards of its own (preview/service.ts).
      if (isPreviewPage(contents)) return;
      if (!isAppUrl(url, devServerUrl)) {
        event.preventDefault();
        log.warn('navigation_blocked', { url });
      }
    };
    contents.on('will-navigate', guard);
    // A preview page stays itself: it can't take its frame anywhere else.
    contents.on('will-frame-navigate', (event) => {
      if (event.isMainFrame) return;
      let from = '';
      try {
        from = event.frame?.url ?? '';
      } catch {
        // The frame is gone.
      }
      if (from.startsWith(`${PREVIEW_SCHEME}:`) && !isPreviewSafeUrl(event.url)) {
        event.preventDefault();
        log.warn('preview_navigation_blocked');
      }
    });
    contents.on('will-redirect', guard);
    contents.on('will-attach-webview', (event) => {
      event.preventDefault();
      log.warn('webview_blocked');
    });
    contents.setWindowOpenHandler(({ url }) => {
      const mail = mailLink(url);
      if (isExternalWebUrl(url)) void openExternalWeb(url, log);
      else if (mail) void openExternalWeb(mail, log);
      else log.warn('window_open_blocked', { url });
      return { action: 'deny' };
    });
  });
}
