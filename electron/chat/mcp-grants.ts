// Tool servers on Auto: a server I added (art, sound, anything not trusted) asks once per chat, on a
// card with Allow once and Always allow. Allow once lets that server's tools run without asking in
// the chat until the job is done (the chat has sat idle for MCP_ONCE_IDLE_MS); Always allow keeps it
// for the chat. Taking the chat off Auto takes both back. A yes is for the server as it was: one that
// gets another address or command in Settings asks again. Outside Auto every call still asks as
// before. No Electron imports.
import { createHash } from 'node:crypto';

/** How long a chat sits idle after its turn before an Allow once runs out: a render or a reminder fits in it. */
export const MCP_ONCE_IDLE_MS = 30 * 60_000;

const KEY = 'mcp.chatAllowedServers';

interface SettingStore {
  getSetting<T>(key: string, fallback: T): T;
  setSetting(key: string, value: unknown): void;
}

/** The server an MCP tool belongs to (mcp__<server>__<tool>), or null for any other tool. */
export function mcpServerOf(tool: string): string | null {
  return /^mcp__(.+?)__/.exec(tool)?.[1] ?? null;
}

/** An MCP tool (mcp__<server>__<tool>) of a server not in `trusted`. */
export function isUntrustedMcp(tool: string, trusted: readonly string[]): boolean {
  const server = mcpServerOf(tool);
  return server !== null && !trusted.includes(server);
}

/** What a yes is kept under: the server's name with where it goes or what it runs ('' when that isn't in Settings). */
export function serverKey(
  name: string,
  s?: { transport: string; url: string | null; command: string | null; args: readonly string[] } | null,
): string {
  if (!s) return name;
  const where = JSON.stringify([s.transport, s.url, s.command, s.args]);
  return `${name}#${createHash('sha256').update(where).digest('hex').slice(0, 16)}`;
}

const read = (store: SettingStore): Record<string, string[]> => {
  const raw = store.getSetting<unknown>(KEY, {});
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>))
    if (Array.isArray(v)) out[k] = v.filter((s): s is string => typeof s === 'string');
  return out;
};

/** Whether I said Always allow for this server (serverKey) in this chat. */
export function isServerAlwaysAllowed(store: SettingStore, chatId: number, key: string): boolean {
  return (read(store)[String(chatId)] ?? []).includes(key);
}

export function addAlwaysAllowedServer(store: SettingStore, chatId: number, key: string): void {
  const all = read(store);
  const list = all[String(chatId)] ?? [];
  if (list.includes(key)) return;
  // The same server from before it changed goes.
  const name = key.split('#')[0]!;
  all[String(chatId)] = [...list.filter((k) => k.split('#')[0] !== name), key];
  store.setSetting(KEY, all);
}

/** A chat taken off Auto, or deleted: what I always allowed in it is taken back. */
export function forgetChatServers(store: SettingStore, chatId: number): void {
  const all = read(store);
  if (!(String(chatId) in all)) return;
  const { [String(chatId)]: _gone, ...rest } = all;
  store.setSetting(KEY, rest);
}

/** What the card says when an Auto chat first uses a server's tool. */
export function mcpAskText(server: string): string {
  return (
    `This chat is on Auto and wants to use the ${server} tool server. Allow once: its tools run without asking in ` +
    'this chat until this job is done. Always allow: they run without asking in this chat from now on, until you ' +
    'take it off Auto. Calls to it may spend credits on that service.'
  );
}
