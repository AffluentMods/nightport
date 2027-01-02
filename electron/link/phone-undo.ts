// Undo from a phone: the points of a chat, what going back to one would do, and doing it. The phone never gets a
// path of the PC or anything of the store itself. A file that may hold keys or a sign-in, or that the app keeps
// closed, is counted and never named, and so it stays as it is where it would need a yes. What the phone does is
// done only when the files are still as it was shown, and never outside the project's folder: the store itself leaves
// those as they are, and they are undone on the PC. No Electron.
import { createHash } from 'node:crypto';
import { lstat } from 'node:fs/promises';
import path from 'node:path';
import type {
  PhoneUndoDone,
  PhoneUndoFile,
  PhoneUndoList,
  PhoneUndoPlan,
  UndoFile,
  UndoPoint,
  UndoResult,
} from '../shared/types';
import type { NotKept } from '../undo/types';
import { becauseOf, lastUndo, pointsOf, whyNotKept } from '../shared/undo-words';
import { isPhoneSecretPath, phoneLabel, phoneText } from './phone-safe';

const POINTS = 30;
const TURNS = 500;
/** So many files of a plan are named. The rest are counted. */
const NAMED = 200;
const NOT_KEPT = 3;
const NAME = 300;
/** So many files are looked at together. */
const AT_ONCE = 32;

export interface PhoneUndoDeps {
  home: string;
  /** Each throws with a sentence when there are no copies. */
  turns(limit: number): Promise<UndoPoint[]>;
  /** With `to`, that turn and every later one of the chat. */
  plan(turn: number, to: boolean, inside: true): Promise<UndoFile[]>;
  beyond(turn: number): Promise<string[]>;
  act(what: PhoneUndoAct): Promise<UndoResult>;
  notKept(): Promise<{ file: string; name: string; why: NotKept }[]>;
  /** Why the app itself keeps a file closed, or null. */
  refused(abs: string): Promise<string | null>;
}

export type PhoneUndoHow = 'undoTo' | 'bringBack' | 'finish';

/** Handed on whole: without `inside` the store would change files outside the folder too. */
export interface PhoneUndoAct {
  how: PhoneUndoHow;
  turn: number;
  also: string[];
  inside: true;
}

export interface PhoneUndoAsk {
  how: PhoneUndoHow;
  turn: number;
  /** The mark of the plan (undoTo) or of the list (the others) the phone had on its screen. */
  seen: string;
  /** The ids of files of that plan that ask, and got a yes. */
  also: string[];
}

const mark = (of: unknown) => createHash('sha256').update(JSON.stringify(of)).digest('hex');

export const phoneHides = async (deps: Pick<PhoneUndoDeps, 'refused'>, f: { file: string; name: string }) =>
  isPhoneSecretPath(f.name) || (await deps.refused(f.file)) !== null;

/** A file's name for the phone: below the chat's folder, or outside of it only its own. */
function nameOf(f: { file: string; name: string }, home: string): { name: string; outside: boolean } {
  const outside = path.isAbsolute(f.name);
  return { name: phoneText(outside ? path.basename(f.name) : f.name, NAME, home), outside };
}

const shortLabel = (label: string, home: string) => phoneText(label, 120, home);

export async function phoneUndoList(deps: PhoneUndoDeps): Promise<PhoneUndoList> {
  const turns = await deps.turns(TURNS);
  const cut = turns.find((t) => t.halfway) ?? null;
  const open = cut ?? lastUndo(turns);
  const onComputer = open !== null && (await onlyOutside(deps, open));
  const halfway = onComputer ? null : (cut?.turn ?? null);
  const last = onComputer || cut ? null : open;
  const notKept: PhoneUndoList['notKept'] = [];
  let hidden = 0;
  let more = 0;
  for (const n of await deps.notKept()) {
    if (n.why === 'secret' || isPhoneSecretPath(n.name)) hidden++;
    else if (notKept.length >= NOT_KEPT) more++;
    else if (await phoneHides(deps, n)) hidden++;
    else notKept.push({ ...nameOf(n, deps.home), because: whyNotKept(n.why) });
  }
  return {
    points: pointsOf(turns)
      .slice(0, POINTS)
      .map((t) => ({ turn: t.turn, label: shortLabel(t.label, deps.home), at: t.at, files: t.files })),
    recent: last && { turn: last.turn, label: shortLabel(last.label, deps.home), at: last.at },
    halfway,
    onComputer,
    notKept,
    notKeptMore: more,
    hiddenCount: hidden,
    seen: listMark(turns),
  };
}

/** Whether all that is left of an undo lies outside the folder. */
async function onlyOutside(deps: PhoneUndoDeps, undo: UndoPoint): Promise<boolean> {
  const plan = await deps.plan(undo.turn, false, true);
  const out = (f: UndoFile) => path.isAbsolute(f.name);
  // One that was cut off still has to do what is as it was.
  const open = plan.filter((f) => undo.halfway || f.what !== 'same');
  return open.length > 0 && open.every(out);
}

/** Changes with every message and every undo of the chat. */
const listMark = (turns: readonly UndoPoint[]) => mark(turns.map((t) => [t.turn, t.ended, t.undone, t.halfway]));

/** When a file was last written and how large it is. */
const writtenAt = (abs: string) =>
  lstat(abs).then(
    (s) => `${s.mtimeMs}:${s.size}`,
    () => 'gone',
  );

interface Looked {
  /** In the order that gives each its id. */
  all: UndoFile[];
  hidden: ReadonlySet<UndoFile>;
  seen: string;
}

async function look(deps: PhoneUndoDeps, turn: number, to: boolean): Promise<Looked> {
  const all = (await deps.plan(turn, to, true)).toSorted((a, b) => (a.file < b.file ? -1 : 1));
  // The store was not told to leave those, so it would change them: then nothing is done at all.
  if (all.some((f) => path.isAbsolute(f.name) && (f.what === 'back' || f.what === 'ask')))
    throw new Error('This can only be undone on your computer.');
  const hidden = new Set<UndoFile>();
  const facts: unknown[] = [];
  for (let i = 0; i < all.length; i += AT_ONCE)
    facts.push(
      ...(await Promise.all(
        all.slice(i, i + AT_ONCE).map(async (f) => {
          if (await phoneHides(deps, f)) hidden.add(f);
          return [f.file, f.what, f.does, f.why, f.chats, await writtenAt(f.file)];
        }),
      )),
    );
  return { all, hidden, seen: mark([turn, to, facts]) };
}

const phoneFile = (deps: PhoneUndoDeps, f: UndoFile, id: number): PhoneUndoFile => ({
  id: String(id),
  ...nameOf(f, deps.home),
  what: f.what as PhoneUndoFile['what'],
  does: f.does,
  why: f.why,
  because: f.what === 'cannot' ? becauseOf(f.why) : null,
  chats: f.chats.map((c) => phoneLabel(c, 80, deps.home, 'Another chat')),
});

/** First what needs an answer or stays: the phone shows only the beginning of a long list. */
const ORDER = ['ask', 'cannot', 'back'];

export async function phoneUndoPlan(deps: PhoneUndoDeps, turn: number): Promise<PhoneUndoPlan> {
  const [{ all, hidden, seen }, beyond] = await Promise.all([look(deps, turn, true), deps.beyond(turn)]);
  const moving = all.map((f, id) => ({ f, id })).filter(({ f }) => f.what !== 'same');
  const named = moving
    .filter(({ f }) => !hidden.has(f))
    .toSorted((a, b) => ORDER.indexOf(a.f.what) - ORDER.indexOf(b.f.what) || a.id - b.id);
  const hiding = moving.filter(({ f }) => hidden.has(f));
  return {
    turn,
    back: moving.filter(({ f }) => f.what === 'back').length,
    files: named.slice(0, NAMED).map(({ f, id }) => phoneFile(deps, f, id)),
    more: Math.max(0, named.length - NAMED),
    hiddenBack: hiding.filter(({ f }) => f.what === 'back').length,
    hiddenStays: hiding.filter(({ f }) => f.what !== 'back').length,
    beyond: beyond.map((b) => phoneText(b, 400, deps.home)),
    seen,
  };
}

/** Does it, or null and nothing done when the files or the chat are not as the phone saw them. */
export async function phoneUndo(deps: PhoneUndoDeps, ask: PhoneUndoAsk): Promise<PhoneUndoDone | null> {
  const turns = await deps.turns(TURNS);
  const list = listMark(turns);
  if (ask.how !== 'undoTo') {
    if (list !== ask.seen) return null;
    if (turns.find((t) => t.turn === ask.turn)?.undoes == null) return null;
  }
  const now = await look(deps, ask.turn, ask.how === 'undoTo');
  if (ask.how === 'undoTo' && now.seen !== ask.seen) return null;
  const also = ask.also.map((id) => now.all[Number(id)]);
  // Only what was asked about on the phone: a hidden file never was.
  if (also.some((f) => !f || f.what !== 'ask' || now.hidden.has(f))) return null;
  const r = await deps.act({ how: ask.how, turn: ask.turn, also: also.map((f) => f!.file), inside: true });
  const ids = new Map(now.all.map((f, id) => [f.file, id]));
  const left: PhoneUndoFile[] = [];
  let hiddenLeft = 0;
  let more = 0;
  for (const f of r.files) {
    if (f.done || f.what === 'same') continue;
    if (await phoneHides(deps, f)) hiddenLeft++;
    else if (left.length >= NAMED) more++;
    else left.push(phoneFile(deps, f, ids.get(f.file) ?? -1));
  }
  return {
    how: ask.how,
    turn: ask.turn,
    moved: r.files.filter((f) => f.done).length,
    left,
    more,
    hiddenLeft,
    list: await phoneUndoList(deps),
  };
}
