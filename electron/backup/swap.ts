// Putting a prepared backup in place, at a start, before anything of Nightport's has the database open. What was
// there is moved, not deleted, and each step is written down before it is taken: a start that finds one half done
// (a crash, the power) moves everything back. Only once the window has loaded with the new data does it count.
// No Electron imports.
import {
  closeSync,
  copyFileSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { randomInt } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import type { BackupOff, BackupPutBack } from '../shared/types';
import { absOf } from '../vault/layout';
import type { ReadyNote } from './engine';
import { isNoteRel, readIfThere, sha256, staysInside } from './notes';
import { HERE_TABLES, asHere, settingRule } from './rules';

/** In the data folder: the state, and beside it `ready` with new.db and notes. */
export const PUT_BACK = 'put-back';
export const READY = 'ready';
/** Pictures of proofs, a folder for each (games/service.ts). A start removes those the database doesn't name. */
const PROOFS = 'game-proofs';
/** The copies an undo takes files from (electron/undo). They go by a message's number, and those come again. */
const UNDO_COPIES = 'undo';
/** How many copies of what was here before are kept. */
const KEPT = 3;
const KEPT_NAME = /^put-back-\d{8}-\d{6}-\d{3}$/;

type Phase = 'ready' | 'swapping' | 'trying' | 'undoing' | 'over';

interface NoteState extends ReadyNote {
  /** Whether there was one of this name before. */
  had: boolean;
}

interface State {
  v: 1;
  phase: Phase;
  /** The backup's file name, and when it was made: for the words afterwards. */
  name: string;
  made: string | null;
  off: BackupOff;
  notes: NoteState[];
  /** Written in the head of the new database, to tell it from the one that was there. */
  mark: number;
  /** The folder in `backups` with what was there. */
  kept: string;
  /** Which of the database's files were there. */
  had: { db: boolean; wal: boolean; shm: boolean };
  /** Folders of the data folder that belong to what was there: they go with its copy. */
  aside: string[];
  result: BackupPutBack | null;
}

export interface SwapPlace {
  userData: string;
  dbFile: string;
  vaultRoot: string;
  /** For a test: called before each step, and may throw there. */
  step?: (name: string) => void;
  /** For a test: another disk. */
  rename?: (from: string, to: string) => void;
}

const stateFile = (userData: string) => path.join(userData, PUT_BACK, 'state.json');
const readyDir = (userData: string) => path.join(userData, PUT_BACK, READY);
const keptDir = (p: SwapPlace, s: State) => path.join(p.userData, 'backups', s.kept);

/** On the disk, not only on its way there. */
function settle(file: string): void {
  const fd = openSync(file, 'r+');
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function write(userData: string, s: State): void {
  const file = stateFile(userData);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(`${file}.new`, JSON.stringify(s), 'utf8');
  settle(`${file}.new`);
  renameSync(`${file}.new`, file);
}

function read(userData: string): State | null {
  const text = readIfThere(stateFile(userData))?.toString('utf8');
  if (!text) return null;
  try {
    const s = JSON.parse(text) as State;
    return s.v === 1 ? s : null;
  } catch {
    return null;
  }
}

/** Windows refuses while a virus scanner or an index looks at a file: for a moment, so it is tried again. */
function patiently(move: () => void): void {
  for (let tries = 0; ; tries++)
    try {
      return move();
    } catch (e) {
      if (tries === 15 || !['EBUSY', 'EPERM', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
}

/** Moves a file, also to another disk, where it gets its name only when it is whole. */
function move(p: SwapPlace, from: string, to: string): void {
  mkdirSync(path.dirname(to), { recursive: true });
  try {
    patiently(() => (p.rename ?? renameSync)(from, to));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EXDEV') throw e;
    const part = to + PART;
    copyFileSync(from, part);
    settle(part);
    p.step?.(`copied-${path.basename(from)}`);
    patiently(() => renameSync(part, to));
    p.step?.(`named-${path.basename(from)}`);
    patiently(() => rmSync(from));
  }
}
const PART = '.np-part';

const SUFFIXES = [
  ['', 'db'],
  ['-wal', 'wal'],
  ['-shm', 'shm'],
] as const;

/** Writes down that the next start puts this in place. Its files are in `ready` already. */
export function makeReady(
  userData: string,
  about: { name: string; made: string | null; off: BackupOff; notes: ReadyNote[] },
  now = new Date(),
): void {
  const dir = readyDir(userData);
  settle(path.join(dir, 'new.db'));
  for (const n of about.notes) settle(path.join(dir, 'notes', String(n.n)));
  const stamp = now.toISOString().replace(/[-:]/g, '').replace('T', '-').replace('.', '-').replace('Z', '');
  write(userData, {
    v: 1,
    phase: 'ready',
    name: about.name,
    made: about.made,
    off: about.off,
    notes: about.notes.map((n) => ({ ...n, had: false })),
    mark: randomInt(1, 0x7fffffff),
    kept: `put-back-${stamp}`,
    had: { db: false, wal: false, shm: false },
    aside: [],
    result: null,
  });
}

/**
 * At a start, before the database is opened. Finishes or undoes what was begun. True: the database is the one
 * from the backup, on trial until `confirm`; when it can't be opened, `undo`. Only one Nightport at a time comes here
 * and stays until it ends: main.ts takes the lock for the data folder first.
 */
export function atStart(p: SwapPlace): boolean {
  const s = read(p.userData);
  if (!s || s.phase === 'over') {
    clean(p.userData);
    return false;
  }
  if (s.phase !== 'ready') {
    undo(p, 'Nightport stopped before it was finished.');
    return false;
  }
  try {
    mkdirSync(p.vaultRoot, { recursive: true });
    s.aside = bringOver(p, s.mark);
    for (const [suffix, k] of SUFFIXES) s.had[k] = existsSync(p.dbFile + suffix);
    for (const n of s.notes) {
      if (!isNoteRel(n.rel) || !staysInside(p.vaultRoot, n.rel)) throw new Error('A note would be outside its folder.');
      n.had = existsSync(absOf(p.vaultRoot, n.rel));
    }
    s.phase = 'swapping';
    write(p.userData, s);
  } catch (e) {
    notBegun(p, s, words(e));
    return false;
  }
  try {
    const kept = keptDir(p, s);
    for (const [suffix, k] of SUFFIXES) {
      if (!s.had[k]) continue;
      p.step?.(`keep${suffix || '-db'}`);
      // Another program that had it open took these two away as it closed.
      if (suffix && !existsSync(p.dbFile + suffix)) continue;
      move(p, p.dbFile + suffix, path.join(kept, path.basename(p.dbFile) + suffix));
    }
    p.step?.('place-db');
    move(p, path.join(readyDir(p.userData), 'new.db'), p.dbFile);
    for (const n of s.notes) {
      const at = absOf(p.vaultRoot, n.rel);
      p.step?.(`keep-note-${n.n}`);
      if (n.had) move(p, at, path.join(kept, 'notes', n.rel));
      p.step?.(`place-note-${n.n}`);
      move(p, path.join(readyDir(p.userData), 'notes', String(n.n)), at);
    }
    for (const rel of s.aside) {
      p.step?.(`keep-${rel}`);
      move(p, path.join(p.userData, rel), path.join(kept, rel));
    }
    p.step?.('trying');
    s.phase = 'trying';
    write(p.userData, s);
    return true;
  } catch (e) {
    undo(p, words(e));
    return false;
  }
}

/** Nothing was moved yet: what was prepared goes, and the reason is kept, if the disk takes it. */
function notBegun(p: SwapPlace, s: State, reason: string): void {
  try {
    over(p, s, { ok: false, reason });
  } catch {
    // A full disk. It must not be begun again at each start, nor keep Nightport from opening.
    rmSync(stateFile(p.userData), { force: true });
    clean(p.userData);
  }
}

/** Whether a database is the one from the backup, by the mark in its head (bytes 68 to 71, application_id). */
function isNew(file: string, mark: number): boolean {
  const fd = openSync(file, 'r');
  try {
    const head = Buffer.alloc(72);
    return readSync(fd, head, 0, 72, 0) === 72 && head.readUInt32BE(68) === mark;
  } finally {
    closeSync(fd);
  }
}

const words = (e: unknown) => {
  const err = e as NodeJS.ErrnoException;
  if (err.code === 'ENOSPC') return 'The disk is full.';
  if (err.code === 'EBUSY' || err.code === 'EPERM' || err.code === 'EACCES')
    return 'Another program has one of the files open.';
  return e instanceof Error ? e.message : String(e);
};

/**
 * Between preparing and now, pairings and the like went on: as they are at this moment, once more. Returns the
 * folders that belong to the database as it is now, and not to the new one.
 */
function bringOver(p: SwapPlace, mark: number): string[] {
  p.step?.('bring-over');
  const fresh = path.join(readyDir(p.userData), 'new.db');
  if (!existsSync(fresh)) throw new Error('What was prepared is gone.');
  const db = new DatabaseSync(fresh, { enableForeignKeyConstraints: false });
  try {
    db.exec(`PRAGMA busy_timeout = 10000; PRAGMA application_id = ${mark}`);
    if (!existsSync(p.dbFile)) return [];
    db.prepare('ATTACH ? AS cur').run(p.dbFile);
    db.exec('BEGIN');
    for (const table of HERE_TABLES) {
      const cols = (
        db.prepare("SELECT name FROM pragma_table_info(?, 'main')").all(table) as unknown as { name: string }[]
      )
        .map((c) => `"${c.name}"`)
        .join(', ');
      db.exec(`DELETE FROM main.${table}; INSERT INTO main.${table} (${cols}) SELECT ${cols} FROM cur.${table}`);
    }
    const put = db.prepare(
      'INSERT INTO main.settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
    );
    const drop = db.prepare('DELETE FROM main.settings WHERE key = ?');
    const mine = (key: string) => settingRule(key) === 'here' || settingRule(key) === null;
    for (const s of db.prepare('SELECT key FROM main.settings').all() as { key: string }[])
      if (mine(s.key)) drop.run(s.key);
    for (const s of db.prepare('SELECT key, value FROM cur.settings').all() as { key: string; value: string }[])
      if (mine(s.key)) put.run(s.key, here(s.key, s.value));
    db.exec(`INSERT INTO main.settings (key, value)
      SELECT 'lastChatId', CAST(MAX(id) AS TEXT) FROM cur.chats WHERE id IS NOT NULL HAVING MAX(id) IS NOT NULL
      ON CONFLICT (key) DO UPDATE SET value = CAST(MAX(CAST(settings.value AS INTEGER), CAST(excluded.value AS INTEGER)) AS TEXT)`);
    db.exec('COMMIT');
    db.exec('DETACH cur');
    const ok = db.prepare('PRAGMA quick_check(1)').get() as Record<string, unknown> | undefined;
    if (!ok || Object.values(ok)[0] !== 'ok') throw new Error('What was prepared did not check out.');
    const named = new Set(
      (db.prepare('SELECT id FROM main.game_proofs').all() as { id: number }[]).map((r) => String(r.id)),
    );
    const proofs = path.join(p.userData, PROOFS);
    const made = existsSync(proofs) ? readdirSync(proofs).filter((n) => /^\d+$/.test(n) && !named.has(n)) : [];
    return [
      ...made.map((n) => `${PROOFS}/${n}`),
      ...(existsSync(path.join(p.userData, UNDO_COPIES)) ? [UNDO_COPIES] : []),
    ];
  } finally {
    db.close();
    settle(fresh);
  }
}

const here = (key: string, text: string): string => {
  try {
    return JSON.stringify(asHere(key, JSON.parse(text)));
  } catch {
    return text;
  }
};

/** It could not all be moved back. Nightport must not open anything now: the next start tries again. */
export class Stuck extends Error {
  override name = 'Stuck';
  constructor(
    readonly why: string,
    readonly kept: string,
  ) {
    super(
      'Putting a backup back did not work, and not everything could be moved back to its place yet. ' +
        `${why}\n\nNothing is lost. What you had before is in this folder:\n${kept}\n\n` +
        'Leave that folder as it is. Close other programs that may have files of Nightport open, or restart the ' +
        'computer, then open Nightport again. It goes on by itself.',
    );
  }
}

/** Moves everything back as it was. Can be begun again at any point: what is back already is left. */
export function undo(p: SwapPlace, reason: string): void {
  const s = read(p.userData);
  if (!s || s.phase === 'over' || s.phase === 'ready') return;
  try {
    goBack(p, s, reason);
  } catch (e) {
    throw new Stuck(words(e), keptDir(p, s));
  }
}

function goBack(p: SwapPlace, s: State, reason: string): void {
  s.phase = 'undoing';
  write(p.userData, s);
  const kept = keptDir(p, s);
  const old = (suffix: string) => path.join(kept, path.basename(p.dbFile) + suffix);
  if (s.had.db && !existsSync(old(''))) {
    // Neither: never an empty Nightport in its place.
    if (!existsSync(p.dbFile)) throw new Error('The database is not in the folder it was kept in.');
    if (isNew(p.dbFile, s.mark)) {
      // Somebody took away what was there before. What came from the backup was checked and is whole: it stays.
      over(p, s, { ok: true, reason: 'What was here before is gone from the folder it was kept in.' });
      return;
    }
  }
  // Files of the new database that the old one had none of. If it had one, that is moved over it.
  for (const [suffix, k] of SUFFIXES) {
    if (k === 'db' || s.had[k]) continue;
    p.step?.(`undo-drop${suffix}`);
    rmSync(p.dbFile + suffix, { force: true });
  }
  for (const [suffix, k] of SUFFIXES) {
    p.step?.(`undo${suffix || '-db'}`);
    if (s.had[k] && existsSync(old(suffix))) move(p, old(suffix), p.dbFile + suffix);
  }
  if (!s.had.db) rmSync(p.dbFile, { force: true });
  for (const n of s.notes) {
    p.step?.(`undo-note-${n.n}`);
    const at = absOf(p.vaultRoot, n.rel);
    const was = path.join(kept, 'notes', n.rel);
    if (staysInside(p.vaultRoot, n.rel)) rmSync(at + PART, { force: true });
    if (n.had) {
      if (existsSync(was)) move(p, was, at);
    } else {
      // Only the one that was put there: not one written since.
      const there = staysInside(p.vaultRoot, n.rel) ? readIfThere(at) : null;
      if (there && sha256(there) === n.sha256) rmSync(at, { force: true });
    }
  }
  for (const rel of s.aside) {
    p.step?.(`undo-${rel}`);
    const was = path.join(kept, rel);
    if (!existsSync(was)) continue;
    // The start on trial may have made one of its own. What is kept is whole: it was moved there in one step.
    rmSync(path.join(p.userData, rel), { recursive: true, force: true });
    move(p, was, path.join(p.userData, rel));
  }
  rmSync(kept, { recursive: true, force: true });
  over(p, s, { ok: false, reason });
}

/** The window has loaded with the new data: it stays. */
export function confirm(p: SwapPlace): void {
  const s = read(p.userData);
  if (s?.phase !== 'trying') return;
  over(p, s, { ok: true, reason: null });
  const dir = path.join(p.userData, 'backups');
  const old = existsSync(dir)
    ? readdirSync(dir)
        .filter((n) => KEPT_NAME.test(n))
        .sort()
    : [];
  for (const n of old.slice(0, Math.max(0, old.length - KEPT)))
    rmSync(path.join(dir, n), { recursive: true, force: true });
}

function over(p: SwapPlace, s: State, how: { ok: boolean; reason: string | null }): void {
  s.phase = 'over';
  s.result = {
    ...how,
    name: s.name,
    made: s.made,
    at: new Date().toISOString(),
    kept: how.ok && !how.reason ? keptDir(p, s) : null,
    off: how.ok ? s.off : null,
  };
  s.notes = [];
  write(p.userData, s);
  clean(p.userData);
}

/** Whatever a run that stopped left behind; never the state. */
function clean(userData: string): void {
  try {
    rmSync(readyDir(userData), { recursive: true, force: true });
  } catch {
    // Held by another program: the next start has another go.
  }
}

/** How the last one went, until it was seen. */
export function lastResult(userData: string): BackupPutBack | null {
  const s = read(userData);
  return s?.phase === 'over' ? s.result : null;
}

/** I read how it went. Something still to do stays. */
export function seen(userData: string): void {
  if (read(userData)?.phase === 'over') rmSync(stateFile(userData), { force: true });
}
