// The MCP servers from Settings, for Codex and Gemini chats. Nightport connects to them itself, in
// the main process, and hands their tools on through its pipe (electron/chat/crew-bridge.ts) to the
// chat's own tool server: their keys never leave Nightport, never sit on a command line and never
// reach Codex or agy. A tool its server doesn't mark read-only waits for my OK on a card first
// (electron/chat/seat.ts). Claude chats get the servers directly (setMcpServers). No Electron imports.
import { createHash } from 'node:crypto';
import type { McpLive, McpToolInfo } from './connect';
import { getMcpOAuthEpoch } from './oauth';
import type { ResolvedMcpServer } from './servers';

/** One tool as a Codex or Gemini chat sees it: `<server>__<tool>` on Nightport's own server. */
export interface HubTool {
  name: string;
  server: string;
  tool: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnly: boolean;
}

interface Conn {
  sig: string;
  live: Promise<McpLive>;
}

/** How long a chat's tool list waits for the servers to connect; slower ones are left out. */
const LIST_WAIT_MS = 20_000;
const CALL_TIMEOUT_MS = 5 * 60_000;
const MAX_TEXT = 200_000;

/** A name Codex and agy both take: letters, digits, _ and -, 64 at most. */
export const hubToolName = (server: string, tool: string) =>
  `${server}__${tool}`.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 64);

/** The server is gone or forgot this session (a restart, a crash), as the MCP client reports it. */
export function connectionLost(e: unknown): boolean {
  const code = (e as { code?: unknown } | null)?.code;
  const text = e instanceof Error ? e.message : String(e);
  return (
    code === -32000 ||
    code === 404 ||
    /not connected|connection closed|fetch failed|ECONNRE(SET|FUSED)|session not found/i.test(text)
  );
}

export class McpHub {
  private readonly conns = new Map<string, Conn>();
  private known = new Map<string, HubTool>();

  constructor(
    /** With a project: the servers its chats get. With none: every server that is on. */
    private readonly servers: (projectId?: number) => ResolvedMcpServer[],
    private readonly connect: (s: ResolvedMcpServer) => Promise<McpLive>,
    /** Optional per-project / per-chat profile context for role-aware Catalog Mode. */
    private readonly resolveProfileContext?: (projectId?: number, chatId?: number) => CatalogProfileContext | undefined,
  ) {}

  profileContext(projectId?: number, chatId?: number): CatalogProfileContext | undefined {
    return this.resolveProfileContext?.(projectId, chatId);
  }

  /** The connection to one server, made again when its settings (or keys) changed. */
  private conn(s: ResolvedMcpServer): Promise<McpLive> {
    // A renewed token is not a changed server: the connection reads the token as it is at each request
    // (mcp/oauth.ts), and closing it would end another chat's running call. Signing in or out is.
    const { oauthAccessToken, ...settings } = s;
    const signIn = [oauthAccessToken !== undefined, getMcpOAuthEpoch(s.name)];
    const sig = createHash('sha256')
      .update(JSON.stringify([settings, signIn]))
      .digest('hex');
    const had = this.conns.get(s.name);
    if (had && had.sig === sig) return had.live;
    if (had) void had.live.then((l) => l.close()).catch(() => undefined);
    const live = this.connect(s);
    const c = { sig, live };
    this.conns.set(s.name, c);
    // A failed connection is tried again next time, and one whose server went away is made again.
    const forget = () => {
      if (this.conns.get(s.name) === c) this.conns.delete(s.name);
    };
    live.then((l) => l.onClose?.(forget), forget);
    return live;
  }

  /** Lets go of a connection its server no longer answers on, so the next use makes a new one. */
  private dropIfDead(name: string, live: Promise<McpLive>, e: unknown): boolean {
    if (!connectionLost(e)) return false;
    if (this.conns.get(name)?.live === live) this.conns.delete(name);
    void live.then((l) => l.close()).catch(() => undefined);
    return true;
  }

  private async toolsOf(s: ResolvedMcpServer): Promise<McpToolInfo[]> {
    const live = this.conn(s);
    try {
      return await (await live).tools();
    } catch (e) {
      // Listing changes nothing on the server, so a lost connection is worth one more try.
      if (!this.dropIfDead(s.name, live, e)) throw e;
      return (await this.conn(s)).tools();
    }
  }

  /**
   * The tools of every server that's on for a chat in this project, as names the chat can call.
   * Servers turned off are closed.
   */
  async tools(projectId?: number, waitMs = LIST_WAIT_MS): Promise<HubTool[]> {
    const servers = this.servers(projectId);
    // Every server that's on, whichever project it's for: another project's server stays connected.
    const on = new Set(this.servers().map((s) => s.name));
    for (const [name, c] of this.conns)
      if (!on.has(name)) {
        this.conns.delete(name);
        void c.live.then((l) => l.close()).catch(() => undefined);
      }
    const lists = await Promise.all(
      servers.map(async (s) => {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          const tools = await Promise.race([
            this.toolsOf(s),
            new Promise<McpToolInfo[]>((resolve) => {
              timer = setTimeout(() => resolve([]), waitMs);
            }),
          ]);
          return tools.map((t) => ({
            name: hubToolName(s.name, t.name),
            server: s.name,
            tool: t.name,
            description: t.description,
            inputSchema: t.inputSchema,
            // The server's own label counts only when I trust that server (Settings, Tools and MCP).
            readOnly: s.trustReadOnly && t.readOnly,
          }));
        } catch {
          return [];
        } finally {
          clearTimeout(timer);
        }
      }),
    );
    const all = lists.flat();
    // Kept across projects: find() checks the asking chat's project each time.
    for (const [name, t] of this.known)
      if (!on.has(t.server) || servers.some((s) => s.name === t.server)) this.known.delete(name);
    for (const t of all) this.known.set(t.name, t);
    return all;
  }

  /** A tool from the last list, or after listing again. */
  async find(name: string, projectId?: number): Promise<HubTool | null> {
    if (!this.known.has(name)) await this.tools(projectId);
    const t = this.known.get(name);
    if (!t) return null;
    // A server turned off, or not for this chat's project, has no tools here. And trust taken back
    // in Settings counts at once, not only after the next list.
    const s = this.servers(projectId).find((x) => x.name === t.server);
    if (!s) return null;
    return { ...t, readOnly: t.readOnly && s.trustReadOnly === true };
  }

  /** Runs one tool on its server. */
  async call(t: HubTool, args: Record<string, unknown>, projectId?: number): Promise<{ ok: boolean; text: string }> {
    const s = this.servers(projectId).find((x) => x.name === t.server);
    if (!s) throw new Error(`The ${t.server} server is turned off in Settings, or isn't for this project's chats.`);
    const live = this.conn(s);
    const r = await (await live).call(t.tool, args, CALL_TIMEOUT_MS).catch((e: unknown) => {
      // Never called twice: it may have done its work before the connection went.
      if (this.dropIfDead(s.name, live, e))
        throw new Error(
          `The connection to ${t.server} dropped during this call. Nightport connects again on the next one.`,
        );
      throw e;
    });
    return {
      ok: r.ok,
      text: r.text.length > MAX_TEXT ? `${r.text.slice(0, MAX_TEXT)}\n[cut off at ${MAX_TEXT} characters]` : r.text,
    };
  }

  /** Disconnects from every server (stopping the ones Nightport started). */
  close(): void {
    for (const c of this.conns.values()) void c.live.then((l) => l.close()).catch(() => undefined);
    this.conns.clear();
    this.known.clear();
  }
}

// Catalog mode. With many servers on, a chat's tool list would carry a hundred full schemas into
// every turn, which costs tokens and makes a model pick worse. Past CATALOG_OVER tools the chat is
// given two tools instead: one that finds tools (and returns their full schemas), one that runs a
// tool by name. Every use still goes through the same approval as a tool listed directly.

/** Up to this many tools, the chat gets each one with its schema, as before. */
export const CATALOG_OVER = 40;
export const CATALOG_FIND = 'nightport_find_tools';
export const CATALOG_USE = 'nightport_use_tool';
/** How many tools one search returns with their full schemas. */
const FIND_FULL = 8;
/** How many more it names without a schema. */
const FIND_NAMED = 30;
/** Tool names shown per server in the summary. */
const SUMMARY_NAMES = 12;
const SUMMARY_MAX = 6000;

export interface CatalogProfileContext {
  /** Human-readable profile or role label shown in catalog descriptions. */
  profileLabel?: string | null;
  /** Server names prioritized for the active workspace profile or chat role. */
  preferredServers?: readonly string[];
}

export const catalogOn = (tools: readonly HubTool[]) => tools.length > CATALOG_OVER;

const preferredSetOf = (preferredServers?: readonly string[]) =>
  new Set((preferredServers ?? []).map((s) => s.toLowerCase()));

/** One line per server: its name, how many tools, and the first few by name. Preferred servers come first. */
export function catalogSummary(tools: readonly HubTool[], preferredServers?: readonly string[]): string {
  const by = new Map<string, HubTool[]>();
  for (const t of tools) by.set(t.server, [...(by.get(t.server) ?? []), t]);
  const pref = preferredSetOf(preferredServers);
  const lines = [...by.entries()]
    .sort((a, b) => {
      const pa = pref.has(a[0].toLowerCase()) ? 0 : 1;
      const pb = pref.has(b[0].toLowerCase()) ? 0 : 1;
      return pa - pb || a[0].localeCompare(b[0]);
    })
    .map(([server, list]) => {
      const names = list.slice(0, SUMMARY_NAMES).map((t) => t.tool);
      const more = list.length - names.length;
      return `${server} (${list.length} tool${list.length === 1 ? '' : 's'}): ${names.join(', ')}${more > 0 ? `, and ${more} more` : ''}`;
    });
  const text = lines.join('\n');
  return text.length > SUMMARY_MAX ? `${text.slice(0, SUMMARY_MAX)}\n[more servers not shown]` : text;
}

const words = (s: string) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1);

/** The tools that fit a search, best first. With a server and no words: all of that server's. */
export function findTools(
  tools: readonly HubTool[],
  query: string,
  server?: string,
  preferredServers?: readonly string[],
): HubTool[] {
  const from = server ? tools.filter((t) => t.server.toLowerCase() === server.toLowerCase()) : [...tools];
  const q = words(query);
  if (!q.length) return server ? from : [];
  const exact = query.trim().toLowerCase();
  const pref = preferredSetOf(preferredServers);
  const scored = from
    .map((t, order) => {
      const name = words(`${t.tool} ${t.name}`);
      const desc = words(t.description);
      let score = t.name.toLowerCase() === exact || t.tool.toLowerCase() === exact ? 100 : 0;
      for (const w of q) {
        if (name.includes(w)) score += 5;
        else if (name.some((n) => n.startsWith(w) || w.startsWith(n))) score += 3;
        if (t.server.toLowerCase() === w) score += 2;
        if (desc.includes(w)) score += 1;
      }
      if (score > 0 && pref.has(t.server.toLowerCase())) score += 1;
      return { t, score, order };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.order - b.order);
  return scored.map((x) => x.t);
}

/** What a search answers: the best few with their schemas, then more by name only. */
export function foundText(found: readonly HubTool[]): string {
  if (!found.length)
    return `No tool fits that. Search with other words, or give a server name to list all of its tools.`;
  const full = found.slice(0, FIND_FULL).map((t) => ({
    name: t.name,
    server: t.server,
    description: t.description.slice(0, 1000),
    asksFirst: !t.readOnly,
    inputSchema: t.inputSchema,
  }));
  const named = found.slice(FIND_FULL, FIND_FULL + FIND_NAMED).map((t) => t.name);
  const left = found.length - full.length - named.length;
  return JSON.stringify({
    tools: full,
    ...(named.length ? { moreByName: named } : {}),
    ...(left > 0 ? { notShown: left } : {}),
    use: `Run one with ${CATALOG_USE}: {"name": "<name>", "arguments": {...}}.`,
  });
}

/** The two tools a chat is given in catalog mode. The first one's description is the catalog. */
export function catalogDefs(
  tools: readonly HubTool[],
  ctx?: CatalogProfileContext,
): { name: string; description: string; inputSchema: Record<string, unknown> }[] {
  const profileNote = ctx?.profileLabel ? ` Active profile: ${ctx.profileLabel}.` : '';
  return [
    {
      name: CATALOG_FIND,
      description:
        `Finds tools on the connected tool servers and returns their full input schemas. There are ${tools.length} tools available on demand, so search first, then run one with ${CATALOG_USE}.${profileNote} ` +
        `Give words for what you want to do, or a server name alone to list that server's tools. The servers:\n${catalogSummary(tools, ctx?.preferredServers)}`,
      inputSchema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Words for what you want to do, or an exact tool name.' },
          server: { type: 'string', description: 'Only this server.' },
        },
      },
    },
    {
      name: CATALOG_USE,
      description: `Runs one tool found with ${CATALOG_FIND}, by its exact name, with arguments that fit its schema. A tool that changes something waits for the person's OK on a card in the chat first.`,
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          arguments: { type: 'object' },
        },
        required: ['name'],
      },
    },
  ];
}

/**
 * Which tool definitions a chat is given. The budget is CATALOG_OVER definitions in all, the two
 * catalog tools counted.
 * - No profile: every tool with its schema up to the budget, else the catalog alone.
 * - A profile (or role) with servers of its own: those servers' tools with their schemas, and
 *   every other server behind the catalog search, so the role's list stays lean without losing
 *   reach. If the profile's own tools don't fit the budget beside the two catalog tools, or none of
 *   its servers is connected, everything is behind the catalog: an active profile never puts an
 *   unrelated server's schemas in front of the model.
 */
export function catalogToolDefs(
  tools: readonly HubTool[],
  formatDirect: (t: HubTool) => { name: string; description: string; inputSchema: Record<string, unknown> },
  ctx?: CatalogProfileContext,
): { name: string; description: string; inputSchema: Record<string, unknown> }[] {
  if (!tools.length) return [];
  const pref = preferredSetOf(ctx?.preferredServers);
  if (!pref.size) return catalogOn(tools) ? catalogDefs(tools, ctx) : tools.map(formatDirect);
  const direct = tools.filter((t) => pref.has(t.server.toLowerCase()));
  const deferred = tools.filter((t) => !pref.has(t.server.toLowerCase()));
  // Only the profile's own servers are on: all of them, if they fit.
  if (!deferred.length) return direct.length <= CATALOG_OVER ? direct.map(formatDirect) : catalogDefs(tools, ctx);
  const helpers = catalogDefs(deferred, ctx);
  if (direct.length > 0 && direct.length + helpers.length <= CATALOG_OVER)
    return [...direct.map(formatDirect), ...helpers];
  return catalogDefs(tools, ctx);
}
