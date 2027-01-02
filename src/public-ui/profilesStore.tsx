// Live client store for Connections, Model Profiles, Crews, and Edition (docs/contracts.md v1).
// Every connection, profile, and crew mutation goes directly through window.switchboard.* IPC.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  CREW_ROLE_INSTRUCTION_MAX,
  CREW_ROLE_NAME_MAX,
  DEFAULT_ICON,
  isProfileColor,
  type Connection,
  type ConnectionInput,
  type ConnectionKind,
  type Crew,
  type CrewMemberRole,
  type CrewSaveInput,
  type Edition,
  type ModelProfile,
  type ModelProfileInput,
  type AiVersion,
  type AiVersionInput,
  type VersionBase,
} from '../../electron/shared/profiles';
import type { NewChatAi } from '../../electron/shared/new-chat-ai';
import type { CatalogModel } from '../../electron/shared/types';
import { api, unwrap } from '../api';
import { isPublicConnectionKind, PROVIDER_UI_BY_KIND } from './catalog';

// ---------- Pure validation & ordering helpers (matching electron/store/profiles.ts) ----------

export interface ConnectionDraft {
  label: string;
  kind: ConnectionKind;
  key: string;
  baseUrl: string;
  hasExistingKey?: boolean;
  clearKey?: boolean;
}

export function validateConnectionDraft(draft: ConnectionDraft): string | null {
  const label = draft.label.trim();
  if (!label) return 'Enter a name for this connection.';
  if (label.length > 60) return 'Connection name is too long (at most 60 characters).';
  if (!isPublicConnectionKind(draft.kind)) return null;
  const meta = PROVIDER_UI_BY_KIND[draft.kind];
  if (meta.requiresKey && !draft.hasExistingKey && !draft.key.trim()) {
    if (draft.kind !== 'openai-compatible') {
      return `Paste a ${meta.shortName} API key.`;
    }
  }
  const rawUrl = draft.baseUrl.trim();
  if (meta.baseUrlMode === 'required' && !rawUrl && draft.kind === 'openai-compatible') {
    return 'Enter the server address (for example https://openrouter.ai/api/v1).';
  }
  if (meta.baseUrlMode !== 'none' && rawUrl) {
    try {
      const u = new URL(rawUrl);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') {
        return 'The address must start with https:// or http://.';
      }
      if (u.username || u.password) return 'The address cannot include a username or password.';
      if (u.search || u.hash) return 'Enter just the base address without ? or #.';
    } catch {
      return 'Enter a valid server address (for example http://127.0.0.1:11434).';
    }
  }
  return null;
}

export interface ProfileDraft {
  name: string;
  /** An AI I am signed in to, or the free one; null: a connection. */
  on: VersionBase | null;
  connectionId: string;
  model: string;
  icon: ModelProfile['icon'];
  color: string;
  effort: ModelProfile['effort'];
  /** What it should always do. */
  always: string;
}

export function validateProfileDraft(draft: ProfileDraft, connections: readonly Connection[]): string | null {
  const name = draft.name.trim();
  if (!name) return 'Give it a name.';
  if (name.length > 40) return 'The name is too long (at most 40 characters).';
  if (!draft.on && !connections.some((c) => c.id === draft.connectionId)) return 'Pick what it is based on.';
  if (!draft.on && !draft.model.trim()) return 'Pick a model, under "Color, shape and exact model".';
  if (!isProfileColor(draft.color.trim())) return 'Color must be a 6-digit hex code like #4f8ff7.';
  return null;
}

export interface CrewDraft {
  name: string;
  profileIds: string[];
  roles?: Record<string, CrewMemberRole>;
  leadProfileId?: string | null;
}

export function validateCrewDraft(draft: CrewDraft, profiles: readonly ModelProfile[]): string | null {
  const name = draft.name.trim();
  if (!name) return 'Give this crew a name.';
  if (name.length > 40) return 'Crew name is too long (at most 40 characters).';
  const valid = new Set(profiles.map((p) => p.id));
  const kept = draft.profileIds.filter((id) => valid.has(id));
  if (kept.length === 0) return 'Add at least one version to this group.';
  if (kept.length > 8) return 'A crew can hold at most 8 profiles.';
  if (new Set(kept).size !== kept.length) return 'Each profile can appear once in a crew.';
  if (draft.leadProfileId && !kept.includes(draft.leadProfileId)) {
    return 'The crew lead must be one of the profiles in this crew.';
  }
  if (draft.roles) {
    for (const pid of kept) {
      const role = draft.roles[pid];
      if (!role) continue;
      if (role.name.trim().length > CREW_ROLE_NAME_MAX) {
        return `Role name is too long (at most ${CREW_ROLE_NAME_MAX} characters).`;
      }
      if (role.instruction.trim().length > CREW_ROLE_INSTRUCTION_MAX) {
        return `Role instruction is too long (at most ${CREW_ROLE_INSTRUCTION_MAX} characters).`;
      }
    }
  }
  return null;
}

export function reorderList<T>(items: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return [...items];
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved!);
  return next;
}

export function profilesUsingConnection(profiles: readonly ModelProfile[], connectionId: string): ModelProfile[] {
  return profiles.filter((p) => p.connectionId === connectionId);
}

/** Names Nightport gives by itself: to a key, and to the first AI on it. */
const GIVEN = /^(Anthropic|OpenAI|Google Gemini|OpenRouter|Groq|xAI|the service|My server|Ollama)( key)?$/;

/**
 * Whether Nightport made this one itself as the key was added (KeyDialog, and the first start's AddKeyDialog), and
 * nobody changed it since. Such a one goes with its key; one I made or shaped never does.
 */
export function madeWithKey(p: ModelProfile, key: Pick<Connection, 'id' | 'kind' | 'label'>): boolean {
  return (
    p.connectionId === key.id &&
    p.on === undefined &&
    p.icon === DEFAULT_ICON[key.kind] &&
    p.effort === null &&
    !p.always &&
    (p.name === key.label.slice(0, 40) || GIVEN.test(p.name))
  );
}

export function crewsUsingProfile(crews: readonly Crew[], profileId: string): Crew[] {
  return crews.filter((c) => c.profileIds.includes(profileId));
}

// ---------- Live IPC Store Context ----------

export interface ProfilesStoreValue {
  /** null until the initial edition() call finishes, so edition-specific UI stays hidden before load. */
  edition: Edition | null;
  loaded: boolean;
  connections: Connection[];
  /** My own versions on a key or a server: what teams, crews and groups can take. */
  profiles: ModelProfile[];
  /** My own versions of the AIs I am signed in to, and the free one. */
  versions: AiVersion[];
  crews: Crew[];
  /** The version I chose for new chats, and what a new chat starts on now (null until it is known). */
  newChats: { chosen: string | null; ai: NewChatAi } | null;
  setForNewChats(id: string | null): Promise<void>;
  /** Asks again, for the moment one is made. */
  aiForNewChat(): Promise<NewChatAi>;
  connectionById: Map<string, Connection>;
  /** Both kinds, for the name and mark of a chat that is on one. */
  profileById: Map<string, ModelProfile>;
  refresh(): Promise<void>;
  /** Pauses window-focus refreshes while an inline editor is open. Returns an undo callback. */
  pauseFocusRefresh(): () => void;
  addConnection(input: ConnectionInput): Promise<Connection>;
  updateConnection(id: string, input: Partial<ConnectionInput>): Promise<Connection>;
  /** `withProfiles`: the versions on it that go too. */
  removeConnection(id: string, withProfiles?: readonly string[]): Promise<void>;
  checkConnection(id: string): Promise<Connection>;
  fetchConnectionModels(id: string): Promise<CatalogModel[]>;
  addProfile(input: ModelProfileInput): Promise<ModelProfile>;
  updateProfile(id: string, input: ModelProfileInput): Promise<ModelProfile>;
  removeProfile(id: string): Promise<void>;
  reorderProfiles(ids: string[]): Promise<ModelProfile[]>;
  addVersion(input: AiVersionInput): Promise<AiVersion>;
  updateVersion(id: string, input: AiVersionInput): Promise<AiVersion>;
  removeVersion(id: string): Promise<void>;
  reorderVersions(ids: string[]): Promise<AiVersion[]>;
  saveCrew(input: CrewSaveInput): Promise<Crew>;
  removeCrew(id: string): Promise<void>;
}

const ProfilesContext = createContext<ProfilesStoreValue | null>(null);

export function hasDesktopBridge(): boolean {
  return typeof window !== 'undefined' && Boolean((window as unknown as { switchboard?: unknown }).switchboard);
}

async function safeCall<T>(
  fn: (() => Promise<{ ok: true; data: T } | { ok: false; error: string }>) | undefined,
): Promise<T | null> {
  if (typeof fn !== 'function') return null;
  try {
    return await unwrap(fn());
  } catch {
    return null;
  }
}

export function ProfilesProvider({ children }: { children: ReactNode }) {
  const [edition, setEdition] = useState<Edition | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [connections, setConnections] = useState<Connection[]>([]);
  const [profiles, setProfiles] = useState<ModelProfile[]>([]);
  const [versions, setVersions] = useState<AiVersion[]>([]);
  const [crews, setCrews] = useState<Crew[]>([]);
  const [newChats, setNewChats] = useState<ProfilesStoreValue['newChats']>(null);
  const editingCountRef = useRef(0);
  const editionRetries = useRef(0);
  const refreshRef = useRef<() => Promise<void>>(async () => undefined);

  const pauseFocusRefresh = useCallback(() => {
    editingCountRef.current += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      editingCountRef.current = Math.max(0, editingCountRef.current - 1);
    };
  }, []);

  const refresh = useCallback(async () => {
    if (!hasDesktopBridge()) {
      setLoaded(true);
      return;
    }
    const [ed, conns, profs, vers, cr] = await Promise.all([
      safeCall(api.edition),
      safeCall(api.connections?.list),
      safeCall(api.profiles?.list),
      safeCall(api.versions?.list),
      safeCall(api.crews?.list),
    ]);
    // Keep existing data when any individual list call fails (for example on a temporary phone drop).
    if (ed !== null) setEdition(ed);
    else if (editionRetries.current < 5) {
      // Without the edition, edition-specific UI stays hidden: try again shortly.
      editionRetries.current += 1;
      setTimeout(() => void refreshRef.current(), 1500);
    }
    if (conns !== null) setConnections(conns);
    if (profs !== null) setProfiles(profs);
    if (vers !== null) setVersions(vers);
    if (cr !== null) setCrews(cr);
    setLoaded(true);
  }, []);

  refreshRef.current = refresh;
  const askForNewChats = useCallback(async () => {
    const now = await unwrap(api.profiles.forNewChats());
    setNewChats(now);
    return now;
  }, []);
  const aiForNewChat = useCallback(async () => (await askForNewChats()).ai, [askForNewChats]);
  const setForNewChats = useCallback(
    async (id: string | null) => {
      await unwrap(api.profiles.setForNewChats({ id }));
      await askForNewChats();
    },
    [askForNewChats],
  );
  // A key that came, went or was turned down can change it. The lists above don't wait for it.
  useEffect(() => {
    if (loaded && hasDesktopBridge()) void askForNewChats().catch(() => undefined);
  }, [loaded, connections, profiles, versions, askForNewChats]);
  useEffect(() => {
    void refresh();
    const onFocus = () => {
      if (editingCountRef.current === 0) void refresh();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);

  const addConnection = useCallback(async (input: ConnectionInput): Promise<Connection> => {
    const created = await unwrap(api.connections.add(input));
    setConnections((cur) => [...cur, created]);
    return created;
  }, []);

  const updateConnection = useCallback(async (id: string, input: Partial<ConnectionInput>): Promise<Connection> => {
    const updated = await unwrap(api.connections.update({ id, ...input }));
    setConnections((cur) => cur.map((c) => (c.id === id ? updated : c)));
    return updated;
  }, []);

  const removeConnection = useCallback(async (id: string, withProfiles: readonly string[] = []): Promise<void> => {
    await unwrap(api.connections.remove({ id, ...(withProfiles.length ? { profiles: [...withProfiles] } : {}) }));
    setConnections((cur) => cur.filter((c) => c.id !== id));
    if (!withProfiles.length) return;
    setProfiles((cur) => cur.filter((p) => !withProfiles.includes(p.id)));
    const nextCrews = await safeCall(api.crews?.list);
    if (nextCrews !== null) setCrews(nextCrews);
  }, []);

  const checkConnection = useCallback(async (id: string): Promise<Connection> => {
    const checked = await unwrap(api.connections.check({ id }));
    setConnections((cur) => cur.map((c) => (c.id === id ? checked : c)));
    return checked;
  }, []);

  const fetchConnectionModels = useCallback(async (id: string): Promise<CatalogModel[]> => {
    return unwrap(api.connections.models({ id }));
  }, []);

  const addProfile = useCallback(async (input: ModelProfileInput): Promise<ModelProfile> => {
    const created = await unwrap(api.profiles.add(input));
    setProfiles((cur) => [...cur, created].sort((a, b) => a.order - b.order || a.createdAt - b.createdAt));
    return created;
  }, []);

  const updateProfile = useCallback(async (id: string, input: ModelProfileInput): Promise<ModelProfile> => {
    const updated = await unwrap(api.profiles.update({ id, ...input }));
    setProfiles((cur) =>
      cur.map((p) => (p.id === id ? updated : p)).sort((a, b) => a.order - b.order || a.createdAt - b.createdAt),
    );
    return updated;
  }, []);

  const removeProfile = useCallback(async (id: string): Promise<void> => {
    await unwrap(api.profiles.remove({ id }));
    setProfiles((cur) => cur.filter((p) => p.id !== id));
    // Re-read crews because removing a crew's last profile also removes the crew on the backend.
    const nextCrews = await safeCall(api.crews?.list);
    if (nextCrews !== null) setCrews(nextCrews);
  }, []);

  const reorderProfiles = useCallback(async (ids: string[]): Promise<ModelProfile[]> => {
    const next = await unwrap(api.profiles.reorder({ ids }));
    setProfiles(next);
    return next;
  }, []);

  const addVersion = useCallback(async (input: AiVersionInput): Promise<AiVersion> => {
    const created = await unwrap(api.versions.add(input));
    setVersions((cur) => [...cur, created]);
    return created;
  }, []);

  const updateVersion = useCallback(async (id: string, input: AiVersionInput): Promise<AiVersion> => {
    const updated = await unwrap(api.versions.update({ id, ...input }));
    setVersions((cur) => cur.map((v) => (v.id === id ? updated : v)));
    return updated;
  }, []);

  const removeVersion = useCallback(async (id: string): Promise<void> => {
    await unwrap(api.versions.remove({ id }));
    setVersions((cur) => cur.filter((v) => v.id !== id));
  }, []);

  const reorderVersions = useCallback(async (ids: string[]): Promise<AiVersion[]> => {
    const next = await unwrap(api.versions.reorder({ ids }));
    setVersions(next);
    return next;
  }, []);

  const saveCrew = useCallback(async (input: CrewSaveInput): Promise<Crew> => {
    const saved = await unwrap(api.crews.save(input));
    setCrews((cur) => {
      const exists = cur.some((c) => c.id === saved.id);
      return exists ? cur.map((c) => (c.id === saved.id ? saved : c)) : [...cur, saved];
    });
    return saved;
  }, []);

  const removeCrew = useCallback(async (id: string): Promise<void> => {
    await unwrap(api.crews.remove({ id }));
    setCrews((cur) => cur.filter((c) => c.id !== id));
  }, []);

  const connectionById = useMemo(() => new Map(connections.map((c) => [c.id, c])), [connections]);
  const profileById = useMemo(
    () => new Map<string, ModelProfile>([...profiles, ...versions].map((p) => [p.id, p])),
    [profiles, versions],
  );

  const value = useMemo<ProfilesStoreValue>(
    () => ({
      edition,
      loaded,
      connections,
      profiles,
      versions,
      crews,
      newChats,
      setForNewChats,
      aiForNewChat,
      connectionById,
      profileById,
      refresh,
      pauseFocusRefresh,
      addConnection,
      updateConnection,
      removeConnection,
      checkConnection,
      fetchConnectionModels,
      addProfile,
      updateProfile,
      removeProfile,
      reorderProfiles,
      addVersion,
      updateVersion,
      removeVersion,
      reorderVersions,
      saveCrew,
      removeCrew,
    }),
    [
      edition,
      loaded,
      connections,
      profiles,
      versions,
      crews,
      newChats,
      setForNewChats,
      aiForNewChat,
      connectionById,
      profileById,
      refresh,
      pauseFocusRefresh,
      addConnection,
      updateConnection,
      removeConnection,
      checkConnection,
      fetchConnectionModels,
      addProfile,
      updateProfile,
      removeProfile,
      reorderProfiles,
      addVersion,
      updateVersion,
      removeVersion,
      reorderVersions,
      saveCrew,
      removeCrew,
    ],
  );

  return <ProfilesContext.Provider value={value}>{children}</ProfilesContext.Provider>;
}

export function useProfilesStore(): ProfilesStoreValue {
  const ctx = useContext(ProfilesContext);
  if (!ctx) throw new Error('useProfilesStore must be used inside ProfilesProvider');
  return ctx;
}
