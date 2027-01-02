import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { Logger } from '../../electron/log';
import { OAuthProxy } from '../../electron/mcp/oauth-proxy';

// Claude chats reach OAuth MCP servers through a relay that adds the token as it is now, so a
// renewed token never changes the chat's settings, and a 401 gets one refresh and one retry.

const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };
const closers: (() => void)[] = [];
afterEach(() => {
  while (closers.length) closers.pop()!();
});

/** A stand-in MCP server that only takes `valid` as its token, and remembers what it was sent. */
async function upstream(valid: { token: string }) {
  const seen: { auth?: string; session?: string; extra?: string; body: string; method?: string }[] = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen.push({
        auth: req.headers.authorization,
        session: req.headers['mcp-session-id'] as string | undefined,
        extra: req.headers['x-extra'] as string | undefined,
        body,
        method: req.method,
      });
      if (req.headers.authorization !== `Bearer ${valid.token}`) {
        res.writeHead(401, { 'www-authenticate': 'Bearer' });
        return void res.end();
      }
      if (req.method === 'GET') {
        // A server stream, in two parts a moment apart.
        res.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': 's1' });
        res.write('data: one\n\n');
        setTimeout(() => res.end('data: two\n\n'), 50);
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json', 'mcp-session-id': 's1' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { echo: body } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  closers.push(() => server.close());
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`, seen };
}

async function relay(up: { url: string }, tokens: { now: string; next: string }, refreshes: { n: number }) {
  const proxy = new OAuthProxy({
    server: (name) => (name === 'tripo' ? { url: up.url, headers: { 'X-Extra': 'kept' } } : null),
    token: () => tokens.now,
    refresh: async () => {
      refreshes.n++;
      await new Promise((r) => setTimeout(r, 20));
      tokens.now = tokens.next;
    },
    log,
  });
  await proxy.start();
  closers.push(() => proxy.close());
  return proxy;
}

describe('the OAuth relay for Claude chats', () => {
  it('adds the current token, keeps the server headers and session, and refreshes once on a 401', async () => {
    const valid = { token: 'fresh' };
    const up = await upstream(valid);
    const tokens = { now: 'stale', next: 'fresh' };
    const refreshes = { n: 0 };
    const proxy = await relay(up, tokens, refreshes);
    const cfg = proxy.configFor('tripo');
    // The page beside a chat is kept off this port (electron/preview/service.ts).
    expect(proxy.ports).toEqual([Number(new URL(cfg.url).port)]);
    // Two calls at once both meet the 401: one refresh between them.
    const call = () =>
      fetch(cfg.url, {
        method: 'POST',
        headers: { ...cfg.headers, 'content-type': 'application/json', 'mcp-session-id': 's1' },
        body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}',
      });
    const [a, b] = await Promise.all([call(), call()]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(((await a.json()) as { result: { echo: string } }).result.echo).toContain('tools/list');
    expect(refreshes.n).toBe(1);
    const ok = up.seen.filter((s) => s.auth === 'Bearer fresh');
    expect(ok).toHaveLength(2);
    expect(ok[0]).toMatchObject({ session: 's1', extra: 'kept' });
    // The relay's own key never reaches the server.
    expect(up.seen.some((s) => s.auth?.includes(proxy.key))).toBe(false);
    // The settings Claude Code gets don't change when the token does.
    expect(proxy.configFor('tripo')).toEqual(cfg);
  });

  it('streams a server stream through as it comes', async () => {
    const up = await upstream({ token: 't' });
    const proxy = await relay(up, { now: 't', next: 't' }, { n: 0 });
    const cfg = proxy.configFor('tripo');
    const r = await fetch(cfg.url, { headers: { ...cfg.headers, accept: 'text/event-stream' } });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('text/event-stream');
    expect(await r.text()).toBe('data: one\n\ndata: two\n\n');
  });

  it('refuses a request without its key, and a server it does not serve', async () => {
    const up = await upstream({ token: 't' });
    const proxy = await relay(up, { now: 't', next: 't' }, { n: 0 });
    const cfg = proxy.configFor('tripo');
    expect((await fetch(cfg.url, { method: 'POST', body: '{}' })).status).toBe(403);
    expect(
      (await fetch(cfg.url, { method: 'POST', headers: { authorization: 'Bearer nope' }, body: '{}' })).status,
    ).toBe(403);
    const other = proxy.configFor('elsewhere');
    expect((await fetch(other.url, { method: 'POST', headers: other.headers, body: '{}' })).status).toBe(404);
    expect(up.seen).toHaveLength(0);
  });

  it('passes a 401 on when the refresh does not help, without refreshing again and again', async () => {
    const up = await upstream({ token: 'never' });
    const refreshes = { n: 0 };
    const proxy = await relay(up, { now: 'a', next: 'b' }, refreshes);
    const cfg = proxy.configFor('tripo');
    const r = await fetch(cfg.url, { method: 'POST', headers: cfg.headers, body: '{}' });
    expect(r.status).toBe(401);
    expect(refreshes.n).toBe(1);
    expect(up.seen.map((s) => s.auth)).toEqual(['Bearer a', 'Bearer b']);
  });
});

describe('a real MCP session through the relay', () => {
  it('keeps one session working while the token is renewed under it', async () => {
    const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
    const { StreamableHTTPServerTransport } = await import('@modelcontextprotocol/sdk/server/streamableHttp.js');
    const { Client } = await import('@modelcontextprotocol/sdk/client/index.js');
    const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
    const { z } = await import('zod');
    const { randomUUID } = await import('node:crypto');

    // The server takes only the token that is current; renewing it makes the old one fail.
    const valid = { token: 'gen1' };
    const sessions = new Map<string, InstanceType<typeof StreamableHTTPServerTransport>>();
    const server = http.createServer(async (req, res) => {
      if (req.headers.authorization !== `Bearer ${valid.token}`) {
        res.writeHead(401, { 'www-authenticate': 'Bearer' });
        return void res.end();
      }
      let body = '';
      for await (const c of req) body += c;
      const parsed = body ? (JSON.parse(body) as unknown) : undefined;
      const id = req.headers['mcp-session-id'] as string | undefined;
      let transport = id ? sessions.get(id) : undefined;
      if (!transport) {
        transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (sid) => void sessions.set(sid, transport!),
        });
        const mcp = new McpServer({ name: 'stand-in', version: '1' });
        mcp.registerTool('make_model', { inputSchema: { prompt: z.string() } }, async ({ prompt }) => ({
          content: [{ type: 'text', text: `made ${prompt}` }],
        }));
        await mcp.connect(transport);
      }
      await transport.handleRequest(req, res, parsed);
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    closers.push(() => server.close());
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`;

    let gen = 1;
    const refreshes = { n: 0 };
    const proxy = new OAuthProxy({
      server: () => ({ url, headers: {} }),
      token: () => `gen${gen}`,
      refresh: async () => {
        refreshes.n++;
        gen++;
      },
      log,
    });
    await proxy.start();
    closers.push(() => proxy.close());
    const cfg = proxy.configFor('tripo');

    const client = new Client({ name: 'chat', version: '1' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(cfg.url), { requestInit: { headers: cfg.headers } }),
    );
    closers.push(() => void client.close());
    const call = async (prompt: string) => {
      const r = (await client.callTool({ name: 'make_model', arguments: { prompt } })) as {
        content: { type: string; text: string }[];
      };
      return r.content[0]!.text;
    };
    expect(await call('elevator')).toBe('made elevator');
    // The service renews the token (the old one stops working) mid-job: the next call still goes.
    valid.token = 'gen2';
    expect(await call('keycard')).toBe('made keycard');
    expect(refreshes.n).toBe(1);
    // And again, later in the same session.
    valid.token = 'gen3';
    expect(await call('beacon')).toBe('made beacon');
    expect(refreshes.n).toBe(2);
  });
});
