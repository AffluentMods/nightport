// The saved copies behind undo, for the demo's own chats: a point before each message that changed files, going back to
// it, and coming forward again.
import type { UndoFile, UndoPoint, UndoResult } from '../../electron/shared/types';
import type { Change } from './diffs';
import { mustChat } from './state';
import { undone } from './stories';

interface Saved {
  /** The message it all began with: a story that starts again is another one. */
  messageId: number;
  /** The newest first. */
  points: UndoPoint[];
  changes: Change[];
}
const saved = new Map<number, Saved>();

function of(chatId: number): Saved {
  const l = mustChat(chatId);
  const mine = l.items.find((i) => i.type === 'message' && i.author === 'affluent');
  const id = mine?.id ?? 0;
  let s = saved.get(chatId);
  if (s?.messageId !== id) saved.set(chatId, (s = { messageId: id, points: [], changes: [] }));
  if (!s.points.length && l.changes.length && !l.busy && mine?.type === 'message') {
    s.changes = l.changes;
    s.points = [
      {
        turn: 1,
        messageId: id,
        label: mine.text,
        at: Date.parse(`${mine.createdAt.replace(' ', 'T')}Z`),
        ended: Date.now(),
        files: l.changes.length,
        undoes: null,
        undone: false,
        halfway: false,
      },
    ];
  }
  return s;
}

export const turns = (chatId: number): UndoPoint[] => of(chatId).points.map((p) => ({ ...p }));

/** What going back does to each file, with those that are there as they were already. */
export const plan = (chatId: number): UndoFile[] => {
  const now = new Set(mustChat(chatId).changes.map((c) => c.path));
  return of(chatId).changes.map((c) => ({
    file: c.path,
    name: c.path,
    what: now.has(c.path) ? 'back' : 'same',
    does: c.isNew ? 'delete' : 'write',
    why: '',
    chats: [],
  }));
};

function add(s: Saved, undoes: UndoPoint): number {
  const now = Date.now();
  const turn = s.points.length + 1;
  undoes.undone = true;
  s.points.unshift({ ...undoes, turn, at: now, ended: now, undoes: undoes.turn, undone: false });
  return turn;
}

export function undoTo(chatId: number, turn: number): UndoResult {
  const s = of(chatId);
  const point = s.points.find((p) => p.turn === turn);
  if (!point) throw new Error('That point is gone.');
  const files = plan(chatId).map((f) => ({ ...f, done: f.what === 'back' }));
  const at = add(s, point);
  undone(chatId, true);
  return { turn: at, files };
}

export function bringBack(chatId: number, undo: number): UndoResult {
  const s = of(chatId);
  const point = s.points.find((p) => p.turn === undo);
  if (!point) throw new Error('That undo is gone.');
  const files = plan(chatId).map((f) => ({ ...f, what: 'back' as const, done: true }));
  const at = add(s, point);
  const first = s.points.find((p) => p.turn === point.undoes);
  if (first) first.undone = false;
  undone(chatId, false, s.changes);
  return { turn: at, files };
}
