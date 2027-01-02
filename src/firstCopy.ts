// What the line about a folder's first copy for undo says, and in which chats it shows.
import type { Chat, FirstCopy } from '../electron/shared/types';

const n = (x: number) => x.toLocaleString('en-US');

/** How far it is, in words. */
export const copyWords = ({ done, all }: Pick<FirstCopy, 'done' | 'all'>): string =>
  all === null ? 'Reading the folder.' : `${n(done)} of ${n(all)} files.`;

export const isCopyOf = (copy: FirstCopy, chat: Pick<Chat, 'id' | 'projectId' | 'worktreePath'>): boolean =>
  chat.worktreePath ? copy.chatId === chat.id : copy.chatId === null && copy.projectId === chat.projectId;
