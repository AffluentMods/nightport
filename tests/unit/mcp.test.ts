import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  joinCommandLine,
  looksLikePlaceholder,
  mcpName,
  mcpServesProject,
  parseMcpJson,
  splitCommandLine,
} from '../../electron/shared/mcp';
import { McpServers, type ResolvedMcpServer } from '../../electron/mcp/servers';
import { claudeConfig, needsCmdShim, probeMcp } from '../../electron/mcp/connect';
import { Secrets } from '../../electron/secrets';

const ECHO = path.resolve(__dirname, '..', 'fixtures', 'mcp', 'echo-server.mjs');

describe('a config pasted from a README', () => {
  it("reads Claude's mcpServers, keeps env values and flags placeholders", () => {
    const r = parseMcpJson(`{
      "mcpServers": {
        "github": {
          "command": "npx",
          "args": ["-y", "@modelcontextprotocol/server-github"],
          "env": { "GITHUB_PERSONAL_ACCESS_TOKEN": "<YOUR_TOKEN>", "LOG_LEVEL": "info" }
        },
        "Brave Search": { "command": "npx -y @brave/brave-search-mcp-server" }
      }
    }`);
    expect(r.error).toBeNull();
    expect(r.servers).toEqual([
      {
        name: 'github',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-github'],
        url: null,
        secrets: [
          { name: 'GITHUB_PERSONAL_ACCESS_TOKEN', value: '<YOUR_TOKEN>' },
          { name: 'LOG_LEVEL', value: 'info' },
        ],
        placeholders: ['GITHUB_PERSONAL_ACCESS_TOKEN'],
      },
      // A command with its arguments in one string is split.
      {
        name: 'brave_search',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@brave/brave-search-mcp-server'],
        url: null,
        secrets: [],
        placeholders: [],
      },
    ]);
  });

  it("reads VS Code's servers with a URL and headers, and a bare fragment with comments", () => {
    const vs = parseMcpJson(
      '{"servers": {"docs": {"type": "http", "url": "https://mcp.example.com/mcp", "headers": {"Authorization": "Bearer ${input:token}"}}}}',
    );
    expect(vs.servers[0]).toMatchObject({
      name: 'docs',
      transport: 'http',
      url: 'https://mcp.example.com/mcp',
      command: null,
      secrets: [{ name: 'Authorization', value: 'Bearer ${input:token}' }],
      placeholders: ['Authorization'],
    });
    // Just the "name": {...} part, as many READMEs show it, with a comment and a trailing comma.
    const bare = parseMcpJson(`// add this to your config
      "events": { "url": "https://example.com/sse", },`);
    expect(bare.servers).toHaveLength(1);
    expect(bare.servers[0]).toMatchObject({ name: 'events', transport: 'sse', url: 'https://example.com/sse' });
    expect(
      parseMcpJson('{"mcp": {"servers": {"x": {"command": "uvx", "args": ["mcp-server-time"]}}}}').servers[0],
    ).toMatchObject({
      name: 'x',
      command: 'uvx',
    });
    expect(parseMcpJson('{"command": "node", "args": ["server.js"]}').servers[0]).toMatchObject({
      name: '',
      command: 'node',
    });
  });

  it('says what is wrong with something that is not a config', () => {
    expect(parseMcpJson('').error).toMatch(/Paste/);
    expect(parseMcpJson('hello there').error).toMatch(/isn't JSON/);
    expect(parseMcpJson('{"theme": "dark"}').error).toMatch(/No server found/);
  });

  it('names, command lines and placeholders', () => {
    expect(mcpName('Brave Search')).toBe('brave_search');
    expect(mcpName('@scope/My-Server!')).toBe('scope_my_server');
    expect(mcpName('123')).toBe('');
    expect(splitCommandLine('node "C:\\My Tools\\server.js" --port 3000')).toEqual([
      'node',
      'C:\\My Tools\\server.js',
      '--port',
      '3000',
    ]);
    expect(splitCommandLine(`uvx 'mcp server' ""`)).toEqual(['uvx', 'mcp server', '']);
    const parts = ['node', 'C:\\My Tools\\server.js', 'say "hi"'];
    expect(splitCommandLine(joinCommandLine(parts))).toEqual(parts);
    for (const p of ['<YOUR_TOKEN>', 'your-api-key', 'sk-...', '${env:TOKEN}', 'xxxx', 'token_here', ''])
      expect(looksLikePlaceholder(p), p).toBe(true);
    for (const v of ['ghp_abc123', 'info', 'Bearer abc.def']) expect(looksLikePlaceholder(v), v).toBe(false);
  });
});

/** Settings and safeStorage stand-ins: a map, and a reversible cipher that isn't plain text. */
function setup() {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sb-mcp-'));
  const settings = new Map<string, unknown>();
  const store = {
    getSetting: <T>(key: string, fallback: T) => (settings.has(key) ? (settings.get(key) as T) : fallback),
    setSetting: (key: string, value: unknown) => void settings.set(key, JSON.parse(JSON.stringify(value))),
  };
  const secrets = new Secrets(dir, {
    available: () => true,
    encrypt: (s: string) => Buffer.from([...Buffer.from(s)].map((b) => b ^ 0x5a)),
    decrypt: (b: Buffer) => Buffer.from([...b].map((x) => x ^ 0x5a)).toString(),
  });
  return { dir, settings, servers: new McpServers(store, secrets) };
}

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('the servers I add', () => {
  it('keeps values encrypted and shows only their names', () => {
    const { dir, settings, servers } = setup();
    dirs.push(dir);
    servers.save(
      {
        name: 'github',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-github'],
        secrets: [{ name: 'GITHUB_TOKEN', value: 'ghp_secret123' }],
      },
      null,
    );
    expect(servers.list()).toEqual([
      {
        name: 'github',
        enabled: true,
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-github'],
        url: null,
        secretNames: ['GITHUB_TOKEN'],
        trustReadOnly: false,
        projectIds: null,
      },
    ]);
    expect(JSON.stringify([...settings])).not.toContain('ghp_secret123');
    for (const f of readdirSync(dir)) expect(readFileSync(path.join(dir, f)).toString()).not.toContain('ghp_secret123');
    expect(servers.enabled()).toEqual([
      expect.objectContaining({ name: 'github', env: { GITHUB_TOKEN: 'ghp_secret123' }, headers: {} }),
    ]);
  });

  it('names and trust are answered from the settings alone, and one server is looked up on its own', () => {
    const settings = new Map<string, unknown>();
    const asked: string[] = [];
    const servers = new McpServers(
      {
        getSetting: <T>(key: string, fallback: T) => (settings.has(key) ? (settings.get(key) as T) : fallback),
        setSetting: (key: string, value: unknown) => void settings.set(key, value),
      },
      {
        setMcp: () => undefined,
        getMcp: (name) => (asked.push(name), {}),
        getMcpOAuth: (name) => (asked.push(name), null),
      },
    );
    const remote = { transport: 'http' as const, secrets: [] };
    servers.save({ ...remote, name: 'one', url: 'https://one.example/mcp', trustReadOnly: true }, null);
    servers.save({ ...remote, name: 'two', url: 'https://two.example/mcp' }, null);
    servers.save({ ...remote, name: 'off', url: 'https://off.example/mcp', enabled: false }, null);
    asked.length = 0;
    expect(servers.views().map((s) => [s.name, s.trustReadOnly])).toEqual([
      ['one', true],
      ['two', false],
      ['off', false],
    ]);
    expect(asked).toEqual([]);
    expect(servers.on('two')?.url).toBe('https://two.example/mcp');
    expect(new Set(asked)).toEqual(new Set(['two']));
    expect(servers.on('off')).toBeNull();
    expect(servers.on('gone')).toBeNull();
    expect(servers.resolved('off')?.name).toBe('off');
  });

  it("trusts a server's read-only labels only when I say so, and keeps that choice on a later save", () => {
    const { dir, servers } = setup();
    dirs.push(dir);
    const base = { name: 'gh', transport: 'stdio' as const, command: 'npx', args: [], secrets: [] };
    expect(servers.save(base, null).trustReadOnly).toBe(false);
    expect(servers.save({ ...base, trustReadOnly: true }, 'gh').trustReadOnly).toBe(true);
    expect(servers.save(base, 'gh').trustReadOnly).toBe(true);
    expect(servers.enabled()[0]!.trustReadOnly).toBe(true);
    expect(servers.save({ ...base, trustReadOnly: false }, 'gh').trustReadOnly).toBe(false);
  });

  it('keeps a saved value left blank, moves values on a rename, and deletes them on remove', () => {
    const { dir, servers } = setup();
    dirs.push(dir);
    servers.save(
      {
        name: 'docs',
        transport: 'http',
        url: 'https://mcp.example.com/mcp',
        secrets: [{ name: 'Authorization', value: 'Bearer one' }],
      },
      null,
    );
    servers.save(
      {
        name: 'docs2',
        transport: 'http',
        url: 'https://mcp.example.com/mcp',
        secrets: [
          { name: 'Authorization', value: null },
          { name: 'X-Team', value: 'blue' },
        ],
      },
      'docs',
    );
    expect(servers.list().map((s) => s.name)).toEqual(['docs2']);
    expect(servers.resolved('docs2')!.headers).toEqual({ Authorization: 'Bearer one', 'X-Team': 'blue' });
    expect(readdirSync(dir)).toEqual(['mcp-docs2.key']);
    servers.setEnabled('docs2', false);
    expect(servers.enabled()).toEqual([]);
    servers.remove('docs2');
    expect(servers.list()).toEqual([]);
    expect(readdirSync(dir)).toEqual([]);
  });

  it('a server is for every chat, or only for the projects I tick', () => {
    const { dir, servers } = setup();
    dirs.push(dir);
    const base = { transport: 'stdio' as const, command: 'npx', secrets: [] };
    expect(servers.save({ ...base, name: 'everyone' }, null).projectIds).toBeNull();
    expect(servers.save({ ...base, name: 'game_only', projectIds: [3, 3, 5] }, null).projectIds).toEqual([3, 5]);
    expect(() => servers.save({ ...base, name: 'nobody', projectIds: [] }, null)).toThrow(/Tick at least one project/);
    expect(() => servers.save({ ...base, name: 'bad', projectIds: [0] }, null)).toThrow(/can't be used/);
    // Every server that is on; then what a chat in a project gets.
    expect(servers.enabled().map((s) => s.name)).toEqual(['everyone', 'game_only']);
    expect(servers.enabled(5).map((s) => s.name)).toEqual(['everyone', 'game_only']);
    expect(servers.enabled(4).map((s) => s.name)).toEqual(['everyone']);
    // An edit that doesn't say keeps the choice; null opens it to every chat again.
    expect(servers.save({ ...base, name: 'game_only', command: 'uvx' }, 'game_only').projectIds).toEqual([3, 5]);
    expect(servers.save({ ...base, name: 'game_only', projectIds: null }, 'game_only').projectIds).toBeNull();
    // One saved before this choice existed is for every chat.
    expect(mcpServesProject({ projectIds: null }, 9)).toBe(true);
    expect(mcpServesProject({ projectIds: [2] }, null)).toBe(false);
  });

  it('a draft is checked like a save, keeps saved values left blank, and writes nothing', () => {
    const { dir, servers } = setup();
    dirs.push(dir);
    const input = { name: 'echo', transport: 'stdio' as const, command: 'node', args: ['x.mjs'], secrets: [] };
    expect(servers.draft({ ...input, secrets: [{ name: 'TOKEN', value: 'typed' }] }, null)).toMatchObject({
      name: 'echo',
      command: 'node',
      env: { TOKEN: 'typed' },
    });
    expect(servers.list()).toEqual([]);
    expect(readdirSync(dir)).toEqual([]);
    expect(() => servers.draft({ ...input, secrets: [{ name: 'TOKEN', value: null }] }, null)).toThrow(
      /Fill in a value/,
    );
    expect(() => servers.draft({ ...input, name: 'lab' }, null)).toThrow(/Nightport uses/);
    // Editing the same destination: a value left blank keeps the saved one, and the saved server is untouched.
    servers.save({ ...input, secrets: [{ name: 'TOKEN', value: 'saved-1' }] }, null);
    const d = servers.draft({ ...input, projectIds: [1], secrets: [{ name: 'TOKEN', value: null }] }, 'echo');
    expect(d).toMatchObject({ command: 'node', projectIds: [1], env: { TOKEN: 'saved-1' } });
    expect(servers.list()[0]).toMatchObject({ command: 'node', projectIds: null });
    // Changing the destination (command/args/url/transport) refuses inheriting a blank saved secret.
    expect(() =>
      servers.draft({ ...input, command: 'bun', secrets: [{ name: 'TOKEN', value: null }] }, 'echo'),
    ).toThrow(/address or command changed/);
  });

  it('refuses what would be unsafe or confusing', () => {
    const { dir, servers } = setup();
    dirs.push(dir);
    const base = { transport: 'stdio' as const, command: 'npx', secrets: [] };
    expect(() => servers.save({ ...base, name: 'lab' }, null)).toThrow(/Nightport uses/);
    expect(() => servers.save({ ...base, name: 'Has Spaces' }, null)).toThrow(/starts with a letter/);
    expect(() => servers.save({ ...base, name: 'ok', command: '' }, null)).toThrow(/command/);
    expect(() => servers.save({ ...base, name: 'ok', secrets: [{ name: 'TOKEN', value: null }] }, null)).toThrow(
      /Fill in a value for TOKEN/,
    );
    expect(() => servers.save({ ...base, name: 'ok', command: 'npx\r\nevil' }, null)).toThrow(/can't be used/);
    // A key over plain http to another machine would travel unencrypted; to this PC is fine.
    const web = { name: 'web', transport: 'http' as const, secrets: [{ name: 'Authorization', value: 'Bearer x' }] };
    expect(() => servers.save({ ...web, url: 'http://example.com/mcp' }, null)).toThrow(/https/);
    expect(() => servers.save({ ...web, url: 'https://user:pw@example.com/mcp' }, null)).toThrow(/header/);
    servers.save({ ...web, url: 'http://localhost:3000/mcp' }, null);
    expect(() => servers.save({ ...web, url: 'https://example.com/mcp' }, null)).toThrow(/already/);
  });
});

describe('what a Claude chat gets', () => {
  const server = (command: string): ResolvedMcpServer => ({
    name: 'github',
    transport: 'stdio',
    command,
    args: ['-y', 'pkg'],
    url: null,
    env: { TOKEN: 't' },
    headers: {},
    trustReadOnly: false,
    projectIds: null,
  });
  const win = (files: string[]) => ({
    platform: 'win32' as const,
    envPath: 'C:\\Program Files\\nodejs;C:\\Tools',
    exists: (f: string) => files.includes(f),
  });

  it('runs npx and other .cmd scripts through cmd /c on Windows', () => {
    const look = win(['C:\\Program Files\\nodejs\\npx.cmd', 'C:\\Tools\\uvx.exe']);
    expect(needsCmdShim('npx', look)).toBe(true);
    expect(needsCmdShim('uvx', look)).toBe(false);
    expect(needsCmdShim('C:\\Tools\\run.bat', look)).toBe(true);
    expect(needsCmdShim('npx', { ...look, platform: 'linux' })).toBe(false);
    expect(claudeConfig(server('npx'), look)).toEqual({
      type: 'stdio',
      command: 'cmd',
      args: ['/c', 'npx', '-y', 'pkg'],
      env: { TOKEN: 't' },
    });
    expect(claudeConfig(server('uvx'), look)).toEqual({
      type: 'stdio',
      command: 'uvx',
      args: ['-y', 'pkg'],
      env: { TOKEN: 't' },
    });
    expect(
      claudeConfig(
        {
          ...server(''),
          transport: 'sse',
          command: null,
          args: [],
          url: 'https://x/sse',
          env: {},
          headers: { A: 'b' },
        },
        look,
      ),
    ).toEqual({ type: 'sse', url: 'https://x/sse', headers: { A: 'b' } });
  });
});

describe('testing a server', () => {
  const echo = (env: Record<string, string>): ResolvedMcpServer => ({
    name: 'echo',
    transport: 'stdio',
    command: process.execPath,
    args: [ECHO],
    url: null,
    env,
    headers: {},
    trustReadOnly: false,
    projectIds: null,
  });

  it('lists the tools of a server it starts, passing its environment variables', async () => {
    const r = await probeMcp(echo({ ECHO_TOKEN: 'let-me-in' }), { version: 'test' });
    expect(r).toEqual({
      ok: true,
      error: null,
      // Both with their descriptions and what they take, not only their names.
      tokens: expect.toSatisfy((n: number) => n > 20 && n < 400) as number,
      tools: [
        { name: 'echo', description: 'Says back what it is given.', readOnly: true },
        { name: 'add_note', description: 'Adds a note somewhere.', readOnly: false },
      ],
    });
  });

  it('says why a server stopped, and when a command is missing', async () => {
    const r = await probeMcp(echo({}), { version: 'test' });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/ECHO_TOKEN is missing/);
    const missing = await probeMcp({ ...echo({}), command: 'no-such-program-here', args: [] }, { version: 'test' });
    expect(missing.error).toMatch(/didn't find it|stopped/);
  });

  describe('over HTTP', () => {
    let http: Server | null = null;
    afterEach(() => {
      http?.close();
      http = null;
    });

    /** A minimal streamable HTTP server: JSON replies, and it wants the right header. */
    async function serve(
      handler?: (req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => boolean,
    ) {
      http = createServer((req, res) => {
        if (handler?.(req, res)) return;
        if (req.headers.authorization !== 'Bearer good') {
          res.writeHead(401).end();
          return;
        }
        if (req.method !== 'POST') {
          res.writeHead(405).end();
          return;
        }
        let body = '';
        req.on('data', (d) => (body += d));
        req.on('end', () => {
          const msg = JSON.parse(body) as { id?: number; method: string; params?: { protocolVersion?: string } };
          if (msg.id === undefined) {
            res.writeHead(202).end();
            return;
          }
          const result =
            msg.method === 'initialize'
              ? {
                  protocolVersion: msg.params?.protocolVersion,
                  capabilities: { tools: {} },
                  serverInfo: { name: 'h', version: '1' },
                }
              : { tools: [{ name: 'lookup', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }] };
          res
            .writeHead(200, { 'content-type': 'application/json' })
            .end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }));
        });
      });
      await new Promise<void>((r) => http!.listen(0, '127.0.0.1', r));
      return `http://127.0.0.1:${(http!.address() as AddressInfo).port}/mcp`;
    }
    const web = (url: string, auth: string): ResolvedMcpServer => ({
      name: 'web',
      transport: 'http',
      command: null,
      args: [],
      url,
      env: {},
      headers: { Authorization: auth },
      trustReadOnly: false,
      projectIds: null,
    });

    it('sends its headers and lists its tools', async () => {
      const url = await serve();
      expect(await probeMcp(web(url, 'Bearer good'), { version: 'test' })).toEqual({
        ok: true,
        error: null,
        tokens: 6,
        tools: [{ name: 'lookup', description: '', readOnly: true }],
      });
      expect((await probeMcp(web(url, 'Bearer bad'), { version: 'test' })).error).toMatch(/sign-in or a key/);
    });

    it("doesn't follow a redirect with its headers", async () => {
      const url = await serve((req, res) => {
        res.writeHead(307, { location: 'http://127.0.0.1:1/elsewhere' }).end();
        return true;
      });
      const r = await probeMcp(web(url, 'Bearer good'), { version: 'test' });
      expect(r.ok).toBe(false);
    });
  });
});
