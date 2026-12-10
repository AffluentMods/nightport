// The MCP servers from Settings, for Codex and Gemini chats. Nightport connects to them itself, in
// the main process, and hands their tools on through its pipe (electron/chat/crew-bridge.ts) to the
// chat's own tool server: their keys never leave Nightport, never sit on a command line and never
// reach Codex or agy. A tool its server doesn't mark read-only waits for my OK on a card first
// (electron/chat/seat.ts). Claude chats get the servers directly (setMcpServers). No Electron imports.
import { createHash } from 'node:crypto';
import type { McpLive, McpToolInfo } from './connect';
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

export class McpHub {
  private readonly conns = new Map<string, Conn>();
  private known = new Map<string, HubTool>();

  constructor(
    /** With a project: the servers its chats get. With none: every server that is on. */
    private readonly servers: (projectId?: number) => ResolvedMcpServer[],
    private readonly connect: (s: ResolvedMcpServer) => Promise<McpLive>,
  ) {}

  /** The connection to one server, made again when its settings (or keys) changed. */
  private conn(s: ResolvedMcpServer): Promise<McpLive> {
    const sig = createHash('sha256').update(JSON.stringify(s)).digest('hex');
    const had = this.conns.get(s.name);
    if (had && had.sig === sig) return had.live;
    if (had) void had.live.then((l) => l.close()).catch(() => undefined);
    const live = this.connect(s);
    const c = { sig, live };
    this.conns.set(s.name, c);
    // A failed connection is tried again next time.
    live.catch(() => {
      if (this.conns.get(s.name) === c) this.conns.delete(s.name);
    });
    return live;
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
            this.conn(s).then((l) => l.tools()),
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
            // The server's own label counts only when I trust that server (Settings, MCP servers).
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
    const r = await (await this.conn(s)).call(t.tool, args, CALL_TIMEOUT_MS);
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
