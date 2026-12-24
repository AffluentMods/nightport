// What the graph reads out of each note, kept between builds: reading every note's links and words
// again took seconds on a large vault, and only a few notes change from one build to the next. A note's
// text is fetched only when its time or size says that it changed, as the index itself tells.
import type { DatabaseSync } from 'node:sqlite';
import { type Op, inSlices } from '../slices';
import { countAhead } from '../store/chat-stats';
import { countWords, linkTargets, tagsOf, withoutCode } from '../vault/links';
import { parseFrontMatter } from '../vault/markdown';
import { leadOf } from './build';
import { readEdits } from './edits';

export interface NoteFacts {
  words: number;
  lead: string;
  targets: string[];
  tags: string[];
}

export interface NoteStamp {
  id: number;
  path: string;
  mtime_ms: number;
  size: number;
}

const kept = new WeakMap<DatabaseSync, Map<string, { stamp: string; facts: NoteFacts }>>();

function notesFor(db: DatabaseSync) {
  let notes = kept.get(db);
  if (!notes) kept.set(db, (notes = new Map()));
  return notes;
}

function readNote(text: string): NoteFacts {
  const { props, body } = parseFrontMatter(text);
  return {
    words: countWords(text),
    lead: leadOf(text),
    targets: [...new Set(linkTargets(props, body))],
    tags: tagsOf(props, withoutCode(body)),
  };
}

export function noteFacts(db: DatabaseSync, n: NoteStamp): NoteFacts {
  const notes = notesFor(db);
  const stamp = `${n.mtime_ms}:${n.size}`;
  const hit = notes.get(n.path);
  if (hit?.stamp === stamp) return hit.facts;
  const row = db.prepare('SELECT text FROM vault_files WHERE id = ?').get(n.id) as { text: string } | undefined;
  // Gone since it was listed: the tool server reads while Nightport itself writes.
  if (!row) return readNote('');
  const facts = readNote(row.text);
  notes.set(n.path, { stamp, facts });
  return facts;
}

/** Drops what belongs to notes that are gone. */
export function keepNotes(db: DatabaseSync, paths: readonly string[]): void {
  const notes = notesFor(db);
  if (notes.size <= paths.length) return;
  const live = new Set(paths);
  for (const p of notes.keys()) if (!live.has(p)) notes.delete(p);
}

function* readNotes(db: DatabaseSync): Generator<void> {
  const rows = db.prepare('SELECT id FROM vault_files').all() as { id: number }[];
  const one = db.prepare('SELECT id, path, mtime_ms, size FROM vault_files WHERE id = ?');
  for (const { id } of rows) {
    // As it is now: notes come and go between two of these.
    const n = one.get(id) as unknown as NoteStamp | undefined;
    if (n) noteFacts(db, n);
    yield;
  }
}

const warming = new WeakMap<DatabaseSync, Promise<void>>();

/**
 * Reads the notes, the messages and the edits the next build would have to, a little at a time, so the
 * window keeps answering while a large vault and a long history are read for the first time.
 */
export function warmGraph(db: DatabaseSync, op?: Op): Promise<void> {
  const running = warming.get(db);
  if (running) return running;
  const run = (async () => {
    await inSlices(readNotes(db), 'graph:read', op);
    await inSlices(countAhead(db), 'graph:read', op);
    await readEdits(db, op);
  })().finally(() => warming.delete(db));
  warming.set(db, run);
  return run;
}
