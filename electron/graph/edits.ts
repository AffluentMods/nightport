// Which files each chat changed, from the steps that edit files. Such a step holds the whole text it wrote, and
// a long history has hundreds of MB of them, so each is read once: what is kept is, per chat and file, how often
// and when. From then on a build reads only the steps that came since. The first reading of a long history is
// done by a thread of its own (edits-worker.cjs). No Electron imports: the tool server builds the graph too.
import type { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { type Op, atOnce, inSlices, named } from '../slices';
import { fromSqlUtc } from '../vault/markdown';
import { editedPaths, isNoiseFile, relInside } from './build';
import worker from './edits-worker.cjs?raw';

const EDIT_TOOLS = [
  'Edit',
  'Write',
  'MultiEdit',
  'NotebookEdit',
  'apply_patch',
  'file_change',
  'edit_file',
  'write_file',
  'replace',
];
const IS_EDIT = `tool IN (${EDIT_TOOLS.map((t) => `'${t}'`).join(', ')})`;

/** One file a chat changed, over all its steps. */
export interface FileEdits {
  /** As the first step named it. */
  file: string;
  n: number;
  /** Its first and its newest step, and when that one was (a SQLite UTC time). */
  first: number;
  last: number;
  at: string;
}
type Files = ReadonlyMap<string, FileEdits>;

interface ChatEdits {
  /** The chat's newest step when this was read, and how many it had: any tool, not only edits. */
  last: number;
  n: number;
  /** What tells that step from another one: SQLite gives the number of a step that was taken back out again. */
  stamp: string;
  files: Files;
}

/** Steps of a chat that are still to be read: those after `had`, up to `last`. */
interface Unread {
  chat: number;
  last: number;
  n: number;
  /** Of its newest step, as the table was when it was held against `had`. */
  stamp: string;
  had: ChatEdits | undefined;
}

/** The table of steps at one moment, and the chats that were shown then. */
interface Table {
  top: number;
  stamp: string;
  n: number;
  shown: ReadonlySet<number>;
}

interface Kept {
  chats: Map<number, ChatEdits>;
  /** The table when the chats were last held against it. While its newest step is there, no number was given out again. */
  held: Table | null;
  /** The same, once all that was unread then had been read. */
  read: Table | null;
}

const kept = new WeakMap<DatabaseSync, Kept>();
function keptFor(db: DatabaseSync): Kept {
  let k = kept.get(db);
  if (!k) kept.set(db, (k = { chats: new Map(), held: null, read: null }));
  return k;
}

const stampOf = (db: DatabaseSync, id: number): string =>
  JSON.stringify(
    db.prepare('SELECT chat_id, tool, tool_use_id, created_at FROM tool_events WHERE id = ?').get(id) ?? null,
  );

const stepsUpTo = (db: DatabaseSync, chat: number, id: number): number =>
  (db.prepare('SELECT COUNT(*) AS n FROM tool_events WHERE chat_id = ? AND id <= ?').get(chat, id) as { n: number }).n;

function tableNow(db: DatabaseSync): Table {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM tool_events').get() as { n: number };
  const top = (db.prepare('SELECT MAX(id) AS id FROM tool_events').get() as { id: number | null }).id ?? 0;
  // Only the chats the graph shows are read.
  const shown = db
    .prepare(
      `SELECT c.id FROM chats c JOIN projects p ON p.id = c.project_id AND p.archived_at IS NULL
        WHERE c.archived_at IS NULL AND c.temp = 0`,
    )
    .all() as { id: number }[];
  return { top, stamp: stampOf(db, top), n, shown: new Set(shown.map((c) => c.id)) };
}

/**
 * Holds what is kept against the table. What is no longer right is forgotten (steps taken back, a chat that is
 * gone), and the answer is what is left to read. Indexes tell, without a look at what the steps were given.
 */
function behind(db: DatabaseSync): Unread[] {
  const k = keptFor(db);
  const now = tableNow(db);
  const { read, held } = k;
  // The usual case right after a reading: nothing was added, and nothing taken out either, or there would be fewer.
  if (
    read &&
    read.top === now.top &&
    read.stamp === now.stamp &&
    read.n === now.n &&
    [...now.shown].every((c) => read.shown.has(c))
  )
    return [];
  const reused = held !== null && stampOf(db, held.top) !== held.stamp;
  const rows = db
    .prepare('SELECT chat_id AS chat, MAX(id) AS last, COUNT(*) AS n FROM tool_events GROUP BY chat_id')
    .all() as { chat: number; last: number; n: number }[];
  const chats = new Map<number, ChatEdits>();
  const unread: Unread[] = [];
  for (const row of rows) {
    if (!now.shown.has(row.chat)) continue;
    let had = k.chats.get(row.chat);
    if (had && reused && stampOf(db, had.last) !== had.stamp) had = undefined;
    const same = had?.last === row.last && had.n === row.n;
    // Only added to since: all it had is still there.
    if (had && !same && (row.last <= had.last || stepsUpTo(db, row.chat, had.last) !== had.n)) had = undefined;
    if (had) chats.set(row.chat, had);
    if (!same) unread.push({ ...row, stamp: stampOf(db, row.last), had });
  }
  k.chats = chats;
  k.held = now;
  k.read = null;
  return unread;
}

/** Keeps what was read, unless steps were taken back meanwhile: then the next look at the table finds it unread. */
function keep(db: DatabaseSync, u: Unread, files: Files): void {
  if (stampOf(db, u.last) !== u.stamp || stepsUpTo(db, u.chat, u.last) !== u.n) return;
  keptFor(db).chats.set(u.chat, { last: u.last, n: u.n, stamp: u.stamp, files });
}

/** Nothing is unread, as of the last look at the table. */
function through(db: DatabaseSync, held: Table | null, unread: readonly Unread[]): void {
  const k = keptFor(db);
  if (k.held === held && unread.every((u) => k.chats.get(u.chat)?.last === u.last)) k.read = held;
}

/** Adds one step's files to a chat's. */
function add(files: Map<string, FileEdits>, paths: readonly string[], id: number, at: string): void {
  for (const file of paths) {
    const f = files.get(file);
    if (!f) files.set(file, { file, n: 1, first: id, last: id, at });
    else files.set(file, { ...f, n: f.n + 1, ...(at >= f.at ? { last: id, at } : {}) });
  }
}

/** From this many steps on, the numbers of the ones that edit files are looked up first: the others are left alone. */
const MANY = 200;

function* readSteps(db: DatabaseSync, unread: readonly Unread[]): Generator<void> {
  let edits: Set<number> | undefined;
  const step = db.prepare(
    `SELECT tool, input, created_at AS at FROM tool_events WHERE id = ? AND chat_id = ? AND ${IS_EDIT}`,
  );
  for (const u of unread) {
    const files = new Map(u.had?.files);
    let steps = db
      .prepare('SELECT id FROM tool_events WHERE chat_id = ? AND id > ? AND id <= ? ORDER BY id')
      .all(u.chat, u.had?.last ?? 0, u.last) as { id: number }[];
    if (steps.length > MANY) {
      const known = (edits ??= editSteps(db));
      steps = steps.filter((s) => known.has(s.id));
    }
    for (const { id } of steps) {
      const s = step.get(id, u.chat) as { tool: string; input: string; at: string } | undefined;
      if (s) add(files, editedPaths(s.tool, s.input), id, s.at);
      yield;
    }
    keep(db, u, files);
  }
}

/** The numbers of all steps that edit files, from their index. */
const editSteps = (db: DatabaseSync): Set<number> =>
  new Set(
    JSON.parse(
      (db.prepare(`SELECT json_group_array(id) AS ids FROM tool_events WHERE ${IS_EDIT}`).get() as { ids: string }).ids,
    ) as number[],
  );

/**
 * Every shown chat's files, as the table is now (one put away since may still be among them). What wasn't
 * read before is read here.
 */
export function chatEdits(db: DatabaseSync): ReadonlyMap<number, { files: Files }> {
  const unread = behind(db);
  atOnce(readSteps(db, unread));
  const k = keptFor(db);
  through(db, k.held, unread);
  return k.chats;
}

/** A file of a project, and what one chat did to it. */
export interface PlacedFile {
  /** Its path in the project, as it is written and in small letters. */
  rel: string;
  key: string;
  n: number;
  first: number;
  last: number;
  /** When its newest step was, in ms. */
  time: number;
}

/** Where the files that steps named are in a project's folder; null for one the graph doesn't show. */
const places = new Map<string, Map<string, string | null>>();
/** What came out of a chat's files, for as long as the chat changes no more. */
const placed = new WeakMap<Files, { root: string; files: PlacedFile[] }>();

/** A chat's files that are in its project: one named in two ways (from the root, or in full) is one. */
export const placedFiles = (root: string, files: Files): readonly PlacedFile[] => atOnce(placing(root, files));

function* placing(root: string, files: Files): Generator<void, readonly PlacedFile[]> {
  const had = placed.get(files);
  if (had?.root === root) return had.files;
  let known = places.get(root);
  if (!known) places.set(root, (known = new Map()));
  const out = new Map<string, PlacedFile>();
  for (const f of files.values()) {
    let rel = known.get(f.file);
    if (rel === undefined) {
      rel = relInside(root, f.file);
      if (rel && isNoiseFile(rel)) rel = null;
      known.set(f.file, rel);
      yield;
    }
    if (!rel) continue;
    const key = rel.toLowerCase();
    const time = fromSqlUtc(f.at).getTime();
    const p = out.get(key);
    if (!p) {
      out.set(key, { rel, key, n: f.n, first: f.first, last: f.last, time });
      continue;
    }
    p.n += f.n;
    if (f.first < p.first) Object.assign(p, { rel, first: f.first });
    if (time > p.time || (time === p.time && f.last > p.last)) Object.assign(p, { time, last: f.last });
  }
  const list = [...out.values()];
  placed.set(files, { root, files: list });
  return list;
}

/** Finds the places of each chat's files ahead of the build: the first time that is thousands of paths. */
function* placeAhead(db: DatabaseSync): Generator<void> {
  const rows = db.prepare('SELECT c.id, p.path FROM chats c JOIN projects p ON p.id = c.project_id').all() as {
    id: number;
    path: string;
  }[];
  for (const { id, path } of rows) {
    const had = keptFor(db).chats.get(id);
    if (had && path) yield* placing(path, had.files);
  }
}

/** From this many unread steps on, a thread of its own reads them. */
const APART = 2000;

/** Reads ahead what the next build would have to, without holding up the window. */
export async function readEdits(db: DatabaseSync, op?: Op): Promise<void> {
  let unread = named(op, 'graph:read', () => behind(db));
  const file = db.location();
  if (file && unread.reduce((n, u) => n + u.n - (u.had?.n ?? 0), 0) >= APART) {
    await readInThread(db, file, unread);
    // All of it, unless the thread failed, or steps came or went meanwhile.
    unread = named(op, 'graph:read', () => behind(db));
  }
  const { held } = keptFor(db);
  await inSlices(readSteps(db, unread), 'graph:read', op);
  through(db, held, unread);
  await inSlices(placeAhead(db), 'graph:read', op);
}

function readInThread(db: DatabaseSync, file: string, unread: readonly Unread[]): Promise<void> {
  return new Promise((done) => {
    const byChat = new Map(unread.map((u) => [u.chat, u]));
    let thread: Worker;
    try {
      thread = new Worker(worker, {
        eval: true,
        workerData: {
          file,
          isEdit: IS_EDIT,
          jobs: unread.map((u) => ({ chat: u.chat, after: u.had?.last ?? 0, last: u.last })),
        },
      });
    } catch {
      return done();
    }
    thread.unref();
    // It ends by itself. Whatever it couldn't read is read here, a little at a time.
    thread.once('error', () => done());
    thread.once('exit', () => done());
    thread.on('message', (m: { chat: number; n: number; files: FileEdits[] }) => {
      const u = byChat.get(m.chat);
      // The database is closed on the way out. And the thread doesn't see what isn't committed yet.
      if (!u || !db.isOpen || m.n !== u.n) return;
      const files = new Map(u.had?.files);
      for (const f of m.files) {
        const was = files.get(f.file);
        files.set(f.file, was ? { ...(f.at >= was.at ? f : was), n: was.n + f.n, first: was.first } : f);
      }
      keep(db, u, files);
    });
  });
}
