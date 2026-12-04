import { app, dialog, protocol, shell, type Session } from 'electron';
import { readFile } from 'node:fs/promises';
import type { Logger } from './log';
import {
  APP_SCHEME,
  PROD_CSP,
  contentTypeFor,
  devCsp,
  isAppUrl,
  isExternalWebUrl,
  resolveAppPath,
} from './security-policy';

/** Must run before the app is ready. */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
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
  ses.setPermissionRequestHandler((_contents, permission, callback) => {
    const ok = ALLOWED_PERMISSIONS.has(permission);
    if (!ok) log.warn('permission_denied', { permission });
    callback(ok);
  });
  ses.setPermissionCheckHandler((_contents, permission) => ALLOWED_PERMISSIONS.has(permission));
  ses.on('will-download', (event) => {
    event.preventDefault();
    log.warn('download_blocked');
  });
  if (devServerUrl) {
    const csp = devCsp(devServerUrl);
    const origin = new URL(devServerUrl).origin;
    ses.webRequest.onHeadersReceived({ urls: [`${origin}/*`] }, (details, callback) => {
      callback({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [csp] } });
    });
  }
}

async function confirmOpenExternal(url: string, log: Logger): Promise<void> {
  const { response } = await dialog.showMessageBox({
    type: 'question',
    title: 'Open link',
    message: 'Open this link in your browser?',
    detail: url,
    buttons: ['Open in browser', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });
  if (response === 0) {
    log.info('external_link_opened', { url });
    await shell.openExternal(url);
  }
}

/** Blocks navigation away from the app, new windows and webviews, for every web contents. */
export function installContentsGuards(log: Logger, devServerUrl?: string): void {
  app.on('web-contents-created', (_event, contents) => {
    const guard = (event: { preventDefault(): void }, url: string) => {
      if (!isAppUrl(url, devServerUrl)) {
        event.preventDefault();
        log.warn('navigation_blocked', { url });
      }
    };
    contents.on('will-navigate', guard);
    contents.on('will-redirect', guard);
    contents.on('will-attach-webview', (event) => {
      event.preventDefault();
      log.warn('webview_blocked');
    });
    contents.setWindowOpenHandler(({ url }) => {
      if (isExternalWebUrl(url)) void confirmOpenExternal(url, log);
      else log.warn('window_open_blocked', { url });
      return { action: 'deny' };
    });
  });
}
