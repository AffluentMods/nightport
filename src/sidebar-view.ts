// How the sidebar lists the work, kept on this computer: one row for each project, opened through the
// chat that leads it, or my own folders with every chat in them. And the few sets of ids it keeps
// beside that: which projects are open, and the order I dragged them into.
import { useCallback, useMemo, useSyncExternalStore } from 'react';

export type SidebarView = 'projects' | 'folders';

const VIEW_KEY = 'nightport:sidebar-view';
export const OPEN_PROJECTS_KEY = 'nightport:open-projects';
const listeners = new Set<() => void>();
const tell = () => {
  for (const l of listeners) l();
};
// Another window of Nightport follows a change made in this one.
const onStorage = (e: StorageEvent) => {
  if (e.key === null || e.key.startsWith('nightport:')) tell();
};

function subscribe(listener: () => void): () => void {
  if (!listeners.size) window.addEventListener('storage', onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener('storage', onStorage);
  };
}

const read = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string): void => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Without storage it is only for this time.
  }
  tell();
};

export function useSidebarView(): [SidebarView, (view: SidebarView) => void] {
  const view = useSyncExternalStore(subscribe, () => (read(VIEW_KEY) === 'folders' ? 'folders' : 'projects'));
  const set = useCallback((next: SidebarView) => write(VIEW_KEY, next), []);
  return [view, set];
}

/** The ids in a kept list, in its order; anything else in there is left out. */
export function parseIds(raw: string | null): number[] {
  try {
    const list = JSON.parse(raw ?? '[]') as unknown;
    return Array.isArray(list)
      ? [...new Set(list.filter((n): n is number => typeof n === 'number' && Number.isInteger(n) && n > 0))]
      : [];
  } catch {
    return [];
  }
}

const parsed = new Map<string, { raw: string | null; ids: readonly number[] }>();
/** The same array until what is kept changes, so nothing is drawn or worked out again for it. */
function idsOf(key: string): readonly number[] {
  const raw = read(key);
  const had = parsed.get(key);
  if (had && had.raw === raw) return had.ids;
  const ids = parseIds(raw);
  parsed.set(key, { raw, ids });
  return ids;
}

/** Shows the chats under a project's row. */
export function openProjectRow(id: number): void {
  const open = idsOf(OPEN_PROJECTS_KEY);
  if (!open.includes(id)) write(OPEN_PROJECTS_KEY, JSON.stringify([...open, id]));
}

/** A list of ids kept on this computer ("nightport:..."). */
export function useKeptIds(key: `nightport:${string}`): [readonly number[], (ids: readonly number[]) => void] {
  const ids = useSyncExternalStore(subscribe, () => idsOf(key));
  const set = useCallback((next: readonly number[]) => write(key, JSON.stringify(next)), [key]);
  return [ids, set];
}

const NAMES_KEY = 'nightport:project-display-names';

function namesOf(raw: string | null): Map<number, string> {
  const names = new Map<number, string>();
  try {
    for (const [key, value] of Object.entries(JSON.parse(raw ?? '{}') as Record<string, unknown>)) {
      const id = Number(key);
      if (Number.isSafeInteger(id) && id > 0 && typeof value === 'string' && value.trim())
        names.set(id, value.trim().slice(0, 80));
    }
  } catch {
    /* Ignore damaged settings. */
  }
  return names;
}

/** Sidebar labels only. Project paths and vault references use the original project name. */
export function useProjectNames() {
  const raw = useSyncExternalStore(subscribe, () => read(NAMES_KEY));
  return useMemo(() => namesOf(raw), [raw]);
}

export function setProjectName(id: number, name: string | null) {
  const names = namesOf(read(NAMES_KEY));
  if (name) names.set(id, name);
  else names.delete(id);
  write(NAMES_KEY, JSON.stringify(Object.fromEntries(names)));
}
