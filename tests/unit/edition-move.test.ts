import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import {
  EDITION_MARKER,
  adoptInPlace,
  backupDataFolder,
  chooseDataFolder,
  editionMarker,
  folderEdition,
  folderInUse,
  hasOwnData,
  markEdition,
  markMoveNoticeSeen,
  moveFromPrivate,
  moveNotice,
} from '../../electron/edition-folders';
import { openDatabase } from '../../electron/store/db';
import { PROFILE_ICONS } from '../../electron/shared/profiles';
import { Profiles } from '../../electron/store/profiles';

// The one-way move of the private edition's data to the public edition.
// Temp folders only: never the real data on this PC.
const DB = 'switchboard.db';
let appData: string;
beforeEach(() => {
  appData = mkdtempSync(path.join(os.tmpdir(), 'np-move-'));
});
afterEach(() => rmSync(appData, { recursive: true, force: true }));
const plain = () => path.join(appData, 'Nightport');
const pub = () => path.join(appData, 'Nightport Public');
const backups = () => readdirSync(appData).filter((n) => n.startsWith('Nightport backup '));

/** A data folder as the private edition leaves it, with its database still open (rows in the -wal). */
function privateFolder(): DatabaseSync {
  const dir = plain();
  mkdirSync(path.join(dir, 'claude-accounts', 'work'), { recursive: true });
  mkdirSync(path.join(dir, 'keys'), { recursive: true });
  mkdirSync(path.join(dir, 'logs'), { recursive: true });
  mkdirSync(path.join(dir, 'Nightport'), { recursive: true });
  mkdirSync(path.join(dir, 'Code Cache'), { recursive: true });
  // The key the saved secrets are sealed with: made-up bytes standing in for it.
  writeFileSync(path.join(dir, 'Local State'), '{"os_crypt":{"encrypted_key":"ZGVtby1rZXk="}}');
  writeFileSync(path.join(dir, 'keys', 'demo.bin'), 'sealed demo key');
  writeFileSync(path.join(dir, 'claude-accounts', 'work', 'settings.json'), '{"demo":true}');
  writeFileSync(path.join(dir, 'Nightport', 'Home.md'), '# Home');
  writeFileSync(path.join(dir, 'logs', 'app.log'), 'a log line');
  writeFileSync(path.join(dir, 'Code Cache', 'x'), 'cache');
  markEdition(dir, 'private');
  const db = new DatabaseSync(path.join(dir, DB));
  db.exec('PRAGMA journal_mode = WAL; CREATE TABLE chats (id TEXT PRIMARY KEY, title TEXT)');
  db.prepare('INSERT INTO chats VALUES (?, ?)').run('c1', 'Demo chat');
  return db;
}

describe("the public edition takes the private edition's data over", () => {
  it('backs the folder up beside it, then marks it public; everything stays readable where it was', () => {
    const live = privateFolder();
    try {
      const at = new Date(2026, 11, 11, 9, 15, 7);
      const choice = chooseDataFolder('public', appData, 'Nightport', DB, (d) => moveFromPrivate(d, DB, () => at));
      expect(choice.name).toBe('Nightport');
      expect(choice.move).toMatchObject({ moved: true, problem: null });
      const backup = path.join(appData, 'Nightport backup 2026-12-11 0915 07');
      expect(choice.move!.backup).toBe(backup);

      // The marker says where it came from, when, and where the backup is.
      expect(editionMarker(plain())).toEqual({
        edition: 'public',
        from: 'private',
        movedAt: at.toISOString(),
        backup,
      });
      // Nothing else in the folder changed: the same chats, secrets key, accounts and vault.
      expect((live.prepare('SELECT title FROM chats').all() as { title: string }[]).map((r) => r.title)).toEqual([
        'Demo chat',
      ]);
      expect(readFileSync(path.join(plain(), 'Local State'), 'utf8')).toContain('os_crypt');
      expect(readFileSync(path.join(plain(), 'keys', 'demo.bin'), 'utf8')).toBe('sealed demo key');
      expect(readFileSync(path.join(plain(), 'claude-accounts', 'work', 'settings.json'), 'utf8')).toBe(
        '{"demo":true}',
      );
      expect(readFileSync(path.join(plain(), 'Nightport', 'Home.md'), 'utf8')).toBe('# Home');

      // The backup is whole: the database (with what was only in the -wal), the secrets' key,
      // the accounts and the vault; logs and Chromium's caches are left out.
      const copy = new DatabaseSync(path.join(backup, DB), { readOnly: true });
      expect(copy.prepare('SELECT title FROM chats').all()).toEqual([{ title: 'Demo chat' }]);
      copy.close();
      expect(existsSync(path.join(backup, `${DB}-wal`))).toBe(false);
      expect(readFileSync(path.join(backup, 'Local State'), 'utf8')).toContain('os_crypt');
      expect(readFileSync(path.join(backup, 'keys', 'demo.bin'), 'utf8')).toBe('sealed demo key');
      expect(existsSync(path.join(backup, 'claude-accounts', 'work', 'settings.json'))).toBe(true);
      expect(existsSync(path.join(backup, 'Nightport', 'Home.md'))).toBe(true);
      expect(existsSync(path.join(backup, 'logs'))).toBe(false);
      expect(existsSync(path.join(backup, 'Code Cache'))).toBe(false);
      // The backup still says private: opened by itself it is what the private build left.
      expect(folderEdition(backup, DB)).toBe('private');
    } finally {
      live.close();
    }
  });

  it('is said once: the notice names the backup until it is seen', () => {
    privateFolder().close();
    const choice = chooseDataFolder('public', appData, 'Nightport', DB);
    expect(moveNotice(plain())).toEqual({ backup: choice.move!.backup });
    markMoveNoticeSeen(plain());
    expect(moveNotice(plain())).toBeNull();
    expect(editionMarker(plain())).toMatchObject({ edition: 'public', from: 'private', noticeSeen: true });
    // A folder that was always public has nothing to say.
    const other = path.join(appData, 'other');
    mkdirSync(other);
    markEdition(other, 'public');
    expect(moveNotice(other)).toBeNull();
  });

  it('backs up first: the folder is still private while the backup is made', () => {
    privateFolder().close();
    const seen: (string | null)[] = [];
    const result = moveFromPrivate(plain(), DB, undefined, (src, dest, marker) => {
      seen.push(folderEdition(src, marker));
      backupDataFolder(src, dest, marker);
    });
    expect(result.moved).toBe(true);
    expect(seen).toEqual(['private']);
  });

  it('a backup that fails means no move: the folder is left exactly as it was, and nothing else is used', () => {
    privateFolder().close();
    const markerBefore = readFileSync(path.join(plain(), EDITION_MARKER), 'utf8');
    const failing = (d: string) =>
      moveFromPrivate(d, DB, undefined, () => {
        throw new Error('disk full');
      });
    const choice = chooseDataFolder('public', appData, 'Nightport', DB, failing);
    // The app is told not to start (paths.ts), rather than start on a second, empty folder.
    expect(choice.move).toMatchObject({ moved: false, backup: null });
    expect(choice.move!.problem).toContain('disk full');
    expect(choice.move!.problem).toContain('Nothing was changed.');
    expect(readFileSync(path.join(plain(), EDITION_MARKER), 'utf8')).toBe(markerBefore);
    expect(folderEdition(plain(), DB)).toBe('private');
    expect(backups()).toEqual([]);
    expect(existsSync(pub())).toBe(false);
    // Once the backup can be made, the next start moves it.
    expect(chooseDataFolder('public', appData, 'Nightport', DB).move?.moved).toBe(true);
  });

  it('a folder the private build has open is not touched, not even backed up', () => {
    privateFolder().close();
    let backedUp = false;
    const result = moveFromPrivate(
      plain(),
      DB,
      undefined,
      () => {
        backedUp = true;
      },
      () => true,
    );
    expect(result.moved).toBe(false);
    expect(result.problem).toContain('Close it');
    expect(backedUp).toBe(false);
    expect(folderEdition(plain(), DB)).toBe('private');
    // A lockfile a closed app left behind is no sign of a running one.
    writeFileSync(path.join(plain(), 'lockfile'), '');
    expect(folderInUse(plain())).toBe(false);
  });

  it('a real copy failure (a database that is not one) leaves no half backup behind', () => {
    mkdirSync(plain(), { recursive: true });
    writeFileSync(path.join(plain(), DB), 'this is not a database');
    const result = moveFromPrivate(plain(), DB);
    expect(result.moved).toBe(false);
    expect(backups()).toEqual([]);
    expect(folderEdition(plain(), DB)).toBe('private');
  });

  it('a second start does not move it again', () => {
    privateFolder().close();
    expect(chooseDataFolder('public', appData, 'Nightport', DB).move?.moved).toBe(true);
    expect(backups()).toHaveLength(1);
    let asked = 0;
    const again = chooseDataFolder('public', appData, 'Nightport', DB, (d) => {
      asked++;
      return moveFromPrivate(d, DB);
    });
    expect(again).toEqual({ name: 'Nightport', move: null });
    expect(asked).toBe(0);
    expect(backups()).toHaveLength(1);
  });

  it('public data of its own is never set aside; an empty public folder is', () => {
    privateFolder().close();
    // Opened once, nothing made: it doesn't count.
    mkdirSync(pub(), { recursive: true });
    openDatabase(path.join(pub(), DB)).close();
    expect(hasOwnData(pub(), DB)).toBe(false);
    // A connection made in it: it does, and the private data stays private's.
    const db = openDatabase(path.join(pub(), DB));
    new Profiles(db, 'public', () => false).addConnection({ kind: 'ollama', baseUrl: 'http://127.0.0.1:11434' });
    db.close();
    expect(hasOwnData(pub(), DB)).toBe(true);
    let asked = 0;
    const choice = chooseDataFolder('public', appData, 'Nightport', DB, (d) => {
      asked++;
      return moveFromPrivate(d, DB);
    });
    expect(choice).toEqual({ name: 'Nightport Public', move: null });
    expect(asked).toBe(0);
    expect(folderEdition(plain(), DB)).toBe('private');
  });

  it('the private edition never moves anything, and a fresh machine has nothing to move', () => {
    privateFolder().close();
    expect(chooseDataFolder('private', appData, 'Nightport', DB)).toEqual({ name: 'Nightport', move: null });
    expect(folderEdition(plain(), DB)).toBe('private');
    const fresh = mkdtempSync(path.join(os.tmpdir(), 'np-move-fresh-'));
    try {
      expect(chooseDataFolder('public', fresh, 'Nightport', DB)).toEqual({ name: 'Nightport', move: null });
      expect(readdirSync(fresh)).toEqual([]);
    } finally {
      rmSync(fresh, { recursive: true, force: true });
    }
  });

  it('a folder given outright (a test run) is taken over in place, once', () => {
    privateFolder().close();
    expect(adoptInPlace('private', plain(), DB)).toBeNull();
    const first = adoptInPlace('public', plain(), DB);
    expect(first?.moved).toBe(true);
    expect(adoptInPlace('public', plain(), DB)).toBeNull();
    expect(backups()).toHaveLength(1);
  });
});

describe('the public edition leaves private-only rows alone', () => {
  it('hides subscription connections and their profiles without deleting or rewriting a byte of them', () => {
    const dir = path.join(appData, 'db');
    mkdirSync(dir);
    const db = openDatabase(path.join(dir, DB));
    try {
      const priv = new Profiles(db, 'private', () => true);
      const sub = priv.addConnection({ kind: 'claude-subscription' });
      const ollama = priv.addConnection({ kind: 'ollama', baseUrl: 'http://127.0.0.1:11434' });
      const p1 = priv.addProfile({
        name: 'Sub',
        connectionId: sub.id,
        model: 'demo-model',
        icon: PROFILE_ICONS[0],
        color: '#4a7bd0',
        effort: null,
      });
      const p2 = priv.addProfile({
        name: 'Local',
        connectionId: ollama.id,
        model: 'demo-local',
        icon: p1.icon,
        color: '#4a7bd0',
        effort: null,
      });
      priv.saveCrew({ name: 'Both', profileIds: [p1.id, p2.id] });
      const rows = () => ({
        connections: db.prepare('SELECT * FROM connections WHERE id = ?').all(sub.id),
        profiles: db.prepare('SELECT * FROM model_profiles WHERE id = ?').all(p1.id),
        crews: db.prepare('SELECT * FROM crews').all(),
      });
      const before = JSON.stringify(rows());

      const pubP = new Profiles(db, 'public', () => true);
      expect(pubP.listConnections().map((c) => c.id)).toEqual([ollama.id]);
      expect(pubP.listProfiles().map((p) => p.id)).toEqual([p2.id]);
      expect(() => pubP.getConnection(sub.id)).toThrow();
      expect(() => pubP.removeConnection(sub.id)).toThrow();
      expect(() => pubP.updateConnection(sub.id, { label: 'x' })).toThrow();
      expect(() => pubP.removeProfile(p1.id)).toThrow();
      pubP.reorderProfiles([p2.id]);
      pubP.listCrews();
      expect(JSON.stringify(rows())).toBe(before);

      // The private edition, opened on the same data again, still finds all of it.
      const back = new Profiles(db, 'private', () => true);
      expect(
        back
          .listConnections()
          .map((c) => c.id)
          .sort(),
      ).toEqual([sub.id, ollama.id].sort());
      expect(back.listProfiles().map((p) => p.id)).toEqual([p1.id, p2.id]);
    } finally {
      db.close();
    }
  });
});
