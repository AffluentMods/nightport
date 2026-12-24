// Which data folder an edition uses, and the one-way move from the private edition to the public
// one. Each data folder says which edition it belongs to, in a small marker file.
// Both editions use the same plain folder names. Where a folder with those names holds the private
// edition's data (only where a private build ran), the public edition takes it over the first time
// it starts: it copies the folder to a dated backup beside it, and only then marks it public.
// Nothing in it is rewritten or removed, so a private build opened on it later finds everything it
// had. If the private build has it open, or the backup can't be made, nothing changes and the
// public edition doesn't start, so the data is never split between two folders. A plain folder with
// app data and no marker is the private edition's (the public edition always marks its own). No
// Electron imports, so it can be tested on plain Node.
import {
  closeSync,
  cpSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readlinkSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import type { Edition } from './shared/profiles';

export const EDITION_MARKER = 'edition.json';

/** What a data folder's marker says. */
export interface EditionMarker {
  edition: Edition;
  /** It was the private edition's until the public one took it over. */
  from?: 'private';
  /** When it was taken over (ISO). */
  movedAt?: string;
  /** Where the copy made just before is. */
  backup?: string;
  /** The person has been told about the move. */
  noticeSeen?: boolean;
}

function readMarker(dir: string): EditionMarker | null {
  try {
    const parsed = JSON.parse(readFileSync(path.join(dir, EDITION_MARKER), 'utf8')) as Partial<EditionMarker>;
    if (parsed.edition === 'public' || parsed.edition === 'private') return parsed as EditionMarker;
  } catch {
    // No marker, or not one we can read.
  }
  return null;
}

/** The marker of a data folder, or null if it has none. */
export const editionMarker = readMarker;

/** The edition a data folder belongs to: from its marker; a folder with app data but none is private's. */
export function folderEdition(dir: string, appMarker: string): Edition | null {
  const marker = readMarker(dir);
  if (marker) return marker.edition;
  return existsSync(path.join(dir, appMarker)) ? 'private' : null;
}

/**
 * Whether a folder holds something the person made: a chat, a connection or a model profile in its
 * database. A database that was only opened (made and set up, nothing in it) doesn't count. One
 * that can't be read counts, so it is never set aside by mistake.
 */
export function hasOwnData(dir: string, appMarker: string): boolean {
  const file = path.join(dir, appMarker);
  if (!existsSync(file)) return false;
  try {
    if (statSync(file).size === 0) return false;
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      const tables = new Set(
        (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map(
          (t) => t.name,
        ),
      );
      for (const t of ['chats', 'connections', 'model_profiles'])
        if (tables.has(t) && db.prepare(`SELECT 1 FROM ${t} LIMIT 1`).get()) return true;
      return false;
    } finally {
      db.close();
    }
  } catch {
    return true;
  }
}

/** Writes the edition marker whole or not at all: a crash mid-write never leaves half a file. */
function writeMarker(dir: string, marker: object): void {
  const file = path.join(dir, EDITION_MARKER);
  const temp = `${file}.tmp`;
  writeFileSync(temp, `${JSON.stringify(marker)}\n`);
  renameSync(temp, file);
}

/** Marks a data folder with its edition, once. */
export function markEdition(dir: string, edition: Edition): void {
  if (existsSync(path.join(dir, EDITION_MARKER))) return;
  try {
    writeMarker(dir, { edition });
  } catch {
    // A read-only data folder: the next start tries again.
  }
}

// ---- The move from the private edition to the public one ----

/**
 * What is left out of the backup: logs, and what Chromium makes again by itself (caches, crash
 * reports, its own single-instance files). Everything else is copied, the key that the saved
 * secrets are sealed with ("Local State") among it.
 */
const NOT_BACKED_UP = new Set([
  'logs',
  'Cache',
  'Code Cache',
  'GPUCache',
  'DawnGraphiteCache',
  'DawnWebGPUCache',
  'GrShaderCache',
  'ShaderCache',
  'Crashpad',
  'blob_storage',
  'component_crx_cache',
  'lockfile',
  'SingletonLock',
  'SingletonCookie',
  'SingletonSocket',
]);

/** `2026-12-11 0915 07`, in local time: sorts by date and is a plain folder name. */
function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())} ${p(d.getSeconds())}`;
}

/**
 * Copies a data folder to `dest`: the database through SQLite itself (a consistent copy even while
 * another Nightport has it open, its -wal and -shm folded in), every other file as it is. Throws if
 * anything can't be copied or the copied database doesn't check out; `dest` is removed then.
 */
export function backupDataFolder(src: string, dest: string, appMarker: string): void {
  if (existsSync(dest)) throw new Error(`There is already something at ${dest}.`);
  mkdirSync(dest, { recursive: true });
  try {
    const dbNames = new Set([appMarker, `${appMarker}-wal`, `${appMarker}-shm`, `${appMarker}-journal`]);
    cpSync(src, dest, {
      recursive: true,
      // A link (a worktree's junction, say) is copied as a link, never followed.
      verbatimSymlinks: true,
      filter: (from) => {
        const rel = path.relative(src, from);
        if (!rel) return true;
        const top = rel.split(path.sep)[0]!;
        return !(NOT_BACKED_UP.has(top) || (rel === top && dbNames.has(top)));
      },
    });
    const dbFile = path.join(src, appMarker);
    if (existsSync(dbFile)) {
      const out = path.join(dest, appMarker);
      const db = new DatabaseSync(dbFile);
      try {
        db.prepare('VACUUM INTO ?').run(out);
      } finally {
        db.close();
      }
      // The copy must open and be whole before it counts as a backup.
      const copy = new DatabaseSync(out, { readOnly: true });
      try {
        const check = copy.prepare('PRAGMA quick_check').get() as Record<string, unknown> | undefined;
        if (!check || Object.values(check)[0] !== 'ok') throw new Error('The copied database did not check out.');
      } finally {
        copy.close();
      }
    }
  } catch (e) {
    rmSync(dest, { recursive: true, force: true });
    throw e;
  }
}

export interface MoveResult {
  /** The folder is the public edition's now. */
  moved: boolean;
  /** Where the copy made first is. */
  backup: string | null;
  /** Why it wasn't moved, in plain words. */
  problem: string | null;
}

/**
 * Whether a Nightport (or anything Electron) has this data folder open right now. On Windows,
 * Chromium keeps a "lockfile" in it open for as long as it runs, shared for reading only, so it can't
 * be opened for writing; it goes when the app closes, a crash included. Elsewhere "SingletonLock"
 * names the process that holds it.
 */
export function folderInUse(dir: string): boolean {
  if (process.platform === 'win32') {
    const lock = path.join(dir, 'lockfile');
    if (!existsSync(lock)) return false;
    try {
      closeSync(openSync(lock, 'r+'));
      return false;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      return code === 'EBUSY' || code === 'EPERM' || code === 'EACCES';
    }
  }
  try {
    const target = readlinkSync(path.join(dir, 'SingletonLock'));
    const pid = Number(target.slice(target.lastIndexOf('-') + 1));
    if (!Number.isInteger(pid) || pid <= 0) return false;
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Takes a private edition's data folder over for the public edition: a backup beside it first,
 * then the marker. Nothing else in the folder is touched. If the private build has it open, or the
 * backup can't be made, the folder is left exactly as it was.
 */
export function moveFromPrivate(
  dir: string,
  appMarker: string,
  now: () => Date = () => new Date(),
  backup: typeof backupDataFolder = backupDataFolder,
  inUse: (dir: string) => boolean = folderInUse,
): MoveResult {
  if (inUse(dir))
    return {
      moved: false,
      backup: null,
      problem:
        'Your data from the private build is still open in the private Nightport. Close it, then start this one again to bring your data over. Nothing was changed.',
    };
  const at = now();
  const dest = path.join(path.dirname(dir), `${path.basename(dir)} backup ${stamp(at)}`);
  try {
    backup(dir, dest, appMarker);
  } catch (e) {
    return {
      moved: false,
      backup: null,
      problem: `Your data from the private build was not brought over, because a backup of it could not be made first: ${e instanceof Error ? e.message : String(e)}. Nothing was changed. Fix that (free some disk space, say), then start Nightport again.`,
    };
  }
  const marker: EditionMarker = { edition: 'public', from: 'private', movedAt: at.toISOString(), backup: dest };
  try {
    writeMarker(dir, marker);
  } catch (e) {
    return {
      moved: false,
      backup: dest,
      problem: `Your data from the private build was not brought over: its folder could not be written to (${e instanceof Error ? e.message : String(e)}). Nothing in it was changed, and a backup is in ${dest}.`,
    };
  }
  return { moved: true, backup: dest, problem: null };
}

export interface FolderChoice {
  /** The folder name to use under the app data folder. */
  name: string;
  /** Set when this start moved the private edition's data over, or tried to. When it tried and could
   * not, the app must not start: starting elsewhere would leave the person's data split in two. */
  move: MoveResult | null;
}

/**
 * The folder name to use, "Nightport" or "Nightport-dev" as `base`. The private edition always uses
 * `base`. The public edition uses it too: if it holds the private edition's data and the public
 * edition has none of its own yet (no "<base> Public", or one with nothing made in it), that data is
 * moved over first (moveFromPrivate). Where the public edition already has data of its own in
 * "<base> Public" (made by a public build from before this move existed), that is used, and the
 * private data is left alone. An empty "<base> Public" is left where it is, untouched.
 */
export function chooseDataFolder(
  edition: Edition,
  appData: string,
  base: string,
  appMarker: string,
  move: (dir: string) => MoveResult = (dir) => moveFromPrivate(dir, appMarker),
): FolderChoice {
  if (edition === 'private') return { name: base, move: null };
  const own = path.join(appData, base);
  if (folderEdition(own, appMarker) !== 'private') return { name: base, move: null };
  const publicName = `${base} Public`;
  // Data the public edition already made for itself is never merged with or swapped for anything.
  if (hasOwnData(path.join(appData, publicName), appMarker)) return { name: publicName, move: null };
  return { name: base, move: move(own) };
}

/**
 * The same, for a data folder given outright (a test run's own folder): the public edition takes a
 * private one over in place.
 */
export function adoptInPlace(
  edition: Edition,
  dir: string,
  appMarker: string,
  move: (dir: string) => MoveResult = (d) => moveFromPrivate(d, appMarker),
): MoveResult | null {
  if (edition !== 'public' || folderEdition(dir, appMarker) !== 'private') return null;
  return move(dir);
}

/** What to tell the person once, after a move: null when there is nothing (left) to say. */
export function moveNotice(dir: string): { backup: string } | null {
  const marker = readMarker(dir);
  if (marker?.edition !== 'public' || marker.from !== 'private' || marker.noticeSeen || !marker.backup) return null;
  return { backup: marker.backup };
}

/** The person has seen the notice: it isn't shown again. */
export function markMoveNoticeSeen(dir: string): void {
  const marker = readMarker(dir);
  if (!marker || marker.noticeSeen) return;
  try {
    writeMarker(dir, { ...marker, noticeSeen: true });
  } catch {
    // Shown again next time, at worst.
  }
}
