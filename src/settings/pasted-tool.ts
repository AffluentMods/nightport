// What somebody pasted from a tool's page: a web address, a command or settings. Works out which, and what would run.
// Pure: nothing is started, fetched or kept here.
import {
  guessTransport,
  looksLikePlaceholder,
  mcpName,
  parseMcpJson,
  RESERVED_MCP_NAMES,
  splitCommandLine,
  type ParsedMcpServer,
} from '../../electron/shared/mcp';

export type PastedTool =
  | { is: 'tools'; from: 'address' | 'command' | 'settings'; tools: ParsedMcpServer[] }
  /** Not something that can be connected, and why. */
  | { is: 'other'; why: string };

const other = (why: string): PastedTool => ({ is: 'other', why });
const WORDS = /^(mcp|www|api|app|server|servers|sse|http|https|com|dev|io|ai|org|net|local|v\d+)$/i;

/** A name people would call it: "linear" for mcp.linear.app, "github" for @scope/server-github. */
function nameFor(words: string[]): string {
  const found = words.map((w) => mcpName(w.replace(/(^|[-_])(mcp|server)(?=$|[-_])/gi, ''))).find((w) => w.length > 1);
  return found && !RESERVED_MCP_NAMES.includes(found) ? found : 'my_tool';
}

const nameOfAddress = (url: URL): string =>
  nameFor(
    url.hostname
      .split('.')
      .filter((w) => !WORDS.test(w))
      .reverse(),
  );

function nameOfCommand(parts: string[]): string {
  const file = (p: string) =>
    p
      .replace(/@[\w.^~-]*$/, '')
      .split(/[\\/]/)
      .pop()!
      .replace(/\.(m?js|cjs|ts|py|exe|cmd|bat)$/i, '');
  // The package or script after the program that runs it, or else the program itself.
  const rest = parts.slice(1).filter((p) => !p.startsWith('-') && !/^(run|tool|exec|dlx|x)$/.test(p));
  return nameFor([...rest.slice(0, 1), parts[0]!].map(file));
}

const secretsOf = (pairs: [string, string][]) => ({
  secrets: pairs.map(([name, value]) => ({ name, value })),
  placeholders: pairs.filter(([, value]) => looksLikePlaceholder(value)).map(([name]) => name),
});

function address(text: string, name?: string, headers: [string, string][] = []): PastedTool {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return other('That web address is not complete. Copy all of it.');
  }
  if (url.username || url.password) return other('That address has a password in it. Use the one without it.');
  const tool: ParsedMcpServer = {
    name: mcpName(name ?? '') || nameOfAddress(url),
    transport: guessTransport(text),
    command: null,
    args: [],
    url: text,
    ...secretsOf(headers),
  };
  return { is: 'tools', from: 'address', tools: [tool] };
}

/** `claude mcp add name ...`, as many tools' pages show it. */
function addLine(parts: string[]): PastedTool {
  const env: [string, string][] = [];
  const headers: [string, string][] = [];
  const plain: string[] = [];
  let i = 0;
  for (; i < parts.length; i++) {
    const p = parts[i]!;
    if (p === '--') {
      plain.push(...parts.slice(i + 1));
      break;
    }
    const value = /^(-e|--env|-H|--header|-t|--transport|-s|--scope|--url)$/.test(p) ? parts[++i] : undefined;
    if (value !== undefined) {
      if (p === '--url') plain.push(value);
      const at = /^(-e|--env)$/.test(p) ? value.indexOf('=') : /^(-H|--header)$/.test(p) ? value.indexOf(':') : -1;
      if (at > 0)
        (p.startsWith('-e') || p === '--env' ? env : headers).push([value.slice(0, at), value.slice(at + 1).trim()]);
      continue;
    }
    // After the name, everything else belongs to the tool's own command.
    if (p.startsWith('-') && plain.length < 2) continue;
    plain.push(p);
  }
  const [name, ...rest] = plain;
  if (!name || !rest.length) return other('Part of that line is missing. Copy all of it.');
  return /^https?:\/\//i.test(rest[0]!) ? address(rest[0]!, name, headers) : command(rest, name, env);
}

function command(parts: string[], name?: string, env: [string, string][] = []): PastedTool {
  const tool: ParsedMcpServer = {
    name: mcpName(name ?? '') || nameOfCommand(parts),
    transport: 'stdio',
    command: parts[0]!,
    args: parts.slice(1),
    url: null,
    ...secretsOf(env),
  };
  return { is: 'tools', from: 'command', tools: [tool] };
}

/** Lines that put a program on the computer, and don't start one. */
const INSTALLS =
  /^(npm|pnpm|yarn|bun|pip3?|pipx|brew|winget|choco|scoop|apt|apt-get|uv tool|uv pip|dotnet tool|go|cargo)\s+(i|install|add|get)\b/i;
const FETCHES = /^(irm|iwr|curl|wget|invoke-\w+|powershell|pwsh|git\s+clone)\b/i;

export function readPasted(text: string): PastedTool | null {
  const given = text
    .trim()
    .replace(/^```\w*\s*\n?|\n?```$/g, '')
    .trim();
  if (!given) return null;
  if (/^https?:\/\/\S+$/i.test(given)) return address(given);
  // A quote also starts a path with spaces in it.
  if (/^(\{|"[^"\r\n]*"\s*:)/.test(given)) {
    const read = parseMcpJson(given);
    return read.error ? other(read.error) : { is: 'tools', from: 'settings', tools: read.servers };
  }
  const line = given
    .replace(/\s*[\\^`]\r?\n\s*/g, ' ')
    .replace(/^[$>]\s+/, '')
    .trim();
  if (/\r?\n/.test(line)) return other('That is more than one line. Copy only the line that starts the tool.');
  if (INSTALLS.test(line) || FETCHES.test(line))
    return other(
      'That line installs something. Do it first if you trust it, then paste the line that starts the tool.',
    );
  if (/&&|\|\||[|;<>]/.test(line.replace(/"[^"]*"|'[^']*'|<[^\s<>]+>/g, '')))
    return other('That is several commands in one. Copy only the one that starts the tool.');
  const parts = splitCommandLine(line);
  if (/^(claude|codex|gemini)$/i.test(parts[0]!) && parts[1] === 'mcp' && /^add(-json)?$/.test(parts[2] ?? '')) {
    if (parts[2] === 'add') return addLine(parts.slice(3));
    const at = line.indexOf('{');
    const json = at < 0 ? '' : line.slice(at, line.lastIndexOf('}') + 1);
    const read = parseMcpJson(json);
    return read.error
      ? other(read.error)
      : {
          is: 'tools',
          from: 'settings',
          tools: read.servers.map((s) => ({ ...s, name: s.name || nameFor([parts[3] ?? '']) })),
        };
  }
  // A sentence, not a command: most programs are one word, and then options, a package or a file.
  const oneWord = parts.length === 1 && !/[\\/.]/.test(parts[0]!) && !/mcp/i.test(parts[0]!);
  const sentence =
    parts.length > 1 &&
    // Two or three words can start a program of one's own: then one of them says so.
    (parts.length > 3 || !parts.some((p) => /^(mcp|stdio|serve|start|run|sse|http)$/i.test(p))) &&
    !/^(npx|bunx?|pnpm|yarn|node|deno|uvx?|pipx|python[\d.]*|py|docker|podman|dotnet|java|go|cargo|ruby|php)$/i.test(
      parts[0]!,
    ) &&
    parts.every((p) => /^[\p{L}\p{M}'\u2019]+[,.:;!?]?$/u.test(p));
  if (oneWord || sentence)
    return other("This does not look like an address, a command or settings. Copy it from the tool's own page.");
  const env: [string, string][] = [];
  while (parts.length > 1 && /^[A-Za-z_]\w*=/.test(parts[0]!)) {
    const [pair] = parts.splice(0, 1);
    const at = pair!.indexOf('=');
    env.push([pair!.slice(0, at), pair!.slice(at + 1)]);
  }
  return command(parts, undefined, env);
}
