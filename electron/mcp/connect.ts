// Reaching the MCP servers I added: the settings a Claude chat gets for each, and a test connection
// that lists a server's tools. The values (keys in environment variables or headers) go to that
// server only, and never into the log. No Electron imports.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { Family, inFamily } from '../process-tree';
import { AS_IT_WAS } from '../lying-programs';
import { Program } from '../providers/find';
import type { Secrets } from '../secrets';
import { type McpProbeResult, type McpProbeTrouble, toolTokens } from '../shared/mcp';
import { readStoredOAuth, safeOAuthFetch, storedOAuthProvider } from './oauth';
import type { ResolvedMcpServer } from './servers';

/** A server as Claude Code takes it (the Agent SDK's McpServerConfig, process-based kinds). */
export type ClaudeMcpConfig =
  | { type: 'stdio'; command: string; args: string[]; env?: Record<string, string> }
  | { type: 'http' | 'sse'; url: string; headers?: Record<string, string> };

export interface CommandLookup {
  platform: NodeJS.Platform;
  /** PATH as Claude Code will see it. */
  envPath: string;
  exists(file: string): boolean;
}

/** The files a command without an ending may mean on Windows, in the order Windows tries them. */
function commandPlaces(command: string, envPath: string): string[] {
  const dirs = /[\\/]/.test(command) ? [''] : envPath.split(';').filter(Boolean);
  return dirs.flatMap((dir) =>
    ['.exe', '.com', '.cmd', '.bat'].map((e) => (dir ? path.win32.join(dir, command + e) : command + e)),
  );
}

/** Each server's command on this PC: asked for every server whenever a chat gets its servers. */
const commands = new Map<string, Program>();

function commandHere(command: string): string | null {
  let p = commands.get(command);
  if (!p) commands.set(command, (p = new Program(() => commandPlaces(command, process.env.PATH ?? ''))));
  return p.now();
}

/** The servers changed in Settings: a command that wasn't there may have been installed for it. */
export function forgetMissingCommands(): void {
  for (const p of commands.values()) p.forgetMiss();
}

/**
 * On Windows, npx, npm and the like are .cmd scripts, which Claude Code can't start directly; they
 * run through cmd /c, as Claude Code's own instructions say. Without `look`: on this PC, remembered.
 */
export function needsCmdShim(command: string, look?: CommandLookup): boolean {
  if ((look?.platform ?? process.platform) !== 'win32') return false;
  const ext = path.win32.extname(command).toLowerCase();
  if (ext === '.cmd' || ext === '.bat') return true;
  if (ext) return false;
  const file = look ? commandPlaces(command, look.envPath).find((f) => look.exists(f)) : commandHere(command);
  return /\.(cmd|bat)$/.test(file ?? '');
}

/** What a Claude chat is given for one server. */
export function claudeConfig(s: ResolvedMcpServer, look?: CommandLookup): ClaudeMcpConfig {
  if (s.transport === 'stdio') {
    const command = s.command ?? '';
    const env = Object.keys(s.env).length ? { env: s.env } : {};
    return needsCmdShim(command, look)
      ? { type: 'stdio', command: 'cmd', args: ['/c', command, ...s.args], ...env }
      : { type: 'stdio', command, args: s.args, ...env };
  }
  const headers: Record<string, string> = { ...s.headers };
  const hasAuthHeader = Object.keys(headers).some((k) => k.toLowerCase() === 'authorization');
  if (s.oauthAccessToken && !hasAuthHeader) headers.Authorization = `Bearer ${s.oauthAccessToken}`;
  return { type: s.transport, url: s.url ?? '', ...(Object.keys(headers).length ? { headers } : {}) };
}

/** Requests to a server don't follow redirects: its headers (a key) are for its own address only. */
const noRedirects: typeof fetch = (input, init) => fetch(input, { ...init, redirect: 'error' });

type OAuthStore = Pick<Secrets, 'getMcpOAuth' | 'setMcpOAuth'>;

const LAUNCHER_ENV_EXACT = new Set([
  'PATH',
  'PATHEXT',
  'SYSTEMROOT',
  'WINDIR',
  'COMSPEC',
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'PROGRAMDATA',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'TEMP',
  'TMP',
  'TMPDIR',
  'NODE_ENV',
  'NODE_EXTRA_CA_CERTS',
  'SSL_CERT_FILE',
  'SSL_CERT_DIR',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'NO_PROXY',
  'ALL_PROXY',
  'LANG',
  'TERM',
  'COLORTERM',
  'SHELL',
  'USER',
  'USERNAME',
]);

/** Minimal launcher environment for local stdio MCP servers so unrelated Nightport/host secrets are never inherited. */
export function minimalStdioEnv(base: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) {
    if (typeof v !== 'string') continue;
    const up = k.toUpperCase();
    if (
      LAUNCHER_ENV_EXACT.has(up) ||
      up.startsWith('LC_') ||
      up.startsWith('UV_') ||
      up.startsWith('NPM_CONFIG_') ||
      up.startsWith('XDG_')
    ) {
      out[k] = v;
    }
  }
  return out;
}

function transportFor(
  s: ResolvedMcpServer,
  stderr: (text: string) => void,
  oauthSecrets?: OAuthStore,
  onTokenUpdated?: () => void,
  renew?: () => Promise<void>,
): Transport {
  if (s.transport === 'stdio') {
    const t = new StdioClientTransport({
      command: s.command ?? '',
      args: s.args,
      // Minimal launcher environment plus only the server's explicitly approved env vars.
      env: { ...minimalStdioEnv(process.env), ...s.env, ...AS_IT_WAS },
      stderr: 'pipe',
    });
    t.stderr?.on('data', (d: Buffer) => stderr(d.toString('utf8')));
    return t;
  }
  const url = new URL(s.url ?? '');
  const headers: Record<string, string> = { ...s.headers };
  const hasAuthHeader = Object.keys(headers).some((k) => k.toLowerCase() === 'authorization');
  const hasStoredOAuth =
    Boolean(oauthSecrets && s.url && readStoredOAuth(oauthSecrets, s.name, s.url)) && !hasAuthHeader;
  const authProvider =
    hasStoredOAuth && oauthSecrets && s.url
      ? storedOAuthProvider(s.name, s.url, oauthSecrets, { onTokenUpdated, renew })
      : undefined;
  if (!authProvider && s.oauthAccessToken && !hasAuthHeader) {
    headers.Authorization = `Bearer ${s.oauthAccessToken}`;
  }
  const requestInit = { headers };
  const guardedFetch = authProvider ? safeOAuthFetch(url, Object.keys(headers)) : noRedirects;
  return s.transport === 'sse'
    ? new SSEClientTransport(url, { requestInit, fetch: guardedFetch, ...(authProvider ? { authProvider } : {}) })
    : new StreamableHTTPClientTransport(url, {
        requestInit,
        fetch: guardedFetch,
        ...(authProvider ? { authProvider } : {}),
      });
}

function isAuthError(e: unknown): boolean {
  if (e instanceof UnauthorizedError) return true;
  const msg = e instanceof Error ? e.message : String(e);
  const status = typeof (e as { code?: unknown })?.code === 'number' ? (e as { code: number }).code : null;
  return status === 401 || /\b401\b|unauthori[sz]ed/i.test(msg);
}

/**
 * Whether Windows has such a program now. It starts one that isn't there through its command line, which says so in
 * the language of the computer and stops, like any program that stops.
 */
export function notOnWindows(command: string, look?: CommandLookup): boolean {
  if ((look?.platform ?? process.platform) !== 'win32' || !command) return false;
  const exists = look?.exists ?? existsSync;
  const envPath = look?.envPath ?? process.env.PATH ?? '';
  const dirs = /[\\/]/.test(command) ? [] : envPath.split(';').filter(Boolean);
  const named = dirs.length ? dirs.map((d) => path.win32.join(d, command)) : [command];
  return ![...commandPlaces(command, envPath), ...named].some((f) => exists(f));
}

/** Every code on the way down: fetch says "fetch failed" and keeps the reason under it. */
function codes(e: unknown): string {
  const out: string[] = [];
  for (let at = e, n = 0; at && typeof at === 'object' && n < 5; at = (at as { cause?: unknown }).cause, n++) {
    const { code, message } = at as { code?: unknown; message?: unknown };
    out.push(String(code ?? ''), String(message ?? ''));
  }
  return out.join(' ');
}

/** Which kind of failure it was. */
function troubleOf(s: ResolvedMcpServer, e: unknown): McpProbeTrouble {
  const said = codes(e);
  if (s.transport === 'stdio') {
    if (/ENOENT/.test(said) || notOnWindows(s.command ?? '')) return 'missing';
    if (/timed out/i.test(said)) return 'late';
    return /closed/i.test(said) ? 'stopped' : 'other';
  }
  if (isAuthError(e) || /\b403\b|forbidden/i.test(said)) return 'refused';
  if (/timed out|ETIMEDOUT|CONNECT_TIMEOUT/i.test(said)) return 'late';
  return /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|fetch failed|other side closed/i.test(
    said,
  )
    ? 'nobody'
    : 'other';
}

/** An error in words. Never logged: a server's own output can echo what it was given. */
function reason(s: ResolvedMcpServer, e: unknown, stderr: string): string {
  const msg = e instanceof Error ? e.message : String(e);
  // The SDK's HTTP errors carry the status as their code.
  const status = typeof (e as { code?: unknown })?.code === 'number' ? (e as { code: number }).code : null;
  const tail = stderr.trim().split(/\r?\n/).slice(-6).join('\n').slice(-800);
  if (/ENOENT/.test(msg))
    return `Couldn't start ${s.command}: this computer didn't find it. Check the command, or install what it needs (npx and npm come with Node.js, uvx with uv).`;
  if (/timed out/i.test(msg)) return `It didn't answer in time.${tail ? `\n\n${tail}` : ''}`;
  if (/closed/i.test(msg) && s.transport === 'stdio')
    return `It stopped before answering.${tail ? `\n\n${tail}` : ' It printed nothing to say why.'}`;
  if (/redirect/i.test(msg)) return 'The address sent Nightport somewhere else. Use the address it redirects to.';
  if (status === 401 || status === 403 || /\b40[13]\b|unauthori[sz]ed|forbidden/i.test(msg))
    return 'The server wants a sign-in or a key, and refused this one. Sign in in your browser, add it as a header, or check the one saved.';
  if (status === 404 || status === 405)
    return `The address answered ${status}. Check it, or choose SSE if it's an older server.`;
  return `${msg.slice(0, 600)}${tail ? `\n\n${tail}` : ''}`;
}

/** One tool of a connected server. */
export interface McpToolInfo {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
}

/** A server Nightport stays connected to (for Codex and Gemini chats, through its pipe). */
export interface McpLive {
  tools(): Promise<McpToolInfo[]>;
  call(name: string, args: Record<string, unknown>, timeoutMs: number): Promise<{ ok: boolean; text: string }>;
  close(): Promise<void>;
  /** Told when the connection ends by itself: the server stopped, crashed or restarted. */
  onClose?(cb: () => void): void;
}

/** What a tool returned, as text: its text parts; anything else is named, not passed on. */
export function toolResultText(content: unknown): string {
  if (!Array.isArray(content)) return '';
  return content
    .map((c: { type?: unknown; text?: unknown; resource?: { text?: unknown } }) => {
      if (c?.type === 'text' && typeof c.text === 'string') return c.text;
      if (c?.type === 'resource' && typeof c.resource?.text === 'string') return c.resource.text;
      return `[${typeof c?.type === 'string' ? c.type : 'content'} left out]`;
    })
    .join('\n');
}

/**
 * Leaves a server, and stops it if Nightport started it: with npx or cmd in between, the server is a program of
 * theirs, which ending only them would leave running.
 */
async function disconnect(client: Client, family: Family): Promise<void> {
  const ended = family.end();
  await family.noting;
  await client.close().catch(() => undefined);
  await ended;
}

/** Connects to a server and stays connected. Its errors are given in words, never logged. */
export async function connectMcp(
  s: ResolvedMcpServer,
  o: {
    version: string;
    timeoutMs?: number;
    secrets?: OAuthStore;
    onTokenUpdated?: () => void;
    /** Renews this server's token through the app's one refresh per server (main.ts). */
    renew?: () => Promise<void>;
  },
): Promise<McpLive> {
  let stderr = '';
  const client = new Client({ name: 'nightport', version: o.version });
  const family = new Family(true);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timed out')), o.timeoutMs ?? 90_000);
  });
  try {
    const transport = transportFor(
      s,
      (t) => {
        stderr = (stderr + t).slice(-4000);
      },
      o.secrets,
      o.onTokenUpdated,
      o.renew,
    );
    await Promise.race([inFamily(family, () => client.connect(transport)), timeout]);
  } catch (e) {
    await disconnect(client, family);
    throw new Error(reason(s, e, stderr));
  } finally {
    clearTimeout(timer);
  }
  return {
    onClose: (cb) => {
      client.onclose = cb;
    },
    async tools() {
      const out: McpToolInfo[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 20; page++) {
        const r = await client.listTools(cursor ? { cursor } : undefined);
        for (const t of r.tools)
          out.push({
            name: t.name,
            description: (t.description ?? '').replace(/\s+/g, ' ').trim().slice(0, 1000),
            inputSchema: (t.inputSchema ?? { type: 'object' }) as Record<string, unknown>,
            readOnly: t.annotations?.readOnlyHint === true,
          });
        cursor = r.nextCursor;
        if (!cursor) break;
      }
      return out;
    },
    async call(name, args, timeoutMs) {
      const r = await client.callTool({ name, arguments: args }, undefined, { timeout: timeoutMs });
      return { ok: r.isError !== true, text: toolResultText(r.content) };
    },
    close: () => disconnect(client, family),
  };
}

/**
 * Connects to a server, lists its tools and disconnects (stopping it, if Nightport started it).
 * A first run through npx or uvx downloads the server, so this waits up to a minute and a half.
 */
export async function probeMcp(
  s: ResolvedMcpServer,
  o: { version: string; timeoutMs?: number; secrets?: OAuthStore; onTokenUpdated?: () => void },
): Promise<McpProbeResult> {
  let stderr = '';
  const client = new Client({ name: 'nightport', version: o.version });
  const family = new Family(true);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timed out')), o.timeoutMs ?? 90_000);
  });
  try {
    const transport = transportFor(
      s,
      (t) => {
        stderr = (stderr + t).slice(-4000);
      },
      o.secrets,
      o.onTokenUpdated,
    );
    await Promise.race([inFamily(family, () => client.connect(transport)), timeout]);
    const tools: McpProbeResult['tools'] = [];
    let tokens = 0;
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
      const r = await Promise.race([client.listTools(cursor ? { cursor } : undefined), timeout]);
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
  } catch (e) {
    return {
      ok: false,
      tools: [],
      error: reason(s, e, stderr),
      why: troubleOf(s, e),
      ...(s.transport !== 'stdio' && isAuthError(e) ? { needsAuth: true } : {}),
    };
  } finally {
    clearTimeout(timer);
    await disconnect(client, family);
  }
}
