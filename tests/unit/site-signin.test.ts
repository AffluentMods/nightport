import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain ESM site module
import { cspDirectives, signinCspHeader } from '../../site/src/lib/csp.js';
import {
  buildCallbackUrl,
  DEFAULT_API_BASE,
  exchangeFirebaseToken,
  FIREBASE_APP_URL,
  FIREBASE_AUTH_URL,
  FIREBASE_CONFIG,
  FIREBASE_SDK_VERSION,
  friendlyAuthError,
  normalizeApiBase,
  parseSignInParams,
  validateChallenge,
  validateRedirectUri,
  validateState,
  // @ts-expect-error plain ESM site module
} from '../../site/src/lib/signin.js';

const ROOT = path.resolve(__dirname, '..', '..');
const VALID_CHALLENGE = 'A'.repeat(43);
const VALID_STATE = 's'.repeat(24);
const VALID_CODE = 'c'.repeat(32);

describe('desktop sign-in parameter validation (site/src/lib/signin.js)', () => {
  it('accepts only exact http loopback callback URLs on ports 1024-65535', () => {
    expect(validateRedirectUri('http://127.0.0.1:1024/callback')).toBe('http://127.0.0.1:1024/callback');
    expect(validateRedirectUri('http://127.0.0.1:65535/callback')).toBe('http://127.0.0.1:65535/callback');
    expect(validateRedirectUri('http://localhost:43123/callback')).toBe('http://localhost:43123/callback');

    const bad = [
      '',
      'https://127.0.0.1:8080/callback',
      'http://127.0.0.1:1023/callback',
      'http://127.0.0.1:80/callback',
      'http://127.0.0.1:0/callback',
      'http://127.0.0.1:65536/callback',
      'http://127.0.0.1:08080/callback',
      'http://127.0.0.1/callback',
      'http://[::1]:8080/callback',
      'http://example.com:8080/callback',
      'http://127.0.0.1.evil.com:8080/callback',
      'http://localhost.evil.com:8080/callback',
      'http://user@127.0.0.1:8080/callback',
      'http://user:pass@localhost:8080/callback',
      'http://127.0.0.1:8080/callback/',
      'http://127.0.0.1:8080/callback/extra',
      'http://127.0.0.1:8080/other',
      'http://127.0.0.1:8080/callback?extra=1',
      'http://127.0.0.1:8080/callback?',
      'http://127.0.0.1:8080/callback#frag',
      'http://127.0.0.1:8080/callback#',
      ' http://127.0.0.1:8080/callback',
      'http://LOCALHOST:8080/callback',
      'javascript:alert(1)',
    ];
    for (const raw of bad) expect(validateRedirectUri(raw), raw).toBeNull();
  });

  it('validates PKCE S256 challenge (43 base64url chars) and state (16-128 base64url chars)', () => {
    expect(validateChallenge('aZ09_-'.repeat(7) + 'a')).toBe('aZ09_-'.repeat(7) + 'a');
    expect(validateChallenge('A'.repeat(42))).toBeNull();
    expect(validateChallenge('A'.repeat(44))).toBeNull();
    expect(validateChallenge('A'.repeat(42) + '=')).toBeNull();
    expect(validateChallenge('A'.repeat(42) + '+')).toBeNull();
    expect(validateChallenge('A'.repeat(42) + '/')).toBeNull();

    expect(validateState('a'.repeat(16))).toBe('a'.repeat(16));
    expect(validateState('z9_-'.repeat(32))).toBe('z9_-'.repeat(32));
    expect(validateState('a'.repeat(15))).toBeNull();
    expect(validateState('a'.repeat(129))).toBeNull();
    expect(validateState('a'.repeat(15) + '=')).toBeNull();
    expect(validateState('a'.repeat(15) + '.')).toBeNull();
  });

  it('parses valid query strings and refuses missing, duplicate, or invalid parameters', () => {
    const ok = parseSignInParams(
      `?challenge=${VALID_CHALLENGE}&state=${VALID_STATE}&redirect_uri=${encodeURIComponent('http://127.0.0.1:49152/callback')}`,
    );
    expect(ok).toEqual({
      ok: true,
      challenge: VALID_CHALLENGE,
      state: VALID_STATE,
      redirectUri: 'http://127.0.0.1:49152/callback',
    });

    const empty = parseSignInParams('');
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.error).toContain('Open this page from Nightport');

    const dup = parseSignInParams(
      `?challenge=${VALID_CHALLENGE}&challenge=${VALID_CHALLENGE}&state=${VALID_STATE}&redirect_uri=${encodeURIComponent('http://127.0.0.1:49152/callback')}`,
    );
    expect(dup.ok).toBe(false);

    const badRedirect = parseSignInParams(
      `?challenge=${VALID_CHALLENGE}&state=${VALID_STATE}&redirect_uri=${encodeURIComponent('https://evil.example/callback')}`,
    );
    expect(badRedirect.ok).toBe(false);
  });

  it('builds the desktop callback URL only from validated redirectUri, code, and state', () => {
    expect(buildCallbackUrl('http://127.0.0.1:49152/callback', VALID_CODE, VALID_STATE)).toBe(
      `http://127.0.0.1:49152/callback?code=${VALID_CODE}&state=${VALID_STATE}`,
    );
    expect(buildCallbackUrl('http://localhost:50000/callback', VALID_CODE, VALID_STATE)).toBe(
      `http://localhost:50000/callback?code=${VALID_CODE}&state=${VALID_STATE}`,
    );
    expect(buildCallbackUrl('https://evil.example/callback', VALID_CODE, VALID_STATE)).toBeNull();
    expect(buildCallbackUrl('http://127.0.0.1:49152/callback', 'short', VALID_STATE)).toBeNull();
    expect(buildCallbackUrl('http://127.0.0.1:49152/callback', VALID_CODE, 'short')).toBeNull();
  });

  it('normalizes the API base URL and allows loopback HTTP only for local testing', () => {
    expect(normalizeApiBase(undefined)).toBe(DEFAULT_API_BASE);
    expect(normalizeApiBase('')).toBe(DEFAULT_API_BASE);
    expect(normalizeApiBase('https://relay.affluentlabs.dev/')).toBe('https://relay.affluentlabs.dev');
    expect(normalizeApiBase('http://127.0.0.1:8799/')).toBe('http://127.0.0.1:8799');
    expect(normalizeApiBase('http://localhost:8799')).toBe('http://localhost:8799');
    expect(normalizeApiBase('http://relay.affluentlabs.dev')).toBeNull();
    expect(normalizeApiBase('https://relay.affluentlabs.dev/extra')).toBeNull();
    expect(normalizeApiBase('javascript:alert(1)')).toBeNull();
  });
});

describe('backend code exchange and error handling (site/src/lib/signin.js)', () => {
  it('POSTs to /v1/auth/code and returns the validated callback URL', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          data: {
            code: VALID_CODE,
            state: VALID_STATE,
            redirectUri: 'http://127.0.0.1:49152/callback',
            expiresIn: 120,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const res = await exchangeFirebaseToken({
      apiBase: 'http://127.0.0.1:8799/',
      firebaseToken: 'fake-id-token',
      challenge: VALID_CHALLENGE,
      state: VALID_STATE,
      redirectUri: 'http://127.0.0.1:49152/callback',
      fetchImpl: fetchMock,
    });

    expect(res).toEqual({
      ok: true,
      callbackUrl: `http://127.0.0.1:49152/callback?code=${VALID_CODE}&state=${VALID_STATE}`,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('http://127.0.0.1:8799/v1/auth/code');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('omit');
    expect(init.cache).toBe('no-store');
    expect(init.referrerPolicy).toBe('no-referrer');
    expect(JSON.parse(init.body)).toEqual({
      firebaseToken: 'fake-id-token',
      challenge: VALID_CHALLENGE,
      state: VALID_STATE,
      redirectUri: 'http://127.0.0.1:49152/callback',
    });
  });

  it('makes no network request when parameters are invalid', async () => {
    const fetchMock = vi.fn();
    const res = await exchangeFirebaseToken({
      firebaseToken: 'fake-id-token',
      challenge: VALID_CHALLENGE,
      state: VALID_STATE,
      redirectUri: 'https://evil.example/callback',
      fetchImpl: fetchMock,
    });
    expect(res.ok).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a mismatched state from the backend', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          ok: true,
          data: { code: VALID_CODE, state: 'x'.repeat(24) },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const res = await exchangeFirebaseToken({
      firebaseToken: 'fake-id-token',
      challenge: VALID_CHALLENGE,
      state: VALID_STATE,
      redirectUri: 'http://127.0.0.1:49152/callback',
      fetchImpl: fetchMock,
    });
    expect(res.ok).toBe(false);
  });

  it('returns plain errors on backend rejection or network failure', async () => {
    const rejected = await exchangeFirebaseToken({
      firebaseToken: 'fake-id-token',
      challenge: VALID_CHALLENGE,
      state: VALID_STATE,
      redirectUri: 'http://127.0.0.1:49152/callback',
      fetchImpl: vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: false, error: 'Invalid Firebase token.', code: 'unauthorized' }), {
          status: 401,
        }),
      ),
    });
    expect(rejected).toEqual({ ok: false, error: 'Invalid Firebase token.' });

    const offline = await exchangeFirebaseToken({
      firebaseToken: 'fake-id-token',
      challenge: VALID_CHALLENGE,
      state: VALID_STATE,
      redirectUri: 'http://127.0.0.1:49152/callback',
      fetchImpl: vi.fn().mockRejectedValue(new TypeError('Failed to fetch')),
    });
    expect(offline.ok).toBe(false);
    expect(friendlyAuthError({ code: 'auth/popup-blocked' })).toContain('popups');
    expect(friendlyAuthError({ code: 'auth/popup-closed-by-user' })).toContain('cancelled');
  });
});

describe('signin CSP, COOP, and privacy invariants', () => {
  it('keeps the rest of the site CSP unchanged and pins /signin CSP to the exact Firebase version', () => {
    const base = cspDirectives();
    expect(base['script-src']).toEqual(['self']);
    expect(base['connect-src']).toEqual(['self']);
    expect(base['frame-src']).toEqual(['none']);

    const header = signinCspHeader(
      "default-src 'none'; script-src 'self' 'nonce-test123'; style-src 'self' 'unsafe-inline'; frame-src 'none'; connect-src 'self'; frame-ancestors 'none'",
      {
        firebaseAppUrl: FIREBASE_APP_URL,
        firebaseAuthUrl: FIREBASE_AUTH_URL,
        authDomain: FIREBASE_CONFIG.authDomain,
        apiOrigin: DEFAULT_API_BASE,
      },
    );
    expect(header).toContain(`script-src 'self' 'nonce-test123' ${FIREBASE_APP_URL} ${FIREBASE_AUTH_URL}`);
    expect(header).toContain(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app.js`);
    expect(header).not.toContain('https://www.gstatic.com ');
    expect(header).toContain(`connect-src 'self' ${DEFAULT_API_BASE}`);
    expect(header).toContain(`frame-src https://${FIREBASE_CONFIG.authDomain} https://accounts.google.com`);
    expect(header).toContain('https://appleid.apple.com');
    expect(header).toContain("frame-ancestors 'none'");
    expect(header).toContain("form-action 'none'");
  });

  it('uses no browser storage or console logging, clears URL params, and keeps expected copy', () => {
    const signinLib = readFileSync(path.join(ROOT, 'site', 'src', 'lib', 'signin.js'), 'utf8');
    const signinPage = readFileSync(path.join(ROOT, 'site', 'src', 'routes', 'signin', '+page.svelte'), 'utf8');
    const hooks = readFileSync(path.join(ROOT, 'site', 'src', 'hooks.server.js'), 'utf8');

    for (const src of [signinLib, signinPage]) {
      expect(src).not.toMatch(/\blocalStorage\b|\bsessionStorage\b|\bdocument\.cookie\b|\bconsole\./);
      expect(src).not.toMatch(/[\u2013\u2014]/);
    }
    expect(signinPage).toContain('window.history.replaceState');
    expect(signinPage).toContain('inMemoryPersistence');
    expect(signinPage).toContain('Sign in to Nightport');
    expect(signinPage).toContain('Continue with Google');
    expect(signinPage).toContain('Continue with Apple');
    expect(signinPage).toContain("You're signed in. You can close this tab and go back to Nightport.");
    expect(hooks).toContain("isSignin ? 'same-origin-allow-popups' : 'same-origin'");
    expect(hooks).not.toMatch(/[\u2013\u2014]/);
  });
});
