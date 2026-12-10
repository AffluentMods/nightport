// Rooms in the sidebar: a folder's chats that are the same work on different models (Add Trio
// makes "Skylark" on Claude, Codex and Gemini) show as one row, a room, with a face per model.
// Each chat keeps its own session underneath; the room is only how the sidebar shows them. Chats
// named for other work ("Skylark Support", "Marketing") stay rows of their own. No React here.
import type { Chat } from '../electron/shared/types';

/** What makes chats one room: the name, ignoring case, spacing and a number at the end. */
export const roomKey = (title: string): string =>
  title
    .trim()
    .replace(/\s+\d+$/, '')
    .replace(/\s+/g, ' ')
    .toLowerCase();

export type FolderItem = { kind: 'chat'; chat: Chat } | { kind: 'room'; key: string; title: string; chats: Chat[] };

/**
 * A folder's chats in their order, with each set of two or more same-named chats as one room
 * where its first one was. `alone` keeps a chat out of any room (a schedule, say).
 */
export function groupRooms(chats: readonly Chat[], alone: (c: Chat) => boolean = () => false): FolderItem[] {
  const count = new Map<string, number>();
  for (const c of chats) if (!alone(c)) count.set(roomKey(c.title), (count.get(roomKey(c.title)) ?? 0) + 1);
  const out: FolderItem[] = [];
  const rooms = new Map<string, Extract<FolderItem, { kind: 'room' }>>();
  for (const c of chats) {
    const key = roomKey(c.title);
    if (alone(c) || (count.get(key) ?? 0) < 2) {
      out.push({ kind: 'chat', chat: c });
      continue;
    }
    const room = rooms.get(key);
    if (room) room.chats.push(c);
    else {
      const made = { kind: 'room' as const, key, title: roomTitle([c]), chats: [c] };
      rooms.set(key, made);
      out.push(made);
    }
  }
  for (const r of rooms.values()) {
    r.title = roomTitle(r.chats);
    r.chats = byModel(r.chats);
  }
  return out;
}

/**
 * A room's chats always in one order: Claude, Gemini, Claude on another account (work), Codex,
 * then the rest as they were. The default account is 'personal' (or none).
 */
export const MODEL_ORDER = (c: Chat): number => {
  if (c.provider === 'claude') return !c.claudeAccount || c.claudeAccount === 'personal' ? 0 : 2;
  if (c.provider === 'gemini') return 1;
  if (c.provider === 'codex') return 3;
  return 4;
};
export const byModel = (chats: readonly Chat[]): Chat[] =>
  chats
    .map((c, i) => ({ c, i }))
    .sort((a, b) => MODEL_ORDER(a.c) - MODEL_ORDER(b.c) || a.i - b.i)
    .map((x) => x.c);

/** A room's name: the name its chats share, as most of them write it, without a trailing number. */
export function roomTitle(chats: readonly Chat[]): string {
  const names = new Map<string, number>();
  for (const c of chats) {
    const n = c.title.trim().replace(/\s+\d+$/, '');
    names.set(n, (names.get(n) ?? 0) + 1);
  }
  return [...names.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
}

/** The chat a click on the room opens: the open one if it's here, else the one used last. */
export function roomLead(chats: readonly Chat[], selectedId: number | null): Chat {
  const open = chats.find((c) => c.id === selectedId);
  if (open) return open;
  const when = (c: Chat) => Date.parse(c.openedAt ?? c.activeAt ?? c.createdAt) || 0;
  return [...chats].sort((a, b) => when(b) - when(a))[0]!;
}
