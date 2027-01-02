// A saved copy before every change, for every AI and in any folder, with or without Git. Copies lie one after
// another in pack files outside all projects, squeezed and encrypted; SQLite keeps what lies where. A look over a
// folder reads only what changed since the last one. Everything here waits for the disk, so it runs in a thread of
// its own (worker.ts); what touches a project's disk goes through hands.ts, which has a time limit. What it does and
// doesn't do, with its measurements: docs/UNDO.md. No Electron imports.
import { createDecipheriv, createHmac } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { zstdDecompressSync } from 'node:zlib';
import { isPhoneSecretPath } from '../link/phone-safe';
import { inTransaction } from '../store/transaction';
import { type Facts, Hands, type HandsOptions, type Job, type Listing, type Now, type Packed } from './hands';
import { onDisk, Online } from './online';
import {
  type Change,
  type Forget,
  type Kept,
  type Lines,
  type Look,
  type NotKept,
  type PlannedFile,
  type Problem,
  type ProblemCode,
  PROBLEMS,
  type Space,
  type Standing,
  type Turn,
  type Undone,
  UndoProblem,
} from './types';

const MB = 1024 * 1024;
const DAY_MS = 86_400_000;

export interface StoreOptions {
  /** 32 bytes, from the app's secret store (key.ts). */
  key: Uint8Array;
  /** Folders nobody gets a copy of, nor of anything in them: the app's own data. */
  never?: string[];
  /** Folders in those that are projects all the same. */
  except?: string[];
  days?: number;
  capBytes?: number;
  /** From this size on a file gets a second name instead of a copy. */
  big?: number;
  packSize?: number;
  /** How long one look may take. The first copy of a folder may take longer: it can be stopped. */
  lookMs?: number;
  /** How long the disk may take for one answer. */
  stallMs?: number;
  /** A command waits for a look when looks in its folder take no longer than this. */
  quickMs?: number;
  /** Room left alone on the store's drive. */
  spareBytes?: number;
  threads?: number;
  script?: HandsOptions['script'];
}

const DEFAULTS = {
  never: [] as string[],
  except: [] as string[],
  days: 30,
  capBytes: 5 * 1024 * MB,
  big: 100 * MB,
  packSize: 256 * MB,
  lookMs: 20_000,
  stallMs: 5000,
  quickMs: 300,
  spareBytes: 500 * MB,
};

/** A file as the last look found it. */
interface Row {
  name: string;
  size: number;
  mtime: number;
  ctime: number;
  /**
   * "h:<hash>" there is a copy ("h:<hash>:x": and it may be run), "l:<size>:<mtime>:<name>" a big one kept by a
   * second name for it, "s:<where to>" a link, "x:<why>:<size>:<mtime>" not kept. In a turn's changes also "-":
   * not there.
   */
  v: string;
}

interface Dir {
  id: number;
  path: string;
  /** False: nobody has seen yet what is in it, so a file in it is not a new one. */
  listed: boolean;
  files: Map<string, Row>;
}

interface Folder {
  id: number;
  dir: string;
}

interface TurnRow {
  id: number;
  folder: number;
  chat: string;
  at: number;
  ended: number | null;
  label: string;
  undoes: number | null;
  /** 0: the folder couldn't be looked over when it began. */
  whole: number;
  halfway: number;
  /** 1: it ended without a look. The next one in its folder is its last. */
  cut: number;
  /** The undo of more than one turn: from `undoes` up to this one. */
  through: number | null;
  dir: string;
}

interface Moved {
  k: string;
  file: string;
  was: string;
  now: string;
}

interface ChangeRow extends Moved {
  turn: number;
  sure: number;
  /** A file tool made it and something deleted it again, all in this turn: what was in it last. */
  lost: string | null;
}

/** One file over all the turns that are undone together: from what it was before the first to after the last. */
interface Span extends Moved {
  turn: number;
  /** A look found it, and the folder couldn't be looked over when that turn began. */
  older: boolean;
  /** A look found it, and these chats were at work too. */
  beside: string[];
  /** Somebody else changed it between two of the turns. */
  broken: boolean;
  /** Only undos did it. */
  own: boolean;
  /** The last of them was cut off in the middle. */
  halfway: boolean;
}

/** What is at one place now, and a copy of it. */
interface Seen {
  file: string;
  facts: Facts | null;
  v: string;
  /** The link that stands on the way there now: what is behind it is not this file. */
  moved?: string;
}

interface Planned extends PlannedFile, Moved {
  /** What is there, for the look right before it is changed. */
  seen: Now;
  /** Only when this link goes too. */
  needs?: string;
}

/** A file that needs a copy, or an answer why there is none. */
interface Want {
  file: string;
  facts: Facts;
  had: Row | undefined;
  v?: string;
  gone?: boolean;
}

interface Found extends Want {
  dir: string;
  name: string;
  /** What it was before this look. */
  was: string;
  /** What the list says of it until its copy is there. */
  mark: string;
}

interface Limit {
  until?: number;
  stop?: () => boolean;
}

const WIN = process.platform === 'win32';
export const fold = (p: string) => (WIN ? p.toLowerCase() : p);
const within = (root: string, p: string) =>
  p === root || p.startsWith(root.endsWith(path.sep) ? root : root + path.sep);
/** All that is below a folder comes before this. */
const AFTER_SEP = String.fromCharCode(path.sep.charCodeAt(0) + 1);
/** A turn that only says that a chat is at work there (`beside`). It is on no list. */
const BESIDE = 'beside';
/** A longer file isn't shown line by line, as with Git. */
const LONGEST = 2 * MB;
const why = (v: string | undefined) => (v?.startsWith('x:') ? (v.split(':')[1] as NotKept) : null);
const not = (reason: NotKept, facts: Facts) => `x:${reason}:${facts[0]}:${facts[1]}`;
const hashOf = (v: string) => v.slice(2, 66);
const linkTo = (to: string) => `s:${Buffer.from(to).toString('base64url')}`;
const isLink = (v: string | undefined) => v?.startsWith('s:') === true;
const targetOf = (v: string) => Buffer.from(v.slice(2), 'base64url').toString();
const NO_FACTS = [0, 0, 0, 0, 0];
/** Tried again at each look: the reason may be over. */
const AGAIN = new Set<NotKept | null>(['open', 'closed', 'slow', 'later', 'full', 'online', 'whole']);
const same = (r: Row | undefined, f: Facts) => r && r.size === f[0] && r.mtime === f[1] && r.ctime === f[2];
const codeOf = (e: unknown) => {
  const x = e as { code?: string; errcode?: number };
  // SQLite's own numbers: 13 is a full disk.
  return x.errcode === undefined ? (x.code ?? '') : (x.errcode & 255) === 13 ? 'ENOSPC' : 'EIO';
};
const isFull = (e: unknown) => ['ENOSPC', 'EDQUOT'].includes(codeOf(e));

/** Why a file could not be put back. */
const FAILED: Record<string, NotKept | 'changed'> = {
  gone: 'gone',
  ETIMEDOUT: 'slow',
  ENOSPC: 'full',
  EDQUOT: 'full',
  EOWN: 'secret',
  EPERM: 'closed',
  EACCES: 'closed',
  EROFS: 'closed',
  ELINK: 'link',
  ELOOP: 'link',
  ECHANGED: 'changed',
  ENOTEMPTY: 'taken',
  EEXIST: 'taken',
  ENOTDIR: 'taken',
  EISDIR: 'taken',
};

/** A planned file without what only the store needs. */
const shown = ({ file, what, does, why: reason, chats }: PlannedFile): PlannedFile => ({
  file,
  what,
  does,
  why: reason,
  chats,
});

/** What went wrong, as the person is told. */
export function problemOf(e: unknown): Problem {
  if (e instanceof UndoProblem) return { code: e.code, text: e.message };
  const code: ProblemCode = isFull(e) ? 'full' : 'store';
  return { code, text: PROBLEMS[code] };
}

/** Whether this is what an undo that was cut off leaves: the new text up to some point, and then still the old one. */
export function halfWritten(now: Uint8Array, was: Uint8Array, target: Uint8Array): boolean {
  let n = 0;
  while (n < now.length && n < target.length && now[n] === target[n]) n++;
  return Buffer.compare(now.subarray(n), was.subarray(n)) === 0;
}

/** Does all parts of it without a pause. */
export function drain<T>(g: Generator<unknown, T>): T {
  for (;;) {
    const r = g.next();
    if (r.done) return r.value;
  }
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS folders (id INTEGER PRIMARY KEY, k TEXT UNIQUE, dir TEXT);
  CREATE TABLE IF NOT EXISTS dirs (id INTEGER PRIMARY KEY, k TEXT UNIQUE, path TEXT, listed INTEGER);
  CREATE TABLE IF NOT EXISTS files (dir INTEGER, k TEXT, name TEXT, size INTEGER, mtime REAL, ctime REAL, v TEXT,
    PRIMARY KEY (dir, k)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS blobs (hash TEXT PRIMARY KEY, pack INTEGER, off INTEGER, len INTEGER, packed INTEGER) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS blobs_pack ON blobs (pack, off);
  CREATE TABLE IF NOT EXISTS turns (id INTEGER PRIMARY KEY AUTOINCREMENT, folder INTEGER, chat TEXT, at INTEGER, ended INTEGER,
    label TEXT, undoes INTEGER, whole INTEGER, halfway INTEGER DEFAULT 0, cut INTEGER DEFAULT 0, through INTEGER);
  CREATE INDEX IF NOT EXISTS turns_open ON turns (id) WHERE ended IS NULL;
  CREATE INDEX IF NOT EXISTS turns_folder ON turns (folder, id);
  CREATE INDEX IF NOT EXISTS turns_undoes ON turns (folder, chat, id) WHERE undoes IS NOT NULL;
  CREATE TABLE IF NOT EXISTS changes (turn INTEGER, k TEXT, file TEXT, was TEXT, now TEXT, sure INTEGER,
    lost TEXT, PRIMARY KEY (turn, k)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS steps (turn INTEGER, k TEXT, file TEXT, was TEXT, asked TEXT, PRIMARY KEY (turn, k)) WITHOUT ROWID;`;

/** Every place on the list that may name a copy. */
const HOLDS = [
  ['v', 'files'],
  ['was', 'changes'],
  ['now', 'changes'],
  ['lost', 'changes'],
  ['was', 'steps'],
] as const;

const TURN = 'SELECT t.*, f.dir FROM turns t JOIN folders f ON f.id = t.folder';

export class UndoStore {
  private readonly o: Required<Omit<StoreOptions, 'threads' | 'script'>>;
  private readonly db: DatabaseSync;
  private readonly hands: Hands;
  private readonly online: Online;
  private readonly statements = new Map<string, ReturnType<DatabaseSync['prepare']>>();
  /** What the last looks found, by folder on the disk. Read from the list when it is first needed. */
  private dirs = new Map<string, Dir>();
  private loaded = new Set<string>();
  /** How long the last look took, by folder. */
  private readonly took = new Map<number, number>();
  private pack: number;
  private fd: number | null = null;
  private off = 0;
  /** As long as the pack is with everything the list knows of in it. */
  private safe = 0;
  private buf: Uint8Array[] = [];
  private bufBytes = 0;
  /** No room: nothing more is copied in this look. */
  private full = false;
  /** How many files were opened to be read, for the tests. */
  readonly stats = { read: 0 };

  constructor(
    readonly dir: string,
    options: StoreOptions,
  ) {
    const { threads, script, ...rest } = options;
    this.o = { ...DEFAULTS, ...rest };
    for (const sub of ['packs', 'links']) fs.mkdirSync(path.join(dir, sub), { recursive: true });
    this.online = new Online(path.join(dir, 'tmp'));
    this.db = this.openList();
    try {
      this.sameKey();
      // What was under way when the app ended or the power went.
      this.db.exec(
        `UPDATE turns SET ended = at, halfway = EXISTS (SELECT 1 FROM changes c WHERE c.turn = id)
           WHERE ended IS NULL AND undoes IS NOT NULL;
         UPDATE turns SET cut = 1, whole = 0 WHERE ended IS NULL;`,
      );
      this.pack = Math.max(0, ...this.packs()) + 1;
    } catch (e) {
      this.db.close();
      throw e;
    }
    this.hands = new Hands({
      key: this.o.key,
      never: [dir, ...this.o.never],
      except: this.o.except,
      stallMs: this.o.stallMs,
      threads,
      script,
    });
  }

  /** The list. One that is broken beyond reading is put aside, and the copies start over. */
  private openList(): DatabaseSync {
    const file = path.join(this.dir, 'undo.db');
    const open = () => {
      const db = new DatabaseSync(file);
      try {
        db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 5000; ${SCHEMA}`);
        return db;
      } catch (e) {
        db.close();
        throw e;
      }
    };
    try {
      return open();
    } catch (e) {
      // 11: damaged, 26: no database at all.
      if (![11, 26].includes(((e as { errcode?: number }).errcode ?? 0) & 255)) throw e;
      for (const end of ['-wal', '-shm']) fs.rmSync(file + end, { force: true });
      fs.renameSync(file, `${file}.broken`);
      return open();
    }
  }

  /** With another key nothing saved before can be read: it goes, and the files get copies again. */
  private sameKey(): void {
    const check = this.hash(Buffer.from('undo'));
    const had = this.sql("SELECT v FROM meta WHERE k = 'key'").get() as { v: string } | undefined;
    if (had?.v === check) return;
    if (had) {
      inTransaction(this.db, () => this.db.exec('DELETE FROM blobs; DELETE FROM files; DELETE FROM dirs'));
      for (const n of this.packs()) fs.rmSync(this.packFile(n));
    }
    this.sql("INSERT OR REPLACE INTO meta VALUES ('key', ?)").run(check);
  }

  private sql(text: string) {
    let s = this.statements.get(text);
    if (!s) this.statements.set(text, (s = this.db.prepare(text)));
    return s;
  }

  close(): void {
    try {
      this.flush();
    } finally {
      this.hands.close();
      if (this.fd !== null) fs.closeSync(this.fd);
      this.fd = null;
      this.statements.clear();
      this.db.close();
    }
  }

  // ---- copies ----------------------------------------------------------------------------------------

  /** With the key: the list tells nobody what is in a file, not even by comparing. */
  private hash(data: Uint8Array): string {
    return createHmac('sha256', this.o.key).update(data).digest('hex');
  }

  private packs(): number[] {
    return fs.readdirSync(path.join(this.dir, 'packs')).map((f) => Number.parseInt(f, 10));
  }

  private packFile(n: number): string {
    return path.join(this.dir, 'packs', `${n}.pack`);
  }

  private linkFile(name: string): string {
    return path.join(this.dir, 'links', name);
  }

  private has(hash: string): boolean {
    return this.sql('SELECT 1 FROM blobs WHERE hash = ?').get(hash) !== undefined;
  }

  /** Keeps what the hands packed, once however often it comes. */
  private put(p: Packed): void {
    if (this.has(p.hash)) return;
    this.add(p.body);
    const at = this.off - p.body.length;
    this.sql('INSERT INTO blobs VALUES (?, ?, ?, ?, ?)').run(p.hash, this.pack, at, p.body.length, p.packed);
  }

  private add(body: Uint8Array): void {
    if (this.off + body.length > this.o.packSize && this.off > 0) this.nextPack();
    this.buf.push(body);
    this.bufBytes += body.length;
    this.off += body.length;
    if (this.bufBytes > 8 * MB) this.write();
  }

  private write(): void {
    if (!this.bufBytes) return;
    // Not for adding: Windows doesn't let such a file be cut shorter (cutPack).
    this.fd ??= fs.openSync(this.packFile(this.pack), 'w');
    const data = Buffer.concat(this.buf);
    const at = this.off - data.length;
    for (let n = 0; n < data.length; ) n += fs.writeSync(this.fd, data, n, data.length - n, at + n);
    this.buf = [];
    this.bufBytes = 0;
  }

  /** The copies are on the disk before the list that names them is. */
  private flush(): void {
    this.write();
    if (this.fd !== null && this.off !== this.safe) fs.fsyncSync(this.fd);
  }

  private nextPack(): void {
    this.flush();
    if (this.fd !== null) fs.closeSync(this.fd);
    this.fd = null;
    this.off = 0;
    this.safe = 0;
    this.pack++;
  }

  private get(hash: string): Buffer {
    const b = this.sql('SELECT * FROM blobs WHERE hash = ?').get(hash) as
      | { pack: number; off: number; len: number; packed: number }
      | undefined;
    if (!b) throw Object.assign(new Error('no copy'), { code: 'gone' });
    this.write();
    const fd = fs.openSync(this.packFile(b.pack), 'r');
    const body = Buffer.allocUnsafe(b.len);
    try {
      fs.readSync(fd, body, 0, b.len, b.off);
    } finally {
      fs.closeSync(fd);
    }
    const d = createDecipheriv('aes-256-gcm', this.o.key, body.subarray(0, 12));
    d.setAuthTag(body.subarray(-16));
    // A copy that was damaged on the disk doesn't open: final() throws.
    const data = Buffer.concat([d.update(body.subarray(12, -16)), d.final()]);
    return b.packed ? zstdDecompressSync(data) : data;
  }

  /** All of it or nothing, in the list, in the pack and in what this remembers. */
  private batch<T>(work: () => T): T {
    try {
      const r = inTransaction(this.db, () => {
        const done = work();
        this.flush();
        return done;
      });
      this.safe = this.off;
      return r;
    } catch (e) {
      this.dirs = new Map();
      this.loaded = new Set();
      this.cutPack(this.safe);
      throw e;
    }
  }

  /** Takes off the pack's end what the list doesn't know of: on a full disk that room is needed. */
  private cutPack(to: number): void {
    this.buf = [];
    this.bufBytes = 0;
    this.off = to;
    if (this.fd === null) return;
    try {
      fs.ftruncateSync(this.fd, to);
    } catch {
      // Waste, which tidying takes away. The next copy begins a new pack.
      fs.closeSync(this.fd);
      this.fd = null;
      this.pack++;
      this.off = 0;
      this.safe = 0;
    }
  }

  private room(): number {
    try {
      const s = fs.statfsSync(this.dir);
      return s.bavail * s.bsize;
    } catch {
      return Infinity;
    }
  }

  // ---- folders ---------------------------------------------------------------------------------------

  /** Where a folder really is, and whether it is the app's own data. */
  private real(asked: string): { dir: string; own: boolean } {
    try {
      const dir = this.hands.one<'real'>({ op: 'real', file: asked });
      return { dir, own: this.hands.one<'own'>({ op: 'own', files: [dir] })[0] === true };
    } catch (e) {
      throw new UndoProblem(codeOf(e) === 'ETIMEDOUT' ? 'slow' : 'away');
    }
  }

  /** A folder by where it really is: another spelling, a short name or a link to it is the same one. */
  private folder(asked: string): Folder {
    const { dir, own } = this.real(asked);
    const find = this.sql('SELECT id, dir FROM folders WHERE k = ?');
    let f = find.get(fold(dir));
    if (own) {
      // Copies from before this was looked at go.
      if (f) drain(this.forgetFolder(f as unknown as Folder));
      throw new UndoProblem('own');
    }
    if (!f) {
      this.sql('INSERT INTO folders (k, dir) VALUES (?, ?)').run(fold(dir), dir);
      f = find.get(fold(dir));
    }
    return f as unknown as Folder;
  }

  /** A folder the store knows by exactly this path, also when it is gone or a link by now. */
  private exact(asked: string): Folder | undefined {
    return this.sql('SELECT id, dir FROM folders WHERE k = ?').get(fold(path.resolve(asked))) as Folder | undefined;
  }

  private folders(): Folder[] {
    return this.sql('SELECT id, dir FROM folders').all() as unknown as Folder[];
  }

  /** What the last looks found in this folder and below it. */
  private known(root: string): Map<string, Dir> {
    const k = fold(root);
    for (const l of this.loaded) if (within(l, k)) return this.dirs;
    const from = k.endsWith(path.sep) ? k : k + path.sep;
    const to = from.slice(0, -1) + AFTER_SEP;
    const byId = new Map<number, Dir>();
    const dirs = this.sql('SELECT * FROM dirs WHERE k = ? OR (k >= ? AND k < ?)').all(k, from, to) as {
      id: number;
      k: string;
      path: string;
      listed: number;
    }[];
    for (const d of dirs) {
      const dir = { id: d.id, path: d.path, listed: d.listed === 1, files: new Map<string, Row>() };
      byId.set(d.id, dir);
      this.dirs.set(d.k, dir);
    }
    const files = this.sql(
      'SELECT f.* FROM dirs d JOIN files f ON f.dir = d.id WHERE d.k = ? OR (d.k >= ? AND d.k < ?)',
    ).iterate(k, from, to) as Iterable<unknown>;
    for (const f of files as Iterable<Row & { dir: number; k: string }>)
      byId.get(f.dir)!.files.set(f.k, { name: f.name, size: f.size, mtime: f.mtime, ctime: f.ctime, v: f.v });
    this.loaded.add(k);
    return this.dirs;
  }

  private addDir(dir: string, listed: boolean): void {
    const k = fold(dir);
    const had = this.dirs.get(k);
    if (!had) {
      const r = this.sql('INSERT INTO dirs (k, path, listed) VALUES (?, ?, ?)').run(k, dir, listed ? 1 : 0);
      this.dirs.set(k, { id: Number(r.lastInsertRowid), path: dir, listed, files: new Map() });
    } else if (listed && !had.listed) {
      this.sql('UPDATE dirs SET listed = 1 WHERE id = ?').run(had.id);
      had.listed = true;
    }
  }

  private setRow(d: Dir, name: string, facts: Facts, v: string): void {
    const row = { name, size: facts[0]!, mtime: facts[1]!, ctime: facts[2]!, v };
    const k = fold(name);
    d.files.set(k, row);
    this.sql('INSERT OR REPLACE INTO files VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      d.id,
      k,
      name,
      row.size,
      row.mtime,
      row.ctime,
      v,
    );
  }

  private dropRow(d: Dir, name: string): void {
    d.files.delete(fold(name));
    this.sql('DELETE FROM files WHERE dir = ? AND k = ?').run(d.id, fold(name));
  }

  /**
   * What a file that no look has found before was: not there, or there and never seen. It matters most of all: undo
   * deletes a file that was not there.
   */
  private unseen(dir: string): string {
    const known = this.dirs.get(fold(dir));
    if (known) return known.listed ? '-' : 'x:unseen:0:0';
    const up = path.dirname(dir);
    return up === dir ? 'x:unseen:0:0' : this.unseen(up);
  }

  // ---- getting copies --------------------------------------------------------------------------------

  /** Gives each of these files a copy or the reason why not, in `v`, some of them at a time. */
  private *keep<W extends Want>(wants: W[], limit: Limit): Generator<W[]> {
    const ready: W[] = [];
    const copies: W[] = [];
    const bigs = new Map<string, { w: W; name: string }>();
    const small: W[] = [];
    const cloud = new Map<string, boolean>();
    const inCloud = (file: string) => {
      const dir = path.dirname(file);
      let is = cloud.get(dir);
      if (is === undefined) cloud.set(dir, (is = this.online.inCloud(dir)));
      return is;
    };
    // One that is surely only online says that the small ones beside it may be too.
    let online = false;
    for (const w of wants) {
      const [size, mtime, , blocks] = Array.from(w.facts) as [number, number, number, number];
      const on = onDisk(size, blocks);
      const copied = /^[hl]:/.test(w.had?.v ?? '');
      if (w.v) ready.push(w);
      else if (isPhoneSecretPath(w.file)) ready.push(Object.assign(w, { v: not('secret', w.facts) }));
      else if (on === 'no' || (on === 'partly' && inCloud(w.file))) {
        online = true;
        // Its copy from when it was here still holds: only the room on the disk was given free.
        const holds = copied && w.had!.size === size && w.had!.mtime === mtime;
        ready.push(Object.assign(w, { v: holds ? w.had!.v : not('online', w.facts) }));
      } else if (size > this.o.big) {
        const name = this.hash(Buffer.from(`${w.file}|${size}|${mtime}`)).slice(0, 32);
        bigs.set(w.file, { w, name });
      } else if (on === 'maybe' && !copied) small.push(w);
      else copies.push(w);
    }
    const ask = small.filter((w) => online || inCloud(w.file));
    const here = this.online.here(ask.map((w) => w.file));
    for (const w of ask) if (!here.has(w.file)) ready.push(Object.assign(w, { v: not('online', w.facts) }));
    for (const w of small) if (!w.v) copies.push(w);
    if (ready.length) yield ready;

    if (bigs.size) {
      this.hands.run<'link'>(
        [...bigs.values()].map(({ w, name }) => ({ op: 'link', file: w.file, to: this.linkFile(name) })),
        (a, job) => {
          const { w, name } = bigs.get(job.file)!;
          if ('value' in a) {
            w.facts = a.value;
            w.v = `l:${a.value[0]}:${a.value[1]}:${name}`;
          } else if (a.error === 'ENOENT') w.gone = true;
          else w.v = not(a.error === 'EOWN' ? 'secret' : 'big', w.facts);
        },
        limit,
      );
      const all = [...bigs.values()].map((b) => b.w);
      for (const w of all) if (!w.gone) w.v ??= not('slow', w.facts);
      yield all;
    }

    const need = copies.reduce((n, w) => n + w.facts[0]!, 0);
    this.full = need > 0 && this.room() < need + this.o.spareBytes;
    for (let i = 0; i < copies.length; ) {
      const slice: W[] = [];
      for (let bytes = 0; i < copies.length && slice.length < 2000 && bytes < 64 * MB; i++) {
        slice.push(copies[i]!);
        bytes += copies[i]!.facts[0]!;
      }
      if (!this.full) this.copy(slice, limit);
      for (const w of slice) if (!w.gone) w.v ??= not(this.full ? 'full' : 'slow', w.facts);
      yield slice;
    }
  }

  private copy(wants: Want[], limit: Limit): void {
    this.flush();
    const begin = { pack: this.pack, off: this.off };
    const jobs = new Map<Job<'copy'>, Want[]>();
    for (let i = 0; i < wants.length; ) {
      const part: Want[] = [];
      let bytes = 0;
      for (; i < wants.length && part.length < 64 && bytes < MB; i++) {
        part.push(wants[i]!);
        bytes += wants[i]!.facts[0]!;
      }
      // A big one from a slow drive gets the time it needs at 5 MB a second.
      jobs.set({ op: 'copy', files: part.map((w) => w.file), ms: this.o.stallMs + bytes / 5000 }, part);
    }
    const noRoom = (e: unknown) => {
      if (!isFull(e)) throw e;
      this.full = true;
    };
    const run = (todo: Job<'copy'>[]) =>
      this.hands.run<'copy'>(
        todo,
        (a, job) => {
          if ('error' in a || this.full) return;
          const part = jobs.get(job)!;
          this.stats.read += part.length;
          try {
            for (const [i, p] of a.value.entries()) {
              const w = part[i]!;
              if (p.error === 'ENOENT') w.gone = true;
              else if (p.error)
                w.v = not(p.error === 'EOWN' ? 'secret' : p.error === 'EBUSY' ? 'open' : 'closed', w.facts);
              else {
                this.put(p);
                w.v = `h:${p.hash}${!WIN && p.facts[4]! & 0o111 ? ':x' : ''}`;
                w.facts = p.facts;
              }
            }
          } catch (e) {
            noRoom(e);
          }
        },
        limit,
      );
    // One file that hangs takes the others of its job with it: those are asked for again, each by itself.
    const alone = run([...jobs.keys()])
      .map((j) => jobs.get(j)!)
      .filter((part) => part.length > 1)
      .flat()
      .map((w): [Job<'copy'>, Want[]] => [{ op: 'copy', files: [w.file] }, [w]]);
    for (const [job, part] of alone) jobs.set(job, part);
    run(alone.map(([job]) => job));
    try {
      this.flush();
    } catch (e) {
      noRoom(e);
    }
    if (!this.full) return;
    // What didn't get onto the disk whole isn't a copy.
    const from = this.pack === begin.pack ? begin.off : 0;
    this.sql('DELETE FROM blobs WHERE pack = ? AND off >= ?').run(this.pack, from);
    this.cutPack(from);
    for (const w of wants) if (w.v?.startsWith('h:') && !this.has(hashOf(w.v))) w.v = undefined;
  }

  // ---- looking ---------------------------------------------------------------------------------------

  /** Lists the whole folder. `late`: the folders in it that gave no answer in time. */
  private list(root: string, limit: Limit): { lists: Listing[]; late: Set<string> } {
    const lists: Listing[] = [];
    const late = new Set<string>();
    const parts = new Map<Job, { l: Listing; at: number }>();
    const isLate = (job: Job<'walk' | 'facts'>) => {
      if ('dirs' in job) for (const d of job.dirs) late.add(d);
      else late.add((job as Job<'facts'>).dir);
    };
    const run = (jobs: Job<'walk' | 'facts'>[], one: boolean) =>
      this.hands.run<'walk' | 'facts'>(
        jobs,
        (a, job) => {
          if ('error' in a) return isLate(job);
          const part = parts.get(job);
          if (part) return part.l.facts!.set(a.value as Float64Array, part.at * 5);
          const more: Job<'walk' | 'facts'>[] = [];
          const { lists: got, rest } = a.value as { lists: Listing[]; rest: string[] };
          for (const l of got) {
            lists.push(l);
            if (l.error || l.again || l.own || l.facts) continue;
            const names = l.names.split('\0');
            l.facts = new Float64Array(l.count * 5);
            for (let at = 0; at < names.length; at += 2000) {
              const next: Job<'facts'> = { op: 'facts', dir: l.dir, names: names.slice(at, at + 2000).join('\0') };
              parts.set(next, { l, at });
              more.push(next);
            }
          }
          const n = one ? 1 : 8;
          for (let i = 0; i < rest.length; i += n) more.push({ op: 'walk', dirs: rest.slice(i, i + n), root, one });
          return more;
        },
        limit,
      );
    const left = run([{ op: 'walk', dirs: [root], root }], false);
    // One folder that hangs takes the others of its job with it: those are asked for again, each by itself.
    const again = left.flatMap((j) =>
      'dirs' in j ? j.dirs.map((d) => ({ op: 'walk' as const, dirs: [d], root, one: true })) : [],
    );
    left.filter((j) => !('dirs' in j)).forEach(isLate);
    run(again, true).forEach(isLate);
    return { lists: lists.filter((l) => !late.has(l.dir)), late };
  }

  /** What is different from what the last look found. Changes nothing yet. */
  private compare(root: string, lists: Listing[], late: Set<string>) {
    const dirs = this.known(root);
    const rootK = fold(root);
    const found: Found[] = [];
    /** Folders left out, and links: a line of their own in the folder they are in. */
    const odd: { dir: string; name: string; v: string; was?: string }[] = [];
    /** `quiet`: nobody's change. */
    const gone: { dir: Dir; row: Row; quiet?: boolean }[] = [];
    /** The app's own data. */
    const ours = new Set<string>();
    const missing: Dir[] = [];
    /** Folders whose inside nobody saw this time: what is known of it stays. */
    const shut = new Map([...late].map((d) => [fold(d), d]));
    const seen = new Set<string>();
    const there = new Map<Dir, { names: Set<string>; subs: Set<string> }>();
    let total = 0;
    for (const l of lists) {
      const k = fold(l.dir);
      if (l.error === 'ENOENT') continue;
      if (l.own) {
        ours.add(k);
        odd.push({ dir: path.dirname(l.dir), name: path.basename(l.dir), v: 'x:secret:0:0' });
        continue;
      }
      if (l.error || l.again) {
        shut.set(k, l.dir);
        odd.push({ dir: path.dirname(l.dir), name: path.basename(l.dir), v: l.again ? 'x:again:0:0' : 'x:closed:0:0' });
        continue;
      }
      seen.add(k);
      const known = dirs.get(k);
      const before = this.unseen(l.dir);
      const names = new Set<string>();
      if (known) there.set(known, { names, subs: new Set(l.subs.map(fold)) });
      const all = l.names ? l.names.split('\0') : [];
      for (const [i, name] of all.entries()) {
        const facts = l.facts!.subarray(i * 5, i * 5 + 5);
        if (facts[0]! < 0) continue;
        if (known) names.add(fold(name));
        if (facts[0]! <= this.o.big) total += facts[0]!;
        const had = known?.files.get(fold(name));
        if (same(had, facts)) {
          const reason = why(had!.v);
          // Windows isn't asked about a tiny file that was only online at every look.
          if (!AGAIN.has(reason) || (reason === 'online' && facts[0]! < 512)) continue;
        }
        const mark = had?.v ?? not('later', facts);
        found.push({ file: path.join(l.dir, name), name, dir: l.dir, facts, had, was: had?.v ?? before, mark });
      }
      for (const [name, reason, to] of l.odd) {
        names.add(fold(name));
        // What was known below a place that is a link now is gone: what is behind the link is something else.
        if (to !== undefined) {
          odd.push({ dir: l.dir, name, v: linkTo(to), was: known?.files.get(fold(name))?.v ?? before });
          continue;
        }
        shut.set(fold(path.join(l.dir, name)), path.join(l.dir, name));
        odd.push({ dir: l.dir, name, v: `x:${reason}:0:0` });
      }
    }
    for (const [dir, { names, subs }] of there)
      for (const [k, row] of dir.files) {
        if (names.has(k) || ours.has(fold(path.join(dir.path, row.name)))) continue;
        // A folder that has a line because nobody could look into it, or one that took the place of a file.
        if (!subs.has(k)) gone.push({ dir, row });
        else if (!shut.has(fold(path.join(dir.path, row.name)))) gone.push({ dir, row, quiet: why(row.v) !== null });
      }
    for (const [k, dir] of dirs) {
      if (seen.has(k) || !within(rootK, k)) continue;
      let up = k;
      while (!shut.has(up) && up !== rootK) up = path.dirname(up);
      if (shut.has(up)) continue;
      missing.push(dir);
      const quiet = [...ours].some((o) => within(o, k));
      for (const row of dir.files.values()) gone.push({ dir, row, quiet });
    }
    return { found, odd, gone, missing, shut, ours, total };
  }

  /**
   * Looks over a folder: gives what changed since the last look a copy, and notes it for the turns that are open
   * there. Pauses after each part, so that the thread can do something else between them.
   */
  *looking(
    asked: string,
    options: {
      first?: boolean;
      stop?: () => boolean;
      progress?: (done: number, all: number) => void;
      /** A folder the store knows, by where it was then: not what a link there leads to now. */
      known?: Folder;
    } = {},
  ): Generator<void, Look> {
    const { first = false, stop, progress, known } = options;
    const from = performance.now();
    const folder = known ?? this.folder(asked);
    const link = known && this.linkAt(known.dir);
    const limit: Limit = { until: first ? undefined : from + this.o.lookMs, stop };
    // What is remembered of many folders takes memory; the list has it too.
    if (this.loaded.size >= 8) {
      this.dirs = new Map();
      this.loaded = new Set();
    }
    const hadRoot = link !== undefined && this.known(folder.dir).has(fold(folder.dir));
    const { lists, late } =
      link === undefined
        ? this.list(folder.dir, limit)
        : { lists: [{ dir: folder.dir, error: 'ENOENT' } as Listing], late: new Set<string>() };
    const root = lists.find((l) => l.dir === folder.dir);
    if (!root) throw new UndoProblem(stop?.() ? 'stopped' : 'slow');
    // The folder itself was deleted, or its drive is away: only the first is a change.
    if (root.error && !(root.error === 'ENOENT' && fs.existsSync(path.dirname(folder.dir))))
      throw new UndoProblem('away');
    const { found, odd, gone, missing, shut, ours, total } = this.compare(folder.dir, lists, late);

    // A folder over the limit isn't copied whole: that would push out everybody else's copies.
    const tooBig = total > this.o.capBytes;
    const todo = tooBig ? found.filter((w) => !(same(w.had, w.facts) && why(w.had!.v) === 'whole')) : found;
    if (tooBig) for (const w of todo) w.v = not('whole', w.facts);

    let changes: Moved[] = [];
    const note = (file: string, was: string, now: string) => {
      if (was !== now && why(was) !== 'unseen') changes.push({ k: fold(file), file, was, now });
    };
    const settle = (w: Found) => {
      const d = this.dirs.get(fold(w.dir));
      if (!d) return;
      // Another look or a step was quicker while this one paused.
      if (first && d.files.get(fold(w.name))?.v !== w.mark) return;
      if (w.gone) this.dropRow(d, w.name);
      else this.setRow(d, w.name, w.facts, w.v!);
      const now = w.gone ? '-' : w.v!;
      // The same file as before that gets its copy only now has not changed.
      const unchanged = w.had && !w.gone && why(w.had.v) && w.had.size === w.facts[0] && w.had.mtime === w.facts[1];
      if (!unchanged) note(w.file, w.was, now);
    };
    const begin = () => {
      for (const l of lists) if (!l.error && !l.again) this.addDir(l.dir, true);
      // Were they to open later, what is in them would not be new.
      for (const d of shut.values()) this.addDir(d, false);
      // The folder itself is a link now. No folder around it is looked over, so this is said here, once.
      if (link !== undefined && hadRoot) note(folder.dir, '-', linkTo(link));
      // Copied before it was left out: no list of changes names it any more.
      for (const o of ours)
        if (missing.some((d) => within(o, fold(d.path))))
          this.sql('DELETE FROM changes WHERE k > ? AND k < ?').run(o + path.sep, o + AFTER_SEP);
      for (const { dir, row, quiet } of gone) {
        this.dropRow(dir, row.name);
        if (!quiet) note(path.join(dir.path, row.name), row.v, '-');
      }
      for (const o of odd) {
        const d = this.dirs.get(fold(o.dir));
        const had = d?.files.get(fold(o.name));
        if (!d || had?.v === o.v) continue;
        if (o.was !== undefined) note(path.join(o.dir, o.name), o.was, o.v);
        else if (had && !why(had.v)) note(path.join(o.dir, o.name), had.v, o.v);
        this.setRow(d, o.name, [0, 0, 0], o.v);
      }
      for (const d of missing) {
        this.sql('DELETE FROM dirs WHERE id = ?').run(d.id);
        this.dirs.delete(fold(d.path));
      }
    };
    const end = () => {
      this.attribute(changes);
      changes = [];
    };

    this.full = false;
    let full = false;
    let stopped = false;
    if (first) {
      // Every file is in the list before the first copy, so one that has none yet is never taken for a new one.
      this.batch(() => {
        begin();
        for (const w of todo) if (!w.had) this.setRow(this.dirs.get(fold(w.dir))!, w.name, w.facts, w.mark);
        end();
      });
      progress?.(0, todo.length);
      yield;
      const parts = this.keep(todo, limit);
      for (let done = 0; !(stopped = stop?.() === true); ) {
        const part = this.batch(() => {
          const next = parts.next();
          if (next.done) return 0;
          this.known(folder.dir);
          if (stop?.() !== true) next.value.forEach(settle);
          end();
          return next.value.length;
        });
        full ||= this.full;
        if (!part) break;
        progress?.((done += part), todo.length);
        yield;
      }
    } else
      this.batch(() => {
        begin();
        for (const part of this.keep(todo, limit)) part.forEach(settle);
        end();
        full = this.full;
        // Turns from before the app ended were waiting for this look.
        for (const t of this.openTurns()) if (t.cut && within(fold(folder.dir), fold(t.dir))) this.end(t.id);
      });

    const ms = performance.now() - from;
    if (!first) this.took.set(folder.id, ms);
    const slow = late.size > 0 || todo.some((w) => why(w.v) === 'slow');
    const code: ProblemCode | null = stopped ? 'stopped' : full ? 'full' : slow ? 'slow' : tooBig ? 'big' : null;
    return {
      files: this.count(folder.dir),
      whole: !slow && !stopped,
      problem: code && {
        code,
        text: stopped ? 'The first copy was stopped. The next message goes on with it.' : PROBLEMS[code],
      },
      ms,
    };
  }

  look(dir: string): Look {
    return drain(this.looking(dir));
  }

  /** Where the link leads that took the place of a folder, or undefined while it is the folder. */
  private linkAt(dir: string): string | undefined {
    let s;
    try {
      [s] = this.hands.one({ op: 'states', files: [dir] });
    } catch {
      throw new UndoProblem('slow');
    }
    if (s!.own) throw new UndoProblem('own');
    if (s!.moved || s!.error) throw new UndoProblem('away');
    return s!.target;
  }

  /** A look at the folder of a turn: where it was when the turn began. */
  private lookAgain(t: TurnRow): Look {
    return drain(this.looking(t.dir, { known: { id: t.folder, dir: t.dir } }));
  }

  baseline(dir: string): Look {
    return drain(this.looking(dir, { first: true }));
  }

  /** How many files in a folder have a copy. */
  private count(root: string): number {
    let n = 0;
    const k = fold(root);
    for (const [d, dir] of this.known(root))
      if (within(k, d)) for (const f of dir.files.values()) if (/^[hl]:/.test(f.v)) n++;
    return n;
  }

  /** Whether the first copy of a folder was made to its end. */
  ready(dir: string): boolean {
    const root = fold(this.folder(dir).dir);
    const dirs = this.known(root);
    if (!dirs.get(root)?.listed) return false;
    for (const [d, { files }] of dirs) {
      if (within(root, d)) for (const f of files.values()) if (why(f.v) === 'later') return false;
    }
    return true;
  }

  /** How far a folder's copy is, by the list alone. */
  standing(dir: string): Standing {
    const { dir: real, own } = this.real(dir);
    if (own) throw new UndoProblem('own');
    const root = fold(real);
    if (!this.exact(real)) return 'none';
    const dirs = this.known(root);
    if (!dirs.get(root)?.listed) return 'none';
    let big = false;
    for (const [d, { files }] of dirs)
      if (within(root, d))
        for (const f of files.values()) {
          const reason = why(f.v);
          if (reason === 'later' || reason === 'slow' || reason === 'full') return 'part';
          big ||= reason === 'whole';
        }
    return big ? 'big' : 'done';
  }

  /** Where a folder really is: the files of a turn are named by that. */
  place(dir: string): string {
    const real = this.real(dir);
    return real.own ? this.folder(dir).dir : real.dir;
  }

  notKept(dir: string): { file: string; why: NotKept }[] {
    const root = this.folder(dir).dir;
    const out: { file: string; why: NotKept }[] = [];
    for (const [d, { path: at, files }] of this.known(root))
      if (within(fold(root), d))
        for (const f of files.values()) {
          const reason = isLink(f.v) ? 'link' : why(f.v);
          if (reason) out.push({ file: path.join(at, f.name), why: reason });
        }
    return out;
  }

  // ---- turns -----------------------------------------------------------------------------------------

  private turn(id: number): TurnRow {
    const t = this.sql(`${TURN} WHERE t.id = ?`).get(id);
    if (!t) throw new UndoProblem('unknown');
    return t as unknown as TurnRow;
  }

  private openTurns(): TurnRow[] {
    return this.sql(`${TURN} WHERE t.ended IS NULL`).all() as unknown as TurnRow[];
  }

  /** Without those that were cut off when the app ended: nobody is at work in them. */
  private atWork(): TurnRow[] {
    return this.openTurns().filter((t) => !t.cut);
  }

  private note(turn: number, c: Moved, sure: boolean): void {
    const had = this.sql('SELECT was, now, sure, lost FROM changes WHERE turn = ? AND k = ?').get(turn, c.k) as
      | Pick<ChangeRow, 'was' | 'now' | 'sure' | 'lost'>
      | undefined;
    // What a command made and took away again is its own business: every build does that.
    const lost = had?.was === '-' && had.sure && c.now === '-' && /^[hl]:/.test(had.now) ? had.now : null;
    this.sql('INSERT OR REPLACE INTO changes VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      turn,
      c.k,
      c.file,
      had ? had.was : c.was,
      c.now,
      sure && (!had || had.sure) ? 1 : 0,
      lost ?? (c.now === '-' ? (had?.lost ?? null) : null),
    );
  }

  /**
   * Changes that a look found belong to every turn that is open around the file: the disk doesn't tell who did it.
   * Not when a file tool said it was its doing, or is at it right now.
   */
  private attribute(changes: Moved[]): void {
    const open = changes.length ? this.openTurns() : [];
    if (!open.length) return;
    const told = this.sql(
      `SELECT 1 FROM changes c JOIN turns t ON t.id = c.turn WHERE t.ended IS NULL AND c.k = ? AND c.sure = 1 AND c.now = ?
       UNION ALL SELECT 1 FROM steps s JOIN turns t ON t.id = s.turn WHERE t.ended IS NULL AND s.k = ?`,
    );
    for (const c of changes)
      if (!told.get(c.k, c.now, c.k)) for (const t of open) if (within(fold(t.dir), c.k)) this.note(t.id, c, false);
  }

  private end(turn: number): void {
    // Steps that began and never said that they ended.
    const steps = this.sql('SELECT * FROM steps WHERE turn = ?').all(turn) as unknown as ChangeRow[];
    if (steps.length) {
      const now = this.see(steps.map((s) => s.file));
      for (const [i, s] of steps.entries()) {
        if (s.was !== now[i]!.v) this.note(turn, { k: s.k, file: s.file, was: s.was, now: now[i]!.v }, false);
        this.take(now[i]!);
      }
      this.sql('DELETE FROM steps WHERE turn = ?').run(turn);
    }
    this.sql('UPDATE turns SET ended = ? WHERE id = ?').run(Date.now(), turn);
  }

  /** The places a path that a tool names stands for: a link there, and the file it leads to. */
  private where(asked: string[]): { asked: string; files: string[] }[] {
    const paths = asked.map((f) => path.resolve(f));
    let places: string[][] = [];
    try {
      places = this.hands.one({ op: 'where', files: paths });
    } catch {
      // Too slow: then only what the path says.
    }
    return paths.map((p, i) => ({ asked: p, files: places[i] ?? [p] }));
  }

  /**
   * What is at these places now, each with a copy of it. Changes nothing in what the looks found. `hide`: files a
   * tool named by the name of a secret one.
   */
  private see(files: string[], hide = new Set<string>()): Seen[] {
    const out = files.map((file): Seen => ({ file, facts: null, v: 'x:slow:0:0' }));
    const jobs = new Map<Job, number>();
    for (let at = 0; at < files.length; at += 256) jobs.set({ op: 'states', files: files.slice(at, at + 256) }, at);
    const wants: (Want & { at: number })[] = [];
    const limit = { until: performance.now() + this.o.lookMs };
    this.hands.run<'states'>(
      [...jobs.keys()] as Job<'states'>[],
      (a, job) => {
        if ('error' in a) return;
        for (const [i, s] of a.value.entries()) {
          const at = jobs.get(job)! + i;
          const o = out[at]!;
          if (s.own) o.v = 'x:secret:0:0';
          else if (s.moved) Object.assign(o, { v: '-', moved: s.moved });
          else if (s.target !== undefined) Object.assign(o, { v: linkTo(s.target), facts: NO_FACTS });
          else if (!s.facts) o.v = 'x:closed:0:0';
          else if (s.facts[0]! < 0) o.v = '-';
          else {
            const k = fold(o.file);
            const had = this.dirOf(o.file)?.files.get(fold(path.basename(o.file)));
            o.facts = s.facts;
            if (same(had, s.facts) && !why(had!.v)) o.v = had!.v;
            else if (hide.has(k) && !had) o.v = not('secret', s.facts);
            else wants.push({ file: o.file, facts: s.facts, had, at });
          }
        }
      },
      limit,
    );
    for (const part of this.keep(wants, limit))
      for (const w of part) {
        out[w.at]!.facts = w.facts;
        out[w.at]!.v = w.gone ? '-' : w.v!;
      }
    return out;
  }

  /** The folder on the disk a file is in, when it is one that is looked over. */
  private dirOf(file: string): Dir | undefined {
    const k = fold(path.dirname(file));
    const root = this.folders().find((f) => within(fold(f.dir), k));
    return root && this.known(root.dir).get(k);
  }

  /** Takes over what a file is now, so that the next look finds nothing new there. */
  private take(s: Seen): void {
    const d = this.dirOf(s.file);
    if (!d) return;
    if (s.v === '-') this.dropRow(d, path.basename(s.file));
    else if (s.facts) this.setRow(d, path.basename(s.file), s.facts, s.v);
  }

  turnStart(dir: string, chat: string, label = ''): { turn: number; look: Look } {
    const look = this.look(dir);
    return {
      turn: this.newTurn({ folder: this.folder(dir).id, chat, label, undoes: null, through: null }, look),
      look,
    };
  }

  private newTurn(
    t: Pick<TurnRow, 'folder' | 'chat' | 'label' | 'undoes' | 'through'>,
    look: Pick<Look, 'whole'>,
  ): number {
    const r = this.sql(
      'INSERT INTO turns (folder, chat, at, label, undoes, through, whole) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(t.folder, t.chat, Date.now(), t.label, t.undoes, t.through, look.whole ? 1 : 0);
    return Number(r.lastInsertRowid);
  }

  beside(dir: string, chat: string): number {
    const t = { folder: this.folder(dir).id, chat, label: BESIDE, undoes: null, through: null };
    return this.newTurn(t, { whole: false });
  }

  besideEnd(turn: number): null {
    this.sql('UPDATE turns SET ended = ? WHERE id = ? AND label = ?').run(Date.now(), turn, BESIDE);
    return null;
  }

  beforeStep(turn: number, files: string[]): { notKept: { file: string; why: NotKept }[] } {
    this.turn(turn);
    return this.batch(() => {
      // By the path the tool names and by where that leads: it may write through a link, or put a file in its place.
      const by = new Map<string, { file: string; asked: string }>();
      const hide = new Set<string>();
      for (const { asked, files: places } of this.where(files))
        for (const file of places) {
          if (!by.has(fold(file))) by.set(fold(file), { file, asked });
          if (isPhoneSecretPath(asked) || isPhoneSecretPath(places[0]!)) hide.add(fold(file));
        }
      const now = this.see(
        [...by.values()].map((p) => p.file),
        hide,
      );
      for (const s of now) {
        const k = fold(s.file);
        const d = this.dirOf(s.file);
        const had = d?.files.get(fold(path.basename(s.file)));
        const was = had?.v ?? (d ? this.unseen(d.path) : s.v);
        // Something a command did before this step. A file that only gets its copy now has not changed.
        if (was !== s.v && !why(was)) this.attribute([{ k, file: s.file, was, now: s.v }]);
        this.take(s);
        this.sql('INSERT OR IGNORE INTO steps VALUES (?, ?, ?, ?, ?)').run(
          turn,
          k,
          s.file,
          s.v,
          fold(by.get(k)!.asked),
        );
      }
      return { notKept: now.flatMap((s) => (why(s.v) ? [{ file: s.file, why: why(s.v)! }] : [])) };
    });
  }

  afterStep(turn: number, files: string[]): null {
    this.turn(turn);
    return this.batch(() => {
      // Where the paths lead now, and where they led when the step began.
      const places = new Map<string, string>();
      const hide = new Set<string>();
      for (const { asked, files: now } of this.where(files)) {
        const then = this.sql('SELECT file FROM steps WHERE turn = ? AND asked = ?').all(turn, fold(asked));
        for (const file of [...now, ...(then as { file: string }[]).map((s) => s.file)]) {
          places.set(fold(file), file);
          if (isPhoneSecretPath(asked) || isPhoneSecretPath(now[0]!)) hide.add(fold(file));
        }
      }
      for (const s of this.see([...places.values()], hide)) {
        const k = fold(s.file);
        const step = this.sql('SELECT was FROM steps WHERE turn = ? AND k = ?').get(turn, k) as
          | { was: string }
          | undefined;
        // Without the step's beginning there is only what the last look saw.
        const d = this.dirOf(s.file);
        const was =
          step?.was ?? d?.files.get(fold(path.basename(s.file)))?.v ?? (d ? this.unseen(d.path) : 'x:unseen:0:0');
        this.sql('DELETE FROM steps WHERE turn = ? AND k = ?').run(turn, k);
        this.take(s);
        if (was !== s.v) this.note(turn, { k, file: s.file, was, now: s.v }, true);
      }
      return null;
    });
  }

  /** What was changed up to now gets its copy, so that the command can't take it away. Not where looks take long. */
  beforeCommand(turn: number): { looked: boolean } {
    const t = this.turn(turn);
    if ((this.took.get(t.folder) ?? 0) > this.o.quickMs) return { looked: false };
    this.lookAgain(t);
    return { looked: true };
  }

  /**
   * Whether what is at these places has a copy. From what the looks noted, so nothing is read or copied now. What no
   * look reached counts as without one: a person is promised only what is really here.
   */
  kept(files: string[]): Kept[] {
    const all = this.where(files);
    const own = new Set<string>();
    try {
      const places = all.flatMap((w) => w.files);
      for (const [i, is] of this.hands.one({ op: 'own', files: places }).entries()) if (is) own.add(places[i]!);
    } catch {
      // It can't be told, so nothing is promised.
      return all.map((w) => ({ file: w.asked, has: 'none' }));
    }
    return all.map(({ asked, files: places }) => {
      // The file a link leads to is not what is deleted with the link, but it is what a tool writes.
      const all = places.map((p) => (own.has(p) ? 'none' : this.keptAt(p)));
      const has = all.every((h) => h === all[0]) ? all[0]! : 'some';
      return { file: asked, has };
    });
  }

  private keptAt(file: string): Kept['has'] {
    const k = fold(file);
    const row = this.dirOf(file)?.files.get(fold(path.basename(file)));
    if (row) return isLink(row.v) || /^[hl]:/.test(row.v) ? 'all' : 'none';
    const root = this.folders().find((f) => within(fold(f.dir), k));
    if (!root) return 'none';
    const dirs = this.known(root.dir);
    if (!dirs.has(k)) {
      const up = dirs.get(fold(path.dirname(file)));
      return up?.listed ? 'nothing there' : 'none';
    }
    let yes = 0;
    let no = 0;
    for (const [d, dir] of dirs) {
      if (!within(k, d)) continue;
      if (!dir.listed) no++;
      for (const f of dir.files.values())
        if (isLink(f.v) || /^[hl]:/.test(f.v)) yes++;
        else no++;
    }
    return no === 0 ? 'all' : yes === 0 ? 'none' : 'some';
  }

  turnEnd(turn: number): Change[] {
    const t = this.turn(turn);
    if (t.ended !== null) return this.changes(turn);
    try {
      this.lookAgain(t);
      this.batch(() => this.end(turn));
    } catch (e) {
      try {
        // The next look in this folder finishes it.
        this.sql('UPDATE turns SET cut = 1, whole = 0 WHERE id = ?').run(turn);
      } catch {
        // The list can't be written either: the next start of the app does.
      }
      throw e;
    }
    return this.changes(turn);
  }

  private rows(turn: number): ChangeRow[] {
    return this.sql('SELECT * FROM changes WHERE turn = ? AND was <> now ORDER BY k').all(
      turn,
    ) as unknown as ChangeRow[];
  }

  /** Made and deleted again in one turn: no change of the folder, and still somebody's work. */
  private lost(turn: number): ChangeRow[] {
    return this.sql('SELECT * FROM changes WHERE turn = ? AND was = now AND lost IS NOT NULL ORDER BY k').all(
      turn,
    ) as unknown as ChangeRow[];
  }

  changes(turn: number): Change[] {
    this.turn(turn);
    return [...this.rows(turn), ...this.lost(turn)].map((c) => ({
      file: c.file,
      kind: c.now === '-' ? 'deleted' : c.was === '-' ? 'made' : 'changed',
      sure: c.sure === 1,
    }));
  }

  /** What a file was before the first of these turns, and after the last of them. Only the copies are read. */
  lines(turns: number[], file: string): Lines {
    const rows = [...turns]
      .sort((a, b) => a - b)
      .flatMap((t) => this.rows(t))
      .filter((c) => c.k === fold(file));
    const [first, last] = [rows[0], rows.at(-1)];
    if (!first || !last) throw new UndoProblem('unknown');
    const ends = [first.was, last.now];
    const no = (reason: Lines['why']): Lines => ({ was: null, now: null, why: reason });
    try {
      // Copied before the app's own data was left out.
      if (this.hands.one({ op: 'own', files: [first.file] })[0]) return no('secret');
    } catch {
      return no('slow');
    }
    for (const v of ends) {
      const reason = isLink(v) ? 'link' : why(v);
      if (reason) return no(reason);
      // A second name is only for very large files.
      if (v.startsWith('l:')) return no('size');
      if (v !== '-' && !this.has(hashOf(v))) return no('gone');
    }
    const long = this.sql('SELECT len FROM blobs WHERE hash = ?');
    if (ends.some((v) => v !== '-' && (long.get(hashOf(v)) as { len: number }).len > LONGEST)) return no('size');
    const [was, now] = ends.map((v) => (v === '-' ? null : this.get(hashOf(v)))) as [Buffer | null, Buffer | null];
    if ([was, now].some((b) => b && b.length > LONGEST)) return no('size');
    if ([was, now].some((b) => b?.includes(0))) return no('binary');
    return { was: was?.toString('utf8') ?? null, now: now?.toString('utf8') ?? null, why: null };
  }

  turns(dir: string, limit = 50, chat?: string): Turn[] {
    // A folder that was made a link has turns from before, and those of the one it leads to.
    const exact = this.exact(dir);
    let real = exact;
    try {
      real = this.folder(dir);
    } catch (e) {
      if (!exact || (e instanceof UndoProblem && e.code === 'own')) throw e;
    }
    const all = this.sql(
      `SELECT t.*, (SELECT count(*) FROM changes c WHERE c.turn = t.id AND (c.was <> c.now OR c.lost IS NOT NULL)) files
       FROM turns t WHERE t.folder IN (?, ?) AND t.chat = ifnull(?, t.chat) AND t.label <> ?
       ORDER BY t.id DESC LIMIT ?`,
    ).all(real!.id, (exact ?? real)!.id, chat ?? null, BESIDE, limit) as unknown as (TurnRow & { files: number })[];
    const undos = this.undos();
    return all.map((t) => ({
      turn: t.id,
      chat: t.chat,
      label: t.label,
      at: t.at,
      ended: t.ended,
      files: t.files,
      undoes: t.undoes,
      undone: undos.undone(t),
      halfway: t.halfway === 1,
    }));
  }

  /**
   * Which turns are undone. Asked for each file: one undo may have put back some of them, another one the rest, and a
   * third one may have brought those back again. Files that had no copy to begin with don't count.
   */
  private undos() {
    const files = new Map<number, Set<string>>();
    const filesOf = (id: number) => {
      let f = files.get(id);
      if (!f) {
        const all = this.sql('SELECT k FROM changes WHERE turn = ?').all(id) as { k: string }[];
        files.set(id, (f = new Set(all.map((c) => c.k))));
      }
      return f;
    };
    const over = new Map<number, TurnRow[]>();
    const undosOf = (t: TurnRow) => {
      let all = over.get(t.id);
      if (!all) {
        all = this.sql(
          `SELECT * FROM turns WHERE undoes IS NOT NULL AND folder = ? AND chat = ? AND id > ? AND halfway = 0
           AND (undoes = ? OR (undoes <= ? AND through >= ?))`,
        ).all(t.folder, t.chat, t.id, t.id, t.id, t.id) as unknown as TurnRow[];
        over.set(t.id, all);
      }
      return all;
    };
    const back = (t: TurnRow, k: string): boolean => undosOf(t).some((u) => filesOf(u.id).has(k) && !back(u, k));
    const undone = (t: TurnRow) => {
      if (!undosOf(t).length) return false;
      const rows = this.rows(t.id).filter((c) => !why(c.was));
      return rows.length > 0 && rows.every((c) => back(t, c.k));
    };
    return { undone };
  }

  // ---- undo ------------------------------------------------------------------------------------------

  /** The other chats that were at work around the same files while this turn ran. */
  private others(t: TurnRow): string[] {
    const end = t.ended ?? Number.MAX_SAFE_INTEGER;
    const others = this.sql(
      `SELECT DISTINCT o.chat, f.dir FROM turns o JOIN folders f ON f.id = o.folder
       WHERE o.chat <> ? AND o.undoes IS NULL AND o.at <= ? AND ifnull(o.ended, 9e15) >= ? AND (o.id < ? OR o.at < ?)`,
    ).all(t.chat, end, t.at, t.id, end) as { chat: string; dir: string }[];
    const mine = fold(t.dir);
    const near = others.filter((o) => within(mine, fold(o.dir)) || within(fold(o.dir), mine));
    return [...new Set(near.map((o) => o.chat))];
  }

  /** The turns of a chat from this one on, the undos among them too: each moves its files one step further. */
  private from(t: TurnRow, through = Number.MAX_SAFE_INTEGER): TurnRow[] {
    return this.sql(
      `${TURN} WHERE t.folder = ? AND t.chat = ? AND t.id BETWEEN ? AND ? AND t.halfway = 0 ORDER BY t.id`,
    ).all(t.folder, t.chat, t.id, through) as unknown as TurnRow[];
  }

  private span(turns: TurnRow[]): Span[] {
    const all = new Map<string, Span>();
    for (const t of turns) {
      const rows = this.rows(t.id);
      const beside = rows.some((c) => !c.sure) ? this.others(t) : [];
      for (const c of rows) {
        const had = all.get(c.k);
        all.set(c.k, {
          ...c,
          turn: had?.turn ?? t.id,
          was: had?.was ?? c.was,
          older: had?.older || (!c.sure && !t.whole),
          beside: [...new Set([...(had?.beside ?? []), ...(c.sure ? [] : beside)])],
          broken: had !== undefined && (had.broken || had.now !== c.was),
          own: had?.own !== false && t.undoes !== null,
          halfway: t.halfway === 1,
        });
      }
    }
    return [...all.values()].filter((c) => c.was !== c.now).sort((a, b) => (a.k < b.k ? -1 : 1));
  }

  /** The other chats that changed this file during a turn or after it. */
  private changedBy(t: TurnRow, k: string): string[] {
    const all = this.sql(
      `SELECT DISTINCT o.chat FROM changes c JOIN turns o ON o.id = c.turn
       WHERE c.k = ? AND c.was <> c.now AND o.chat <> ? AND ifnull(o.ended, 9e15) >= ?`,
    ).all(k, t.chat, t.at) as { chat: string }[];
    return all.map((o) => o.chat);
  }

  /** `inside`: see UndoCopies.plan. By the real places, which is what the list has (`where`). */
  private planned(turns: TurnRow[], inside = false): Planned[] {
    const all = this.plannedAll(turns);
    if (!inside) return all;
    const top = fold(turns[0]!.dir);
    const out = (k: string) => k === top || !within(top, k);
    return all.map((p) => {
      if ((p.what !== 'back' && p.what !== 'ask') || !(out(p.k) || (p.needs && out(p.needs)))) return p;
      // Without `needs`: a yes to a link must not take along what lies outside.
      const { needs: _, ...rest } = p;
      return { ...rest, what: 'cannot', why: 'outside', chats: [] };
    });
  }

  private plannedAll(turns: TurnRow[]): Planned[] {
    const t = turns[0]!;
    const changes = this.span(turns);
    const states = this.batch(() => this.see(changes.map((c) => c.file)));
    /** Links of this turn, with what is at their places now. */
    const links = new Map(
      changes.flatMap((c, i) => (isLink(c.was) || isLink(c.now) ? [[c.k, { c, now: states[i]!.v }] as const] : [])),
    );
    /** Links this turn made where files were: those only come back when the link goes. */
    const over = new Set(states.flatMap((s, i) => (s.moved && changes[i]!.was !== '-' ? [fold(s.moved)] : [])));
    // A folder that was moved and linked to from its old place: what was made behind the link is all there is of it.
    const behind = this.where(changes.filter((c) => over.has(c.k)).map((c) => c.file)).flatMap(({ asked, files }) =>
      files.slice(1).map((to) => ({ to: fold(to), link: fold(asked) })),
    );
    const plan = changes.map((c, i) => {
      const { v: now, facts, moved } = states[i]!;
      const say = (what: PlannedFile['what'], reason: PlannedFile['why'] = '', chats: string[] = []): Planned => ({
        file: c.file,
        what,
        does: c.was === '-' ? 'delete' : 'write',
        why: reason,
        chats,
        k: c.k,
        was: c.was,
        now,
        seen: isLink(now) ? targetOf(now) : facts && now !== '-' ? [facts[0]!, facts[1]!] : null,
      });
      if (moved) {
        // Never through a link. One of this turn can go; one that somebody made later is theirs.
        const link = links.get(fold(moved));
        if (link && c.was === '-' && link.now === link.c.was) return say('same');
        if (!link || c.was === '-' || link.now !== link.c.now) return say('cannot', 'link');
        const never = why(c.was);
        if (never) return say('cannot', never);
        return { ...(c.own ? say('back') : say('ask', 'link')), needs: link.c.k };
      }
      if (now === c.was) return say('same');
      const never = why(c.was);
      if (never) return say('cannot', never);
      if (c.was.startsWith('l:') && !this.linkGood(c.was)) return say('cannot', 'big');
      if (c.was.startsWith('h:') && !this.has(hashOf(c.was))) return say('cannot', 'gone');
      const reason = why(now);
      if (reason === 'slow' || (reason && !facts)) return say('cannot', reason);
      // What is there now has no copy: going back would lose it.
      if (reason) return say('ask', 'lost');
      // One that had no copy when the turn ended has one now: the same file, by its size and time.
      const copied = why(c.now) !== null && facts && /^[hl]:/.test(now) && c.now.endsWith(`:${facts[0]}:${facts[1]}`);
      if (c.broken || (now !== c.now && !copied))
        return !c.broken && this.half(c, now) ? say('back') : say('ask', 'changed', this.changedBy(t, c.k));
      // Undo's own doing needs no question when it is taken back.
      if (isLink(now) && over.has(c.k) && !c.own) return say('ask', 'link');
      const held = c.was === '-' && !c.own && behind.find((b) => within(b.to, c.k));
      if (held) return { ...say('ask', 'link'), needs: held.link };
      if (c.older) return say('ask', 'older');
      if (c.beside.length) return say('ask', 'other chat', c.beside);
      return say('back');
    });
    return [...plan, ...this.lostIn(turns, new Set(changes.map((c) => c.k)))];
  }

  /** Files that were made and deleted again: nothing to go back to, but on a yes they come back. */
  private lostIn(turns: TurnRow[], planned: ReadonlySet<string>): Planned[] {
    const last = new Map(turns.flatMap((t) => this.lost(t.id)).map((c) => [c.k, c]));
    const all = [...last.values()].filter((c) => !planned.has(c.k));
    const states = this.batch(() => this.see(all.map((c) => c.file)));
    return all.flatMap((c, i): Planned[] => {
      const was = c.lost!;
      const kept = was.startsWith('l:') ? this.linkGood(was) : this.has(hashOf(was));
      // Something stands there again, or its copy went with age.
      if (!kept || states[i]!.v !== '-' || states[i]!.moved) return [];
      return [{ k: c.k, file: c.file, what: 'ask', does: 'write', why: 'made', chats: [], was, now: '-', seen: null }];
    });
  }

  /** What an undo that was cut off left in a file is nobody's work. */
  private half(c: Span, now: string): boolean {
    if (!c.halfway || c.now === '-') return false;
    // The old one was taken away, and the new one not written yet.
    if (now === '-') return true;
    if (![now, c.now].every((v) => v.startsWith('h:') && this.has(hashOf(v)))) return false;
    const [is, target] = [now, c.now].map((v) => this.get(hashOf(v))) as [Buffer, Buffer];
    if (target.subarray(0, is.length).equals(is)) return true;
    return c.was.startsWith('h:') && this.has(hashOf(c.was)) && halfWritten(is, this.get(hashOf(c.was)), target);
  }

  plan(turn: number, inside = false): PlannedFile[] {
    return this.planned([this.turn(turn)], inside).map(shown);
  }

  /** What going back to before a turn would do: it and every later one of its chat, one line for each file. */
  planTo(turn: number, inside = false): PlannedFile[] {
    return this.planned(this.from(this.turn(turn)), inside).map(shown);
  }

  private linkGood(v: string): boolean {
    const [, size, mtime, name] = v.split(':');
    const st = fs.statSync(this.linkFile(name!), { throwIfNoEntry: false });
    return st !== undefined && String(st.size) === size && String(st.mtimeMs) === mtime;
  }

  /** `only`: these files of it and no others. */
  undo(turn: number, also: string[] = [], only?: string[]): Undone {
    return this.goBack(turn, null, also, only);
  }

  /** Back to before a turn: it and every later one of its chat, as one undo. */
  undoTo(turn: number, also: string[] = [], inside = false): Undone {
    return this.goBack(turn, Number.MAX_SAFE_INTEGER, also, undefined, inside);
  }

  /**
   * Undoes a turn, or with `through` all from it up to that one. What is there now is safe on the disk, and the list
   * says what is about to be written, before the first file changes: after a power cut this undo can be finished or
   * taken back.
   */
  private goBack(turn: number, through: number | null, also: string[], only?: string[], inside = false): Undone {
    const t = this.turn(turn);
    const turnsOf = () => (through === null ? [this.turn(turn)] : this.from(t, through));
    for (const x of turnsOf()) if (x.ended === null) this.turnEnd(x.id);
    const look = this.lookAgain(t);
    const turns = turnsOf();
    const last = through === null ? null : (turns.at(-1)?.id ?? turn);
    const id = this.newTurn({ ...t, undoes: turn, through: last }, look);
    const yes = new Set(also.map((f) => fold(path.resolve(f))));
    try {
      const all = this.planned(turns, inside);
      const named = only && new Set(only.map((f) => fold(path.resolve(f))));
      // With a file that needs a link to go comes the link, and with that all that stood in its place.
      const links = new Set(all.flatMap((p) => (p.needs && named?.has(p.k) ? [p.needs] : [])));
      const plan = named
        ? all.filter((p) => named.has(p.k) || links.has(p.k) || (p.needs && (named.has(p.needs) || links.has(p.needs))))
        : all;
      // A yes to a link is one to what comes back in its place, and without it nothing there can.
      const goes = (p: Planned) => p.what === 'back' || (p.what === 'ask' && yes.has(p.k));
      const going = new Set(plan.filter((p) => !p.needs && goes(p)).map((p) => p.k));
      const todo = plan.filter((p) => (p.needs ? going.has(p.needs) : going.has(p.k)));
      // Deleting comes first: a file may stand where a folder has to come back.
      todo.sort((a, b) => Number(b.was === '-') - Number(a.was === '-'));
      this.db.exec('PRAGMA synchronous = FULL');
      try {
        this.batch(() => {
          for (const p of todo) this.note(id, { k: p.k, file: p.file, was: p.now, now: p.was }, true);
        });
      } finally {
        this.db.exec('PRAGMA synchronous = NORMAL');
      }
      const failed = this.putAllBack(todo);
      this.batch(() => {
        for (const [i, s] of this.see(todo.map((p) => p.file)).entries()) {
          this.take(s);
          this.sql('UPDATE changes SET now = ? WHERE turn = ? AND k = ?').run(s.v, id, todo[i]!.k);
        }
        for (const k of failed.keys())
          this.sql('DELETE FROM changes WHERE turn = ? AND k = ? AND was = now').run(id, k);
        // Already as it was: this undo says so, and has nothing to take back there.
        for (const p of plan)
          if (p.what === 'same') this.note(id, { k: p.k, file: p.file, was: p.now, now: p.now }, true);
        if (t.halfway) this.settle(t, all, all);
      });
      this.turnEnd(id);
      const tried = new Set(todo.map((p) => p.k));
      return {
        turn: id,
        files: plan.map((p) => {
          const no = failed.get(p.k);
          if (!no) return { ...shown(p), done: tried.has(p.k) };
          return { ...shown(p), what: no === 'changed' ? 'ask' : 'cannot', why: no, done: false };
        }),
      };
    } catch (e) {
      try {
        // It may have begun: the same as after a power cut.
        this.sql(
          `UPDATE turns SET ended = ?, halfway = EXISTS (SELECT 1 FROM changes c WHERE c.turn = turns.id)
           WHERE id = ? AND ended IS NULL`,
        ).run(Date.now(), id);
      } catch {
        // The next start of the app does.
      }
      throw e;
    }
  }

  /**
   * An undo that was cut off is dealt with: from now on its list says how far it got. `did` is how it went for each
   * file. One that stayed because it lies outside isn't dealt with: it goes on as an undo that was cut off.
   */
  private settle(u: TurnRow, plan: Planned[], did: PlannedFile[]): void {
    const left = new Set(did.flatMap((p) => (p.why === 'outside' ? [fold(p.file)] : [])));
    for (const p of plan) {
      if (left.has(p.k)) continue;
      // It never got to this one, so it is no undo of it.
      if (p.what === 'same') this.sql('DELETE FROM changes WHERE turn = ? AND k = ?').run(u.id, p.k);
      if (p.what === 'back') this.sql('UPDATE changes SET now = ? WHERE turn = ? AND k = ?').run(p.now, u.id, p.k);
    }
    const mine = this.rows(u.id).filter((c) => left.has(c.k));
    if (mine.length) {
      const id = this.newTurn(u, { whole: false });
      for (const c of mine) this.sql('UPDATE changes SET turn = ? WHERE turn = ? AND k = ?').run(id, u.id, c.k);
      this.sql('UPDATE turns SET ended = ?, halfway = 1 WHERE id = ?').run(Date.now(), id);
    }
    this.sql('UPDATE turns SET halfway = 0 WHERE id = ?').run(u.id);
  }

  /** Writes them, and says which it couldn't and why. */
  private putAllBack(todo: Planned[]): Map<string, NotKept | 'changed'> {
    const failed = new Map<string, NotKept | 'changed'>();
    let late = 0;
    for (const { k, file, was, seen: now } of todo)
      try {
        // A drive that answered none of three doesn't answer the rest either.
        if (late >= 3) throw Object.assign(new Error('late'), { code: 'ETIMEDOUT' });
        if (was === '-') this.hands.one({ op: 'remove', file, now });
        else if (isLink(was)) this.hands.one({ op: 'relink', file, target: targetOf(was), now });
        else if (was.startsWith('l:'))
          this.hands.one({ op: 'linkBack', from: this.linkFile(was.split(':')[3]!), file, now });
        else {
          const data = this.get(hashOf(was));
          const ms = this.o.stallMs + data.length / 5000;
          this.hands.one({ op: 'write', file, data, run: was.endsWith(':x'), now, ms });
        }
        late = 0;
      } catch (e) {
        if (codeOf(e) === 'ETIMEDOUT') late++;
        failed.set(k, FAILED[codeOf(e)] ?? 'open');
      }
    return failed;
  }

  /** An undo, by its turn. */
  private undoTurn(undo: number): TurnRow & { undoes: number } {
    const u = this.turn(undo);
    if (u.undoes === null) throw new UndoProblem('unknown');
    return { ...u, undoes: u.undoes };
  }

  bringBack(undo: number, also: string[] = [], inside = false): Undone {
    this.undoTurn(undo);
    return this.goBack(undo, null, also, undefined, inside);
  }

  /** What this undo had on its list was chosen then, and isn't asked about again unless it changed since. */
  finish(undo: number, also: string[] = [], inside = false): Undone {
    const u = this.undoTurn(undo);
    const plan = this.planned([u]);
    const files = (this.sql('SELECT file FROM changes WHERE turn = ?').all(undo) as { file: string }[]).map(
      (c) => c.file,
    );
    const chosen = plan.filter((p) => p.what === 'back' || p.what === 'same').map((p) => p.file);
    const r = this.goBack(u.undoes, u.through, [...chosen, ...also], [...files, ...also], inside);
    this.batch(() => this.settle(u, plan, r.files));
    return r;
  }

  // ---- size and age ----------------------------------------------------------------------------------

  private bytes(): number {
    const sum = (sub: string, of: (st: fs.Stats) => number) =>
      fs.readdirSync(path.join(this.dir, sub)).reduce((n, f) => n + of(fs.statSync(path.join(this.dir, sub, f))), 0);
    const list = ['undo.db', 'undo.db-wal'].reduce(
      (n, f) => n + (fs.statSync(path.join(this.dir, f), { throwIfNoEntry: false })?.size ?? 0),
      0,
    );
    // A second name costs nothing until the first one is gone.
    return sum('packs', (st) => st.size) + this.bufBytes + sum('links', (st) => (st.nlink === 1 ? st.size : 0)) + list;
  }

  space(): Space {
    const turns = this.sql(
      `SELECT folder, count(*) n FROM turns t WHERE undoes IS NULL AND EXISTS (SELECT 1 FROM changes c
         WHERE c.turn = t.id AND (c.was <> c.now OR c.lost IS NOT NULL)) GROUP BY folder`,
    ).all() as {
      folder: number;
      n: number;
    }[];
    const byFolder = new Map(turns.map((r) => [r.folder, r.n]));
    return {
      bytes: this.bytes(),
      limit: this.o.capBytes,
      days: this.o.days,
      folders: this.folders().map((f) => ({
        folder: f.dir,
        files: this.count(f.dir),
        turns: byFolder.get(f.id) ?? 0,
      })),
      big: this.alone().reduce((n, l) => ({ files: n.files + 1, bytes: n.bytes + l.bytes }), { files: 0, bytes: 0 }),
    };
  }

  /** The second names whose first one is gone: each is all there is of a big file that was deleted. */
  private alone(): { name: string; bytes: number }[] {
    return fs.readdirSync(path.join(this.dir, 'links')).flatMap((name) => {
      const st = fs.statSync(this.linkFile(name), { throwIfNoEntry: false });
      return st?.nlink === 1 ? [{ name, bytes: st.size }] : [];
    });
  }

  /** Lets go of those. Their places on the lists say that the copy is gone. */
  *freeing(): Generator<void, { files: number; bytes: number }> {
    if (this.atWork().length) throw new UndoProblem('busy');
    const all = this.alone();
    this.batch(() => {
      for (const { name } of all)
        for (const [v, table] of HOLDS)
          this.sql(
            `UPDATE ${table} SET ${v} = 'x:gone:' || substr(${v}, 3, length(${v}) - 35) WHERE ${v} LIKE 'l:%' AND ${v} LIKE ?`,
          ).run(`%:${name}`);
    });
    // What this remembers still names them.
    this.dirs = new Map();
    this.loaded = new Set();
    yield* this.sweep();
    return { files: all.length, bytes: all.reduce((n, l) => n + l.bytes, 0) };
  }

  limits(days: number, capBytes: number): null {
    this.o.days = days;
    this.o.capBytes = capBytes;
    return null;
  }

  /**
   * Old turns go, and then the oldest until it fits. What the folders hold now keeps its copy, and so does the newest
   * turn of each folder that changed something: where the folders alone are over the limit, nothing would be won.
   */
  *tidying(now = Date.now()): Generator<void, { turns: number; fits: boolean }> {
    let gone = Number(this.sql('DELETE FROM turns WHERE ended < ?').run(now - this.o.days * DAY_MS).changes);
    yield* this.sweep();
    const tenth = `DELETE FROM turns WHERE id IN (SELECT id FROM turns WHERE ended IS NOT NULL
      AND id NOT IN (SELECT max(t.id) FROM turns t WHERE EXISTS (SELECT 1 FROM changes c WHERE c.turn = t.id) GROUP BY t.folder)
      ORDER BY id LIMIT max(1, (SELECT count(*) / 10 FROM turns)))`;
    while (this.bytes() > this.o.capBytes) {
      const n = Number(this.sql(tenth).run().changes);
      if (!n) break;
      gone += n;
      yield* this.sweep();
    }
    return { turns: gone, fits: this.bytes() <= this.o.capBytes };
  }

  tidy(now?: number): { turns: number; fits: boolean } {
    return drain(this.tidying(now));
  }

  *forgetting(asked: string | string[] | null, { force, listed }: Forget = {}): Generator<void, null> {
    const all = this.folders();
    const these = new Map<number, Folder>();
    for (const dir of asked === null ? all.map((f) => f.dir) : [asked].flat()) {
      // Where it was: through a link that took its place, this would be another project's.
      const f = this.exact(dir) ?? (listed ? undefined : this.behind(dir));
      if (f) these.set(f.id, f);
    }
    if (!force && this.atWork().some((t) => these.has(t.folder))) throw new UndoProblem('busy');
    for (const f of these.values()) {
      this.drop(f);
      yield;
    }
    if (!these.size && asked !== null) return null;
    yield* this.sweep();
    // One that was put aside as broken holds names too, and nobody reads it any more.
    fs.rmSync(path.join(this.dir, 'undo.db.broken'), { force: true });
    this.compact();
    return null;
  }

  /** A folder on the list that is reached by another name, when it can be reached. */
  private behind(dir: string): Folder | undefined {
    try {
      return this.exact(this.real(dir).dir);
    } catch {
      return undefined;
    }
  }

  /** Writes the list anew without what was deleted: its free pages would still hold the names of files. */
  private compact(): void {
    try {
      // In memory: a temporary file would be one more place with names in it.
      this.db.exec('PRAGMA temp_store = MEMORY; VACUUM; PRAGMA wal_checkpoint(TRUNCATE)');
    } catch {
      // No room for it now. The next time does it.
    }
  }

  private *forgetFolder(folder: Folder): Generator<void> {
    this.drop(folder);
    yield* this.sweep();
  }

  /** Takes a folder off the list. Its copies go with the next `sweep`. */
  private drop(folder: Folder): void {
    const k = fold(folder.dir);
    this.batch(() => {
      this.known(folder.dir);
      this.sql('DELETE FROM turns WHERE folder = ?').run(folder.id);
      this.sql('DELETE FROM folders WHERE id = ?').run(folder.id);
      // Another folder around it or in it still needs what it shares with this one.
      const others = this.folders().map((f) => fold(f.dir));
      for (const [d, known] of this.dirs)
        if (within(k, d) && !others.some((o) => within(o, d))) {
          this.sql('DELETE FROM files WHERE dir = ?').run(known.id);
          this.sql('DELETE FROM dirs WHERE id = ?').run(known.id);
          this.dirs.delete(d);
        }
      this.loaded.delete(k);
    });
  }

  forget(asked: string | string[] | null, how?: Forget): null {
    return drain(this.forgetting(asked, how));
  }

  freeBig(): { files: number; bytes: number } {
    return drain(this.freeing());
  }

  /** Takes away the copies nobody needs, and the room they took. */
  private *sweep(): Generator<void> {
    const used = (kind: 'h' | 'l') =>
      HOLDS.map(
        ([v, table]) =>
          `SELECT ${kind === 'h' ? `substr(${v}, 3, 64)` : v} v FROM ${table} WHERE ${v} LIKE '${kind}:%'`,
      ).join(' UNION ');
    this.batch(() =>
      this.db.exec(`DELETE FROM changes WHERE turn NOT IN (SELECT id FROM turns);
        DELETE FROM steps WHERE turn NOT IN (SELECT id FROM turns);
        DELETE FROM blobs WHERE hash NOT IN (${used('h')});`),
    );
    const links = new Set((this.sql(used('l')).all() as { v: string }[]).map((r) => r.v.split(':')[3]));
    for (const f of fs.readdirSync(path.join(this.dir, 'links')))
      if (!links.has(f)) fs.rmSync(this.linkFile(f), { force: true });
    this.nextPack();
    yield;
    const needed = (n: number) =>
      (this.sql('SELECT ifnull(sum(len), 0) n FROM blobs WHERE pack = ?').get(n) as { n: number }).n;
    // Packs nobody needs go first: writing one again takes room.
    const packs = this.packs().filter((n) => n < this.pack);
    for (const n of packs.sort((a, b) => needed(a) - needed(b))) {
      const live = needed(n);
      // A pack with enough waste in it is written again with what is still needed.
      if (live > fs.statSync(this.packFile(n)).size * 0.75) continue;
      if (live) this.repack(n);
      fs.rmSync(this.packFile(n), { force: true });
      yield;
    }
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  }

  private repack(n: number): void {
    const fd = fs.openSync(this.packFile(n), 'r');
    try {
      this.batch(() => {
        const all = this.sql('SELECT hash, off, len FROM blobs WHERE pack = ? ORDER BY off').all(n) as {
          hash: string;
          off: number;
          len: number;
        }[];
        for (const b of all) {
          const body = Buffer.allocUnsafeSlow(b.len);
          fs.readSync(fd, body, 0, b.len, b.off);
          this.add(body);
          this.sql('UPDATE blobs SET pack = ?, off = ? WHERE hash = ?').run(this.pack, this.off - b.len, b.hash);
        }
      });
    } finally {
      fs.closeSync(fd);
    }
  }
}
