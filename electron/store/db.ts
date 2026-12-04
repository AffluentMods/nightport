import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';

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

export function openDatabase(file: string, migrations: Migration[] = bundledMigrations()): DatabaseSync {
  const db = new DatabaseSync(file);
  try {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    migrate(db, migrations);
  } catch (e) {
    db.close();
    throw e;
  }
  return db;
}
