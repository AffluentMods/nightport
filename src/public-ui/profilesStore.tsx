// Live client store for Connections, Model Profiles, Crews, and Edition (docs/contracts.md v1).
// Every connection, profile, and crew mutation goes directly through window.switchboard.* IPC.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  CREW_ROLE_INSTRUCTION_MAX,
  CREW_ROLE_NAME_MAX,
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
} from '../../electron/shared/profiles';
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
  connectionId: string;
  model: string;
  icon: ModelProfile['icon'];
  color: string;
  effort: ModelProfile['effort'];
}

export function validateProfileDraft(draft: ProfileDraft, connections: readonly Connection[]): string | null {
  const name = draft.name.trim();
  if (!name) return 'Give this profile a name.';
  if (name.length > 40) return 'Profile name is too long (at most 40 characters).';
  if (!connections.some((c) => c.id === draft.connectionId)) return 'Choose a saved connection for this profile.';
  if (!draft.model.trim()) return 'Choose or type a model ID.';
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
  if (kept.length === 0) return 'Add at least one model profile to this crew.';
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

export function crewsUsingProfile(crews: readonly Crew[], profileId: string): Crew[] {
  return crews.filter((c) => c.profileIds.includes(profileId));
}

// ---------- Live IPC Store Context ----------

export interface ProfilesStoreValue {
  /** null until the initial edition() call finishes, so edition-specific UI stays hidden before load. */
  edition: Edition | null;
  loaded: boolean;
  connections: Connection[];
  profiles: ModelProfile[];
  crews: Crew[];
  connectionById: Map<string, Connection>;
  profileById: Map<string, ModelProfile>;
  refresh(): Promise<void>;
  /** Pauses window-focus refreshes while an inline editor is open. Returns an undo callback. */
  pauseFocusRefresh(): () => void;
  addConnection(input: ConnectionInput): Promise<Connection>;
  updateConnection(id: string, input: Partial<ConnectionInput>): Promise<Connection>;
  removeConnection(id: string): Promise<void>;
  checkConnection(id: string): Promise<Connection>;
  fetchConnectionModels(id: string): Promise<CatalogModel[]>;
  addProfile(input: ModelProfileInput): Promise<ModelProfile>;
  updateProfile(id: string, input: ModelProfileInput): Promise<ModelProfile>;
  removeProfile(id: string): Promise<void>;
  reorderProfiles(ids: string[]): Promise<ModelProfile[]>;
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
  const [crews, setCrews] = useState<Crew[]>([]);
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
    const [ed, conns, profs, cr] = await Promise.all([
      safeCall(api.edition),
      safeCall(api.connections?.list),
      safeCall(api.profiles?.list),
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
    if (cr !== null) setCrews(cr);
    setLoaded(true);
  }, []);

  refreshRef.current = refresh;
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

  const removeConnection = useCallback(async (id: string): Promise<void> => {
    await unwrap(api.connections.remove({ id }));
    setConnections((cur) => cur.filter((c) => c.id !== id));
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
  const profileById = useMemo(() => new Map(profiles.map((p) => [p.id, p])), [profiles]);

  const value = useMemo<ProfilesStoreValue>(
    () => ({
      edition,
      loaded,
      connections,
      profiles,
      crews,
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
      saveCrew,
      removeCrew,
    }),
    [
      edition,
      loaded,
      connections,
      profiles,
      crews,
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
