// The MCP servers I add in Settings. What each one is (its command or address) lives in the
// settings table; its environment variables or headers, which often hold a key, are kept with
// safeStorage (secrets.ts) and are never sent to the page, the log or a model. No Electron imports.
import { bumpMcpOAuthEpoch, isOAuthTokenExpired, readStoredOAuth, storedOAuthAccessToken } from './oauth';
import type { Secrets } from '../secrets';
import {
  MAX_MCP_PROJECTS,
  MAX_MCP_SERVERS,
  MCP_NAME,
  MCP_SECRET_NAME,
  MCP_TRANSPORTS,
  type McpServerInput,
  type McpServerView,
  type McpTransport,
  RESERVED_MCP_NAMES,
  mcpServesProject,
} from '../shared/mcp';
import { type Store, UserError } from '../store/repo';

export const MCP_SERVERS_KEY = 'mcpServers';
/** Whether Claude chats may use the lab's tools (off unless I turn it on). */
export const LAB_FOR_CLAUDE_KEY = 'labForClaude';

/** A server with its values, for connecting to it. Stays in the main process. */
export interface ResolvedMcpServer {
  name: string;
  transport: McpTransport;
  command: string | null;
  args: string[];
  url: string | null;
  /** stdio: environment variables. */
  env: Record<string, string>;
  /** http and sse: headers. */
  headers: Record<string, string>;
  /** Its own read-only labels may skip the card (McpServerView.trustReadOnly). */
  trustReadOnly: boolean;
  /** The projects whose chats get it, or null for every chat. */
  projectIds: number[] | null;
  /** Saved OAuth access token for remote servers, when signed in. Never logged or sent to the page. */
  oauthAccessToken?: string | null;
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/** No line breaks or other control characters: these go into a command line or a header. */
// eslint-disable-next-line no-control-regex -- matching them is the point
const plain = (s: string) => !/[\u0000-\u001f\u007f]/.test(s);

function cleanView(raw: unknown): McpServerView | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.name !== 'string' || !MCP_NAME.test(r.name)) return null;
  if (!MCP_TRANSPORTS.includes(r.transport as McpTransport)) return null;
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  return {
    name: r.name,
    enabled: r.enabled !== false,
    transport: r.transport as McpTransport,
    command: typeof r.command === 'string' ? r.command : null,
    args: strings(r.args),
    url: typeof r.url === 'string' ? r.url : null,
    secretNames: strings(r.secretNames),
    trustReadOnly: r.trustReadOnly === true,
    projectIds: Array.isArray(r.projectIds)
      ? r.projectIds.filter((x): x is number => Number.isInteger(x) && (x as number) > 0)
      : null,
  };
}

export class McpServers {
  constructor(
    private readonly store: Pick<Store, 'getSetting' | 'setSetting'>,
    private readonly secrets: Pick<Secrets, 'setMcp' | 'getMcp'> &
      Partial<Pick<Secrets, 'getMcpOAuth' | 'setMcpOAuth' | 'hasMcpOAuth'>>,
  ) {}

  /**
   * The servers as the settings have them, without a look at a key file: for names and trust, which
   * are asked at every tool step.
   */
  views(): McpServerView[] {
    const raw = this.store.getSetting<unknown>(MCP_SERVERS_KEY, []);
    return (Array.isArray(raw) ? raw : []).map(cleanView).filter((s): s is McpServerView => s !== null);
  }

  private withOAuthFlags(s: McpServerView): McpServerView {
    if (s.transport === 'stdio' || !s.url || !this.secrets.getMcpOAuth) return s;
    const sec = this.secrets as Pick<Secrets, 'getMcpOAuth'>;
    const stored = readStoredOAuth(sec, s.name, s.url);
    const signedIn = storedOAuthAccessToken(sec, s.name, s.url) !== null;
    if (!signedIn) return s;
    const expired = isOAuthTokenExpired(stored);
    return expired ? { ...s, oauthSignedIn: true, oauthExpired: true } : { ...s, oauthSignedIn: true };
  }

  list(): McpServerView[] {
    return this.views().map((s) => this.withOAuthFlags(s));
  }

  private write(list: McpServerView[]): void {
    // Strip derived OAuth flags before persisting settings JSON.
    this.store.setSetting(
      MCP_SERVERS_KEY,
      list.map(({ oauthSignedIn: _drop, oauthExpired: _dropExp, ...rest }) => rest),
    );
  }

  /** Adds a server, or changes the one named `replacing` (which may be renamed). */
  save(input: McpServerInput, replacing: string | null): McpServerView {
    const { view, values, before, list } = this.check(input, replacing);
    // The values first: a server never shows as saved without the keys it needs.
    this.secrets.setMcp(view.name, values);
    if (before && before.name !== view.name) this.secrets.setMcp(before.name, null);
    if (this.secrets.getMcpOAuth && this.secrets.setMcpOAuth) {
      if (before && (before.url !== view.url || view.transport === 'stdio')) {
        bumpMcpOAuthEpoch(before.name);
        this.secrets.setMcpOAuth(before.name, null);
        if (before.name !== view.name) {
          bumpMcpOAuthEpoch(view.name);
          this.secrets.setMcpOAuth(view.name, null);
        }
      } else if (before && before.name !== view.name) {
        bumpMcpOAuthEpoch(before.name);
        bumpMcpOAuthEpoch(view.name);
        const prev = this.secrets.getMcpOAuth(before.name);
        if (prev) this.secrets.setMcpOAuth(view.name, prev);
        this.secrets.setMcpOAuth(before.name, null);
      }
    }
    this.write(before ? list.map((s) => (s.name === before.name ? view : s)) : [...list, view]);
    return this.withOAuthFlags(view);
  }

  /** Removes saved OAuth tokens for a server without removing the server itself. */
  signOutOAuth(name: string): void {
    const list = this.views();
    if (!list.some((s) => s.name === name)) throw new UserError(`There's no server named ${name}.`);
    bumpMcpOAuthEpoch(name);
    this.secrets.setMcpOAuth?.(name, null);
  }

  /**
   * A server as the form has it now, with its values, for a test before anything is saved. The
   * same checks as saving; nothing is written.
   */
  draft(input: McpServerInput, replacing: string | null): ResolvedMcpServer {
    const { view, values } = this.check(input, replacing);
    return this.withValues(view, values);
  }

  /** Checks a server as the page sent it. Throws in words for the form; writes nothing. */
  private check(
    input: McpServerInput,
    replacing: string | null,
  ): { view: McpServerView; values: Record<string, string>; before: McpServerView | null; list: McpServerView[] } {
    const list = this.list();
    const before = replacing === null ? null : (list.find((s) => s.name === replacing) ?? null);
    if (replacing !== null && !before) throw new UserError(`There's no server named ${replacing} any more.`);
    const name = input.name.trim();
    if (!MCP_NAME.test(name))
      throw new UserError(
        'A server name starts with a letter and has only lowercase letters, digits and _ (40 at most), like github or brave_search.',
      );
    if (RESERVED_MCP_NAMES.includes(name)) throw new UserError(`${name} is a name Nightport uses for its own tools.`);
    if (name !== replacing && list.some((s) => s.name === name))
      throw new UserError(`There's already a server named ${name}.`);
    if (!before && list.length >= MAX_MCP_SERVERS)
      throw new UserError(`Nightport keeps ${MAX_MCP_SERVERS} servers at most.`);

    const transport = input.transport;
    let command: string | null = null;
    let args: string[] = [];
    let url: string | null = null;
    if (transport === 'stdio') {
      command = (input.command ?? '').trim();
      args = (input.args ?? []).map((a) => a);
      if (!command) throw new UserError('Enter the command that starts the server, like npx -y @scope/server.');
      if (command.length > 500 || !plain(command)) throw new UserError("That command can't be used.");
      if (args.length > 100 || args.some((a) => a.length > 2000 || !plain(a)))
        throw new UserError("Those arguments can't be used: 100 at most, each on one line.");
    } else {
      url = (input.url ?? '').trim();
      let parsed: URL;
      try {
        parsed = new URL(url);
      } catch {
        throw new UserError("Enter the server's full address, starting with https://.");
      }
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
        throw new UserError("A server's address starts with https://.");
      if (parsed.username || parsed.password)
        throw new UserError("Put the sign-in in a header instead of the address, so it's kept encrypted.");
      if (parsed.protocol === 'http:' && !LOOPBACK.has(parsed.hostname) && input.secrets.length > 0)
        throw new UserError(
          "Use https:// for a server on another machine when it has headers, so its key isn't sent unencrypted.",
        );
      url = parsed.href;
    }

    const destinationChanged =
      before !== null &&
      (before.transport !== transport ||
        before.url !== url ||
        before.command !== command ||
        before.args.length !== args.length ||
        before.args.some((a, i) => a !== args[i]));

    const saved = before && !destinationChanged ? this.secrets.getMcp(before.name) : {};
    const values: Record<string, string> = {};
    for (const s of input.secrets) {
      const key = s.name.trim();
      if (!MCP_SECRET_NAME.test(key))
        throw new UserError(
          `${key || 'A blank name'} can't be a ${transport === 'stdio' ? 'variable' : 'header'} name: letters, digits, _, - and . only.`,
        );
      if (key in values) throw new UserError(`${key} is listed twice.`);
      if (s.value === null && destinationChanged) {
        throw new UserError(`Enter a fresh value for ${key}: the server address or command changed.`);
      }
      const value = s.value === null ? saved[key] : s.value.trim();
      if (value === undefined || value === '') throw new UserError(`Fill in a value for ${key}.`);
      if (value.length > 10_000 || !plain(value)) throw new UserError(`The value for ${key} can't be used.`);
      values[key] = value;
    }

    let projectIds = input.projectIds === undefined ? (before?.projectIds ?? null) : input.projectIds;
    if (projectIds !== null) {
      projectIds = [...new Set(projectIds)];
      if (projectIds.some((id) => !Number.isInteger(id) || id <= 0) || projectIds.length > MAX_MCP_PROJECTS)
        throw new UserError("Those projects can't be used.");
      if (projectIds.length === 0) throw new UserError('Tick at least one project, or choose All chats.');
    }

    const view: McpServerView = {
      name,
      enabled: input.enabled ?? before?.enabled ?? true,
      transport,
      command,
      args,
      url,
      secretNames: Object.keys(values),
      // Never inherit read-only trust across a destination change.
      trustReadOnly: destinationChanged
        ? input.trustReadOnly === true
        : (input.trustReadOnly ?? before?.trustReadOnly ?? false),
      projectIds,
    };
    return { view, values, before, list };
  }

  remove(name: string): void {
    const list = this.views();
    if (!list.some((s) => s.name === name)) throw new UserError(`There's no server named ${name}.`);
    bumpMcpOAuthEpoch(name);
    this.write(list.filter((s) => s.name !== name));
    this.secrets.setMcp(name, null);
    this.secrets.setMcpOAuth?.(name, null);
  }

  setEnabled(name: string, enabled: boolean): McpServerView {
    const list = this.list();
    const s = list.find((x) => x.name === name);
    if (!s) throw new UserError(`There's no server named ${name}.`);
    const next = { ...s, enabled };
    this.write(list.map((x) => (x.name === name ? next : x)));
    return next;
  }

  /** One server with its values, for a test connection. */
  resolved(name: string): ResolvedMcpServer | null {
    const s = this.views().find((x) => x.name === name);
    return s ? this.resolve(s) : null;
  }

  /** The same, only when it is on. */
  on(name: string): ResolvedMcpServer | null {
    const s = this.views().find((x) => x.name === name);
    return s?.enabled ? this.resolve(s) : null;
  }

  /**
   * The servers that are on, with their values. With a project: the ones its chats get. With none:
   * every one that is on (for closing connections and for Settings).
   */
  enabled(projectId?: number | null): ResolvedMcpServer[] {
    return this.views()
      .filter((s) => s.enabled && (projectId === undefined || mcpServesProject(s, projectId)))
      .map((s) => this.resolve(s));
  }

  private resolve(s: McpServerView): ResolvedMcpServer {
    return this.withValues(s, this.secrets.getMcp(s.name));
  }

  private withValues(s: McpServerView, values: Record<string, string>): ResolvedMcpServer {
    const own = Object.fromEntries(s.secretNames.filter((n) => n in values).map((n) => [n, values[n]!]));
    const oauthAccessToken =
      s.transport !== 'stdio' && s.url && this.secrets.getMcpOAuth
        ? storedOAuthAccessToken(this.secrets as Pick<Secrets, 'getMcpOAuth'>, s.name, s.url)
        : null;
    return {
      name: s.name,
      transport: s.transport,
      command: s.command,
      args: s.args,
      url: s.url,
      env: s.transport === 'stdio' ? own : {},
      headers: s.transport === 'stdio' ? {} : own,
      trustReadOnly: s.trustReadOnly,
      projectIds: s.projectIds,
      ...(oauthAccessToken ? { oauthAccessToken } : {}),
    };
  }
}
