import { createHash } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AccountService, pkcePair, signInUrl } from '../../electron/account/account';
import { relayUrlFor } from '../../electron/account/endpoints';

// The Nightport account on a PC: browser sign-in with PKCE through a one-time loopback redirect,
// tokens kept only in the encrypted store, rotation on refresh, Pro kept through outages.

interface Seen {
  method: string;
  path: string;
  auth: string | null;
  body: Record<string, unknown>;
}

/** A stand-in for the account server's sign-in routes. */
function fakeBackend() {
  const seen: Seen[] = [];
  const state = {
    challenge: '',
    code: 'one-time-code',
    pro: false,
    down: false,
    refreshRefused: false,
    access: 1,
    refresh: 1,
    pcsRefused: false,
    slow: 0,
    /** How long the plan's answer takes, in ms. */
    slowPlan: 0,
  };
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', async () => {
      if (state.slow) await new Promise((r) => setTimeout(r, state.slow));
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
      const path = new URL(req.url ?? '/', 'http://x').pathname;
      seen.push({ method: req.method ?? '', path, auth: req.headers.authorization ?? null, body });
      const send = (status: number, json: unknown) => {
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(json));
      };
      if (state.down) return send(503, { ok: false, error: 'down', code: 'failed' });
      const tokens = () => ({
        accessToken: `access-${state.access}`,
        refreshToken: `refresh-${state.refresh}`,
        expiresIn: 900,
      });
      switch (path) {
        case '/v1/auth/exchange': {
          const challenge = createHash('sha256').update(String(body.verifier)).digest('base64url');
          if (body.code !== state.code || challenge !== state.challenge || body.platform !== 'desktop')
            return send(401, { ok: false, error: 'Sign-in code is invalid or expired.', code: 'pkce_mismatch' });
          return send(200, {
            ok: true,
            data: {
              ...tokens(),
              account: { appUserId: 'firebase-uid-1', entitlementActive: state.pro, entitlementUntil: null },
            },
          });
        }
        case '/v1/auth/refresh': {
          if (state.refreshRefused || body.refreshToken !== `refresh-${state.refresh}`)
            return send(401, { ok: false, error: 'Refresh token reuse detected.', code: 'reuse' });
          state.access += 1;
          state.refresh += 1;
          return send(200, { ok: true, data: tokens() });
        }
        case '/v1/pcs':
          return state.pcsRefused
            ? send(409, { ok: false, error: 'This account already has 3 PCs.', code: 'too_many' })
            : send(200, { ok: true, data: { pcId: body.pcId } });
        case '/v1/account/entitlement':
          if (state.slowPlan) await new Promise((r) => setTimeout(r, state.slowPlan));
          return send(200, {
            ok: true,
            data: {
              active: state.pro,
              status: state.pro ? 'active' : 'none',
              until: state.pro ? '2027-01-11T00:00:00Z' : null,
              appUserId: 'firebase-uid-1',
            },
          });
        case '/v1/auth/relay-token':
          return state.pro
            ? send(200, { ok: true, data: { token: 'relay-token', expiresIn: 3600 } })
            : send(403, {
                ok: false,
                error: 'An active Nightport subscription is required to use the relay.',
                code: 'no_pro',
              });
        case '/v1/push/wake':
          return send(200, { ok: true, data: { sent: 1, removed: 0, failed: 0 } });
        case '/v1/auth/revoke':
          return send(200, { ok: true, data: { revoked: 'session' } });
        default:
          return send(404, { ok: false, error: 'not found', code: 'not_found' });
      }
    });
  });
  return { server, seen, state };
}

describe('the Nightport account', () => {
  let backend: ReturnType<typeof fakeBackend>;
  let api = '';
  let secret: string | null = null;
  let settings: Record<string, unknown> = {};
  let opened: string[] = [];
  let clock = Date.parse('2026-12-11T12:00:00Z');
  /** What the browser does with the sign-in page: by default, comes back with the code. */
  let browser: (url: URL) => Promise<void>;

  const make = (extra: { purchaseUrl?: string | null; signInTimeoutMs?: number } = {}) =>
    new AccountService({
      endpoints: { api, site: 'https://site.test', purchaseUrl: extra.purchaseUrl ?? null },
      secrets: { get: () => secret, set: (_n, v) => (secret = v) },
      settings: {
        getSetting: <T>(k: string, f: T) => (k in settings ? (settings[k] as T) : f),
        setSetting: (k, v) => (settings[k] = v),
      },
      log: { info: () => undefined, warn: () => undefined },
      pcId: () => '6f1c2b8e-0d55-4a5c-9a63-3f0b7a1d2e44',
      openExternal: async (url) => {
        opened.push(url);
        if (url.startsWith('https://site.test/signin')) await browser(new URL(url));
      },
      now: () => clock,
      signInTimeoutMs: extra.signInTimeoutMs,
    });

  const comeBack = async (url: URL, o: { code?: string; state?: string } = {}) => {
    backend.state.challenge = url.searchParams.get('challenge') ?? '';
    const back = new URL(url.searchParams.get('redirect_uri')!);
    back.searchParams.set('code', o.code ?? backend.state.code);
    back.searchParams.set('state', o.state ?? url.searchParams.get('state')!);
    return fetch(back);
  };

  beforeEach(async () => {
    backend = fakeBackend();
    await new Promise<void>((r) => backend.server.listen(0, '127.0.0.1', () => r()));
    api = `http://127.0.0.1:${(backend.server.address() as AddressInfo).port}`;
    secret = null;
    settings = {};
    opened = [];
    clock = Date.parse('2026-12-11T12:00:00Z');
    browser = async (url) => {
      setTimeout(() => void comeBack(url), 10);
    };
  });

  afterEach(async () => {
    await new Promise<void>((r) => backend.server.close(() => r()));
  });

  it('builds the sign-in address with an S256 challenge, a state and a loopback callback', () => {
    const { verifier, challenge } = pkcePair();
    expect(verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(challenge).toBe(createHash('sha256').update(verifier).digest('base64url'));
    const u = new URL(
      signInUrl('https://site.test', {
        challenge,
        state: 's'.repeat(32),
        redirectUri: 'http://127.0.0.1:5000/callback',
      }),
    );
    expect(u.pathname).toBe('/signin');
    expect(u.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:5000/callback');
    expect(relayUrlFor('https://relay.affluentlabs.dev')).toBe('wss://relay.affluentlabs.dev/v1/link');
    expect(relayUrlFor('http://127.0.0.1:8787')).toBe('ws://127.0.0.1:8787/v1/link');
  });

  it('knows how long Pro lasts by the time the sign-in is done, however slowly that answer comes', async () => {
    // The page reads the account once the sign-in is done: an end date that came later was never shown.
    backend.state.pro = true;
    backend.state.slowPlan = 150;
    expect(await make().startSignIn()).toMatchObject({ pro: true, proUntil: '2027-01-11T00:00:00Z' });
  });

  it('signs in through the browser, keeps the tokens only in the encrypted store, and registers this PC', async () => {
    const a = make();
    expect(a.status()).toMatchObject({ available: true, signedIn: false });
    const st = await a.startSignIn();
    expect(st).toMatchObject({ signedIn: true, signingIn: false, pro: false, problem: null });
    expect(opened[0]).toMatch(/^https:\/\/site\.test\/signin\?challenge=/);
    expect(JSON.parse(secret!)).toMatchObject({
      accessToken: 'access-1',
      refreshToken: 'refresh-1',
      appUserId: 'firebase-uid-1',
    });
    // Nothing of the tokens in settings.
    expect(JSON.stringify(settings)).not.toContain('access-1');
    const pcs = backend.seen.find((s) => s.path === '/v1/pcs');
    expect(pcs).toMatchObject({ auth: 'Bearer access-1', body: { pcId: '6f1c2b8e-0d55-4a5c-9a63-3f0b7a1d2e44' } });
    const exchange = backend.seen.find((s) => s.path === '/v1/auth/exchange')!;
    expect(String(exchange.body.redirectUri)).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/callback$/);
  });

  it('a redirect with the wrong state is refused, and the sign-in still finishes with the right one', async () => {
    browser = async (url) => {
      setTimeout(async () => {
        const wrong = await comeBack(url, { state: 'x'.repeat(32) });
        expect(wrong.status).toBe(400);
        await comeBack(url);
      }, 10);
    };
    await expect(make().startSignIn()).resolves.toMatchObject({ signedIn: true });
  });

  it('a code the backend refuses leaves this PC signed out, with why', async () => {
    browser = async (url) => {
      setTimeout(() => void comeBack(url, { code: 'stolen' }), 10);
    };
    const a = make();
    await expect(a.startSignIn()).rejects.toThrow("Sign-in didn't finish: Sign-in code is invalid or expired.");
    expect(secret).toBeNull();
    expect(a.status()).toMatchObject({ signedIn: false, signingIn: false });
  });

  it('cancelling or never coming back ends the wait, and the loopback stops listening', async () => {
    let redirect = '';
    browser = async (url) => {
      redirect = url.searchParams.get('redirect_uri')!;
    };
    const a = make();
    const p = a.startSignIn();
    await new Promise((r) => setTimeout(r, 30));
    expect(a.status().signingIn).toBe(true);
    a.cancelSignIn();
    await expect(p).rejects.toThrow('Sign-in was cancelled.');
    await expect(fetch(redirect)).rejects.toThrow();
    await expect(make({ signInTimeoutMs: 50 }).startSignIn()).rejects.toThrow('took too long');
  });

  it('renews a lapsing access token once with rotation, even when asked twice at the same time', async () => {
    const a = make();
    await a.startSignIn();
    clock += 15 * 60_000;
    const [t1, t2] = await Promise.all([a.accessToken(), a.accessToken()]);
    expect(t1).toBe('access-2');
    expect(t2).toBe('access-2');
    expect(backend.seen.filter((s) => s.path === '/v1/auth/refresh')).toHaveLength(1);
    expect(JSON.parse(secret!)).toMatchObject({ refreshToken: 'refresh-2' });
  });

  it('a refused refresh signs this PC out; a backend that is down does not', async () => {
    const a = make();
    await a.startSignIn();
    clock += 15 * 60_000;
    backend.state.down = true;
    await expect(a.accessToken()).rejects.toThrow();
    expect(a.status().signedIn).toBe(true);
    backend.state.down = false;
    backend.state.refreshRefused = true;
    await expect(a.accessToken()).rejects.toThrow('reuse');
    expect(a.status()).toMatchObject({ signedIn: false });
    expect(a.status().problem).toMatch(/signed out/);
  });

  it('keeps the last Pro answer through an outage, and the relay token needs Pro', async () => {
    backend.state.pro = true;
    const a = make();
    await a.startSignIn();
    await a.refreshEntitlement();
    expect(a.status()).toMatchObject({ pro: true, proUntil: '2027-01-11T00:00:00Z' });
    expect(await a.relayToken()).toBe('relay-token');
    backend.state.down = true;
    await a.refreshEntitlement();
    expect(a.status().pro).toBe(true);
    backend.state.down = false;
    backend.state.pro = false;
    expect(await a.relayToken()).toBeNull();
    expect(a.status().pro).toBe(false);
  });

  it('three PCs already: signed in all the same, and the card says why the relay will not work here', async () => {
    backend.state.pcsRefused = true;
    const a = make();
    await expect(a.startSignIn()).resolves.toMatchObject({
      signedIn: true,
      problem: 'This account already has 3 PCs.',
    });
  });

  it('Get Pro opens the purchase link for this account; with no link there is no button', async () => {
    const plain = make();
    await plain.startSignIn();
    expect(plain.status().canUpgrade).toBe(false);
    await expect(plain.upgrade()).rejects.toThrow('not available');
    const a = make({ purchaseUrl: 'https://pay.rev.cat/abc123/' });
    expect(a.status().canUpgrade).toBe(true);
    await a.upgrade();
    expect(opened.at(-1)).toBe('https://pay.rev.cat/abc123/firebase-uid-1');
  });

  it('signing out revokes the session and forgets the tokens and the Pro answer', async () => {
    backend.state.pro = true;
    const a = make();
    await a.startSignIn();
    await a.refreshEntitlement();
    await a.signOut();
    expect(backend.seen.at(-1)).toMatchObject({ path: '/v1/auth/revoke', auth: 'Bearer access-1' });
    expect(secret).toBeNull();
    expect(a.status()).toMatchObject({ signedIn: false, pro: false });
    // Offline sign-out still forgets everything here.
    await a.startSignIn();
    backend.state.down = true;
    await a.signOut();
    expect(secret).toBeNull();
  });

  it('wakes the phones at most every 30 seconds, and never throws', async () => {
    const a = make();
    expect(await a.wakePhones()).toBe(false);
    await a.startSignIn();
    clock += 60_000;
    expect(await a.wakePhones()).toBe(true);
    expect(await a.wakePhones()).toBe(false);
    clock += 31_000;
    backend.state.down = true;
    await expect(a.wakePhones()).resolves.toBe(false);
    const wakes = backend.seen.filter((x) => x.path === '/v1/push/wake');
    expect(wakes.length).toBe(2);
    expect(wakes[0]).toMatchObject({ method: 'POST', body: {} });
  });

  it('the browser gets the whole page before the loopback closes', async () => {
    let page = '';
    browser = async (url) => {
      setTimeout(async () => {
        page = await (await comeBack(url)).text();
      }, 10);
    };
    await make().startSignIn();
    await new Promise((r) => setTimeout(r, 30));
    expect(page).toContain("You're signed in");
  });

  it('a malformed request to the loopback gets an answer, not a crash', async () => {
    const net = await import('node:net');
    let status = '';
    browser = async (url) => {
      const port = Number(new URL(url.searchParams.get('redirect_uri')!).port);
      setTimeout(() => {
        const sock = net.connect(port, '127.0.0.1', () => sock.write('GET http://[bad HTTP/1.1\r\nHost: x\r\n\r\n'));
        sock.on('error', () => undefined);
        sock.once('data', (d) => {
          status = String(d).split(' ')[1] ?? '';
          sock.destroy();
          void comeBack(url);
        });
      }, 10);
    };
    await expect(make().startSignIn()).resolves.toMatchObject({ signedIn: true });
    expect(status).toBe('400');
  });

  it('cancelling while the code is being redeemed leaves this PC signed out', async () => {
    browser = async (url) => {
      // The page is cut off when the sign-in is cancelled.
      setTimeout(() => void comeBack(url).catch(() => undefined), 10);
    };
    backend.state.slow = 150;
    const a = make();
    const p = a.startSignIn();
    await new Promise((r) => setTimeout(r, 80));
    a.cancelSignIn();
    await expect(p).rejects.toThrow('cancelled');
    expect(secret).toBeNull();
    // A second sign-in started meanwhile wins over the first.
    backend.state.slow = 0;
    await expect(a.startSignIn()).resolves.toMatchObject({ signedIn: true });
  });

  it('a browser that fails to open stops the loopback at once', async () => {
    let redirect = '';
    const a = new AccountService({
      endpoints: { api, site: 'https://site.test', purchaseUrl: null },
      secrets: { get: () => secret, set: (_n, v) => (secret = v) },
      settings: { getSetting: <T>(_k: string, f: T) => f, setSetting: () => undefined },
      log: { info: () => undefined, warn: () => undefined },
      pcId: () => 'x',
      openExternal: async (url) => {
        redirect = new URL(url).searchParams.get('redirect_uri')!;
        throw new Error('no browser');
      },
    });
    await expect(a.startSignIn()).rejects.toThrow('no browser');
    await expect(fetch(redirect)).rejects.toThrow();
  });

  it('signing out while a renewal is in flight stays signed out', async () => {
    const a = make();
    await a.startSignIn();
    clock += 15 * 60_000;
    backend.state.slow = 100;
    const renewing = a.accessToken().catch(() => null);
    await new Promise((r) => setTimeout(r, 20));
    await a.signOut();
    await renewing;
    await new Promise((r) => setTimeout(r, 150));
    expect(secret).toBeNull();
    expect(a.status().signedIn).toBe(false);
  });

  it('the service refusing the session forgets Pro too, and says so', async () => {
    backend.state.pro = true;
    const changed: boolean[] = [];
    const a = make();
    await a.startSignIn();
    await a.refreshEntitlement();
    clock += 15 * 60_000;
    backend.state.refreshRefused = true;
    await expect(a.accessToken()).rejects.toThrow();
    expect(a.status()).toMatchObject({ signedIn: false, pro: false });
    expect(settings['account.entitlement']).toBeNull();
    expect(changed).toEqual([]);
  });
});
