// What a chat's turns in the store of saved copies mean for undo, and why a file has no copy, in words. For the
// window and for the phone link.
import type { NotKept } from '../undo/types';
import type { UndoPoint } from './types';

/** Points to go back to: my own turns that are over and still stand, the newest first. An undo is no point itself. */
export const pointsOf = (turns: readonly UndoPoint[]): UndoPoint[] =>
  turns.filter((t) => t.undoes === null && !t.undone && t.ended !== null && t.files > 0);

/** The undo that can still be taken back: the last thing that happened to the files of this chat. */
export function lastUndo(turns: readonly UndoPoint[]): UndoPoint | null {
  const last = turns.find((t) => t.files > 0);
  if (!last || last.undoes === null || last.undone || last.halfway) return null;
  const of = turns.find((t) => t.turn === last.undoes);
  if (!of) return null;
  if (of.undoes === null) return last;
  // One that took an undo back is no undo of a message. But what it left of that one can still be taken back.
  const first = turns.some((t) => t.turn === of.undoes && t.undoes === null);
  return first && !of.undone && !of.halfway ? of : null;
}

/** Why a file has no copy, after "because". */
const WHY: Record<NotKept, string> = {
  secret: 'it may hold passwords or keys, and Nightport never copies those',
  online: 'it is only online, and a copy would download it',
  big: 'it is very large',
  open: 'another program keeps it to itself',
  closed: "this computer doesn't let Nightport read or write it",
  slow: 'the disk answered too slowly',
  later: "copying hasn't got to it yet",
  unseen: 'it was there before Nightport could look',
  full: 'the drive has no room for more copies',
  whole: 'this folder is too big to copy whole',
  again: 'a program makes it again',
  git: 'it belongs to Git itself',
  link: 'it is a link to something else',
  taken: 'something else stands in its place now',
  gone: 'its copy is gone',
};
export const whyNotKept = (why: NotKept): string => WHY[why];
/** For a phone: on the computer such a file is undone like any other. */
const OUTSIDE = "a file outside this project's folder can only be undone or brought back on your computer";
/** The same, or null for a `why` of a plan that is about something else. */
export const becauseOf = (why: string): string | null =>
  why === 'outside' ? OUTSIDE : Object.hasOwn(WHY, why) ? WHY[why as NotKept] : null;
