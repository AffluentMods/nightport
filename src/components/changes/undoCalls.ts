// The calls for the store of saved copies (electron/undo), and its answers in words. A phone has calls of its own
// (electron/link/phone-undo.ts).
import type { NightportApi, UndoFile, UndoPoint, UndoResult } from '../../../electron/shared/types';
import type { NotKept } from '../../../electron/undo/types';
import { lastUndo, pointsOf, whyNotKept } from '../../../electron/shared/undo-words';
import { api } from '../../api';
import { isRemote } from '../../remote/bridge';

export type { NotKept, UndoFile, UndoPoint, UndoResult };
export { lastUndo, pointsOf, whyNotKept };

export const undoCalls = (): NightportApi['undo'] | null => (isRemote || !api.undo?.turns ? null : api.undo);

/** A point by what I asked there. */
export const beforeWords = (label: string): string => (label ? `Before "${label}"` : 'Before a message');

/** A chat's own copy has a point of its own before each message. Where the store has that message, one of them is enough. */
export function otherCopies<T extends { id: number; label: string }>(
  copies: readonly T[],
  turns: readonly UndoPoint[],
): T[] {
  const start = (label: string) =>
    label
      .replace(/\.\.\.$/, '')
      .slice(0, 48)
      .trimEnd();
  const twice = new Set<T>();
  for (const t of turns) {
    if (t.undoes !== null || t.ended === null || !t.files) continue;
    const same = copies
      .filter((c) => c.id <= t.at && !twice.has(c) && c.label.startsWith('Before "'))
      .filter((c) => start(c.label.slice(8, -1)) === start(t.label))
      .sort((a, b) => b.id - a.id)[0];
    if (same) twice.add(same);
  }
  return copies.filter((c) => !twice.has(c));
}

/** What is asked about a file before it goes back. */
export function askWords(f: Pick<UndoFile, 'file' | 'why' | 'chats' | 'does'>): string {
  const chats = f.chats.map((c) => `"${c}"`).join(' and ');
  switch (f.why) {
    case 'changed':
      return chats ? `${chats} changed ${f.file} after this.` : `You changed ${f.file} after this.`;
    case 'other chat':
      return `${chats || 'Another chat'} worked on ${f.file} too.`;
    case 'made':
      return `${f.file} was made and deleted again. Its last copy is here.`;
    case 'older':
      return `The saved copy of ${f.file} may be older than what was there.`;
    case 'lost':
      return `${f.file} as it is now has no copy, so it would be gone.`;
    case 'link':
      return `${f.file} is a link now. Going back takes the link away.`;
    default:
      return f.does === 'delete' ? `${f.file} would be deleted.` : `${f.file} would be written over.`;
  }
}
