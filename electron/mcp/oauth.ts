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
import type { Secrets } from '../secrets';
import type { McpProbeResult, McpTransport } from '../shared/mcp';
import { UserError } from '../store/repo';

export type OAuthSecrets = Pick<Secrets, 'getMcpOAuth' | 'setMcpOAuth' | 'hasMcpOAuth'>;

export interface McpOAuthStored {
  url: string;
  tokens?: OAuthTokens;
  clientInformation?: OAuthClientInformationMixed;
  discoveryState?: OAuthDiscoveryState;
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
  opts?: { onTokenUpdated?: () => void },
): OAuthClientProvider {
  const startEpoch = getMcpOAuthEpoch(serverName);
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
    tokens() {
      if (getMcpOAuthEpoch(serverName) !== startEpoch) return undefined;
      return readStoredOAuth(secrets, serverName, url)?.tokens;
    },
    saveTokens(tokens) {
      return serializeOAuthOp(serverName, () => {
        const wrote = mutateStoredGuarded(secrets, serverName, url, startEpoch, (cur) => ({ ...cur, tokens }));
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
        `Sign-in is required for ${serverName}. Open Settings, Tool servers, and click Sign in in browser.`,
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
          if (scope === 'all') return null;
          const next: McpOAuthStored = { ...cur };
          if (scope === 'tokens') delete next.tokens;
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
}): Promise<{ probe: McpProbeResult; staged: McpOAuthStored | null }> {
  if (!isAllowedOAuthUrl(opts.url)) {
    throw new UserError('Browser sign-in requires an https:// server address.');
  }
  const serverUrl = new URL(opts.url);
  const startEpoch = getMcpOAuthEpoch(opts.serverName);
  const state = randomBytes(24).toString('base64url');
  const waiter = await startLoopbackCallback(
    state,
    opts.timeoutMs ?? DEFAULT_SIGNIN_TIMEOUT_MS,
    opts.byClientUrl ? CLIENT_URL_CALLBACK_PORT : 0,
  );
  const headers = opts.headers ?? {};
  const guardedFetch = safeOAuthFetch(serverUrl, Object.keys(headers), opts.fetchFn ?? fetch);

  // Stage everything in memory first so cancellation or failure NEVER wipes a working existing grant.
  const staged: McpOAuthStored = {
    url: opts.url,
    discoveryState: readStoredOAuth(opts.secrets, opts.serverName, opts.url)?.discoveryState,
  };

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
      return opts.byClientUrl ? NIGHTPORT_CLIENT_URL : undefined;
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
      staged.tokens = tokens;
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
        // No registration offered: once more, as the client its public document names.
        if (!redirected && !opts.byClientUrl && /dynamic client registration/i.test(msg)) {
          waiter.close();
          await client.close().catch(() => undefined);
          return await signInMcpOAuth({ ...opts, byClientUrl: true });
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
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const r = await client.listTools(cursor ? { cursor } : undefined);
    for (const t of r.tools) {
      tools.push({
        name: t.name,
        description: (t.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 300),
        readOnly: t.annotations?.readOnlyHint === true,
      });
    }
    cursor = r.nextCursor;
    if (!cursor) break;
  }
  return { ok: true, tools, error: null };
}
