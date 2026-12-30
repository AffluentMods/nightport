import { describe, expect, it } from 'vitest';
import path from 'node:path';
import {
  PREVIEW_CSP,
  PROD_CSP,
  contentTypeFor,
  devCsp,
  isAppUrl,
  isExternalWebUrl,
  mailLink,
  isOwnBlobUrl,
  isPreviewSafeUrl,
  previewToken,
  resolveAppPath,
  withPreviewCsp,
} from '../../electron/security-policy';

describe('app URLs', () => {
  it('recognizes only the app origin, plus the dev server when given', () => {
    expect(isAppUrl('app://switchboard/index.html')).toBe(true);
    expect(isAppUrl('app://evil/index.html')).toBe(false);
    expect(isAppUrl('https://example.com/')).toBe(false);
    expect(isAppUrl('file:///C:/Windows/')).toBe(false);
    expect(isAppUrl('not a url')).toBe(false);
    expect(isAppUrl('http://localhost:5173/x', 'http://localhost:5173/')).toBe(true);
    expect(isAppUrl('http://localhost:5174/x', 'http://localhost:5173/')).toBe(false);
  });

  it('lets only http and https links leave the app', () => {
    expect(isExternalWebUrl('https://code.claude.com/docs')).toBe(true);
    expect(isExternalWebUrl('http://example.com')).toBe(true);
    for (const u of [
      'file:///C:/Windows/system32/cmd.exe',
      'javascript:alert(1)',
      'ms-settings:',
      'smb://host/share',
      'app://switchboard/',
    ]) {
      expect(isExternalWebUrl(u)).toBe(false);
    }
  });

  it('an email link leaves as its address alone', () => {
    expect(mailLink('mailto:support@example.com')).toBe('mailto:support@example.com');
    expect(mailLink('mailto:a.b%2Bc@example.com?subject=hi&attach=C:/secret.txt')).toBe('mailto:a.b+c@example.com');
    for (const u of [
      'mailto:',
      'mailto:nobody',
      'mailto:a@example.com,b@example.com',
      'https://example.com',
      'ms-settings:',
    ])
      expect(mailLink(u)).toBeNull();
  });
});

describe('app:// file mapping', () => {
  const root = path.resolve('C:\\app\\renderer\\main_window');

  it('maps app paths inside the renderer folder', () => {
    expect(resolveAppPath(root, 'app://switchboard/')).toBe(path.join(root, 'index.html'));
    expect(resolveAppPath(root, 'app://switchboard/assets/index-abc.js')).toBe(
      path.join(root, 'assets', 'index-abc.js'),
    );
  });

  it('never maps a traversal attempt outside the renderer folder', () => {
    // URL parsing may collapse some of these to a path inside the folder; that's fine. Escaping isn't.
    for (const u of [
      'app://switchboard/../../secrets.txt',
      'app://switchboard/%2e%2e/%2e%2e/secrets.txt',
      'app://switchboard/..%5c..%5csecrets.txt',
      'app://switchboard/assets/..%5c..%5c..%5cWindows%5cwin.ini',
      'app://switchboard/%5c%5cserver%5cshare%5cx',
    ]) {
      const r = resolveAppPath(root, u);
      if (r !== null) expect(r.startsWith(root + path.sep), `${u} -> ${r}`).toBe(true);
    }
  });

  it('refuses other hosts, other schemes, NUL bytes and broken escapes', () => {
    for (const u of [
      'app://switchboard/%00.js',
      'app://other/index.html',
      'https://switchboard/index.html',
      'app://switchboard/%E0%A4%A',
      'app://switchboard/..%5c..%5c..%5c..%5c..%5cWindows%5cwin.ini',
    ]) {
      expect(resolveAppPath(root, u), u).toBeNull();
    }
  });

  it('serves the right content types', () => {
    expect(contentTypeFor('a.js')).toMatch(/javascript/);
    expect(contentTypeFor('A.CSS')).toMatch(/css/);
    expect(contentTypeFor('x.unknown')).toBe('application/octet-stream');
  });
});

describe('own blob URLs (the PDF viewer saving a PDF the app showed)', () => {
  it('allows only blob: URLs of the app itself', () => {
    expect(isOwnBlobUrl('blob:app://switchboard/1b2c')).toBe(true);
    expect(isOwnBlobUrl('blob:https://evil.example/1b2c')).toBe(false);
    expect(isOwnBlobUrl('app://switchboard/index.html')).toBe(false);
    expect(isOwnBlobUrl('blob:app://other/1b2c')).toBe(false);
  });
});

describe('CSP', () => {
  it('locks scripts, frames, objects and connections to the app', () => {
    for (const d of [
      "script-src 'self'",
      "object-src 'none'",
      'frame-src blob: nppreview:',
      "base-uri 'none'",
      "connect-src 'self'",
    ]) {
      expect(PROD_CSP).toContain(d);
    }
    expect(PROD_CSP.split('; ')).toContain("media-src 'self' data:");
    expect(PROD_CSP).not.toContain('unsafe-eval');
    expect(PROD_CSP).not.toMatch(/script-src[^;]*unsafe-inline/);
  });

  it('relaxes only what the Vite dev server needs, in dev builds', () => {
    const csp = devCsp('http://localhost:5173/');
    expect(csp).toContain("script-src 'self' 'unsafe-inline'");
    expect(csp).toContain("connect-src 'self' ws://localhost:5173");
    expect(csp).not.toContain('unsafe-eval');
  });
});

describe('a page shown with its scripts on', () => {
  it('runs only what the page holds, with the network off', () => {
    for (const d of [
      "default-src 'none'",
      "connect-src 'none'",
      "frame-src 'none'",
      "worker-src 'none'",
      "form-action 'none'",
      "base-uri 'none'",
      'img-src data: blob:',
    ])
      expect(PREVIEW_CSP).toContain(d);
    expect(PREVIEW_CSP).not.toMatch(/https?:|\*|'self'/);
  });

  it('puts the policy first, after a doctype so the page stays in standards mode', () => {
    const page = withPreviewCsp('<!DOCTYPE html><html><body>x</body></html>');
    expect(page.startsWith('<!DOCTYPE html><meta http-equiv="Content-Security-Policy"')).toBe(true);
    expect(page).toContain(PREVIEW_CSP);
    expect(withPreviewCsp('<p>bare</p>').startsWith('<meta http-equiv="Content-Security-Policy"')).toBe(true);
  });

  it('reads only its own URLs, and lets its frame go only to another preview page', () => {
    expect(previewToken('nppreview://page/abcdefghijklmnopqrstuvwx')).toBe('abcdefghijklmnopqrstuvwx');
    expect(previewToken('nppreview://page/short')).toBeNull();
    expect(previewToken('nppreview://other/abcdefghijklmnopqrstuvwx')).toBeNull();
    expect(previewToken('app://switchboard/abcdefghijklmnopqrstuvwx')).toBeNull();
    expect(previewToken('nppreview://page/abcdefghijklmnopqrstuvwx/../x')).toBeNull();
    expect(isPreviewSafeUrl('nppreview://page/abcdefghijklmnopqrstuvwx')).toBe(true);
    expect(isPreviewSafeUrl('data:text/html,hi')).toBe(false);
    expect(isPreviewSafeUrl('blob:nppreview://page/1b2c')).toBe(false);
    expect(isPreviewSafeUrl('https://evil.example/')).toBe(false);
    expect(isPreviewSafeUrl('app://switchboard/index.html')).toBe(false);
    expect(isPreviewSafeUrl('file:///C:/Windows/win.ini')).toBe(false);
  });
});
