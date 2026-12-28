import type { Chat, ProjectFolder } from '../electron/shared/types';

export interface FolderEntry {
  folder: ProjectFolder;
  inside: Chat[];
}

/** Whether a name has every word typed, in any order; nothing typed fits all. */
export function matcher(query: string): (name: string) => boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return (name) => {
    const n = name.toLowerCase();
    return words.every((w) => n.includes(w));
  };
}

/**
 * What the sidebar lists for the words in its filter. A folder whose name has them all keeps every
 * chat inside; else only the chats that have them stay. While a filter is on, folders show open, so
 * a match is never hidden in a closed one. Nothing typed: the lists as they are.
 */
export function filterSidebar(
  query: string,
  folders: FolderEntry[],
  loose: Chat[],
): { folders: FolderEntry[]; loose: Chat[] } {
  if (!query.trim()) return { folders, loose };
  const has = matcher(query);
  return {
    folders: folders.flatMap(({ folder, inside }) => {
      const kept = has(folder.name) ? inside : inside.filter((c) => has(c.title));
      return kept.length || has(folder.name) ? [{ folder: { ...folder, collapsed: false }, inside: kept }] : [];
    }),
    loose: loose.filter((c) => has(c.title)),
  };
}
