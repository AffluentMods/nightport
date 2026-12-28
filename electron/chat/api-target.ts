// What an API chat runs on: its model profile, that profile's connection, and the connection's key.
// The key is read from the OS's encrypted storage at the start of a session and goes no further
// than the session's own requests.
import type { ApiTarget } from '../providers/api-chat';
import type { Chat } from '../shared/types';
import type { Profiles } from '../store/profiles';
import { UserError } from '../store/repo';

export function apiTargetFor(
  profiles: Pick<Profiles, 'getProfile' | 'bareConnection'>,
  keys: { getConnection(id: string): string | null },
  profileId: string | null,
): ApiTarget {
  if (!profileId) throw new UserError('This chat has no model profile. Pick one for it first.');
  let profile;
  try {
    profile = profiles.getProfile(profileId);
  } catch {
    throw new UserError("This chat's model profile was removed. Pick another one for it.");
  }
  const conn = profiles.bareConnection(profile.connectionId);
  const key = keys.getConnection(conn.id);
  if (!key && conn.kind !== 'ollama' && conn.kind !== 'openai-compatible')
    throw new UserError(`The connection "${conn.label}" has no API key. Add one in Settings, AIs and accounts.`);
  return {
    kind: conn.kind,
    baseUrl: conn.baseUrl,
    key,
    model: profile.model,
    effort: profile.effort,
    label: profile.name,
  };
}

/** Whether a chat answers through this connection. */
export function answersThrough(profiles: Profiles, connectionId: string): (chat: Chat) => boolean {
  const on = new Set(
    profiles
      .listProfiles()
      .filter((p) => p.connectionId === connectionId)
      .map((p) => p.id),
  );
  return (chat) => chat.profileId !== null && on.has(chat.profileId);
}
