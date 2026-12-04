import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  MigrationError,
  bundledMigrations,
  migrate,
  migrationChecksum,
  openDatabase,
  parseMigrations,
} from '../../electron/store/db';

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'sb-db-'));
  file = path.join(dir, 'test.db');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('migrations', () => {
  it('applies 001 on an empty database, with foreign keys and WAL on', () => {
    const db = openDatabase(file);
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type IN ('table') ORDER BY name")
      .all()
      .map((r) => (r as { name: string }).name);
    for (const t of [
      'projects',
      'chats',
      'messages',
      'tool_events',
      'notes',
      'provider_sessions',
      'schema_migrations',
    ]) {
      expect(tables).toContain(t);
    }
    expect((db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys).toBe(1);
    expect((db.prepare('PRAGMA journal_mode').get() as { journal_mode: string }).journal_mode).toBe('wal');
    db.close();
  });

  it('applies nothing when re-run', () => {
    openDatabase(file).close();
    const db = new DatabaseSync(file);
    expect(migrate(db, bundledMigrations())).toBe(0);
    db.close();
  });

  it('refuses to start when an applied migration was edited', () => {
    openDatabase(file).close();
    const edited = bundledMigrations().map((m) => (m.version === 1 ? { ...m, sql: `${m.sql}\n-- edited` } : m));
    expect(() => openDatabase(file, edited)).toThrow(MigrationError);
    expect(() => openDatabase(file, edited)).toThrow(/was edited after it was applied/);
  });

  it('treats a CRLF copy of a migration as unchanged', () => {
    const sql = 'CREATE TABLE a (x INTEGER);\nCREATE TABLE b (y INTEGER);\n';
    expect(migrationChecksum(sql.replace(/\n/g, '\r\n'))).toBe(migrationChecksum(sql));
  });

  it('refuses a database that has a migration this build does not know', () => {
    const extra = [
      ...bundledMigrations(),
      { version: 999, name: '999_future.sql', sql: 'CREATE TABLE future (x INTEGER);' },
    ];
    openDatabase(file, extra).close();
    expect(() => openDatabase(file)).toThrow(/doesn't know/);
  });

  it('rolls back a failing migration and records nothing', () => {
    const bundled = bundledMigrations();
    const broken = [
      ...bundled,
      { version: 998, name: '998_broken.sql', sql: 'CREATE TABLE ok_t (x INTEGER); NOT VALID SQL;' },
    ];
    expect(() => openDatabase(file, broken)).toThrow(/998_broken.sql failed/);
    const db = new DatabaseSync(file);
    try {
      const versions = db
        .prepare('SELECT version FROM schema_migrations')
        .all()
        .map((r) => (r as { version: number }).version);
      expect(versions).toEqual(bundled.map((m) => m.version));
      expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'ok_t'").get()).toBeUndefined();
    } finally {
      db.close();
    }
  });

  it('rejects badly named or duplicate migration files', () => {
    expect(() => parseMigrations({ './migrations/init.sql': '' })).toThrow(/Bad migration file name/);
    expect(() => parseMigrations({ './migrations/001_a.sql': '', './migrations/001_b.sql': '' })).toThrow(
      /share version 1/,
    );
  });
});

describe('schema', () => {
  it('enforces foreign keys and checks', () => {
    const db = openDatabase(file);
    expect(() =>
      db.prepare("INSERT INTO chats (project_id, title, provider) VALUES (42, 't', 'claude')").run(),
    ).toThrow();
    db.prepare("INSERT INTO projects (path, name) VALUES ('C:\\\\r', 'r')").run();
    expect(() => db.prepare("INSERT INTO chats (project_id, title, provider) VALUES (1, 't', 'gpt')").run()).toThrow();
    db.prepare("INSERT INTO chats (project_id, title, provider) VALUES (1, 't', 'claude')").run();
    expect(() =>
      db
        .prepare(
          "INSERT INTO messages (chat_id, author, kind, text, input_tokens) VALUES (1, 'claude', 'text', 'x', -5)",
        )
        .run(),
    ).toThrow();
    expect(() =>
      db.prepare("INSERT INTO messages (chat_id, author, kind, text) VALUES (1, 'mallory', 'text', 'x')").run(),
    ).toThrow();
    db.close();
  });

  it('keeps full-text search in sync on insert, update and delete', () => {
    const db = openDatabase(file);
    db.prepare("INSERT INTO projects (path, name) VALUES ('C:\\\\r', 'r')").run();
    db.prepare("INSERT INTO chats (project_id, title, provider) VALUES (1, 't', 'claude')").run();
    db.prepare(
      "INSERT INTO messages (chat_id, author, kind, text) VALUES (1, 'claude', 'text', 'the worktree pipeline is flaky')",
    ).run();
    const hits = (q: string) => db.prepare('SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?').all(q).length;
    expect(hits('pipeline')).toBe(1);
    db.prepare("UPDATE messages SET text = 'the build is green' WHERE id = 1").run();
    expect(hits('pipeline')).toBe(0);
    expect(hits('green')).toBe(1);
    db.prepare('DELETE FROM messages WHERE id = 1').run();
    expect(hits('green')).toBe(0);
    db.close();
  });
});

describe('025: chats on a model profile', () => {
  it('rebuilds chats keeping every row and link, and takes provider api', () => {
    const db = new DatabaseSync(file);
    db.exec('PRAGMA foreign_keys = ON');
    migrate(
      db,
      bundledMigrations().filter((m) => m.version < 25),
    );
    db.prepare("INSERT INTO projects (id, path, name) VALUES (1, 'C:/p', 'p')").run();
    db.prepare(
      "INSERT INTO chats (id, project_id, title, provider, starred, claude_account, huddle_of) VALUES (7, 1, 'Old', 'claude', 1, 'acct', NULL)",
    ).run();
    db.prepare(
      "INSERT INTO chats (id, project_id, title, provider, helper_of) VALUES (8, 1, 'Helper', 'codex', 7)",
    ).run();
    db.prepare("INSERT INTO messages (chat_id, author, kind, text) VALUES (7, 'affluent', 'text', 'hello')").run();
    expect(() => db.prepare("INSERT INTO chats (project_id, title, provider) VALUES (1, 'x', 'api')").run()).toThrow(
      /CHECK/,
    );

    // 025 and every later one.
    expect(migrate(db, bundledMigrations())).toBe(bundledMigrations().filter((m) => m.version >= 25).length);
    const rows = db
      .prepare('SELECT id, title, provider, starred, claude_account, helper_of FROM chats ORDER BY id')
      .all();
    expect(rows).toEqual([
      { id: 7, title: 'Old', provider: 'claude', starred: 1, claude_account: 'acct', helper_of: null },
      { id: 8, title: 'Helper', provider: 'codex', starred: 0, claude_account: null, helper_of: 7 },
    ]);
    expect(db.prepare('SELECT count(*) AS n FROM messages WHERE chat_id = 7').get()).toEqual({ n: 1 });
    db.prepare("INSERT INTO chats (project_id, title, provider, profile_id) VALUES (1, 'Sage', 'api', 'p1')").run();
    expect(db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    // Links still hold after the rebuild.
    expect(() =>
      db.prepare("INSERT INTO messages (chat_id, author, kind, text) VALUES (999, 'app', 'text', 'x')").run(),
    ).toThrow(/FOREIGN KEY/);
    const idx = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'chats' ORDER BY name")
      .all();
    expect(idx.map((r) => (r as { name: string }).name)).toEqual(
      expect.arrayContaining(['chats_group_idx', 'chats_opened_idx', 'chats_project_idx']),
    );
    db.close();
  });
});
