// The Nightport account on this PC: signing in through the browser (the website signs in with
// Google or Apple and hands back a one-time code, which this PC redeems with its PKCE verifier),
// keeping the backend's tokens in the OS's encrypted storage, the Pro entitlement, and the relay's
// short sign-in token. Nothing local ever waits on the backend: signed out, offline or the backend
// down, every feature on this PC works; only the relay (the phone app away from home) needs it.
// No Electron imports, so it is tested on plain Node.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AccountStatus } from '../shared/types';
import { UserError } from '../store/repo';

/** Where the account lives. Only official builds have one (OFFICIAL_BUILD); tests and dev pass their own. */
export interface AccountEndpoints {
  /** The backend (electron/account/endpoints.ts). */
  api: string;
  /** The website, whose /signin page signs in. */
  site: string;
  /** RevenueCat's Web Purchase Link for Pro, or null when there is none (no Upgrade button). */
  purchaseUrl: string | null;
}

interface Settings {
  getSetting<T>(key: string, fallback: T): T;
  setSetting(key: string, value: unknown): void;
}

export interface AccountDeps {
  endpoints: AccountEndpoints;
  secrets: { get(name: 'account'): string | null; set(name: 'account', value: string | null): void };
  settings: Settings;
  openExternal(url: string): Promise<void>;
  log: { info(e: string, d?: Record<string, unknown>): void; warn(e: string, d?: Record<string, unknown>): void };
  /** This PC's id for the relay (LinkService), registered with the account at sign-in. */
  pcId(): string;
  /** Told when the account's state changed (signed in or out, Pro or not). */
  changed?(): void;
  fetch?: typeof fetch;
  now?: () => number;
  /** How long the browser sign-in may take. */
  signInTimeoutMs?: number;
}

export type { AccountStatus };

interface Stored {
  refreshToken: string;
  accessToken: string;
  /** ms since epoch. */
  accessExpiresAt: number;
  appUserId: string | null;
}

interface Entitlement {
  active: boolean;
  until: string | null;
  checkedAt: number;
}

const ENTITLEMENT_KEY = 'account.entitlement';
export const CALLBACK_PATH = '/callback';
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;
/** An access token is renewed this long before it lapses. */
const RENEW_EARLY_MS = 60_000;
const REQUEST_TIMEOUT_MS = 15_000;
/** The PC asks for a phone wake-up at most this often. */
const WAKE_EVERY_MS = 30_000;

const b64url = (b: Buffer) => b.toString('base64url');

/** Equal strings, compared in constant time. */
function sameText(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** A PKCE pair: the verifier this PC keeps, and the S256 challenge the website sends on. */
export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = b64url(randomBytes(32));
  return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()) };
}

/** The website's sign-in address for this attempt. */
export function signInUrl(site: string, o: { challenge: string; state: string; redirectUri: string }): string {
  const u = new URL('/signin', site);
  u.searchParams.set('challenge', o.challenge);
  u.searchParams.set('state', o.state);
  u.searchParams.set('redirect_uri', o.redirectUri);
  return u.toString();
}

/** The page the browser shows after it comes back to this PC. */
function page(title: string, body: string): string {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Nightport</title>' +
    '<style>body{font:16px system-ui,sans-serif;background:#111;color:#eee;display:grid;place-items:center;height:100vh;margin:0}' +
    'main{max-width:28rem;padding:2rem}h1{font-size:1.25rem;margin:0 0 .5rem}p{color:#bbb;margin:0}</style></head>' +
    `<body><main><h1>${esc(title)}</h1><p>${esc(body)}</p></main></body></html>`
  );
}

interface Callback {
  code: string;
  state: string;
}

/**
 * Listens on 127.0.0.1 for the one redirect back from the website, then stops. Only GET /callback
 * with a code and the expected state is taken; the server closes as soon as one comes, on timeout,
 * or when cancelled.
 */
async function waitForCallback(
  state: string,
  timeoutMs: number,
  signal: AbortSignal,
): Promise<{ redirectUri: string; result: Promise<Callback> }> {
  let resolve!: (c: Callback) => void;
  let reject!: (e: Error) => void;
  const result = new Promise<Callback>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  result.catch(() => undefined);
  let done = false;
  const server = http.createServer((req, res) => {
    const send = (status: number, title: string, body: string, then?: () => void) => {
      res.writeHead(status, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        Connection: 'close',
      });
      // Closed once the page has gone out, so the browser shows it instead of a reset connection.
      if (then) res.once('finish', then);
      res.end(page(title, body));
    };
    let url: URL;
    try {
      url = new URL(req.url ?? '/', 'http://127.0.0.1');
    } catch {
      return send(400, 'Not found', 'Nothing here.');
    }
    if (req.method !== 'GET' || url.pathname !== CALLBACK_PATH || done) return send(404, 'Not found', 'Nothing here.');
    const code = url.searchParams.get('code') ?? '';
    const got = url.searchParams.get('state') ?? '';
    if (!code || code.length > 256 || !sameText(got, state)) {
      return send(400, 'That sign-in link is not for this attempt', 'Go back to Nightport and sign in again.');
    }
    done = true;
    clearTimeout(timer);
    resolve({ code, state: got });
    send(200, "You're signed in", 'You can close this tab and go back to Nightport.', () => finish(false));
  });
  /** Stops listening; on timeout or cancel, open connections are cut too. */
  const finish = (cut = true) => {
    clearTimeout(timer);
    server.close();
    if (cut) server.closeAllConnections?.();
    else server.closeIdleConnections?.();
  };
  const timer = setTimeout(() => {
    done = true;
    finish();
    reject(new UserError('The sign-in took too long. Try again.'));
  }, timeoutMs);
  timer.unref?.();
  signal.addEventListener(
    'abort',
    () => {
      if (done) return;
      done = true;
      finish();
      reject(new UserError('Sign-in was cancelled.'));
    },
    { once: true },
  );
  await new Promise<void>((res, rej) => {
    server.once('error', rej);
    server.listen(0, '127.0.0.1', () => res());
  });
  const { port } = server.address() as AddressInfo;
  return { redirectUri: `http://127.0.0.1:${port}${CALLBACK_PATH}`, result };
}

export class AccountService {
  private signIn: AbortController | null = null;
  private problem: string | null = null;
  private renewing: Promise<string> | null = null;
  private lastWake = -Infinity;
  /**
   * Bumped by every sign-in and sign-out: work begun under an older one (an exchange, a renewal, a
   * Pro check still in flight) writes nothing when it finishes.
   */
  private gen = 0;

  constructor(private readonly d: AccountDeps) {}

  private get fetch(): typeof fetch {
    return this.d.fetch ?? fetch;
  }

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  private stored(): Stored | null {
    const raw = this.d.secrets.get('account');
    if (!raw) return null;
    try {
      const v = JSON.parse(raw) as Partial<Stored>;
      if (typeof v.refreshToken !== 'string' || typeof v.accessToken !== 'string') return null;
      return {
        refreshToken: v.refreshToken,
        accessToken: v.accessToken,
        accessExpiresAt: typeof v.accessExpiresAt === 'number' ? v.accessExpiresAt : 0,
        appUserId: typeof v.appUserId === 'string' ? v.appUserId : null,
      };
    } catch {
      return null;
    }
  }

  private store(s: Stored | null): void {
    this.d.secrets.set('account', s ? JSON.stringify(s) : null);
  }

  private entitlement(): Entitlement | null {
    const e = this.d.settings.getSetting<Partial<Entitlement> | null>(ENTITLEMENT_KEY, null);
    return e && typeof e.active === 'boolean'
      ? { active: e.active, until: typeof e.until === 'string' ? e.until : null, checkedAt: e.checkedAt ?? 0 }
      : null;
  }

  status(): AccountStatus {
    const signedIn = this.stored() !== null;
    const e = signedIn ? this.entitlement() : null;
    const pro = e?.active ?? false;
    return {
      available: true,
      signedIn,
      signingIn: this.signIn !== null,
      pro,
      proUntil: e?.until ?? null,
      canUpgrade: signedIn && !pro && Boolean(this.d.endpoints.purchaseUrl),
      problem: this.problem,
    };
  }

  /** One request to the backend: JSON in and out, the backend's own words on a refusal. */
  private async call<T>(
    method: 'GET' | 'POST' | 'DELETE',
    route: string,
    o: { body?: unknown; token?: string } = {},
  ): Promise<{ ok: true; data: T } | { ok: false; status: number; code: string; error: string }> {
    const res = await this.fetch(new URL(route, this.d.endpoints.api), {
      method,
      headers: {
        ...(o.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(o.token ? { Authorization: `Bearer ${o.token}` } : {}),
      },
      body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    let json: { ok?: boolean; data?: T; code?: string; error?: string } = {};
    try {
      json = (await res.json()) as typeof json;
    } catch {
      // Not JSON (a proxy's error page): judged by the status below.
    }
    if (res.ok && json.ok !== false) return { ok: true, data: json.data as T };
    return {
      ok: false,
      status: res.status,
      code: typeof json.code === 'string' ? json.code : 'failed',
      error: typeof json.error === 'string' ? json.error : `The Nightport service answered ${res.status}.`,
    };
  }

  private changed(): void {
    this.d.changed?.();
  }

  /**
   * Opens the browser to sign in and waits for it to come back. A second call cancels the first.
   * Resolves once signed in; rejects with the reason in words.
   */
  async startSignIn(): Promise<AccountStatus> {
    this.signIn?.abort();
    const abort = new AbortController();
    this.signIn = abort;
    const gen = ++this.gen;
    this.problem = null;
    this.changed();
    try {
      const { verifier, challenge } = pkcePair();
      const state = b64url(randomBytes(24));
      const { redirectUri, result } = await waitForCallback(
        state,
        this.d.signInTimeoutMs ?? SIGN_IN_TIMEOUT_MS,
        abort.signal,
      );
      try {
        await this.d.openExternal(signInUrl(this.d.endpoints.site, { challenge, state, redirectUri }));
      } catch (e) {
        // No browser opened: the loopback stops listening now, not at the timeout.
        abort.abort();
        throw e;
      }
      const back = await result;
      const r = await this.call<{
        accessToken: string;
        refreshToken: string;
        expiresIn: number;
        account?: { appUserId?: string; entitlementActive?: boolean; entitlementUntil?: string | null };
      }>('POST', '/v1/auth/exchange', {
        body: { code: back.code, verifier, state: back.state, redirectUri, platform: 'desktop' },
      });
      if (!r.ok) throw new UserError(`Sign-in didn't finish: ${r.error}`);
      // Cancelled, signed out or started again while the code was being redeemed: this one is over.
      if (abort.signal.aborted || gen !== this.gen) throw new UserError('Sign-in was cancelled.');
      this.store({
        accessToken: r.data.accessToken,
        refreshToken: r.data.refreshToken,
        accessExpiresAt: this.now() + r.data.expiresIn * 1000,
        appUserId: r.data.account?.appUserId ?? null,
      });
      if (r.data.account && typeof r.data.account.entitlementActive === 'boolean') {
        this.saveEntitlement(r.data.account.entitlementActive, r.data.account.entitlementUntil ?? null);
      }
      this.d.log.info('account_signed_in');
      // This PC is registered for the relay; a refusal (three PCs already) is said, not fatal. With it,
      // until when Pro lasts: the page reads the account once this is done.
      await Promise.all([
        this.registerPc().catch((e) => {
          this.problem = e instanceof Error ? e.message : String(e);
        }),
        this.refreshEntitlement().catch(() => undefined),
      ]);
      if (this.signIn === abort) this.signIn = null;
      return this.status();
    } catch (e) {
      if (!abort.signal.aborted || this.signIn === abort) {
        this.problem = e instanceof Error ? e.message : String(e);
      }
      throw e instanceof UserError
        ? e
        : new UserError(`Sign-in didn't finish: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (this.signIn === abort) this.signIn = null;
      this.changed();
    }
  }

  cancelSignIn(): void {
    this.signIn?.abort();
  }

  /** A valid access token, renewed (with rotation) when it is about to lapse. Null when signed out. */
  async accessToken(): Promise<string | null> {
    const s = this.stored();
    if (!s) return null;
    if (s.accessExpiresAt - RENEW_EARLY_MS > this.now()) return s.accessToken;
    this.renewing ??= this.renew(s).finally(() => {
      this.renewing = null;
    });
    return this.renewing;
  }

  private async renew(s: Stored): Promise<string> {
    const gen = this.gen;
    const r = await this.call<{ accessToken: string; refreshToken: string; expiresIn: number }>(
      'POST',
      '/v1/auth/refresh',
      { body: { refreshToken: s.refreshToken } },
    );
    if (gen !== this.gen) throw new UserError('You were signed out.');
    if (!r.ok) {
      // A refused refresh token (revoked, reused, lapsed) signs this PC out; a network or server
      // problem keeps the tokens for next time.
      if (r.status === 401 || r.status === 403) {
        this.gen += 1;
        this.store(null);
        this.d.settings.setSetting(ENTITLEMENT_KEY, null);
        this.problem = 'You were signed out. Sign in again to use the phone app away from home.';
        this.d.log.warn('account_signed_out_by_server', { code: r.code });
        this.changed();
      }
      throw new UserError(r.error);
    }
    const next: Stored = {
      ...s,
      accessToken: r.data.accessToken,
      refreshToken: r.data.refreshToken,
      accessExpiresAt: this.now() + r.data.expiresIn * 1000,
    };
    this.store(next);
    return next.accessToken;
  }

  private saveEntitlement(active: boolean, until: string | null): void {
    const before = this.entitlement();
    this.d.settings.setSetting(ENTITLEMENT_KEY, { active, until, checkedAt: this.now() });
    if (before?.active !== active) this.changed();
  }

  /** Asks the backend for Pro. On any failure the last answer stands. */
  async refreshEntitlement(): Promise<AccountStatus> {
    const gen = this.gen;
    const token = await this.accessToken().catch(() => null);
    if (!token) return this.status();
    const r = await this.call<{ active: boolean; until: string | null; appUserId?: string }>(
      'GET',
      '/v1/account/entitlement',
      { token },
    ).catch(() => null);
    if (r?.ok && gen === this.gen) {
      this.saveEntitlement(Boolean(r.data.active), r.data.until ?? null);
      const s = this.stored();
      if (s && r.data.appUserId && s.appUserId !== r.data.appUserId) this.store({ ...s, appUserId: r.data.appUserId });
    }
    return this.status();
  }

  private async registerPc(): Promise<void> {
    const token = await this.accessToken();
    if (!token) return;
    const r = await this.call('POST', '/v1/pcs', { token, body: { pcId: this.d.pcId() } });
    if (!r.ok) throw new UserError(r.error);
  }

  /** The relay's short sign-in token, or null (signed out, or no Pro: the relay says why). */
  async relayToken(): Promise<string | null> {
    const token = await this.accessToken();
    if (!token) return null;
    const r = await this.call<{ token: string }>('POST', '/v1/auth/relay-token', { token });
    if (r.ok) return r.data.token;
    if (r.code === 'no_pro') {
      this.saveEntitlement(false, null);
      return null;
    }
    throw new UserError(r.error);
  }

  /**
   * Asks the service to wake this account's phones (a data-only push, no content): something here
   * needs them and none is connected. At most once every 30 seconds from here; the service has its
   * own limit too. Never throws: a phone that isn't woken connects next time it opens.
   */
  async wakePhones(): Promise<boolean> {
    const at = this.now();
    if (at - this.lastWake < WAKE_EVERY_MS) return false;
    this.lastWake = at;
    try {
      const token = await this.accessToken();
      if (!token) return false;
      const r = await this.call('POST', '/v1/push/wake', { token, body: {} });
      if (!r.ok && r.code !== 'push_off' && r.status !== 429) this.d.log.warn('account_wake_failed', { code: r.code });
      return r.ok;
    } catch {
      return false;
    }
  }

  /** Opens the Pro purchase page for this account in the browser. */
  async upgrade(): Promise<void> {
    const link = this.d.endpoints.purchaseUrl;
    if (!link) throw new UserError('Buying Pro is not available in this build.');
    let s = this.stored();
    if (!s) throw new UserError('Sign in first.');
    if (!s.appUserId) {
      await this.refreshEntitlement();
      s = this.stored();
    }
    if (!s?.appUserId) throw new UserError("Nightport couldn't reach its service to start the purchase. Try again.");
    await this.d.openExternal(`${link.replace(/\/+$/, '')}/${encodeURIComponent(s.appUserId)}`);
  }

  /** Signs this PC out: the session is revoked when the backend can be reached, and forgotten here either way. */
  async signOut(): Promise<AccountStatus> {
    this.signIn?.abort();
    // Anything still in flight (a renewal, a Pro check) now writes nothing back.
    this.gen += 1;
    await this.renewing?.catch(() => null);
    const s = this.stored();
    if (s) {
      const token = s.accessExpiresAt > this.now() ? s.accessToken : await this.accessToken().catch(() => null);
      if (token) await this.call('POST', '/v1/auth/revoke', { token, body: {} }).catch(() => undefined);
    }
    this.store(null);
    this.d.settings.setSetting(ENTITLEMENT_KEY, null);
    this.problem = null;
    this.d.log.info('account_signed_out');
    this.changed();
    return this.status();
  }
}
