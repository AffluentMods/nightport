import { describe, expect, it } from 'vitest';
import path from 'node:path';
import {
  PROD_CSP,
  contentTypeFor,
  devCsp,
  isAppUrl,
  isExternalWebUrl,
  resolveAppPath,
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

describe('CSP', () => {
  it('locks scripts, frames, objects and connections to the app', () => {
    for (const d of [
      "script-src 'self'",
      "object-src 'none'",
      "frame-src 'none'",
      "base-uri 'none'",
      "connect-src 'self'",
    ]) {
      expect(PROD_CSP).toContain(d);
    }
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
