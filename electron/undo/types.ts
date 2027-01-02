// What the store of saved copies (store.ts) takes and answers. The rest of the app talks to it through copies.ts.

/** Why there is no copy of a file. */
export type NotKept =
  /** It may hold keys or a sign-in, or is Nightport's own data: never copied, never read. */
  | 'secret'
  /** Only online (OneDrive and the like): a copy would download it. */
  | 'online'
  /** Too big for a copy, and it can't be kept by a second name either (another drive, or written over in place). */
  | 'big'
  /** Another program keeps it to itself. */
  | 'open'
  /** The system doesn't let Nightport read it, or write it at the undo. */
  | 'closed'
  /** The disk answered too slowly. */
  | 'slow'
  /** Copying hasn't got to it yet, or was stopped. */
  | 'later'
  /** It was there before anybody could look. */
  | 'unseen'
  /** No room for more copies on the drive. */
  | 'full'
  /** The whole folder is over the limit: only what an AI opens to change is copied. */
  | 'whole'
  /** A folder that a program makes again (node_modules). */
  | 'again'
  /** Git's own folder. */
  | 'git'
  /** A link to something else. In a plan: a link stands there now, or on the way there. */
  | 'link'
  /** Only at an undo: something else stands in its place, a folder with files in it for one. */
  | 'taken'
  /** There was a copy once, and it went with age or for space. */
  | 'gone';

export type ProblemCode = 'key' | 'own' | 'full' | 'store' | 'away' | 'slow' | 'big' | 'stopped' | 'unknown' | 'busy';

/** Why there is no undo right now. The AI's work goes on all the same. */
export interface Problem {
  code: ProblemCode;
  /** A sentence to show as it is. */
  text: string;
}

export type Answer<T> = { ok: true; value: T } | { ok: false; problem: Problem };

export interface Look {
  /** How many files have a copy. */
  files: number;
  /** Everything was looked at. When not, undo asks about what changed after. */
  whole: boolean;
  /** Something the person should know although it went on: no room, too slow, too big a folder. */
  problem: Problem | null;
  ms: number;
}

export interface Change {
  file: string;
  kind: 'made' | 'changed' | 'deleted';
  /** A file tool of this chat did it. Otherwise it was only seen: a command did, or somebody else meanwhile. */
  sure: boolean;
}

/** A file before some turns and after them, from the copies. Null: it was not there. */
export interface Lines {
  was: string | null;
  now: string | null;
  /** Why there is nothing to read: a file without a copy, one that is no text, or one too long to show. */
  why: NotKept | 'binary' | 'size' | null;
}

export interface Turn {
  turn: number;
  chat: string;
  label: string;
  at: number;
  /** Null while it runs. */
  ended: number | null;
  files: number;
  /** The turn this one is the undo of, or the first of those. */
  undoes: number | null;
  /** All its files were put back, and that was not taken back. Those that had no copy don't count. */
  undone: boolean;
  /** This undo was cut off halfway (the power went): `finish` or `bringBack` it. */
  halfway: boolean;
}

/** What an undo could bring back of one place: all of it, a part, nothing, or there was nothing there. */
export interface Kept {
  file: string;
  has: 'all' | 'some' | 'none' | 'nothing there';
}

export interface PlannedFile {
  file: string;
  /** back: goes back as it was. same: nothing to do. ask: only on a yes. cannot: there is no copy. */
  what: 'back' | 'same' | 'ask' | 'cannot';
  /** What going back means for the file. */
  does: 'write' | 'delete';
  why:
    | ''
    | NotKept
    /** It changed after this turn. */
    | 'changed'
    /** Another chat was at work too, and nothing tells whose change it was. */
    | 'other chat'
    /** The folder couldn't be looked over when the turn began, so the saved one may be older than what was there. */
    | 'older'
    /** What is there now has no copy, so it would be lost. */
    | 'lost'
    /** It was made and deleted again in one turn. Going back leaves it away; a yes puts it back as it was last. */
    | 'made'
    /** It lies outside the folder, and this was asked for with `inside`. */
    | 'outside';
  /** The other chats, with 'other chat'. With 'changed' those that changed it too, if any did. */
  chats: string[];
}

export interface Undone {
  /** This undo is a turn too: `bringBack` it. */
  turn: number;
  files: (PlannedFile & { done: boolean })[];
}

export interface Space {
  bytes: number;
  limit: number;
  days: number;
  /** `turns`: its messages that changed something. */
  folders: { folder: string; files: number; turns: number }[];
  /** Big files that were deleted from their folder since: their second name still holds the room on the drive. */
  big: { files: number; bytes: number };
}

/**
 * How far a folder's copy is. none: not begun. part: not done, or some of it couldn't be copied for lack of time or
 * room. big: the folder is over the limit, so only what an AI opens to change is copied. done: all of it was copied
 * that is ever copied.
 */
export type Standing = 'none' | 'part' | 'big' | 'done';

export interface Forget {
  /** Also with an AI at work there. */
  force?: boolean;
  /** Only by the paths on the list: the disk isn't asked where a folder is now. */
  listed?: boolean;
}

/** One after the other, in a thread of its own. None of them throws: a problem is an answer. */
export interface UndoCopies {
  /** The first copy of a folder, when it is added. Steps in other chats go on between its parts. */
  baseline(
    folder: string,
    options?: { onProgress?: (done: number, all: number) => void; signal?: AbortSignal },
  ): Promise<Answer<Look>>;
  look(folder: string): Promise<Answer<Look>>;
  /** Whether a folder's first copy was made to its end. Without it a message would wait for all of it. */
  ready(folder: string): Promise<Answer<boolean>>;
  /** How far its copy is. Looks at the list only, and doesn't put a folder there that isn't on it. */
  standing(folder: string): Promise<Answer<Standing>>;
  /** Where a folder really is: changes are named by that. */
  place(folder: string): Promise<Answer<string>>;
  /** Before the AI gets the message, and after it is done or was stopped. */
  turnStart(folder: string, chat: string, label?: string): Promise<Answer<{ turn: number; look: Look }>>;
  turnEnd(turn: number): Promise<Answer<Change[]>>;
  /**
   * A chat works here without a turn of its own: nothing is looked at, and what it does can't be undone. Undo of the
   * others asks about what was changed meanwhile.
   */
  beside(folder: string, chat: string): Promise<Answer<number>>;
  besideEnd(turn: number): Promise<Answer<null>>;
  /** Around one step of a file tool, with the files it names (also outside the folder). Wait for `beforeStep`. */
  beforeStep(turn: number, files: string[]): Promise<Answer<{ notKept: { file: string; why: NotKept }[] }>>;
  afterStep(turn: number, files: string[]): Promise<Answer<null>>;
  /** Before a command: looks again when looks are quick in this folder. */
  beforeCommand(turn: number): Promise<Answer<{ looked: boolean }>>;
  /** Whether the files and folders at these places have a copy, by what the looks know. Reads and changes nothing. */
  kept(files: string[]): Promise<Answer<Kept[]>>;
  /** What can be undone in a folder, the newest first. */
  turns(folder: string, limit?: number, chat?: string): Promise<Answer<Turn[]>>;
  changes(turn: number): Promise<Answer<Change[]>>;
  /** What a file was before the first of these turns, and after the last of them. Only the copies are read. */
  lines(turns: number[], file: string): Promise<Answer<Lines>>;
  /**
   * What undoing a turn would do. Changes nothing. `inside`, here and in the others: what really lies outside the
   * turn's folder stays as it is, whatever else is said. A phone asks for that.
   */
  plan(turn: number, inside?: boolean): Promise<Answer<PlannedFile[]>>;
  /** What going back to before a turn would do: it and every later one of its chat, one line for each file. */
  planTo(turn: number, inside?: boolean): Promise<Answer<PlannedFile[]>>;
  /** `also`: the files of the plan that ask and got a yes. `only`: these files and no others. */
  undo(turn: number, also?: string[], only?: string[]): Promise<Answer<Undone>>;
  /** Back to before a turn, as one undo. */
  undoTo(turn: number, also?: string[], inside?: boolean): Promise<Answer<Undone>>;
  /** Takes an undo back. */
  bringBack(undo: number, also?: string[], inside?: boolean): Promise<Answer<Undone>>;
  /**
   * Does the rest of an undo that was cut off. With `inside`, here and in `bringBack`, what of it lies outside is then
   * an undo of its own that was cut off.
   */
  finish(undo: number, also?: string[], inside?: boolean): Promise<Answer<Undone>>;
  notKept(folder: string): Promise<Answer<{ file: string; why: NotKept }[]>>;
  /** What is over the age and the size goes, the oldest first. `fits` is false when what is there now is too much. */
  tidy(): Promise<Answer<{ turns: number; fits: boolean }>>;
  /** How long copies are kept, and how much room they may take. `tidy` does what follows from it. */
  limits(days: number, capBytes: number): Promise<Answer<null>>;
  /**
   * Deletes the copies of these folders, or with null of all. Refused while an AI is at work in one of them. A folder
   * the store doesn't know is none.
   */
  forget(folders: string[] | null, how?: Forget): Promise<Answer<null>>;
  /** Lets go of the big files that were deleted from their folder since. Undo can't bring those back after it. */
  freeBig(): Promise<Answer<{ files: number; bytes: number }>>;
  space(): Promise<Answer<Space>>;
  /** Waits for what is under way and lets go of the files. */
  close(): Promise<void>;
}

/** What the window hears with the sentence for `own`: no point of any kind is offered there. */
export const UNDO_OWN = 'undo_own';

export const PROBLEMS: Record<ProblemCode, string> = {
  key: "Nightport has no safe place for the key of the saved copies, so it doesn't make any. Changes can't be undone for now.",
  own: "This folder is part of Nightport's own data, so Nightport makes no copies of it. Changes here can't be undone.",
  full: "The drive is full, so Nightport can't save copies. New changes can't be undone until there is room.",
  store: "Nightport can't write its saved copies. New changes can't be undone for now.",
  away: "This folder can't be reached right now, so there is no copy of it.",
  slow: "This folder answers too slowly to copy all of it. Some changes can't be undone.",
  big: 'This folder is too big to copy whole. Nightport copies only the files an AI opens to change.',
  stopped: 'The saved copies stopped for a moment. Try again.',
  unknown: 'There is nothing left to undo here. Its copies are gone.',
  busy: 'An AI is at work there right now. Try again when it is done.',
};

export class UndoProblem extends Error {
  override name = 'UndoProblem';
  constructor(
    readonly code: ProblemCode,
    text = PROBLEMS[code],
  ) {
    super(text);
  }
}
