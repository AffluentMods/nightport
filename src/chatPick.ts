// Which chats "Send to another chat" lists, and in what order. No React.
import type { ChatCandidate } from '../electron/shared/chat-resolver';
import { PROVIDER_NAMES } from '../electron/shared/types';

export interface PickGroup {
  /** The chats of the folder (or project) I'm in come first. With something typed there is one list. */
  kind: 'here' | 'others' | 'found';
  chats: ChatCandidate[];
}

export interface PickFrom {
  chatId: number;
  /** The sidebar folder this chat is in, else its project. */
  folderId: number | null;
  projectId: number;
}

const nearTo = (from: PickFrom, c: ChatCandidate) =>
  from.folderId !== null ? c.listFolderId === from.folderId : c.projectId === from.projectId;

/** Latest first; a paused chat only keeps what it gets, so those come last. */
const latest = (a: ChatCandidate, b: ChatCandidate) =>
  Number(a.paused ?? false) - Number(b.paused ?? false) || (b.lastAt ?? 0) - (a.lastAt ?? 0) || b.chatId - a.chatId;

/**
 * How well a chat fits what I typed: lower is better, null when one of the words is nowhere in it. Whole words as I
 * typed them only, no scattered letters: the first row is where a message goes on Enter.
 */
export function pickRank(query: string, c: ChatCandidate): number | null {
  const q = query.trim().toLowerCase().replace(/\s+/g, ' ');
  const title = c.title.toLowerCase();
  if (q === `#${c.chatId}` || q === String(c.chatId)) return 0;
  const all = [
    title,
    c.folderLabel,
    c.projectName,
    PROVIDER_NAMES[c.provider],
    c.model,
    c.account,
    c.profileName,
    c.branch,
    `chat ${c.chatId}`,
  ]
    .filter(Boolean)
    .join('\n')
    .toLowerCase();
  const words = q.split(' ');
  if (!words.every((w) => all.includes(w))) return null;
  if (title === q) return 0;
  if (title.startsWith(q)) return 1;
  if (words.every((w) => title.includes(w))) return title.includes(q) ? 2 : 3;
  return words.some((w) => title.includes(w)) ? 4 : 5;
}

/** Every chat but this one and helpers: near ones first and latest first; typed, the best match first. */
export function pickChats(query: string, from: PickFrom, chats: readonly ChatCandidate[]): PickGroup[] {
  const all = chats.filter((c) => c.chatId !== from.chatId && !c.helper).sort(latest);
  if (!query.trim()) {
    const groups: PickGroup[] = [
      { kind: 'here', chats: all.filter((c) => nearTo(from, c)) },
      { kind: 'others', chats: all.filter((c) => !nearTo(from, c)) },
    ];
    return groups.filter((g) => g.chats.length > 0);
  }
  const found = all
    .map((c) => ({ c, rank: pickRank(query, c), near: nearTo(from, c) }))
    .filter((x): x is { c: ChatCandidate; rank: number; near: boolean } => x.rank !== null)
    // The sort keeps the latest first among equals.
    .sort((a, b) => a.rank - b.rank || Number(b.near) - Number(a.near))
    .map((x) => x.c);
  return found.length ? [{ kind: 'found', chats: found }] : [];
}

/** The titles more than one chat has: those say their number too. */
export function sharedTitles(chats: readonly ChatCandidate[]): Set<string> {
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const { title } of chats) {
    if (seen.has(title)) twice.add(title);
    seen.add(title);
  }
  return twice;
}
