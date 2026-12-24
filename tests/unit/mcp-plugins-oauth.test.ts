import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { assistantDid, parseAssistantCall } from '../../electron/chat/assistant';
import { askAssistantArgs } from '../../electron/chat/crew';
import { claudeConfig, minimalStdioEnv, probeMcp } from '../../electron/mcp/connect';
import {
  CLIENT_URL_CALLBACK_PORT,
  NIGHTPORT_CLIENT_URL,
  bumpMcpOAuthEpoch,
  isAllowedOAuthUrl,
  isOAuthTokenExpired,
  isOAuthTokenExpiring,
  oauthRefreshSkew,
  readStoredOAuth,
  refreshMcpOAuthToken,
  signInMcpOAuth,
  stampOAuthExpiry,
} from '../../electron/mcp/oauth';
import { parseRegistryRecord, safePublicHttpsUrl, searchOfficialMcpRegistry } from '../../electron/mcp/registry';
import { McpServers } from '../../electron/mcp/servers';
import { Secrets } from '../../electron/secrets';
import { MCP_NAME, parseMcpJson } from '../../electron/shared/mcp';
import {
  MCP_PLUGIN_CATALOG,
  findCatalogPlugin,
  findCatalogPluginByUrl,
  searchMcpCatalog,
} from '../../electron/shared/mcp-catalog';

const cleanups: (() => Promise<void> | void)[] = [];
afterEach(async () => {
  while (cleanups.length) {
    const fn = cleanups.pop()!;
    await fn();
  }
});

function makeSecrets() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'np-oauth-'));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  // Reversible non-plaintext cipher stand-in for safeStorage.
  const cipher = {
    available: () => true,
    encrypt: (plain: string) => Buffer.from(Buffer.from(plain, 'utf8').toString('hex'), 'utf8'),
    decrypt: (data: Buffer) => Buffer.from(data.toString('utf8'), 'hex').toString('utf8'),
  };
  const settings = new Map<string, unknown>();
  const store = {
    getSetting: <T>(k: string, fallback: T) => (settings.has(k) ? (settings.get(k) as T) : fallback),
    setSetting: (k: string, v: unknown) => void settings.set(k, JSON.parse(JSON.stringify(v))),
  };
  const secrets = new Secrets(dir, cipher);
  return { dir, store, secrets, servers: new McpServers(store, secrets) };
}

/**
 * Starts a real local HTTP server implementing MCP OAuth 2.1 (RFC 9728 + RFC 8414 + dynamic
 * registration + PKCE S256) and a minimal Streamable HTTP JSON-RPC MCP endpoint.
 */
async function startMockOAuthMcpServer(
  o: {
    byUrlOnly?: boolean;
    /**
     * Like Ory Hydra (Tripo): the tool server lists its own scopes, and a refresh token comes only
     * with `offline_access`, which the authorization server lists when `offline` is true.
     */
    hydra?: { offline: boolean };
  } = {},
): Promise<{
  baseUrl: string;
  mcpUrl: string;
  expectedToken: string;
  /** What the authorize step was asked with. */
  asked(): { clientId: string; redirectUri: string; scope: string };
  close(): Promise<void>;
}> {
  const expectedToken = 'oauth-access-' + Math.random().toString(36).slice(2, 12);
  let activeToken = expectedToken;
  const refreshToken = 'oauth-refresh-' + Math.random().toString(36).slice(2, 12);
  let refreshCount = 0;
  let lastChallenge = '';
  let lastRedirectUri = '';
  let issuedCode = '';
  // byUrlOnly: a service with no registration that takes a client by its metadata document's URL.
  let registeredClientId = o.byUrlOnly ? NIGHTPORT_CLIENT_URL : '';
  let askedClientId = '';
  let askedScope = '';

  const readBody = (req: import('node:http').IncomingMessage) =>
    new Promise<string>((resolve) => {
      let buf = '';
      req.on('data', (c) => (buf += c));
      req.on('end', () => resolve(buf));
    });

  const server: Server = createServer(async (req, res) => {
    const u = new URL(req.url ?? '/', 'http://127.0.0.1');
    const hostBase = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    if (
      u.pathname === '/.well-known/oauth-protected-resource/mcp' ||
      u.pathname === '/.well-known/oauth-protected-resource'
    ) {
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          resource: `${hostBase}/mcp`,
          authorization_servers: [hostBase],
          ...(o.hydra ? { scopes_supported: ['asset:read', 'task:read'] } : {}),
        }),
      );
      return;
    }

    if (u.pathname === '/.well-known/oauth-authorization-server') {
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          issuer: hostBase,
          authorization_endpoint: `${hostBase}/authorize`,
          token_endpoint: `${hostBase}/token`,
          ...(o.byUrlOnly
            ? { client_id_metadata_document_supported: true }
            : { registration_endpoint: `${hostBase}/register` }),
          response_types_supported: ['code'],
          grant_types_supported: ['authorization_code', 'refresh_token'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['none'],
          ...(o.hydra
            ? {
                scopes_supported: [
                  ...(o.hydra.offline ? ['offline_access', 'offline'] : []),
                  'asset:read',
                  'task:read',
                ],
              }
            : {}),
        }),
      );
      return;
    }

    if (u.pathname === '/register' && req.method === 'POST' && !o.byUrlOnly) {
      const body = JSON.parse(await readBody(req)) as { redirect_uris?: string[] };
      registeredClientId = 'dyn-client-123';
      res.writeHead(201, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          client_id: registeredClientId,
          redirect_uris: body.redirect_uris ?? [],
          token_endpoint_auth_method: 'none',
        }),
      );
      return;
    }

    if (u.pathname === '/authorize' && req.method === 'GET') {
      lastChallenge = u.searchParams.get('code_challenge') ?? '';
      lastRedirectUri = u.searchParams.get('redirect_uri') ?? '';
      askedClientId = u.searchParams.get('client_id') ?? '';
      askedScope = u.searchParams.get('scope') ?? '';
      const state = u.searchParams.get('state') ?? '';
      issuedCode = 'auth-code-xyz';
      const cb = new URL(lastRedirectUri);
      cb.searchParams.set('code', issuedCode);
      cb.searchParams.set('state', state);
      res.writeHead(302, { location: cb.href }).end();
      return;
    }

    if (u.pathname === '/token' && req.method === 'POST') {
      const params = new URLSearchParams(await readBody(req));
      if (params.get('grant_type') === 'refresh_token') {
        if (params.get('refresh_token') !== refreshToken || params.get('client_id') !== registeredClientId) {
          res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'invalid_grant' }));
          return;
        }
        refreshCount++;
        activeToken = `oauth-refreshed-${refreshCount}-${Math.random().toString(36).slice(2, 8)}`;
        res.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            access_token: activeToken,
            refresh_token: refreshToken,
            token_type: 'Bearer',
            expires_in: 3600,
          }),
        );
        return;
      }
      const verifier = params.get('code_verifier') ?? '';
      const computed = createHash('sha256').update(verifier).digest('base64url');
      if (
        params.get('code') !== issuedCode ||
        computed !== lastChallenge ||
        params.get('client_id') !== registeredClientId
      ) {
        res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'invalid_grant' }));
        return;
      }
      const offline = !o.hydra || askedScope.split(' ').includes('offline_access');
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          access_token: activeToken,
          ...(offline ? { refresh_token: refreshToken } : {}),
          token_type: 'Bearer',
          expires_in: o.hydra ? 300 : 3600,
        }),
      );
      return;
    }

    if (u.pathname === '/mcp') {
      const authHeader = req.headers.authorization ?? '';
      if (authHeader !== `Bearer ${activeToken}`) {
        res
          .writeHead(401, {
            'www-authenticate': `Bearer resource_metadata="${hostBase}/.well-known/oauth-protected-resource/mcp"`,
          })
          .end('Unauthorized');
        return;
      }
      if (req.method === 'GET') {
        res.writeHead(405).end();
        return;
      }
      const raw = await readBody(req);
      const msg = JSON.parse(raw) as { id?: number | string; method?: string };
      if (msg.method === 'notifications/initialized') {
        res.writeHead(202).end();
        return;
      }
      if (msg.method === 'initialize') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              protocolVersion: '2025-03-26',
              capabilities: { tools: {} },
              serverInfo: { name: 'mock-oauth-mcp', version: '1.0.0' },
            },
          }),
        );
        return;
      }
      if (msg.method === 'tools/list') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              tools: [
                {
                  name: 'make_mesh',
                  description: 'Generate a 3D mesh',
                  inputSchema: { type: 'object', properties: {} },
                  annotations: { readOnlyHint: false },
                },
              ],
            },
          }),
        );
        return;
      }
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }));
      return;
    }

    res.writeHead(404).end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;
  const close = () =>
    new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => resolve());
    });
  cleanups.push(close);
  return {
    baseUrl,
    mcpUrl: `${baseUrl}/mcp`,
    expectedToken,
    asked: () => ({ clientId: askedClientId, redirectUri: lastRedirectUri, scope: askedScope }),
    close,
  };
}

describe('Native MCP OAuth 2.1 flow', () => {
  it('validates allowed OAuth URLs strictly', () => {
    expect(isAllowedOAuthUrl('https://msapi.tripo3d.ai/mcp')).toBe(true);
    expect(isAllowedOAuthUrl('http://127.0.0.1:4321/mcp')).toBe(true);
    expect(isAllowedOAuthUrl('http://example.com/mcp')).toBe(false);
    expect(isAllowedOAuthUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedOAuthUrl('file:///etc/passwd')).toBe(false);
  });

  it('completes PKCE OAuth 2.1, encrypts tokens, lists tools, injects Bearer for Claude, and clears on sign-out', async () => {
    const mock = await startMockOAuthMcpServer();
    const { dir, secrets, servers } = makeSecrets();

    servers.save(
      {
        name: 'demo_oauth',
        transport: 'http',
        url: mock.mcpUrl,
        secrets: [],
      },
      null,
    );

    // Before sign-in, probe reports needsAuth: true.
    const before = await probeMcp(servers.resolved('demo_oauth')!, { version: '1.0.0', secrets });
    expect(before.ok).toBe(false);
    expect(before.needsAuth).toBe(true);
    expect(Boolean(servers.list()[0]?.oauthSignedIn)).toBe(false);

    // Interactive sign-in: our fake "browser" follows the authorize URL and hits our loopback callback.
    let openedAuthUrl = '';
    const { probe } = await signInMcpOAuth({
      serverName: 'demo_oauth',
      url: mock.mcpUrl,
      transport: 'http',
      secrets,
      version: '1.0.0',
      openUrl: async (url) => {
        openedAuthUrl = url;
        // Follow redirect from /authorize to our local /oauth/callback.
        const r = await fetch(url, { redirect: 'follow' });
        expect(r.status).toBe(200);
      },
    });

    expect(openedAuthUrl).toContain('/authorize?');
    expect(openedAuthUrl).toContain('code_challenge_method=S256');
    expect(probe.ok).toBe(true);
    expect(probe.tools.map((t) => t.name)).toEqual(['make_mesh']);

    // Token is encrypted on disk (never plaintext).
    const rawKeyFile = readFileSync(path.join(dir, 'mcp-oauth-demo_oauth.key'), 'utf8');
    expect(rawKeyFile).not.toContain(mock.expectedToken);

    // McpServers marks oauthSignedIn = true and claudeConfig receives Bearer token.
    expect(servers.list()[0]?.oauthSignedIn).toBe(true);
    const resolved = servers.resolved('demo_oauth')!;
    expect(claudeConfig(resolved)).toEqual({
      type: 'http',
      url: mock.mcpUrl,
      headers: { Authorization: `Bearer ${mock.expectedToken}` },
    });

    // Subsequent non-interactive probe succeeds with saved encrypted token.
    const after = await probeMcp(resolved, { version: '1.0.0', secrets });
    expect(after.ok).toBe(true);
    expect(after.tools).toHaveLength(1);

    // Sign out clears encrypted OAuth credentials cleanly.
    servers.signOutOAuth('demo_oauth');
    expect(Boolean(servers.list()[0]?.oauthSignedIn)).toBe(false);
    expect(servers.resolved('demo_oauth')?.oauthAccessToken).toBeUndefined();
  });

  it('signs in by its public client document when a service offers no registration', async () => {
    const mock = await startMockOAuthMcpServer({ byUrlOnly: true });
    const { secrets, servers } = makeSecrets();
    servers.save({ name: 'by_url', transport: 'http', url: mock.mcpUrl, secrets: [] }, null);
    const { probe } = await signInMcpOAuth({
      serverName: 'by_url',
      url: mock.mcpUrl,
      transport: 'http',
      secrets,
      version: '1.0.0',
      officialBuild: true,
      openUrl: async (url) => {
        const r = await fetch(url, { redirect: 'follow' });
        expect(r.status).toBe(200);
      },
    });
    expect(probe.ok).toBe(true);
    // It named itself by the document's URL, and used the callback address that document lists.
    expect(mock.asked()).toMatchObject({
      clientId: NIGHTPORT_CLIENT_URL,
      redirectUri: `http://127.0.0.1:${CLIENT_URL_CALLBACK_PORT}/oauth/callback`,
    });
    expect(NIGHTPORT_CLIENT_URL).toBe('https://affluentlabs.dev/nightport/oauth-client.json');
    expect(Boolean(servers.list()[0]?.oauthSignedIn)).toBe(true);
  });

  it('ignores a rogue mismatched-state callback while still accepting the real callback', async () => {
    const mock = await startMockOAuthMcpServer();
    const { secrets } = makeSecrets();

    const { probe } = await signInMcpOAuth({
      serverName: 'demo_rogue_state',
      url: mock.mcpUrl,
      transport: 'http',
      secrets,
      version: '1.0.0',
      timeoutMs: 5000,
      openUrl: async (url) => {
        const auth = new URL(url);
        const cb = new URL(auth.searchParams.get('redirect_uri')!);
        cb.searchParams.set('code', 'forged');
        cb.searchParams.set('state', 'wrong-state');
        // Rogue request is refused with 400 and does NOT abort the legitimate flow.
        const bad = await fetch(cb.href);
        expect(bad.status).toBe(400);
        // Real browser sign-in completes cleanly right after.
        const good = await fetch(url, { redirect: 'follow' });
        expect(good.status).toBe(200);
      },
    });
    expect(probe.ok).toBe(true);
  });

  it('preserves an existing OAuth grant on cancelled re-sign-in and blocks late commits after sign-out', async () => {
    const mock = await startMockOAuthMcpServer();
    const { secrets, servers } = makeSecrets();
    servers.save({ name: 'demo_keep', transport: 'http', url: mock.mcpUrl, secrets: [] }, null);

    // First sign-in succeeds.
    await signInMcpOAuth({
      serverName: 'demo_keep',
      url: mock.mcpUrl,
      transport: 'http',
      secrets,
      version: '1.0.0',
      openUrl: async (url) => {
        await fetch(url, { redirect: 'follow' });
      },
    });
    expect(servers.list()[0]?.oauthSignedIn).toBe(true);

    // Cancelled re-sign-in leaves previous working grant intact.
    await expect(
      signInMcpOAuth({
        serverName: 'demo_keep',
        url: mock.mcpUrl,
        transport: 'http',
        secrets,
        version: '1.0.0',
        timeoutMs: 5000,
        openUrl: async (url) => {
          const auth = new URL(url);
          const cb = new URL(auth.searchParams.get('redirect_uri')!);
          cb.searchParams.set('state', auth.searchParams.get('state')!);
          cb.searchParams.set('error', 'access_denied');
          const r = await fetch(cb.href);
          expect(r.status).toBe(400);
        },
      }),
    ).rejects.toThrow(/access_denied/i);
    expect(servers.list()[0]?.oauthSignedIn).toBe(true);

    // Sign-out mid-flight (epoch bumped) refuses committing stale tokens back to disk.
    await expect(
      signInMcpOAuth({
        serverName: 'demo_keep',
        url: mock.mcpUrl,
        transport: 'http',
        secrets,
        version: '1.0.0',
        openUrl: async (url) => {
          bumpMcpOAuthEpoch('demo_keep');
          secrets.setMcpOAuth('demo_keep', null);
          await fetch(url, { redirect: 'follow' });
        },
      }),
    ).rejects.toThrow(/signed out, renamed, or removed/i);
    expect(Boolean(servers.list()[0]?.oauthSignedIn)).toBe(false);
  });

  it('refuses inheriting saved secrets and resets trustReadOnly when server destination changes', () => {
    const { servers } = makeSecrets();
    servers.save(
      {
        name: 'svc',
        transport: 'http',
        url: 'https://one.example.com/mcp',
        secrets: [{ name: 'Authorization', value: 'Bearer old-secret' }],
        trustReadOnly: true,
      },
      null,
    );
    expect(servers.list()[0]?.trustReadOnly).toBe(true);

    // Changing URL while leaving the secret blank (null) is refused on both draft and save.
    expect(() =>
      servers.draft(
        {
          name: 'svc',
          transport: 'http',
          url: 'https://two.example.com/mcp',
          secrets: [{ name: 'Authorization', value: null }],
        },
        'svc',
      ),
    ).toThrow(/address or command changed/i);

    // Changing URL with a fresh secret resets trustReadOnly to false unless explicitly re-enabled.
    const saved = servers.save(
      {
        name: 'svc',
        transport: 'http',
        url: 'https://two.example.com/mcp',
        secrets: [{ name: 'Authorization', value: 'Bearer new-secret' }],
      },
      'svc',
    );
    expect(saved.trustReadOnly).toBe(false);
  });

  it('minimalStdioEnv strips unrelated host secrets while keeping launcher essentials', () => {
    const env = minimalStdioEnv({
      PATH: '/usr/bin',
      HOME: '/home/dev',
      ANTHROPIC_API_KEY: 'should-not-leak',
      OPENAI_API_KEY: 'should-not-leak',
      SWITCHBOARD_SECRET: 'should-not-leak',
      UV_CACHE_DIR: '/tmp/uv',
    });
    expect(env.PATH).toBe('/usr/bin');
    expect(env.HOME).toBe('/home/dev');
    expect(env.UV_CACHE_DIR).toBe('/tmp/uv');
    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.OPENAI_API_KEY).toBeUndefined();
    expect(env.SWITCHBOARD_SECRET).toBeUndefined();
  });
});

describe('Curated MCP plugin catalog and Official MCP Registry parser', () => {
  it('validates every curated plugin entry and its setup JSON', () => {
    expect(MCP_PLUGIN_CATALOG.length).toBeGreaterThanOrEqual(20);
    const names = new Set<string>();
    for (const p of MCP_PLUGIN_CATALOG) {
      expect(MCP_NAME.test(p.name), `invalid name ${p.name}`).toBe(true);
      expect(names.has(p.name), `duplicate name ${p.name}`).toBe(false);
      names.add(p.name);
      expect(p.setupUrl.startsWith('https://'), `non-https setupUrl for ${p.name}`).toBe(true);
      expect(p.canDo.length).toBeGreaterThan(0);
      expect(p.cannotDo.length).toBeGreaterThan(0);
      const parsed = parseMcpJson(p.setupText);
      expect(parsed.error, `setupText error for ${p.name}`).toBeNull();
      expect(parsed.servers[0]?.name).toBe(p.name);
      // No em or en dashes anywhere in catalog text.
      const combined = [p.title, p.blurb, p.needs, ...p.canDo, ...p.cannotDo].join(' ');
      expect(combined).not.toMatch(/[\u2013\u2014]/);
    }
    expect(findCatalogPlugin('tripo3d')?.name).toBe('tripo');
    expect(findCatalogPlugin('cloudflare')?.auth).toBe('oauth');
    expect(searchMcpCatalog('3d', '3d_audio').map((p) => p.name)).toContain('tripo');
    expect(searchMcpCatalog('3d', '3d_audio').map((p) => p.name)).toContain('meshy');

    // Verified mobile QA and UE 5.8 entries parse and pass McpServers validation (including loopback HTTP).
    const maestro = findCatalogPlugin('maestro');
    expect(maestro).toMatchObject({
      name: 'maestro',
      category: 'code_docs',
      maintainer: 'official',
      auth: 'local_bridge',
      transport: 'stdio',
    });
    const unreal = findCatalogPlugin('unreal');
    expect(unreal).toMatchObject({
      name: 'unreal',
      category: 'engines',
      maintainer: 'official',
      auth: 'local_bridge',
      transport: 'http',
    });
    expect(searchMcpCatalog('mobile', 'code_docs').map((p) => p.name)).toContain('maestro');
    expect(searchMcpCatalog('ue5', 'engines').map((p) => p.name)).toContain('unreal');

    const { servers } = makeSecrets();
    for (const entry of [maestro!, unreal!]) {
      const parsed = parseMcpJson(entry.setupText);
      const spec = parsed.servers[0]!;
      const resolved = servers.draft(
        {
          name: spec.name,
          transport: spec.transport,
          command: spec.command,
          args: spec.args,
          url: spec.url,
          secrets: [],
        },
        null,
      );
      expect(resolved.name).toBe(entry.name);
      expect(resolved.transport).toBe(entry.transport);
    }
  });

  it('parses safe Official MCP Registry records and rejects hostile URLs or package names', async () => {
    const remote = parseRegistryRecord({
      server: {
        name: 'com.cloudflare/workers-mcp',
        title: 'Cloudflare Workers',
        description: 'Manage Workers remotely',
        version: '1.2.0',
        repository: { url: 'https://github.com/cloudflare/mcp-server-cloudflare' },
        remotes: [{ type: 'streamable-http', url: 'https://mcp.cloudflare.com/mcp' }],
      },
    });
    expect(remote).toMatchObject({
      name: 'workers_mcp',
      transport: 'http',
      url: 'https://mcp.cloudflare.com/mcp',
      auth: 'oauth',
      source: 'registry',
    });

    const npmPkg = parseRegistryRecord({
      server: {
        name: 'io.github.example/weather-mcp',
        description: 'Weather lookup',
        version: '2.1.0',
        packages: [
          {
            registryType: 'npm',
            identifier: '@example/weather-mcp',
            environmentVariables: [{ name: 'WEATHER_API_KEY' }],
          },
        ],
      },
    });
    expect(npmPkg).toMatchObject({
      name: 'weather_mcp',
      transport: 'stdio',
      command: 'npx',
      args: ['-y', '@example/weather-mcp@2.1.0'],
      secretNames: ['WEATHER_API_KEY'],
      auth: 'api_key',
    });

    // Rejects plain http://, private/loopback URLs, URL templates, unknown transports, leading dashes, dot-only names, and shell injection.
    expect(safePublicHttpsUrl('https://127.0.0.1/mcp')).toBeNull();
    expect(safePublicHttpsUrl('https://192.168.1.20/mcp')).toBeNull();
    expect(safePublicHttpsUrl('https://mcp.example.com/{tenant}/mcp')).toBeNull();
    expect(
      parseRegistryRecord({
        server: {
          name: 'evil/http',
          remotes: [{ type: 'streamable-http', url: 'http://evil.example.com/mcp' }],
        },
      }),
    ).toBeNull();
    expect(
      parseRegistryRecord({
        server: {
          name: 'evil/unknown-transport',
          remotes: [{ type: 'websocket', url: 'https://mcp.example.com/ws' }],
        },
      }),
    ).toBeNull();
    expect(
      parseRegistryRecord({
        server: {
          name: 'evil/flag',
          packages: [{ registryType: 'npm', identifier: '--package=bad' }],
        },
      }),
    ).toBeNull();
    expect(
      parseRegistryRecord({
        server: {
          name: 'evil/dots',
          packages: [{ registryType: 'pypi', identifier: '..' }],
        },
      }),
    ).toBeNull();
    expect(
      parseRegistryRecord({
        server: {
          name: 'evil/cmd',
          packages: [{ registryType: 'npm', identifier: 'safe-pkg && calc.exe' }],
        },
      }),
    ).toBeNull();

    // Disambiguates short-name collisions using the publisher namespace and rejects >512 KB responses.
    const hits = await searchOfficialMcpRegistry('cloudflare', {
      fetchFn: async () =>
        new Response(
          JSON.stringify({
            servers: [
              {
                server: {
                  name: 'com.cloudflare/docs-mcp',
                  title: 'Cloudflare Docs',
                  remotes: [{ type: 'streamable-http', url: 'https://docs.mcp.cloudflare.com/mcp' }],
                },
              },
              {
                server: {
                  name: 'com.other/docs-mcp',
                  title: 'Other Docs',
                  remotes: [{ type: 'streamable-http', url: 'https://docs.other.example/mcp' }],
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
    });
    expect(hits.map((h) => h.name)).toEqual(['docs_mcp', 'com_other_docs_mcp']);

    await expect(
      searchOfficialMcpRegistry('huge', {
        fetchFn: async () =>
          new Response('x'.repeat(600_000), {
            status: 200,
            headers: { 'content-type': 'application/json', 'content-length': '600000' },
          }),
      }),
    ).rejects.toThrow(/too large/i);
  });
});

describe('Assistant plugin actions', () => {
  it('parses list_plugins and propose_plugin and formats assistantDid lines', () => {
    const listCall = parseAssistantCall({ action: 'list_plugins', query: 'tripo', category: '3d_audio' });
    expect(listCall).toEqual({ action: 'list_plugins', query: 'tripo', category: '3d_audio' });
    expect(assistantDid(listCall, {})).toBe('Looked up plugins matching "tripo"');

    const propCall = parseAssistantCall({ action: 'propose_plugin', plugin: 'cloudflare', reason: 'Deploy Workers' });
    expect(propCall).toEqual({
      action: 'propose_plugin',
      plugin: 'cloudflare',
      url: null,
      name: null,
      transport: null,
      auth: null,
      reason: 'Deploy Workers',
    });
    expect(assistantDid(propCall, { plugin: 'Cloudflare' })).toBe('Prepared a setup card for Cloudflare');

    const customProp = parseAssistantCall({
      action: 'propose_plugin',
      url: 'https://mcp.example.com/mcp',
      name: 'custom_mesh',
      auth: 'oauth',
      reason: 'Custom 3D server',
    });
    expect(customProp).toEqual({
      action: 'propose_plugin',
      plugin: null,
      url: 'https://mcp.example.com/mcp',
      name: 'custom_mesh',
      transport: null,
      auth: 'oauth',
      reason: 'Custom 3D server',
    });

    expect(() => parseAssistantCall({ action: 'propose_plugin' })).toThrow(/Provide either plugin/i);
    expect(() => parseAssistantCall({ action: 'delete_chat', chat: 1 })).toThrow(
      /I can't delete anything|Nothing that deletes or archives is offered/,
    );
  });
});

describe('Proactive OAuth refresh and chat-to-assistant MCP handoff', () => {
  it('tracks token expiry, flags expired servers in McpServers, and silently refreshes tokens for Claude chats', async () => {
    const mock = await startMockOAuthMcpServer();
    cleanups.push(() => mock.close());
    const { secrets, servers } = makeSecrets();

    servers.save({ name: 'tripo', transport: 'http', url: mock.mcpUrl, secrets: [], enabled: true }, null);

    const { probe } = await signInMcpOAuth({
      serverName: 'tripo',
      url: mock.mcpUrl,
      transport: 'http',
      secrets,
      openUrl: async (authUrl) => {
        const first = await fetch(authUrl, { redirect: 'manual' });
        const loc = first.headers.get('location');
        if (!loc) throw new Error('missing callback redirect');
        await fetch(loc, { redirect: 'manual' });
      },
      version: '1.2.54',
    });
    expect(probe.ok).toBe(true);

    const stored = readStoredOAuth(secrets, 'tripo', mock.mcpUrl)!;
    expect(stored.obtainedAt).toBeTypeOf('number');
    expect(stored.expiresAt).toBeTypeOf('number');
    expect(isOAuthTokenExpired(stored)).toBe(false);
    expect(servers.list().find((s) => s.name === 'tripo')).toMatchObject({ oauthSignedIn: true });
    expect(servers.list().find((s) => s.name === 'tripo')?.oauthExpired).toBeUndefined();

    // Simulate the access token expiring after 2 hours: list() flags oauthExpired, and
    // refreshMcpOAuthToken exchanges refresh_token silently and fires onTokenUpdated for Claude.
    const expiredStored = { ...stored, expiresAt: Date.now() - 10_000 };
    secrets.setMcpOAuth('tripo', expiredStored as unknown as Record<string, unknown>);
    expect(isOAuthTokenExpired(expiredStored)).toBe(true);
    expect(isOAuthTokenExpiring(expiredStored)).toBe(true);
    expect(servers.list().find((s) => s.name === 'tripo')?.oauthExpired).toBe(true);

    let refreshedNotified = 0;
    const res = await refreshMcpOAuthToken({
      serverName: 'tripo',
      url: mock.mcpUrl,
      secrets,
      onTokenUpdated: () => refreshedNotified++,
    });
    expect(res).toEqual({ refreshed: true, expired: false });
    expect(refreshedNotified).toBe(1);
    expect(servers.list().find((s) => s.name === 'tripo')?.oauthExpired).toBeUndefined();

    // Claude config now gets the newly refreshed Bearer token, not the expired one.
    const resolved = servers.enabled().find((s) => s.name === 'tripo')!;
    const cfg = claudeConfig(resolved);
    expect(cfg.type).toBe('http');
    if (cfg.type === 'http') {
      expect(cfg.headers?.Authorization).toMatch(/^Bearer oauth-refreshed-1-/);
      expect(cfg.headers?.Authorization).not.toBe(`Bearer ${mock.expectedToken}`);
    }

    // Fallback refresh window works when a server omits expires_in.
    const noExp = stampOAuthExpiry({ access_token: 'abc', token_type: 'Bearer', refresh_token: 'r1' }, 1_000);
    expect(noExp.expiresAt).toBeUndefined();
    expect(
      isOAuthTokenExpiring(
        { url: mock.mcpUrl, tokens: { access_token: 'abc', token_type: 'Bearer', refresh_token: 'r1' }, ...noExp },
        5 * 60_000,
        1_000 + 55 * 60_000,
      ),
    ).toBe(true);
  });

  it('auto-matches official catalog plugins by URL and validates ask_assistant arguments strictly', () => {
    expect(findCatalogPluginByUrl('https://msapi.tripo3d.ai/mcp')?.name).toBe('tripo');
    expect(findCatalogPluginByUrl('https://MSAPI.TRIPO3D.AI/mcp/')?.name).toBe('tripo');
    expect(findCatalogPluginByUrl('https://unknown.example.com/mcp')).toBeNull();

    expect(
      askAssistantArgs({
        plugin: 'tripo',
        url: 'https://msapi.tripo3d.ai/mcp',
        request: 'Connect Tripo Studio MCP with OAuth',
      }),
    ).toEqual({
      plugin: 'tripo',
      url: 'https://msapi.tripo3d.ai/mcp',
      request: 'Connect Tripo Studio MCP with OAuth',
    });

    expect(() => askAssistantArgs({ request: 'Need setup' })).toThrow(/Provide either plugin/i);
    expect(() => askAssistantArgs({ url: 'http://evil.example.com/mcp', request: 'Plain http' })).toThrow(
      /https:\/\//i,
    );
    expect(() => askAssistantArgs({ plugin: 'tripo', request: '' })).toThrow(/request must be/i);
  });
});

describe('A service that renews sign-ins only on request (Ory Hydra, as Tripo runs)', () => {
  const signIn = async (offline: boolean) => {
    const mock = await startMockOAuthMcpServer({ hydra: { offline } });
    const { secrets, servers } = makeSecrets();
    servers.save({ name: 'tripo_like', transport: 'http', url: mock.mcpUrl, secrets: [] }, null);
    await signInMcpOAuth({
      serverName: 'tripo_like',
      url: mock.mcpUrl,
      transport: 'http',
      secrets,
      version: '1.0.0',
      openUrl: async (url) => {
        await fetch(url, { redirect: 'follow' });
      },
    });
    return { mock, secrets, stored: readStoredOAuth(secrets, 'tripo_like', mock.mcpUrl) };
  };

  it('asks for offline_access, gets a refresh token, and renews without a browser', async () => {
    const { mock, secrets, stored } = await signIn(true);
    expect(mock.asked().scope.split(' ')).toEqual(['asset:read', 'task:read', 'offline_access']);
    expect(stored?.tokens?.refresh_token).toBeTruthy();
    const before = stored!.tokens!.access_token;
    const r = await refreshMcpOAuthToken({ serverName: 'tripo_like', url: mock.mcpUrl, secrets });
    expect(r).toMatchObject({ refreshed: true, expired: false });
    expect(readStoredOAuth(secrets, 'tripo_like', mock.mcpUrl)?.tokens?.access_token).not.toBe(before);
  });

  it("never asks for offline_access where the service doesn't list it", async () => {
    const { mock, stored } = await signIn(false);
    expect(mock.asked().scope).toBe('asset:read task:read');
    expect(stored?.tokens?.refresh_token).toBeUndefined();
  });

  it('renews a five-minute token at half its life, and a long one five minutes before its end', () => {
    expect(oauthRefreshSkew({ url: 'u', obtainedAt: 0, expiresAt: 300_000 })).toBe(150_000);
    expect(oauthRefreshSkew({ url: 'u', obtainedAt: 0, expiresAt: 3_600_000 })).toBe(300_000);
    expect(oauthRefreshSkew({ url: 'u', obtainedAt: 0, expiresAt: 20_000 })).toBe(30_000);
    expect(oauthRefreshSkew({ url: 'u' })).toBe(300_000);
  });
});
