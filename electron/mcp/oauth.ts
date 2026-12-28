// Browser OAuth 2.1 (PKCE) for remote MCP servers. Uses @modelcontextprotocol/sdk's
// OAuthClientProvider so RFC 9728 protected-resource metadata, RFC 8414 authorization-server
// metadata, dynamic client registration, PKCE S256, and token refresh follow the standard spec.
// Interactive sign-in stages credentials in memory and commits to encrypted Secrets (safeStorage)
// ONLY after authorization + token exchange succeed and the server's epoch has not changed
// (preventing premature wipe on cancel and preventing stale writes after sign-out/rename/remove).
// No Electron imports.
import { randomBytes } from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  auth as runMcpAuth,
  type OAuthClientProvider,
  type OAuthDiscoveryState,
  UnauthorizedError,
} from '@modelcontextprotocol/sdk/client/auth.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from '@modelcontextprotocol/sdk/shared/auth.js';
import type { FetchLike } from '@modelcontextprotocol/sdk/shared/transport.js';
import { OFFICIAL_BUILD } from '../edition';
import type { Secrets } from '../secrets';
import { type McpProbeResult, type McpTransport, toolTokens } from '../shared/mcp';
import { UserError } from '../store/repo';

export type OAuthSecrets = Pick<Secrets, 'getMcpOAuth' | 'setMcpOAuth' | 'hasMcpOAuth'>;

export interface McpOAuthStored {
  url: string;
  tokens?: OAuthTokens;
  /** Epoch ms when the current tokens were saved. */
  obtainedAt?: number;
  /** Epoch ms when tokens.access_token expires (derived from tokens.expires_in when provided). */
  expiresAt?: number;
  clientInformation?: OAuthClientInformationMixed;
  discoveryState?: OAuthDiscoveryState;
}

const DEFAULT_REFRESH_SKEW_MS = 5 * 60_000;
/** A connection about to use a token this close to its end has it renewed first. */
const RENEW_BEFORE_MS = 30_000;

/**
 * How early to renew a token: five minutes before it runs out, or at half its life when it lasts
 * less than ten (some services give out five-minute tokens), never under 30 seconds.
 */
export function oauthRefreshSkew(stored: McpOAuthStored | null | undefined): number {
  if (typeof stored?.expiresAt !== 'number' || typeof stored.obtainedAt !== 'number') return DEFAULT_REFRESH_SKEW_MS;
  const life = stored.expiresAt - stored.obtainedAt;
  return life > 0 ? Math.max(30_000, Math.min(DEFAULT_REFRESH_SKEW_MS, Math.floor(life / 2))) : DEFAULT_REFRESH_SKEW_MS;
}
/** Fallback proactive refresh cadence when a server omits expires_in but provides a refresh_token. */
const FALLBACK_REFRESH_AGE_MS = 50 * 60_000;

export function stampOAuthExpiry(tokens: OAuthTokens, now = Date.now()): { obtainedAt: number; expiresAt?: number } {
  const expiresIn = tokens.expires_in;
  if (typeof expiresIn === 'number' && Number.isFinite(expiresIn) && expiresIn > 0) {
    return { obtainedAt: now, expiresAt: now + Math.round(expiresIn * 1000) };
  }
  return { obtainedAt: now };
}

/** True when a stored OAuth token has a known expiry timestamp that has already passed. */
export function isOAuthTokenExpired(stored: McpOAuthStored | null | undefined, now = Date.now()): boolean {
  return Boolean(stored?.tokens?.access_token && typeof stored.expiresAt === 'number' && now >= stored.expiresAt);
}

/**
 * True when a stored OAuth token is approaching expiry (within skewMs) or has aged past the
 * fallback refresh window while holding a refresh_token.
 */
export function isOAuthTokenExpiring(
  stored: McpOAuthStored | null | undefined,
  skewMs = DEFAULT_REFRESH_SKEW_MS,
  now = Date.now(),
): boolean {
  if (!stored?.tokens?.access_token) return false;
  if (typeof stored.expiresAt === 'number') return now + skewMs >= stored.expiresAt;
  if (stored.tokens.refresh_token && typeof stored.obtainedAt === 'number') {
    return now - stored.obtainedAt >= FALLBACK_REFRESH_AGE_MS;
  }
  return false;
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const DEFAULT_SIGNIN_TIMEOUT_MS = 3 * 60_000;

/** Per-server monotonic epoch so sign-out, rename, or removal invalidates any in-flight OAuth write. */
const oauthEpochs = new Map<string, number>();

export function getMcpOAuthEpoch(serverName: string): number {
  return oauthEpochs.get(serverName) ?? 0;
}

export function bumpMcpOAuthEpoch(serverName: string): number {
  const next = getMcpOAuthEpoch(serverName) + 1;
  oauthEpochs.set(serverName, next);
  return next;
}

/** Per-server serial queue so overlapping token refreshes never race on the same key file. */
const writeQueues = new Map<string, Promise<unknown>>();

function serializeOAuthOp<T>(serverName: string, fn: () => Promise<T> | T): Promise<T> {
  const prev = writeQueues.get(serverName) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(() => fn());
  writeQueues.set(serverName, next);
  const cleanup = () => {
    if (writeQueues.get(serverName) === next) writeQueues.delete(serverName);
  };
  void next.then(cleanup, cleanup);
  return next;
}

export function isAllowedOAuthUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol === 'https:') return true;
    return u.protocol === 'http:' && LOOPBACK_HOSTS.has(u.hostname);
  } catch {
    return false;
  }
}

/**
 * Asks for a refresh token where the service hands one out only on request. OIDC services (Ory
 * Hydra, which Tripo runs, Keycloak, Auth0) issue a refresh token only for the `offline_access`
 * scope, and the SDK requests just the scopes the tool server lists, which never include it. Without
 * one the access token can't be renewed and the server needs a browser sign-in every time it
 * expires. This adds `offline_access` to the tool server's listed scopes, only when its
 * authorization server says it supports that scope. Sign-in only: a refresh sends no scope.
 */
export function withOfflineAccess(baseFetch: FetchLike): FetchLike {
  const json = async (res: Response): Promise<Record<string, unknown> | null> => {
    try {
      const v: unknown = await res.clone().json();
      return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  };
  const supportsOffline = async (issuer: string): Promise<boolean> => {
    let u: URL;
    try {
      u = new URL(issuer);
    } catch {
      return false;
    }
    const path = u.pathname === '/' ? '' : u.pathname.replace(/\/$/, '');
    for (const doc of [`/.well-known/oauth-authorization-server${path}`, `/.well-known/openid-configuration${path}`]) {
      try {
        const res = await baseFetch(`${u.origin}${doc}`, { headers: { accept: 'application/json' } });
        if (!res.ok) continue;
        const meta = await json(res);
        const scopes = meta?.scopes_supported;
        return Array.isArray(scopes) && scopes.includes('offline_access');
      } catch {
        // Try the next document.
      }
    }
    return false;
  };
  return async (input, init) => {
    const res = await baseFetch(input, init);
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
    let isResourceMeta = false;
    try {
      isResourceMeta = new URL(href).pathname.startsWith('/.well-known/oauth-protected-resource');
    } catch {
      isResourceMeta = false;
    }
    if (!res.ok || !isResourceMeta) return res;
    const body = await json(res);
    const scopes = body?.scopes_supported;
    const servers = body?.authorization_servers;
    if (!body || !Array.isArray(scopes) || scopes.includes('offline_access')) return res;
    const issuer = Array.isArray(servers) && typeof servers[0] === 'string' ? servers[0] : null;
    if (!issuer || !(await supportsOffline(issuer))) return res;
    return new Response(JSON.stringify({ ...body, scopes_supported: [...scopes, 'offline_access'] }), {
      status: res.status,
      headers: { 'content-type': 'application/json' },
    });
  };
}

export function readStoredOAuth(
  secrets: Pick<Secrets, 'getMcpOAuth'>,
  serverName: string,
  expectedUrl: string,
): McpOAuthStored | null {
  const raw = secrets.getMcpOAuth(serverName);
  if (!raw || typeof raw.url !== 'string' || raw.url !== expectedUrl) return null;
  return raw as unknown as McpOAuthStored;
}

export function storedOAuthAccessToken(
  secrets: Pick<Secrets, 'getMcpOAuth'>,
  serverName: string,
  expectedUrl: string | null,
): string | null {
  if (!expectedUrl) return null;
  const stored = readStoredOAuth(secrets, serverName, expectedUrl);
  const tok = stored?.tokens?.access_token;
  return typeof tok === 'string' && tok.length > 0 ? tok : null;
}

function mutateStoredGuarded(
  secrets: Pick<Secrets, 'getMcpOAuth' | 'setMcpOAuth'>,
  serverName: string,
  url: string,
  expectedEpoch: number,
  fn: (cur: McpOAuthStored) => McpOAuthStored | null,
): boolean {
  if (getMcpOAuthEpoch(serverName) !== expectedEpoch) return false;
  const cur = readStoredOAuth(secrets, serverName, url) ?? { url };
  const next = fn(cur);
  if (!next || (!next.tokens && !next.clientInformation && !next.discoveryState)) {
    secrets.setMcpOAuth(serverName, null);
  } else {
    secrets.setMcpOAuth(serverName, next as unknown as Record<string, unknown>);
  }
  return true;
}

/**
 * Enforces no-redirect on requests to the MCP server's own origin (where custom resource headers
 * or Bearer tokens go), and strips custom resource headers if an OAuth discovery/token request
 * targets a different authorization-server origin.
 */
export function safeOAuthFetch(
  resourceUrl: URL,
  customHeaderNames: readonly string[],
  baseFetch: FetchLike = fetch,
): FetchLike {
  const customLower = new Set(customHeaderNames.map((n) => n.toLowerCase()));
  return (input, init) => {
    const targetHref = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
    let targetOrigin = '';
    try {
      targetOrigin = new URL(targetHref).origin;
    } catch {
      targetOrigin = '';
    }
    const sameResourceOrigin = targetOrigin === resourceUrl.origin;
    if (sameResourceOrigin) {
      return baseFetch(input, { ...init, redirect: 'error' });
    }
    // Never forward custom MCP server headers to third-party authorization servers.
    if (customLower.size > 0 && init?.headers) {
      const headers = new Headers(init.headers);
      for (const name of customLower) headers.delete(name);
      return baseFetch(input, { ...init, headers, redirect: 'error' });
    }
    return baseFetch(input, { ...init, redirect: 'error' });
  };
}

/**
 * Non-interactive OAuth provider for normal connections (hub, test, probe). Supplies saved tokens
 * and allows silent refresh_token exchange, serialized and epoch-guarded so stale refreshes after
 * sign-out or removal can never write tokens back. Refuses to pop open a browser unprompted.
 */
export function storedOAuthProvider(
  serverName: string,
  url: string,
  secrets: Pick<Secrets, 'getMcpOAuth' | 'setMcpOAuth'>,
  opts?: {
    onTokenUpdated?: () => void;
    /** Renews an expiring token through the app's one refresh per server, before it is handed out. */
    renew?: () => Promise<void>;
  },
): OAuthClientProvider {
  const startEpoch = getMcpOAuthEpoch(serverName);
  /** The refresh token this connection was last given: only that one may be thrown away as refused. */
  let handedOut: string | undefined;
  const metadata: OAuthClientMetadata = {
    redirect_uris: ['http://127.0.0.1/oauth/callback'],
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    client_name: 'Nightport',
  };
  return {
    get redirectUrl() {
      return 'http://127.0.0.1/oauth/callback';
    },
    get clientMetadata() {
      return metadata;
    },
    clientInformation() {
      if (getMcpOAuthEpoch(serverName) !== startEpoch) return undefined;
      return readStoredOAuth(secrets, serverName, url)?.clientInformation;
    },
    saveClientInformation(info) {
      return serializeOAuthOp(serverName, () => {
        mutateStoredGuarded(secrets, serverName, url, startEpoch, (cur) => ({ ...cur, clientInformation: info }));
      });
    },
    async tokens() {
      if (getMcpOAuthEpoch(serverName) !== startEpoch) return undefined;
      const before = opts?.renew ? readStoredOAuth(secrets, serverName, url) : null;
      if (opts?.renew && before?.tokens?.refresh_token && isOAuthTokenExpiring(before, RENEW_BEFORE_MS))
        await opts.renew().catch(() => undefined);
      if (getMcpOAuthEpoch(serverName) !== startEpoch) return undefined;
      const tokens = readStoredOAuth(secrets, serverName, url)?.tokens;
      handedOut = tokens?.refresh_token;
      return tokens;
    },
    saveTokens(tokens) {
      return serializeOAuthOp(serverName, () => {
        const stamped = stampOAuthExpiry(tokens);
        const wrote = mutateStoredGuarded(secrets, serverName, url, startEpoch, (cur) => ({
          ...cur,
          tokens,
          obtainedAt: stamped.obtainedAt,
          ...(stamped.expiresAt !== undefined ? { expiresAt: stamped.expiresAt } : { expiresAt: undefined }),
        }));
        if (wrote) opts?.onTokenUpdated?.();
      });
    },
    discoveryState() {
      if (getMcpOAuthEpoch(serverName) !== startEpoch) return undefined;
      return readStoredOAuth(secrets, serverName, url)?.discoveryState;
    },
    saveDiscoveryState(state) {
      return serializeOAuthOp(serverName, () => {
        mutateStoredGuarded(secrets, serverName, url, startEpoch, (cur) => ({ ...cur, discoveryState: state }));
      });
    },
    redirectToAuthorization() {
      throw new UserError(
        `Sign-in is required for ${serverName}. Open Settings, Tools and MCP, and click Sign in in browser.`,
      );
    },
    saveCodeVerifier() {
      // Non-interactive provider never initiates authorization code grants.
    },
    codeVerifier() {
      return '';
    },
    invalidateCredentials(scope) {
      return serializeOAuthOp(serverName, () => {
        mutateStoredGuarded(secrets, serverName, url, startEpoch, (cur) => {
          // Refused because another connection used it first and saved newer ones: those stay.
          const stale = handedOut !== undefined && cur?.tokens?.refresh_token !== handedOut;
          if (scope === 'all') return stale ? cur : null;
          const next: McpOAuthStored = { ...cur };
          if (scope === 'tokens' && !stale) delete next.tokens;
          if (scope === 'client') delete next.clientInformation;
          if (scope === 'discovery') delete next.discoveryState;
          return next;
        });
      });
    },
  };
}

const CALLBACK_PAGE = (title: string, line: string) =>
  `<!doctype html><meta charset="utf-8"><title>${title}</title>` +
  '<body style="font:15px system-ui,sans-serif;background:#111318;color:#e8eaf0;display:grid;place-items:center;height:100vh;margin:0">' +
  `<div style="max-width:420px;padding:24px"><h1 style="font-size:19px;margin:0 0 8px">${title}</h1><p style="margin:0;color:#a9aec0;line-height:1.45">${line}</p></div>`;

interface LoopbackWaiter {
  redirectUrl: string;
  wait(): Promise<string>;
  close(): void;
}

/**
 * Starts an ephemeral loopback HTTP listener on 127.0.0.1:0 for one OAuth callback.
 * Mismatched states or malformed requests receive HTTP 400 without terminating the legitimate
 * sign-in wait (prevents drive-by local requests from aborting an in-progress browser sign-in).
 */
/**
 * Nightport's public client metadata document: who the app is, for a service that takes a client
 * by its URL and offers no registration (SEP-991). It lists the fixed callback address below.
 */
export const NIGHTPORT_CLIENT_URL = 'https://affluentlabs.dev/nightport/oauth-client.json';
/** The callback port that document names, so a service that matches the address exactly accepts it. */
export const CLIENT_URL_CALLBACK_PORT = 47851;

/**
 * Returns the hosted client metadata URL only for official release builds (NIGHTPORT_OFFICIAL=1).
 * Community and source builds return undefined and use dynamic client registration only.
 */
export function mcpClientMetadataUrl(officialBuild = OFFICIAL_BUILD): string | undefined {
  return officialBuild ? NIGHTPORT_CLIENT_URL : undefined;
}

function startLoopbackCallback(expectedState: string, timeoutMs: number, port = 0): Promise<LoopbackWaiter> {
  return new Promise((resolveReady, rejectReady) => {
    let settled = false;
    let resolveCode!: (code: string) => void;
    let rejectCode!: (err: Error) => void;
    const codePromise = new Promise<string>((res, rej) => {
      resolveCode = res;
      rejectCode = rej;
    });
    codePromise.catch(() => undefined);

    let timer: NodeJS.Timeout | undefined;
    const server = http.createServer((req, res) => {
      const reply = (status: number, title: string, line: string) =>
        res
          .writeHead(status, {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            'referrer-policy': 'no-referrer',
          })
          .end(CALLBACK_PAGE(title, line));

      let u: URL;
      try {
        u = new URL(req.url ?? '/', 'http://127.0.0.1');
      } catch {
        reply(400, 'Invalid request', 'Nightport could not read this sign-in callback.');
        return;
      }

      if (req.method !== 'GET' || u.pathname !== '/oauth/callback') {
        res.writeHead(404).end();
        return;
      }

      if (u.searchParams.get('state') !== expectedState) {
        reply(400, "Sign-in didn't match", 'This callback did not match the sign-in Nightport started.');
        return;
      }
      const err = u.searchParams.get('error');
      const code = u.searchParams.get('code');
      if (err || !code) {
        reply(400, 'Sign-in cancelled', 'You can close this tab and go back to Nightport.');
        finish(
          new UserError(err ? `Sign-in was not completed (${err.slice(0, 60)}).` : 'The server returned no code.'),
        );
        return;
      }
      reply(
        200,
        'Authorization received',
        'You can close this tab and return to Nightport while it finishes connecting.',
      );
      finish(null, code);
    });

    const close = () => {
      if (timer) clearTimeout(timer);
      server.close();
      server.closeAllConnections();
    };

    const finish = (err: Error | null, code?: string) => {
      if (settled) return;
      settled = true;
      close();
      if (err) rejectCode(err);
      else resolveCode(code!);
    };

    server.on('error', (err) => {
      if (!settled) {
        settled = true;
        rejectReady(new UserError(`Could not open a local callback listener for sign-in: ${err.message}`));
      }
    });

    server.listen(port, '127.0.0.1', () => {
      const addr = server.address() as AddressInfo | null;
      if (!addr) {
        close();
        rejectReady(new UserError('Could not determine the local callback port for sign-in.'));
        return;
      }
      timer = setTimeout(() => {
        finish(new UserError('Sign-in timed out before the browser returned. Try again when ready.'));
      }, timeoutMs);
      resolveReady({
        redirectUrl: `http://127.0.0.1:${addr.port}/oauth/callback`,
        wait: () => codePromise,
        close,
      });
    });
  });
}

function makeRemoteTransport(
  url: URL,
  transport: Exclude<McpTransport, 'stdio'>,
  authProvider: OAuthClientProvider,
  headers: Record<string, string>,
  fetchFn: FetchLike,
): StreamableHTTPClientTransport | SSEClientTransport {
  const requestInit = Object.keys(headers).length ? { headers } : undefined;
  return transport === 'sse'
    ? new SSEClientTransport(url, { authProvider, requestInit, fetch: fetchFn })
    : new StreamableHTTPClientTransport(url, { authProvider, requestInit, fetch: fetchFn });
}

/**
 * Interactive OAuth 2.1 browser sign-in for one remote MCP server.
 * Stages the new registration and tokens in memory until authorization + verification succeed;
 * cancelling or failing leaves any previous saved grant untouched. Commits to Secrets only when
 * `commit` is true (default) and the server's OAuth epoch has not changed.
 */
export async function signInMcpOAuth(opts: {
  serverName: string;
  url: string;
  transport: Exclude<McpTransport, 'stdio'>;
  headers?: Record<string, string>;
  secrets: Pick<Secrets, 'getMcpOAuth' | 'setMcpOAuth'>;
  openUrl(url: string): Promise<void>;
  version: string;
  timeoutMs?: number;
  fetchFn?: FetchLike;
  /** Default true: write verified tokens to encrypted Secrets (if server epoch is still current). */
  commit?: boolean;
  /**
   * Sign in as the client named by Nightport's public metadata document, for a service with no
   * registration. Tried on its own after registration is refused; not set by callers.
   */
  byClientUrl?: boolean;
  /** Defaults to OFFICIAL_BUILD. When false, never uses NIGHTPORT_CLIENT_URL (dynamic registration only). */
  officialBuild?: boolean;
}): Promise<{ probe: McpProbeResult; staged: McpOAuthStored | null }> {
  const officialBuild = opts.officialBuild ?? OFFICIAL_BUILD;
  const useClientUrl = Boolean(opts.byClientUrl) && officialBuild;
  if (!isAllowedOAuthUrl(opts.url)) {
    throw new UserError('Browser sign-in requires an https:// server address.');
  }
  const serverUrl = new URL(opts.url);
  const startEpoch = getMcpOAuthEpoch(opts.serverName);
  const state = randomBytes(24).toString('base64url');
  const waiter = await startLoopbackCallback(
    state,
    opts.timeoutMs ?? DEFAULT_SIGNIN_TIMEOUT_MS,
    useClientUrl ? CLIENT_URL_CALLBACK_PORT : 0,
  );
  const headers = opts.headers ?? {};
  const guardedFetch = withOfflineAccess(safeOAuthFetch(serverUrl, Object.keys(headers), opts.fetchFn ?? fetch));

  // Stage everything in memory first so cancellation or failure NEVER wipes a working existing grant.
  // Discovery runs fresh each sign-in: a saved one from before asked for no refresh token.
  const staged: McpOAuthStored = { url: opts.url };

  let savedVerifier = '';
  let redirected = false;
  let openPromise: Promise<void> | null = null;

  const metadata: OAuthClientMetadata = {
    redirect_uris: [waiter.redirectUrl],
    token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    client_name: 'Nightport',
  };

  const stagedProvider: OAuthClientProvider = {
    get redirectUrl() {
      return waiter.redirectUrl;
    },
    get clientMetadata() {
      return metadata;
    },
    get clientMetadataUrl() {
      return useClientUrl ? mcpClientMetadataUrl(officialBuild) : undefined;
    },
    state() {
      return state;
    },
    clientInformation() {
      return staged.clientInformation;
    },
    saveClientInformation(info) {
      staged.clientInformation = info;
    },
    tokens() {
      return staged.tokens;
    },
    saveTokens(tokens) {
      const stamped = stampOAuthExpiry(tokens);
      staged.tokens = tokens;
      staged.obtainedAt = stamped.obtainedAt;
      if (stamped.expiresAt !== undefined) staged.expiresAt = stamped.expiresAt;
      else delete staged.expiresAt;
    },
    discoveryState() {
      return staged.discoveryState;
    },
    saveDiscoveryState(discovery) {
      staged.discoveryState = discovery;
    },
    redirectToAuthorization(authorizationUrl) {
      if (!isAllowedOAuthUrl(authorizationUrl.href)) {
        throw new UserError('The server sent a non-HTTPS sign-in link, so Nightport refused to open it.');
      }
      redirected = true;
      openPromise = opts.openUrl(authorizationUrl.href);
    },
    saveCodeVerifier(verifier) {
      savedVerifier = verifier;
    },
    codeVerifier() {
      return savedVerifier;
    },
    invalidateCredentials(scope) {
      if (scope === 'all' || scope === 'tokens') delete staged.tokens;
      if (scope === 'all' || scope === 'client') delete staged.clientInformation;
      if (scope === 'all' || scope === 'discovery') delete staged.discoveryState;
    },
  };

  const commitIfCurrent = async () => {
    if (opts.commit === false) return;
    if (!staged.tokens) return;
    await serializeOAuthOp(opts.serverName, () => {
      if (getMcpOAuthEpoch(opts.serverName) !== startEpoch) {
        throw new UserError('This server was signed out, renamed, or removed while signing in.');
      }
      opts.secrets.setMcpOAuth(opts.serverName, staged as unknown as Record<string, unknown>);
    });
  };

  const client = new Client({ name: 'nightport', version: opts.version });
  const transport = makeRemoteTransport(serverUrl, opts.transport, stagedProvider, headers, guardedFetch);
  try {
    try {
      await client.connect(transport);
    } catch (err) {
      if (!(err instanceof UnauthorizedError) || !redirected) {
        const msg = err instanceof Error ? err.message : String(err);
        // No registration offered: on official builds only, try once more with the hosted client document.
        if (!redirected && !opts.byClientUrl && /dynamic client registration/i.test(msg)) {
          if (officialBuild) {
            waiter.close();
            await client.close().catch(() => undefined);
            return await signInMcpOAuth({ ...opts, byClientUrl: true, officialBuild });
          }
          throw new UserError(
            'This service does not offer dynamic client registration, and source builds do not use the hosted Affluent Labs client URL. If it gives API keys, add one as a header instead (Edit, step 2).',
          );
        }
        throw new UserError(
          redirected
            ? msg
            : /dynamic client registration/i.test(msg)
              ? 'This service only lets apps it knows sign in, and it did not accept Nightport. If it gives API keys, add one as a header instead (Edit, step 2).'
              : `This server did not offer browser sign-in (${msg.slice(0, 240)}).`,
        );
      }
      await openPromise;
      const code = await waiter.wait();
      await transport.finishAuth(code);
      await client.close().catch(() => undefined);

      // Verify connection & tool list using the staged token before committing to disk.
      const verifyClient = new Client({ name: 'nightport', version: opts.version });
      const verifyTransport = makeRemoteTransport(serverUrl, opts.transport, stagedProvider, headers, guardedFetch);
      let probe: McpProbeResult;
      try {
        await verifyClient.connect(verifyTransport);
        probe = await listToolsFromClient(verifyClient);
      } finally {
        await verifyClient.close().catch(() => undefined);
      }
      await commitIfCurrent();
      return { probe, staged: staged.tokens ? staged : null };
    }
    const probe = await listToolsFromClient(client);
    await commitIfCurrent();
    return { probe, staged: staged.tokens ? staged : null };
  } finally {
    waiter.close();
    await client.close().catch(() => undefined);
  }
}

async function listToolsFromClient(client: Client): Promise<McpProbeResult> {
  const tools: McpProbeResult['tools'] = [];
  let tokens = 0;
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const r = await client.listTools(cursor ? { cursor } : undefined);
    for (const t of r.tools) {
      tokens += toolTokens(t);
      tools.push({
        name: t.name,
        description: (t.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 300),
        readOnly: t.annotations?.readOnlyHint === true,
      });
    }
    cursor = r.nextCursor;
    if (!cursor) break;
  }
  return { ok: true, tools, tokens, error: null };
}

export interface RefreshMcpOAuthResult {
  refreshed: boolean;
  expired: boolean;
  error?: string;
}

/**
 * Proactively refreshes a stored OAuth access token using its saved refresh_token without ever
 * opening a browser. Keeps Claude chats (which receive a Bearer header snapshot) from going stale
 * after 1-2 hours when no Codex/Gemini McpHub call is active.
 */
export async function refreshMcpOAuthToken(opts: {
  serverName: string;
  url: string;
  headers?: Record<string, string>;
  secrets: Pick<Secrets, 'getMcpOAuth' | 'setMcpOAuth'>;
  onTokenUpdated?: () => void;
  fetch?: FetchLike;
  now?: number;
}): Promise<RefreshMcpOAuthResult> {
  const now = opts.now ?? Date.now();
  const stored = readStoredOAuth(opts.secrets, opts.serverName, opts.url);
  if (!stored?.tokens?.access_token) {
    return { refreshed: false, expired: false };
  }
  if (!stored.tokens.refresh_token) {
    return { refreshed: false, expired: isOAuthTokenExpired(stored, now), error: 'No refresh token was issued.' };
  }
  let serverUrl: URL;
  try {
    serverUrl = new URL(opts.url);
  } catch {
    return { refreshed: false, expired: isOAuthTokenExpired(stored, now), error: 'Invalid server URL.' };
  }
  const previousToken = stored.tokens.access_token;
  let updated = false;
  const provider = storedOAuthProvider(opts.serverName, opts.url, opts.secrets, {
    onTokenUpdated: () => {
      updated = true;
      opts.onTokenUpdated?.();
    },
  });
  const guardedFetch = safeOAuthFetch(serverUrl, Object.keys(opts.headers ?? {}), opts.fetch ?? fetch);
  try {
    const result = await runMcpAuth(provider, { serverUrl, fetchFn: guardedFetch });
    const latest = readStoredOAuth(opts.secrets, opts.serverName, opts.url);
    const changed = updated || Boolean(latest?.tokens?.access_token && latest.tokens.access_token !== previousToken);
    return {
      refreshed: result === 'AUTHORIZED' && changed,
      expired: isOAuthTokenExpired(latest, now),
    };
  } catch (err) {
    const latest = readStoredOAuth(opts.secrets, opts.serverName, opts.url);
    return {
      refreshed: false,
      expired: isOAuthTokenExpired(latest, now),
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
