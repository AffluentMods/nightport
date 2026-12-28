import type { Chat, HuddleSummary } from '../../electron/shared/types';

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
