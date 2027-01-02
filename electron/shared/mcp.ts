// MCP servers I add in Settings, Extra tools: the shapes the page and the main process share,
// and the pure helpers both use (a server's name, its command line, a config pasted from a README).
// No Node or Electron imports.

export const MCP_TRANSPORTS = ['stdio', 'http', 'sse'] as const;
export type McpTransport = (typeof MCP_TRANSPORTS)[number];

/** What the page sees of a saved server. Never a secret's value: only its name. */
export interface McpServerView {
  name: string;
  enabled: boolean;
  transport: McpTransport;
  /** stdio: the program and its arguments. */
  command: string | null;
  args: string[];
  /** http and sse: where it is. */
  url: string | null;
  /** Environment variables (stdio) or headers (http, sse), kept encrypted. */
  secretNames: string[];
  /**
   * Its tools marked read-only (MCP's readOnlyHint) run for Codex and Gemini without a card.
   * Off unless I turn it on: the server labels its own tools, so the label is only as good as the server.
   */
  trustReadOnly: boolean;
  /** The projects whose chats get it, or null for every chat. */
  projectIds: number[] | null;
  /** True when a browser OAuth sign-in token is saved for this server. */
  oauthSignedIn?: boolean;
  /** True when the saved OAuth access token is past its known expiry time. */
  oauthExpired?: boolean;
}

/** Whether a chat in this project gets the server. With no project given, only servers for every chat. */
export const mcpServesProject = (s: { projectIds: number[] | null }, projectId: number | null | undefined): boolean =>
  s.projectIds === null || (projectId != null && s.projectIds.includes(projectId));

export const MAX_MCP_PROJECTS = 200;

/** A server as the page sends it to be saved. */
export interface McpServerInput {
  name: string;
  transport: McpTransport;
  command?: string | null;
  args?: string[];
  url?: string | null;
  /** Every value it should have: a new one, or null to keep the saved one. A saved name left out goes. */
  secrets: { name: string; value: string | null }[];
  enabled?: boolean;
  /** Left out: keeps what was saved (off for a new server). */
  trustReadOnly?: boolean;
  /** The projects whose chats get it; null for every chat. Left out: keeps what was saved (every chat for a new one). */
  projectIds?: number[] | null;
}

/** A server read from pasted JSON, filled into the form for me to check. */
export interface ParsedMcpServer {
  name: string;
  transport: McpTransport;
  command: string | null;
  args: string[];
  url: string | null;
  secrets: { name: string; value: string }[];
  /** Values that look like a placeholder from the instructions ("<YOUR_TOKEN>"), left for me to fill in. */
  placeholders: string[];
}

/** The MCP servers page: my servers, and the lab's place among them. */
export interface McpState {
  servers: McpServerView[];
  lab: {
    /** An app key is saved, so no sign-in is needed. */
    appKey: boolean;
    /** Claude chats may use the lab's tools (each run asks first). */
    forClaude: boolean;
  };
}

/**
 * How a test connection failed: the program isn't on this computer, it stopped, nobody answers at the address, no
 * answer came in time, the server said no, or something answered that is no tool.
 */
export type McpProbeTrouble = 'missing' | 'stopped' | 'nobody' | 'late' | 'refused' | 'other';

/** What a test connection found. */
export interface McpProbeResult {
  ok: boolean;
  tools: { name: string; description: string; readOnly: boolean }[];
  /** About how many tokens the list of its tools takes in a chat that is given all of it. */
  tokens?: number;
  /** Why it failed, in the words of whatever said so. */
  error: string | null;
  /** Which kind of failure it was, for a plain sentence on top of those (src/settings/tool-trouble.ts). */
  why?: McpProbeTrouble;
  /** True when the remote server asked for a sign-in (HTTP 401 / OAuth challenge). */
  needsAuth?: boolean;
}

/** About what one tool costs a chat that is given it: its name, what it says it does, and what it takes. */
export const toolTokens = (t: { name: string; description?: string; inputSchema?: unknown }): number =>
  Math.ceil((t.name.length + (t.description ?? '').length + JSON.stringify(t.inputSchema ?? {}).length) / 4);

/** Result of completing a browser OAuth sign-in for a remote MCP server. */
export interface McpOAuthSignInResult {
  state: McpState;
  probe: McpProbeResult;
}

/** Names Nightport uses for its own tools. */
export const RESERVED_MCP_NAMES: readonly string[] = ['switchboard', 'nightport', 'lab', 'browser'];

/** A server's name: it's the middle of each tool's name (mcp__github__create_issue), so deny rules can name it. */
export const MCP_NAME = /^[a-z][a-z0-9_]{0,39}$/;

/** An environment variable or a header name. */
export const MCP_SECRET_NAME = /^[A-Za-z_][A-Za-z0-9_.-]{0,99}$/;

export const MAX_MCP_SERVERS = 50;

/** "Brave Search" and "brave-search" both become brave_search. */
export function mcpName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .replace(/_+$/, '')
    .slice(0, 40)
    .replace(/_+$/, '');
}

/** Splits a command line as a shell would for the simple cases: spaces, and "double" or 'single' quotes. */
export function splitCommandLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  let started = false;
  for (const ch of line.trim()) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
    } else if (/\s/.test(ch)) {
      if (started || cur) out.push(cur);
      cur = '';
      started = false;
    } else cur += ch;
  }
  if (started || cur) out.push(cur);
  return out;
}

/** The command and its arguments in one line, quoting those with spaces. */
export function joinCommandLine(parts: string[]): string {
  return parts.map((p) => (p === '' || /[\s"']/.test(p) ? (p.includes('"') ? `'${p}'` : `"${p}"`) : p)).join(' ');
}

/** Most servers on the web speak streamable HTTP; an address ending in /sse is the older kind. */
export function guessTransport(url: string): 'http' | 'sse' {
  try {
    return /\/sse\/?$/i.test(new URL(url).pathname) ? 'sse' : 'http';
  } catch {
    return 'http';
  }
}

/** "<YOUR_TOKEN>", "your-api-key", "${input:token}", "xxxx": a value the instructions meant me to replace. */
export function looksLikePlaceholder(value: string): boolean {
  const v = value.trim();
  return (
    v === '' ||
    /^<[^>]*>$/.test(v) ||
    /\$\{[^}]*\}/.test(v) ||
    /^(your|my)[\s_-]/i.test(v) ||
    /[_-]here$/i.test(v) ||
    /^x{4,}$/i.test(v) ||
    /replace[\s_-]?(me|this|with)/i.test(v) ||
    v.includes('...')
  );
}

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const looksLikeServer = (v: unknown) =>
  isObject(v) && (typeof v.command === 'string' || typeof v.url === 'string' || typeof v.serverUrl === 'string');

/** JSON as READMEs show it: with // comment lines, trailing commas, or just the "name": {...} part. */
function lenientJson(text: string): unknown {
  const cleaned = text
    .split(/\r?\n/)
    .filter((l) => !/^\s*\/\//.test(l))
    .join('\n')
    .replace(/,(\s*[}\]])/g, '$1')
    .trim()
    .replace(/,$/, '');
  for (const attempt of [cleaned, `{${cleaned}}`]) {
    try {
      return JSON.parse(attempt) as unknown;
    } catch {
      // Try the next shape.
    }
  }
  return undefined;
}

const TRANSPORT_WORDS: Record<string, McpTransport> = {
  stdio: 'stdio',
  local: 'stdio',
  http: 'http',
  'streamable-http': 'http',
  streamablehttp: 'http',
  streamable_http: 'http',
  remote: 'http',
  sse: 'sse',
};

function oneServer(key: string, raw: Json): ParsedMcpServer {
  const url = typeof raw.url === 'string' ? raw.url : typeof raw.serverUrl === 'string' ? raw.serverUrl : null;
  const typeWord = String(raw.type ?? raw.transport ?? '')
    .toLowerCase()
    .trim();
  const transport: McpTransport = url ? (TRANSPORT_WORDS[typeWord] ?? guessTransport(url)) : 'stdio';
  let command: string | null = null;
  let args: string[] = [];
  if (transport === 'stdio') {
    const given = Array.isArray(raw.args) ? raw.args.map(String) : [];
    const parts = typeof raw.command === 'string' ? splitCommandLine(raw.command) : [];
    // "command": "npx -y some-server" with no args: the arguments are in the command.
    command =
      given.length || parts.length <= 1 ? (typeof raw.command === 'string' ? raw.command.trim() : null) : parts[0]!;
    args = given.length || parts.length <= 1 ? given : parts.slice(1);
  }
  const values = transport === 'stdio' ? raw.env : raw.headers;
  const secrets = isObject(values)
    ? Object.entries(values).map(([name, value]) => ({
        name,
        value: typeof value === 'string' ? value : String(value),
      }))
    : [];
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name : key;
  return {
    name: mcpName(name),
    transport,
    command,
    args,
    url: transport === 'stdio' ? null : url,
    secrets,
    placeholders: secrets.filter((s) => looksLikePlaceholder(s.value)).map((s) => s.name),
  };
}

/**
 * Reads the servers out of a config pasted from a server's instructions: Claude's
 * {"mcpServers": {...}}, VS Code's {"servers": {...}} or {"mcp": {"servers": {...}}}, a bare
 * {"name": {...}} list, or one server's {"command": ...}.
 */
export function parseMcpJson(text: string): { servers: ParsedMcpServer[]; error: string | null } {
  if (!text.trim()) return { servers: [], error: "Paste the JSON from the server's instructions first." };
  const json = lenientJson(text);
  if (!isObject(json))
    return { servers: [], error: "That isn't JSON Nightport can read. Copy the whole block, braces included." };
  const inner = isObject(json.mcp) ? json.mcp : json;
  const map = isObject(inner.mcpServers) ? inner.mcpServers : isObject(inner.servers) ? inner.servers : null;
  let entries: [string, Json][];
  if (map) entries = Object.entries(map).filter((e): e is [string, Json] => looksLikeServer(e[1]));
  else if (looksLikeServer(json)) entries = [['', json]];
  else entries = Object.entries(json).filter((e): e is [string, Json] => looksLikeServer(e[1]));
  if (!entries.length)
    return {
      servers: [],
      error: 'No server found in it. Nightport looks for "mcpServers" with a "command" or a "url" in each.',
    };
  return { servers: entries.map(([key, raw]) => oneServer(key, raw)), error: null };
}
