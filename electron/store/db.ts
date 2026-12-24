import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

export class MigrationError extends Error {
  override name = 'MigrationError';
}

/** Checksum over LF-normalized text, so a CRLF checkout of the same file isn't an edit. */
export function migrationChecksum(sql: string): string {
  return createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
}

/** Migrations bundled into the main-process build by Vite. */
export function bundledMigrations(): Migration[] {
  const files = import.meta.glob('./migrations/*.sql', {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>;
  return parseMigrations(files);
}

export function parseMigrations(files: Record<string, string>): Migration[] {
  const out: Migration[] = [];
  const seen = new Set<number>();
  for (const [file, sql] of Object.entries(files)) {
    const name = file.split('/').pop() ?? file;
    const m = /^(\d+)_[a-z0-9_]+\.sql$/.exec(name);
    if (!m) throw new MigrationError(`Bad migration file name: ${name}`);
    const version = Number(m[1]);
    if (seen.has(version)) throw new MigrationError(`Two migrations share version ${version}.`);
    seen.add(version);
    out.push({ version, name, sql });
  }
  return out.sort((a, b) => a.version - b.version);
}

interface AppliedRow {
  version: number;
  name: string;
  sha256: string;
}

/**
 * Applies pending migrations in order, each in its own transaction. Refuses to continue if an
 * applied migration was edited or if the database has a migration this build doesn't know.
 * Returns the number of migrations applied.
 */
export function migrate(db: DatabaseSync, migrations: Migration[]): number {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version    INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    sha256     TEXT NOT NULL,
    applied_at TEXT NOT NULL DEFAULT (datetime('now'))
  )`);

  const applied = db
    .prepare('SELECT version, name, sha256 FROM schema_migrations ORDER BY version')
    .all() as unknown as AppliedRow[];
  const known = new Map(migrations.map((m) => [m.version, m]));

  for (const row of applied) {
    const m = known.get(row.version);
    if (!m) {
      throw new MigrationError(
        `The database has migration ${row.name}, which this build doesn't know. ` +
          'It was probably opened by a newer build of Nightport.',
      );
    }
    if (migrationChecksum(m.sql) !== row.sha256) {
      throw new MigrationError(
        `Migration ${m.name} was edited after it was applied. ` +
          'Applied migrations must never change; add a new migration instead.',
      );
    }
  }

  const done = new Set(applied.map((r) => r.version));
  let count = 0;
  for (const m of migrations) {
    if (done.has(m.version)) continue;
    // A migration that rebuilds a table (SQLite can't change a CHECK in place) asks for foreign keys
    // off, the documented way: off outside the transaction, checked before commit, then back on.
    const rebuild = REBUILD_HEADER.test(m.sql);
    if (rebuild) db.exec('PRAGMA foreign_keys = OFF');
    db.exec('BEGIN IMMEDIATE');
    try {
      db.exec(m.sql);
      if (rebuild) {
        const broken = db.prepare('PRAGMA foreign_key_check').all();
        if (broken.length) throw new Error(`${broken.length} foreign keys would break`);
      }
      db.prepare('INSERT INTO schema_migrations (version, name, sha256) VALUES (?, ?, ?)').run(
        m.version,
        m.name,
        migrationChecksum(m.sql),
      );
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw new MigrationError(`Migration ${m.name} failed: ${(e as Error).message}`);
    } finally {
      if (rebuild) db.exec('PRAGMA foreign_keys = ON');
    }
    count++;
  }
  return count;
}

/** First line of a migration that rebuilds a table: `-- switchboard: rebuild (foreign keys off)`. */
const REBUILD_HEADER = /^-- switchboard: rebuild \(foreign keys off\)\s*$/m;

/** How many copies made before an update are kept; the oldest go first. */
const BACKUPS_KEPT = 5;
const BACKUP_NAME = /^before-update-(\d{3,})-(\d{8}-\d{6})\.db$/;

/** The migrations this database has not had yet. None for a database that is new. */
function pendingFor(db: DatabaseSync, migrations: Migration[]): Migration[] {
  const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get();
  if (!has) return [];
  const rows = db.prepare('SELECT version FROM schema_migrations').all() as unknown as { version: number }[];
  if (!rows.length) return [];
  const done = new Set(rows.map((r) => r.version));
  return migrations.filter((m) => !done.has(m.version));
}

/**
 * A whole copy of the database, made before a newer build changes its shape: in `backups` beside
 * the file, named for the first migration about to run. A copy that can't be made stops the
 * update, so there is always a way back. Returns the copy's path, or null when none was needed
 * (a new database, one already up to date, or one in memory).
 */
export function backupBeforeMigrating(db: DatabaseSync, file: string, migrations: Migration[]): string | null {
  if (file === ':memory:' || !file) return null;
  const pending = pendingFor(db, migrations);
  if (!pending.length) return null;
  const dir = path.join(path.dirname(file), 'backups');
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const target = path.join(dir, `before-update-${String(pending[0]!.version).padStart(3, '0')}-${stamp}.db`);
  try {
    mkdirSync(dir, { recursive: true });
    // VACUUM INTO writes a complete, consistent copy, whatever is still in the write-ahead log.
    db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
  } catch (e) {
    throw new MigrationError(
      `Nightport could not copy your data before updating it, so it changed nothing (${(e as Error).message}). ` +
        `Free some disk space, or check that ${dir} can be written, and start Nightport again.`,
    );
  }
  try {
    const old = readdirSync(dir)
      .filter((n) => BACKUP_NAME.test(n))
      .sort()
      .reverse()
      .slice(BACKUPS_KEPT);
    for (const n of old) rmSync(path.join(dir, n), { force: true });
  } catch {
    // Old copies that can't be tidied stay.
  }
  return target;
}

export function openDatabase(file: string, migrations: Migration[] = bundledMigrations()): DatabaseSync {
  const db = new DatabaseSync(file);
  try {
    // NORMAL with WAL: a crash of the app loses nothing and a power cut can't damage the file (it may
    // take the last moment's writes); FULL waits for the disk at every step a chat records.
    db.exec(
      'PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;',
    );
    // 64 MB of pages at the most, in use only once they were read. SQLite's own 2 MB are less than one long
    // chat, so what was just read came from the disk again.
    db.exec('PRAGMA cache_size = -65536');
    backupBeforeMigrating(db, file, migrations);
    migrate(db, migrations);
  } catch (e) {
    db.close();
    throw e;
  }
  return db;
}
