// Project access for API chats: their read-only workspace tools work only after I turn it on for
// that chat. The grant is tied to the chat, its folder, and the connection it was given for (its
// id, kind and address), so a new folder, profile, connection or address turns it off again. It
// is checked when a reply starts and again before every tool call (electron/providers/api-chat.ts).
// No Electron imports.
import type { Chat } from '../shared/types';
import type { Profiles } from '../store/profiles';

export const WORKSPACE_GRANTS_KEY = 'workspaceGrants';

export interface WorkspaceGrant {
  root: string;
  connectionId: string;
  kind: string;
  baseUrl: string | null;
}

interface Settings {
  getSetting<T>(key: string, fallback: T): T;
  setSetting(key: string, value: unknown): void;
}

type Lookup = Pick<Profiles, 'getProfile' | 'bareConnection'>;

/** The connection an API chat's profile uses now, or null. */
function connectionOf(profiles: Lookup, chat: Chat) {
  if (chat.provider !== 'api' || !chat.profileId) return null;
  try {
    return profiles.bareConnection(profiles.getProfile(chat.profileId).connectionId);
  } catch {
    return null;
  }
}

/** The folder this chat may read now, or null. */
export function grantedWorkspace(settings: Settings, profiles: Lookup, chat: Chat, root: string): string | null {
  const g = settings.getSetting<Record<string, WorkspaceGrant>>(WORKSPACE_GRANTS_KEY, {})[String(chat.id)];
  const conn = connectionOf(profiles, chat);
  if (!g || !conn || !root) return null;
  return g.root === root && g.connectionId === conn.id && g.kind === conn.kind && g.baseUrl === conn.baseUrl
    ? root
    : null;
}

/** A deleted chat's access goes with it, so nothing that comes after can pick it up. */
export function forgetWorkspaceGrant(settings: Settings, chatId: number): void {
  const all = settings.getSetting<Record<string, WorkspaceGrant>>(WORKSPACE_GRANTS_KEY, {});
  if (!(String(chatId) in all)) return;
  const { [String(chatId)]: _gone, ...rest } = all;
  settings.setSetting(WORKSPACE_GRANTS_KEY, rest);
}

/** Turns project access on (for the chat's folder and connection as they are now) or off. */
export function setWorkspaceGrant(settings: Settings, profiles: Lookup, chat: Chat, root: string, on: boolean): void {
  const all = { ...settings.getSetting<Record<string, WorkspaceGrant>>(WORKSPACE_GRANTS_KEY, {}) };
  delete all[String(chat.id)];
  if (on) {
    const conn = connectionOf(profiles, chat);
    if (!conn) throw new Error('Only a chat on a model profile has project access.');
    all[String(chat.id)] = { root, connectionId: conn.id, kind: conn.kind, baseUrl: conn.baseUrl };
  }
  settings.setSetting(WORKSPACE_GRANTS_KEY, all);
}
