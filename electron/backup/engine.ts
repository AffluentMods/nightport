// Making a backup, looking into one, and making a new database out of one. A backup may come from anybody, so
// nothing in it is believed: its rows are copied into a database this Nightport makes itself (none of the file's
// own triggers, views or tables), and whatever could start, reach or delete something is off unless it is the same
// here now. swap.ts then puts the result in place at the next start. All of it runs in a thread (backup-worker.ts).
// No Electron imports.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { copyFile, stat } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { rulesIn } from '../settings';
import type { BackupContents, BackupLeftOut, BackupMade, BackupOff } from '../shared/types';
import { type Migration, migrate } from '../store/db';
import { UserError } from '../store/repo';
import { compareVersions } from '../update/manifest';
import { absOf, chatIdOfFolder, cleanRel } from '../vault/layout';
import {
  BACKUP_FORMAT,
  type FreeSpace,
  MAX_UNPACKED,
  damaged,
  freeSpace,
  kindOf,
  needFolder,
  needRoom,
  pack,
  tooNew,
  unpack,
  whyNotRead,
} from './container';
import {
  type FoundNote,
  MAX_NOTE,
  MAX_NOTES,
  PATIENCE_MS,
  chatOfNote,
  findNotes,
  isNoteRel,
  looksLikeKey,
  readIfThere,
  readWhole,
  sha256,
  staysInside,
} from './notes';
import {
  GONE_TABLES,
  HERE_TABLES,
  asHere,
  KEPT_TABLES,
  inFile,
  plainAddress,
  plainArgs,
  settingRule,
  withoutKeys,
} from './rules';
import { WINDOW_CHOICES, WINDOW_COMES_BACK, WINDOW_PICTURE, type WindowLook, pictureIn, theirChoices } from './window';

export { inWords } from './container';

type Json = Record<string, unknown>;
const q = (name: string) => `"${name.replace(/"/g, '""')}"`;
const notOurs = () => new UserError("This file isn't a Nightport backup. Nothing was changed here.", 'backup_not_ours');

interface Column {
  name: string;
  type: string;
  /** Not 0: made by the table itself, which none of ours is. */
  hidden: number;
}
const columns = (db: DatabaseSync, schema: string, table: string): Column[] =>
  (db.prepare('SELECT name, type, hidden FROM pragma_table_xinfo(?, ?)').all(table, schema) as unknown as Column[]).map(
    (c) => ({ name: c.name, type: c.type.toUpperCase(), hidden: c.hidden }),
  );

const count = (db: DatabaseSync, sql: string, ...args: (string | number)[]) =>
  Number((db.prepare(sql).get(...args) as { n: number }).n);

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const objects = (v: unknown): Json[] => (Array.isArray(v) ? v.filter(isObject) : []);
const texts = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

// ---- Making one ----

export interface MakeOptions {
  /** The database in use: it is only read, and chats go on writing to it. */
  dbFile: string;
  vaultRoot: string;
  /** An empty folder of this run's own, on this computer. */
  work: string;
  /** The backup's full path. */
  target: string;
  app: string;
  /** What the window keeps of my choices, and the picture beside my name. Left out: the file has none. */
  look?: WindowLook;
  now?: () => Date;
  free?: FreeSpace;
}

/** What of a setting goes in the file, or undefined when nothing does. */
function settingForFile(key: string, text: string): string | undefined {
  // As it is now is in `look`: what the database has was written when one was put back.
  if (!inFile(key) || key === WINDOW_CHOICES || key === WINDOW_PICTURE) return undefined;
  const value = parse(text);
  if (value === undefined) return undefined;
  if (key !== 'mcpServers') return withoutKeys(text);
  // Only what Nightport keeps there (mcp/servers.ts): the values of a server's variables and headers are not in it.
  return JSON.stringify(
    objects(value).map((s) => ({
      name: s.name,
      transport: s.transport,
      enabled: s.enabled,
      command: typeof s.command === 'string' ? plainArgs([s.command])[0] : null,
      args: plainArgs(texts(s.args)),
      url: typeof s.url === 'string' ? plainAddress(s.url) : null,
      secretNames: texts(s.secretNames),
      trustReadOnly: s.trustReadOnly,
      projectIds: s.projectIds,
    })),
  );
}

export async function makeBackup(o: MakeOptions): Promise<BackupMade> {
  if (path.resolve(o.target) === path.resolve(o.dbFile))
    throw new UserError('Choose another place for the backup.', 'backup_bad_target');
  await needFolder(path.dirname(o.target));
  const body = path.join(o.work, 'body.db');
  const made = (o.now?.() ?? new Date()).toISOString();
  const found = findNotes(o.vaultRoot);
  const size = (f: string) => (existsSync(f) ? statSync(f).size : 0);
  const about = size(o.dbFile) + size(`${o.dbFile}-wal`) + found.notes.reduce((n, f) => n + f.size, 0);
  await needRoom(o.work, about, o.free ?? freeSpace);
  await needRoom(path.dirname(o.target), about, o.free ?? freeSpace);

  const leftOut: BackupLeftOut = {
    notesWithKeys: found.keyFiles,
    largeNotes: found.large,
    keyFolders: found.keyFolders,
    busyNotes: [],
    waitingMessages: 0,
  };
  let schema = 0;
  const db = new DatabaseSync(body, { enableForeignKeyConstraints: false });
  try {
    db.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA busy_timeout = 10000');
    db.function('np_plain', { deterministic: true }, (v) => (typeof v === 'string' ? withoutKeys(v) : v));
    db.prepare('ATTACH ? AS src').run(o.dbFile);
    // One transaction: everything is read as it was at one moment, whatever the chats write meanwhile.
    db.exec('BEGIN');
    db.exec(
      'CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, name TEXT NOT NULL, sha256 TEXT NOT NULL, applied_at TEXT)',
    );
    db.exec('INSERT INTO main.schema_migrations SELECT version, name, sha256, applied_at FROM src.schema_migrations');
    schema = count(db, 'SELECT MAX(version) AS n FROM main.schema_migrations');
    const sqlOf = db.prepare("SELECT sql FROM src.sqlite_master WHERE type = 'table' AND name = ?");
    for (const table of [...KEPT_TABLES, 'settings']) {
      const row = sqlOf.get(table) as { sql: string } | undefined;
      if (!row) throw new Error(`The table ${table} is missing.`);
      db.exec(row.sql);
      if (table === 'settings') continue;
      const cols = columns(db, 'src', table);
      const from = cols.map((c) => (c.type === 'TEXT' ? `np_plain(${q(c.name)})` : q(c.name)));
      db.exec(
        `INSERT INTO main.${q(table)} (${cols.map((c) => q(c.name)).join(', ')}) SELECT ${from.join(', ')} FROM src.${q(table)}`,
      );
    }
    const put = db.prepare('INSERT INTO main.settings (key, value) VALUES (?, ?)');
    for (const s of db.prepare('SELECT key, value FROM src.settings').all() as { key: string; value: string }[]) {
      const value = settingForFile(s.key, s.value);
      if (value !== undefined) put.run(s.key, value);
    }
    if (o.look) {
      put.run(WINDOW_CHOICES, withoutKeys(JSON.stringify(theirChoices(o.look.choices))));
      // A picture is no text: what looks like a key in it is none.
      put.run(WINDOW_PICTURE, JSON.stringify(pictureIn(o.look.picture)));
    }
    const address = db.prepare('UPDATE main.connections SET base_url = ? WHERE id = ?');
    for (const c of db.prepare('SELECT id, base_url FROM main.connections WHERE base_url IS NOT NULL').all() as {
      id: string;
      base_url: string;
    }[])
      address.run(plainAddress(c.base_url), c.id);
    leftOut.waitingMessages = count(db, 'SELECT COUNT(*) AS n FROM src.queued_messages');

    db.exec(
      'CREATE TABLE backup_notes (rel TEXT PRIMARY KEY COLLATE NOCASE, sha256 TEXT NOT NULL, data BLOB NOT NULL)',
    );
    const note = db.prepare('INSERT OR IGNORE INTO main.backup_notes (rel, sha256, data) VALUES (?, ?, ?)');
    /** Puts one in, and says whether that is done: not while another program is saving it. */
    const take = ({ rel }: FoundNote): boolean => {
      const data = readWhole(absOf(o.vaultRoot, rel));
      if (data === 'later') return false;
      if (data === 'gone') return true;
      if (data.length > MAX_NOTE) leftOut.largeNotes.push(rel);
      else if (looksLikeKey(rel, data)) leftOut.notesWithKeys.push(rel);
      else note.run(rel, sha256(data), data);
      return true;
    };
    const until = Date.now() + PATIENCE_MS;
    let left = found.notes.filter((f) => !take(f));
    while (left.length && Date.now() < until) {
      await wait(50);
      left = left.filter((f) => !take(f));
    }
    leftOut.busyNotes.push(...left.map((f) => f.rel));
    db.exec('CREATE TABLE backup_about (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    const say = db.prepare('INSERT INTO main.backup_about (key, value) VALUES (?, ?)');
    say.run('app', o.app);
    say.run('made', made);
    db.exec('COMMIT');
    db.exec('DETACH src');
  } finally {
    db.close();
  }
  const bytes = await pack(body, o.target, { format: BACKUP_FORMAT, app: o.app, made, schema });
  const look = openBody(body);
  try {
    return { file: o.target, bytes, holds: holds(look, 'backup', made, o.app), leftOut };
  } finally {
    look.close();
  }
}

// ---- Looking into one ----

/** A database out of a file somebody gave me: read only, and nothing in it is called. */
function openBody(body: string): DatabaseSync {
  const db = new DatabaseSync(body, { readOnly: true, enableForeignKeyConstraints: false });
  db.exec('PRAGMA trusted_schema = OFF; PRAGMA cell_size_check = ON; PRAGMA mmap_size = 0');
  return db;
}

/** An ordinary table: not a view, and not one that a module answers for. */
const hasTable = (db: DatabaseSync, name: string) =>
  count(
    db,
    "SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ? AND sql NOT LIKE 'CREATE VIRTUAL%'",
    name,
  ) === 1;

/** What a database holds, in numbers. Chats of a huddle that wasn't ended don't count: they go at the next start. */
function holds(
  db: DatabaseSync,
  kind: BackupContents['kind'],
  made: string | null,
  app: string | null,
): BackupMade['holds'] {
  const mine = columns(db, 'main', 'chats').some((c) => c.name === 'temp') ? 'temp = 0' : '1';
  const notes = hasTable(db, 'backup_notes');
  const last = db.prepare('SELECT MAX(created_at) AS at FROM messages').get() as { at: unknown };
  const list = (sql: string, column: string) =>
    (db.prepare(sql).all() as Json[]).map((r) => String(r[column]).slice(0, 200));
  return {
    kind,
    made,
    app,
    chats: count(db, `SELECT COUNT(*) AS n FROM chats WHERE ${mine} AND archived_at IS NULL`),
    archivedChats: count(db, `SELECT COUNT(*) AS n FROM chats WHERE ${mine} AND archived_at IS NOT NULL`),
    messages: count(db, 'SELECT COUNT(*) AS n FROM messages'),
    lastMessageAt: typeof last.at === 'string' ? last.at.slice(0, 40) : null,
    projects: list('SELECT name FROM projects WHERE archived_at IS NULL ORDER BY name LIMIT 500', 'name'),
    settings: list('SELECT key FROM settings', 'key').filter(inFile).length,
    look: count(db, 'SELECT COUNT(*) AS n FROM settings WHERE key = ?', WINDOW_CHOICES) > 0,
    notes: notes ? count(db, 'SELECT COUNT(*) AS n FROM backup_notes') : 0,
    memory: notes
      ? list("SELECT rel FROM backup_notes WHERE rel LIKE 'memory/%' ORDER BY rel LIMIT 200", 'rel').map((r) =>
          r.slice('memory/'.length),
        )
      : [],
  };
}

/**
 * Checks that a database is one this Nightport could have made, at this or an earlier version: its versions are
 * ours from the first on, and every table has the columns it had then. Returns its version. A migration's checksum
 * doesn't count: another build may write its comments otherwise, and the new database is made of our own.
 */
function checkSchema(db: DatabaseSync, migrations: readonly Migration[]): number {
  const known = [...migrations].sort((a, b) => a.version - b.version);
  if (!hasTable(db, 'schema_migrations') || !hasTable(db, 'chats') || !hasTable(db, 'settings')) throw notOurs();
  let rows: { version: number; name: string }[];
  try {
    rows = db
      .prepare('SELECT version, name FROM schema_migrations ORDER BY version LIMIT 10000')
      .all() as unknown as typeof rows;
  } catch {
    throw notOurs();
  }
  if (!rows.length) throw notOurs();
  if (rows.some((r) => typeof r.version === 'number' && r.version > known.at(-1)!.version)) throw tooNew();
  rows.forEach((r, i) => {
    const m = known[i];
    if (!m || m.version !== r.version || m.name !== r.name) throw damaged();
  });
  const version = rows.at(-1)!.version;
  const was = new DatabaseSync(':memory:');
  try {
    migrate(
      was,
      known.filter((m) => m.version <= version),
    );
    const shape = (of: DatabaseSync, table: string) =>
      hasTable(of, table)
        ? columns(of, 'main', table)
            .map((c) => `${c.name} ${c.type} ${c.hidden}`)
            .join()
        : '';
    for (const table of [...KEPT_TABLES, 'settings']) if (shape(was, table) !== shape(db, table)) throw damaged();
  } finally {
    was.close();
  }
  return version;
}

export interface LookOptions {
  file: string;
  /** An empty folder of this run's own: the database in the file is unpacked here, as body.db. */
  work: string;
  app: string;
  migrations: readonly Migration[];
  free?: FreeSpace;
}

/** Reads the chosen file once: the database in it goes to `body`. */
async function takeIn(o: LookOptions, body: string) {
  const info = await stat(o.file);
  if (!info.isFile()) throw notOurs();
  const kind = await kindOf(o.file);
  if (kind === 'other') throw notOurs();
  if (kind === 'backup') return { info, kind, header: await unpack(o.file, body, o.free) };
  // A copy of the database alone: what "Back up" made before 2.0, and what an update keeps.
  if (info.size > MAX_UNPACKED) throw notOurs();
  await needRoom(o.work, info.size * 2, o.free);
  await copyFile(o.file, body);
  return { info, kind, header: null };
}

/** Unpacks a backup beside everything else, checks it, and tells what is in it. Changes nothing. */
export async function lookInto(o: LookOptions): Promise<Omit<BackupContents, 'id'>> {
  const body = path.join(o.work, 'body.db');
  const { info, kind, header } = await takeIn(o, body).catch(async (e: unknown) => {
    throw await whyNotRead(e, o.file);
  });
  let app: string | null = null;
  let said: number | null = null;
  if (header) {
    app = header.app;
    said = header.schema;
  }
  let db: DatabaseSync | undefined;
  try {
    db = openBody(body);
    const version = checkSchema(db, o.migrations);
    // A later version may have changed no table. What isn't a version isn't ours.
    let later: boolean;
    try {
      later = app !== null && compareVersions(app, o.app) > 0;
    } catch {
      throw damaged();
    }
    if (later) throw tooNew();
    if (said !== null && said !== version) throw damaged();
    checkWhole(db);
    if (kind === 'backup' && (!hasTable(db, 'backup_notes') || !hasTable(db, 'backup_about'))) throw damaged();
    const made =
      kind === 'backup'
        ? (db.prepare("SELECT value FROM backup_about WHERE key = 'made'").get() as Json | undefined)?.value
        : info.mtime.toISOString();
    const at = typeof made === 'string' && !Number.isNaN(Date.parse(made)) ? new Date(made).toISOString() : null;
    return { name: path.basename(o.file), bytes: info.size, ...holds(db, kind, at, app) };
  } catch (e) {
    // SQLite's own words for a file it can't make sense of. A full disk is told as that.
    const err = e as { code?: string; errcode?: number };
    if (err.code === 'ERR_SQLITE_ERROR' && err.errcode !== 13) throw damaged();
    throw e;
  } finally {
    db?.close();
  }
}

function checkWhole(db: DatabaseSync): void {
  const row = db.prepare('PRAGMA quick_check(1)').get() as Json | undefined;
  if (!row || Object.values(row)[0] !== 'ok') throw damaged();
}

// ---- Making the new database out of it ----

export interface ReadyNote {
  rel: string;
  /** Its content is the file of this name in the folder `notes` beside the new database. */
  n: number;
  sha256: string;
}

export interface PrepareOptions {
  /** Where lookInto left body.db; new.db and notes are made beside it. */
  work: string;
  /** The database in use. */
  dbFile: string;
  vaultRoot: string;
  /** Where chats without a project work on this computer. */
  generalDir: string;
  migrations: readonly Migration[];
  free?: FreeSpace;
}

export interface Prepared {
  notes: ReadyNote[];
  off: BackupOff;
}

interface Settings {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}

function settingsOf(db: DatabaseSync, schema: 'main' | 'cur'): Settings {
  const get = db.prepare(`SELECT value FROM ${schema}.settings WHERE key = ?`);
  return {
    get: (key) => {
      const row = get.get(key) as { value: string } | undefined;
      return row ? parse(row.value) : undefined;
    },
    set: (key, value) => {
      db.prepare(`DELETE FROM ${schema}.settings WHERE key = ?`).run(key);
      if (value !== undefined)
        db.prepare(`INSERT INTO ${schema}.settings (key, value) VALUES (?, ?)`).run(key, JSON.stringify(value));
    },
  };
}

/** A path another computer answers for, or none at all: only looking at it would already reach out. */
const reachesOut = (p: string) => /^[\\/]{2}/.test(p) || !path.isAbsolute(p) || p.includes('\0');

/**
 * Makes new.db: the rows of the backup in a database of this version, with this computer's own things as they are
 * now. Nothing in use is changed.
 */
export async function prepare(o: PrepareOptions): Promise<Prepared> {
  const body = path.join(o.work, 'body.db');
  const fresh = path.join(o.work, 'new.db');
  const known = [...o.migrations].sort((a, b) => a.version - b.version);
  rmSync(fresh, { force: true });
  rmSync(path.join(o.work, 'notes'), { recursive: true, force: true });
  await needRoom(o.work, (await stat(body)).size * 2, o.free);

  const look = openBody(body);
  let version: number;
  let has: Set<string>;
  try {
    version = checkSchema(look, known);
    has = new Set([...KEPT_TABLES, 'settings', 'backup_notes'].filter((t) => hasTable(look, t)));
  } finally {
    look.close();
  }

  const off: BackupOff = {
    schedules: [],
    toolServers: [],
    skills: [],
    networkProjects: [],
    teams: 0,
    reminders: 0,
    fullAuto: 0,
    copiesGone: 0,
    connections: 0,
    notesSkipped: 0,
  };
  const db = new DatabaseSync(fresh, { enableForeignKeyConstraints: false });
  try {
    db.exec('PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA busy_timeout = 10000');
    migrate(
      db,
      known.filter((m) => m.version <= version),
    );
    // A migration that rebuilds a table turns them on again when it is done.
    db.exec('PRAGMA foreign_keys = OFF');
    db.prepare('ATTACH ? AS src').run(body);
    db.exec('BEGIN');
    try {
      for (const table of [...KEPT_TABLES, 'settings']) {
        if (!has.has(table)) continue;
        // What a new database starts with is replaced too.
        db.exec(`DELETE FROM main.${q(table)}`);
        const cols = columns(db, 'main', table);
        // A text column holds text, whatever the file has in it.
        const from = cols.map((c) =>
          c.type === 'TEXT'
            ? `CASE WHEN ${q(c.name)} IS NULL THEN NULL ELSE CAST(${q(c.name)} AS TEXT) END`
            : q(c.name),
        );
        db.exec(
          `INSERT INTO main.${q(table)} (${cols.map((c) => q(c.name)).join(', ')}) SELECT ${from.join(', ')} FROM src.${q(table)}`,
        );
      }
      db.exec('COMMIT');
    } catch (e) {
      // Rows our own tables don't take.
      if (/constraint/i.test((e as Error).message)) throw damaged();
      throw e;
    }
    migrate(db, known);
    // When it all began: the notes Nightport writes say it (vault/indexes.ts databaseBorn).
    db.exec(`UPDATE main.schema_migrations SET applied_at = COALESCE(
      (SELECT datetime(s.applied_at) FROM src.schema_migrations s WHERE s.version = schema_migrations.version), applied_at)`);
    db.exec('PRAGMA foreign_keys = OFF');
    db.prepare('ATTACH ? AS cur').run(o.dbFile);
    db.exec('BEGIN');
    plainIds(db);
    careful(db, o, off);
    const notes = readyNotes(db, o, has.has('backup_notes'), off);
    db.exec('COMMIT');
    if (db.prepare('PRAGMA main.foreign_key_check').get()) throw damaged();
    db.exec('DETACH cur; DETACH src');
    checkWhole(db);
    return { notes, off };
  } finally {
    db.close();
  }
}

/** Some ids name a folder that is later removed with all in it: none may lead out of where it belongs. */
function plainIds(db: DatabaseSync): void {
  for (const table of KEPT_TABLES) {
    if (!columns(db, 'main', table).some((c) => c.name === 'id' && c.type === 'TEXT')) continue;
    for (const { id } of db.prepare(`SELECT id FROM main.${q(table)}`).all() as { id: string }[])
      // eslint-disable-next-line no-control-regex -- matching them is the point
      if (!/^(?!\.)[^\\/\u0000-\u001f]{1,200}$/.test(id)) throw damaged();
  }
}

/** What could start, reach or delete something: only as it is here now, else off. */
function careful(db: DatabaseSync, o: PrepareOptions, off: BackupOff): void {
  const run = (sql: string, ...args: (string | number | null)[]) => Number(db.prepare(sql).run(...args).changes);
  const next = settingsOf(db, 'main');
  const now = settingsOf(db, 'cur');

  // This computer's own tables, as they are. What is made again, and what would go out by itself, is not there.
  for (const table of HERE_TABLES) {
    const cols = columns(db, 'main', table)
      .map((c) => q(c.name))
      .join(', ');
    run(`DELETE FROM main.${table}`);
    run(`INSERT INTO main.${table} (${cols}) SELECT ${cols} FROM cur.${table}`);
  }
  for (const table of GONE_TABLES) run(`DELETE FROM main.${table}`);

  // Chats without a project work in a folder of Nightport's own, which has another path on another computer.
  const general = next.get('generalProjectId');
  if (typeof general === 'number') {
    const here = now.get('generalProjectId');
    const at =
      typeof here === 'number'
        ? (db.prepare('SELECT path FROM cur.projects WHERE id = ?').get(here) as { path: string } | undefined)?.path
        : undefined;
    run(
      'UPDATE main.projects SET path = ?1 WHERE id = ?2 AND NOT EXISTS (SELECT 1 FROM main.projects WHERE path = ?1)',
      at ?? o.generalDir,
      general,
    );
  }
  // A project on the network is looked at as soon as it is listed: it waits in the archive until I add it again.
  for (const p of db
    .prepare(
      `SELECT id, name, path FROM main.projects p WHERE archived_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM cur.projects h WHERE h.path = p.path AND h.archived_at IS NULL) ORDER BY name`,
    )
    .all() as { id: number; name: string; path: string }[]) {
    if (!reachesOut(p.path)) continue;
    run("UPDATE main.projects SET archived_at = datetime('now') WHERE id = ?", p.id);
    off.networkProjects.push(p.name);
  }

  // A chat that is here now, in the same project: what I allowed it stands.
  db.exec('CREATE TEMP TABLE same_chat (id INTEGER PRIMARY KEY)');
  db.exec(`INSERT INTO temp.same_chat
    SELECT c.id FROM main.chats c JOIN main.projects p ON p.id = c.project_id
      JOIN cur.chats h ON h.id = c.id AND h.created_at = c.created_at AND h.provider = c.provider
      JOIN cur.projects hp ON hp.id = h.project_id AND hp.path = p.path`);
  const same = '(chats.id IN (SELECT id FROM temp.same_chat))';
  const was = (column: string) => `(SELECT h.${column} FROM cur.chats h WHERE h.id = chats.id)`;
  off.fullAuto = run(
    `UPDATE main.chats SET permission_mode = 'auto'
       WHERE permission_mode = 'fullAuto' AND NOT (${same} AND ${was('permission_mode')} IS 'fullAuto')`,
  );
  run(`UPDATE main.chats SET allow_edits = 0 WHERE allow_edits <> 0 AND NOT (${same} AND ${was('allow_edits')} IS 1)`);
  // One that was working when the backup was made has no answer in it: it says so, and goes on when I tell it to.
  run(`UPDATE main.chats SET running_at = NULL,
    interrupted_at = CASE WHEN archived_at IS NULL THEN COALESCE(running_at, interrupted_at) END`);
  // Archiving a chat deletes its copy of the project, so the path must be the one it has here.
  for (const c of db
    .prepare(
      `SELECT id, worktree_path AS dir, archived_at, (${same} AND ${was('worktree_path')} IS worktree_path) AS ours
         FROM main.chats WHERE worktree_path IS NOT NULL`,
    )
    .all() as { id: number; dir: string; archived_at: string | null; ours: number }[]) {
    if (c.ours && existsSync(c.dir)) continue;
    run('UPDATE main.chats SET worktree_path = NULL, branch = NULL, base_branch = NULL WHERE id = ?', c.id);
    if (c.archived_at === null) off.copiesGone++;
  }
  // Its folder: the one it has here now (it is renamed with the chat), else one that can only be a chat's.
  for (const c of db
    .prepare(
      `SELECT id, temp, folder, CASE WHEN ${same} THEN ${was('folder')} END AS here FROM main.chats WHERE folder IS NOT NULL`,
    )
    .all() as { id: number; temp: number; folder: string; here: string | null }[]) {
    const parts = c.folder.split('/');
    const plain = cleanRel(c.folder) === c.folder && parts.length <= 2 && chatIdOfFolder(parts.at(-1)!) === c.id;
    const folder = c.here ?? (plain && !c.temp ? c.folder : null);
    if (folder !== c.folder) run('UPDATE main.chats SET folder = ? WHERE id = ?', folder, c.id);
  }
  for (const [column, list] of [
    ['claude_account', 'claudeAccounts'],
    ['codex_account', 'codexAccounts'],
  ] as const) {
    const ids = new Set(objects(now.get(list)).map((a) => a.id));
    for (const c of db.prepare(`SELECT id, ${column} AS a FROM main.chats WHERE ${column} IS NOT NULL`).all() as {
      id: number;
      a: string;
    }[])
      if (!ids.has(c.a)) run(`UPDATE main.chats SET ${column} = NULL WHERE id = ?`, c.id);
  }
  // An AI's own record of a chat goes on only where nothing was said since; else the chat is told to it again.
  const lastOf = (schema: string) =>
    `(SELECT MAX(m.id) FROM ${schema}.messages m WHERE m.chat_id = provider_sessions.chat_id)`;
  run(`DELETE FROM main.provider_sessions WHERE NOT (chat_id IN (SELECT id FROM temp.same_chat)
    AND EXISTS (SELECT 1 FROM cur.provider_sessions h WHERE h.chat_id = provider_sessions.chat_id
      AND h.provider = provider_sessions.provider AND h.session_id = provider_sessions.session_id)
    AND ${lastOf('main')} IS ${lastOf('cur')})`);

  // What runs by the clock or by itself.
  const schedule = `EXISTS (SELECT 1 FROM cur.schedules h WHERE h.id = schedules.id AND h.chat_id = schedules.chat_id
    AND h.prompt = schedules.prompt AND h.cadence = schedules.cadence AND h.enabled = 1
    AND schedules.chat_id IN (SELECT id FROM temp.same_chat))`;
  off.schedules = (
    db.prepare(`SELECT name FROM main.schedules WHERE enabled = 1 AND NOT ${schedule} ORDER BY name`).all() as {
      name: string;
    }[]
  ).map((s) => s.name);
  run(`UPDATE main.schedules SET enabled = 0 WHERE NOT ${schedule}`);
  // Else one that ran since would be due at once.
  run(`UPDATE main.schedules SET waiting = 0, next_run_at = CASE WHEN enabled = 1
    THEN (SELECT h.next_run_at FROM cur.schedules h WHERE h.id = schedules.id) ELSE next_run_at END`);
  off.reminders = run(`DELETE FROM main.reminders WHERE NOT (chat_id IN (SELECT id FROM temp.same_chat)
    AND EXISTS (SELECT 1 FROM cur.reminders h WHERE h.id = reminders.id AND h.chat_id = reminders.chat_id
      AND h.text = reminders.text AND h.due_at = reminders.due_at))`);
  off.teams = run("UPDATE main.teams SET paused = 'me' WHERE ended_at IS NULL AND paused IS NOT 'me'");
  run("UPDATE main.sub_orchestrators SET status = 'paused' WHERE status = 'active'");
  // Undoing a game's setup writes and deletes files by what is in these rows.
  run(`DELETE FROM main.game_studio_steps WHERE NOT EXISTS (SELECT 1 FROM cur.game_studio_steps h
    WHERE h.run_id = game_studio_steps.run_id AND h.n = game_studio_steps.n AND h.undo IS game_studio_steps.undo)`);
  run(`DELETE FROM main.game_studio_runs
    WHERE NOT EXISTS (SELECT 1 FROM cur.game_studio_runs h WHERE h.id = game_studio_runs.id)`);
  for (const a of db.prepare('SELECT id, path FROM main.attachments').all() as { id: number; path: string }[])
    if (cleanRel(a.path) !== a.path) run('DELETE FROM main.attachments WHERE id = ?', a.id);

  // Connections. The key is kept by the connection's id: one with another address must not get it.
  const voice = next.get('voice');
  for (const c of db
    .prepare(
      `SELECT c.id FROM main.connections c WHERE NOT EXISTS
         (SELECT 1 FROM cur.connections h WHERE h.id = c.id AND h.kind = c.kind AND h.base_url IS c.base_url)`,
    )
    .all() as { id: string }[]) {
    const id = randomUUID();
    run(
      'UPDATE main.connections SET id = ?, check_ok = NULL, check_detail = NULL, check_at = NULL WHERE id = ?',
      id,
      c.id,
    );
    run('UPDATE main.model_profiles SET connection_id = ? WHERE connection_id = ?', id, c.id);
    if (isObject(voice) && voice.connectionId === c.id) next.set('voice', { ...voice, connectionId: id });
    off.connections++;
  }
  const conn = columns(db, 'main', 'connections')
    .map((c) => q(c.name))
    .join(', ');
  run(
    `INSERT INTO main.connections (${conn}) SELECT ${conn} FROM cur.connections WHERE id NOT IN (SELECT id FROM main.connections)`,
  );

  settings(db, next, now, off);
}

/** What new chats can start on (Store.newChatMode). */
const NEW_CHAT_MODES: ReadonlySet<unknown> = new Set(['default', 'acceptEdits', 'plan', 'auto']);

function settings(db: DatabaseSync, next: Settings, now: Settings, off: BackupOff): void {
  const keys = (schema: string) =>
    (db.prepare(`SELECT key FROM ${schema}.settings`).all() as { key: string }[]).map((s) => s.key);
  // Only what may come out of a file, and only when it reads as a value.
  for (const key of keys('main')) if (!inFile(key) || next.get(key) === undefined) next.set(key, undefined);
  // This computer's own, and what this version doesn't name: as it is.
  for (const key of keys('cur')) {
    const rule = settingRule(key);
    if (rule === 'here' || rule === null) next.set(key, asHere(key, now.get(key)));
  }

  // The window takes its part over at the next start (window.ts). A backup without it is from before there was one:
  // then the window stays as it is.
  const choices = next.get(WINDOW_CHOICES);
  if (isObject(choices))
    next.set(WINDOW_COMES_BACK, {
      choices: theirChoices(choices),
      picture: pictureIn(next.get(WINDOW_PICTURE)),
    } satisfies WindowLook);
  next.set(WINDOW_CHOICES, undefined);
  next.set(WINDOW_PICTURE, undefined);

  // Tool servers start programs: one that is here stays as it is here, a new one waits for my yes.
  const here = objects(now.get('mcpServers'));
  const named = new Set(here.map((s) => s.name));
  const added = objects(next.get('mcpServers'))
    .filter((s) => typeof s.name === 'string' && !named.has(s.name))
    .map((s): Json => ({ ...s, enabled: false, trustReadOnly: false }));
  off.toolServers = added.map((s) => String(s.name).slice(0, 60)).sort();
  next.set('mcpServers', here.length || added.length ? [...here, ...added] : undefined);

  // What no AI may read: both lists count. Mine may be the one Nightport starts with.
  const rules = next.get('denyRules');
  const mine = now.get('denyRules');
  if (rules !== undefined || mine !== undefined)
    next.set('denyRules', [...new Set([...rulesIn(rules), ...rulesIn(mine)])]);
  const closed = [...new Set([...texts(next.get('vaultExcluded')), ...texts(now.get('vaultExcluded'))])];
  if (closed.length) next.set('vaultExcluded', closed);
  // A spending limit set here is never raised by a file.
  const cap = now.get('tier2MonthlyCapUsd');
  if (typeof cap === 'number') {
    const theirs = next.get('tier2MonthlyCapUsd');
    next.set('tier2MonthlyCapUsd', typeof theirs === 'number' && theirs >= 0 ? Math.min(theirs, cap) : cap);
  }
  // A game's checks start its engine by themselves: on only where they are on now.
  const checks = next.get('gameChecks');
  if (isObject(checks)) {
    const on = now.get('gameChecks');
    next.set(
      'gameChecks',
      Object.fromEntries(
        Object.entries(checks)
          .filter((e): e is [string, Json] => isObject(e[1]))
          .map(([id, c]) => {
            const there = isObject(on) && Object.hasOwn(on, id) ? on[id] : null;
            return [id, c.auto === true && !(isObject(there) && there.auto === true) ? { ...c, auto: false } : c];
          }),
      ),
    );
  }
  // A new chat never gets the number of one that was here: its folder still has that number.
  const last = (v: unknown) => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 && v < 1e9 ? v : 0);
  const highest = Math.max(
    last(next.get('lastChatId')),
    last(now.get('lastChatId')),
    count(db, 'SELECT COALESCE(MAX(id), 0) AS n FROM cur.chats'),
  );
  next.set('lastChatId', highest || undefined);
  // Made before 2.0: that person's new chats start on Auto, as they did.
  const mode = next.get('chats.newChatMode');
  if (mode === undefined) next.set('chats.newChatMode', 'auto');
  // What isn't one of them gives an AI the least.
  else if (!NEW_CHAT_MODES.has(mode)) next.set('chats.newChatMode', 'default');
  // And saw everything, not the simple view.
  if (typeof next.get('ui.simpleView') !== 'boolean') next.set('ui.simpleView', false);
}

/** Writes the notes that differ from those here beside the new database, each under a number. */
function readyNotes(db: DatabaseSync, o: PrepareOptions, has: boolean, off: BackupOff): ReadyNote[] {
  if (!has) return [];
  const dir = path.join(o.work, 'notes');
  mkdirSync(dir, { recursive: true });
  mkdirSync(o.vaultRoot, { recursive: true });
  const folders = new Map(
    (
      db.prepare('SELECT id, folder FROM main.chats WHERE folder IS NOT NULL').all() as { id: number; folder: string }[]
    ).map((c) => [c.id, c.folder]),
  );
  const out: ReadyNote[] = [];
  const seen = new Set<string>();
  const skills = new Set<string>();
  if (count(db, 'SELECT COUNT(*) AS n FROM src.backup_notes') > MAX_NOTES) throw damaged();
  const one = db.prepare('SELECT sha256, data FROM src.backup_notes WHERE rowid = ?');
  for (const row of db
    .prepare('SELECT rowid AS id, rel, length(data) AS size FROM src.backup_notes ORDER BY rowid')
    .all() as { id: number; rel: unknown; size: number }[]) {
    let rel = typeof row.rel === 'string' && isNoteRel(row.rel) && row.size <= MAX_NOTE ? row.rel : null;
    const chat = rel === null ? null : chatOfNote(rel);
    if (chat !== null) {
      // To the chat's folder as it is called here.
      const folder = folders.get(chat);
      rel = folder ? `chats/${folder}/notes.md` : null;
    }
    if (rel === null || seen.has(rel.toLowerCase()) || !isNoteRel(rel) || !staysInside(o.vaultRoot, rel)) {
      off.notesSkipped++;
      continue;
    }
    seen.add(rel.toLowerCase());
    const { sha256: sum, data } = one.get(row.id) as { sha256: unknown; data: unknown };
    if (!(data instanceof Uint8Array) || typeof sum !== 'string' || sha256(data) !== sum) throw damaged();
    const there = readIfThere(absOf(o.vaultRoot, rel));
    if (there && sha256(there) === sum) continue;
    const skill = /^skills\/([^/]+)\//.exec(rel);
    if (skill) skills.add(skill[1]!);
    const n = out.length + 1;
    writeFileSync(path.join(dir, String(n)), data);
    out.push({ rel, n, sha256: sum });
  }
  // An AI finds and follows a skill by itself: one that isn't here as it is in the file waits for my yes.
  if (skills.size) {
    const next = settingsOf(db, 'main');
    const modes = next.get('skillModes');
    next.set('skillModes', {
      ...(isObject(modes) ? modes : {}),
      ...Object.fromEntries([...skills].map((s) => [s, 'off'])),
    });
    off.skills = [...skills].sort();
  }
  return out;
}
