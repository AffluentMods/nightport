import type { Chat, HuddleSummary, ProjectFolder } from '../../electron/shared/types';

/** Whose project a huddle belongs to: that of its chat, or of the first chat in its folder. Null when none is known. */
export function projectOfHuddle(
  h: Pick<HuddleSummary, 'folderId' | 'chatId'>,
  chats: Record<number, Pick<Chat, 'id' | 'listFolderId'>[]>,
): number | null {
  for (const [projectId, list] of Object.entries(chats)) {
    if (list.some((c) => (h.chatId !== null ? c.id === h.chatId : c.listFolderId === h.folderId)))
      return Number(projectId);
  }
  return null;
}

/** What a huddle was about, as a sentence before another: on one line, at most 80 long, with one end to it. */
export function topicLine(topic: string): string {
  const line = topic.replace(/\s+/g, ' ').trim();
  if (line.length > 80) return `${line.slice(0, 79).trimEnd()}…`;
  return /[.!?…]$/.test(line) ? line : `${line}.`;
}

/** The huddles of one project: by the huddle's own chat, or by a chat of the project in its folder. */
export function huddlesOf(huddles: HuddleSummary[], chats: Pick<Chat, 'id' | 'listFolderId'>[]): HuddleSummary[] {
  return huddles.filter((h) =>
    h.chatId !== null ? chats.some((c) => c.id === h.chatId) : chats.some((c) => c.listFolderId === h.folderId),
  );
}

/** The talk of a project that its page leads to: one that waits for me, else one that goes on. */
export function openTalk(
  talks: HuddleSummary[],
  chats: Pick<Chat, 'id' | 'listFolderId'>[],
): HuddleSummary | undefined {
  const own = huddlesOf(talks, chats);
  return own.find((h) => h.ready) ?? own.find((h) => h.status === 'running');
}

/** The folder of mine most of these chats are in, to talk something over together (null: none has two or more). */
export function huddleFolderOf(
  chats: readonly Pick<Chat, 'listFolderId'>[],
  folders: readonly ProjectFolder[],
): ProjectFolder | null {
  const n = new Map<number, number>();
  for (const c of chats) if (c.listFolderId !== null) n.set(c.listFolderId, (n.get(c.listFolderId) ?? 0) + 1);
  let best: ProjectFolder | null = null;
  let most = 1;
  for (const [id, count] of n) {
    const f = folders.find((x) => x.id === id);
    if (f && count > most) {
      best = f;
      most = count;
    }
  }
  return best;
}
