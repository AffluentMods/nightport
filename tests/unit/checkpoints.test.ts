import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import type { Logger } from '../../electron/log';
import { type CheckpointTimes, copyBackApart } from '../../electron/store/checkpoints';
import { openDatabase } from '../../electron/store/db';

// The database's journal is copied back by a thread of its own, at a quiet moment.
describe('the thread that copies the journal back', () => {
  let dir: string;
  let file: string;
  let db: DatabaseSync;
  let end: () => void;
  let said: string[];
  const log = {
    info: (event: string) => void said.push(event),
    warn: (event: string) => void said.push(event),
  } as unknown as Logger;
  const pages = () =>
    (db.prepare('PRAGMA wal_autocheckpoint').get() as { wal_autocheckpoint: number }).wal_autocheckpoint;
  /** Whether this text got from the journal into the database file itself. */
  const inFile = (text: string) => readFileSync(file).includes(text);
  const write = (text: string) => db.prepare('INSERT INTO projects (path, name) VALUES (?, ?)').run(text, text);
  const start = async (times: CheckpointTimes) => {
    end = copyBackApart(db, file, log, { lookMs: 20, pages: 1, ...times });
    await vi.waitFor(() => expect(said).toEqual(['db_copy_thread_ready']), { timeout: 10_000 });
  };

  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'np-journal-'));
    file = path.join(dir, 'test.db');
    db = openDatabase(file);
    said = [];
    end = () => undefined;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    end();
    if (db.isOpen) db.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('copies it back once nothing was written for a while, and leaves one file behind at the end', async () => {
    expect(pages()).toBe(1000);
    await start({ quietMs: 300, roomMs: 60_000 });
    // SQLite no longer does it inside a write, however much there is: not before 256 MB.
    expect(pages()).toBe(65_536);
    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 30));
      write(`C:/numbat-${i}`);
    }
    expect(inFile('numbat-14')).toBe(false);
    await vi.waitFor(() => expect(inFile('numbat-14')).toBe(true), { timeout: 5000 });
    // All of it was: what comes next starts the journal over instead of making it longer. And once it was made
    // long, with nothing of that in the database.
    const long = () => statSync(`${file}-wal`).size;
    await vi.waitFor(() => expect(long()).toBeGreaterThan(16 * 1000 * 1000), { timeout: 5000 });
    // Not in the middle of it.
    db.exec('BEGIN IMMEDIATE; ROLLBACK');
    const before = long();
    for (let i = 0; i < 40; i++) write(`C:/bilby-${i}`);
    expect(long()).toBe(before);
    // Once: later copies leave the journal as it is (it has a new number each time it starts over).
    const number = () => readFileSync(`${file}-wal`).subarray(16, 24).toString('hex');
    const was = number();
    await vi.waitFor(() => expect(inFile('bilby-39')).toBe(true), { timeout: 5000 });
    await new Promise((r) => setTimeout(r, 300));
    expect(number()).toBe(was);
    expect(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'journal_room'").get()).toBeUndefined();
    expect(db.prepare('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
    expect(statSync(file).size).toBeLessThan(16 * 1024 * 1024);
    end();
    db.close();
    expect([existsSync(`${file}-wal`), inFile('bilby')]).toEqual([false, true]);
    expect(said).toEqual(['db_copy_thread_ready']);
  });

  it('does it after a while also when there is no quiet moment', async () => {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    await start({ quietMs: 60_000, longMs: 700 });
    const t = performance.now();
    write('C:/dibbler');
    await vi.waitFor(() => expect(inFile('dibbler')).toBe(true), { timeout: 5000 });
    expect(performance.now() - t).toBeGreaterThan(690);
  });

  it('comes back for what was not copied because somebody still read what was there before', async () => {
    await start({ quietMs: 60, roomMs: 0 });
    await vi.waitFor(() => expect(inFile('schema_migrations')).toBe(true), { timeout: 5000 });
    const reader = new DatabaseSync(file, { readOnly: true });
    reader.exec('BEGIN');
    reader.prepare('SELECT COUNT(*) FROM projects').get();
    write('C:/quoll');
    await new Promise((r) => setTimeout(r, 400));
    expect(inFile('quoll')).toBe(false);
    reader.exec('COMMIT');
    reader.close();
    await vi.waitFor(() => expect(inFile('quoll')).toBe(true), { timeout: 5000 });
    // Making room stopped when its time was up.
    expect(statSync(`${file}-wal`).size).toBeLessThan(8 * 1000 * 1000);
  });

  it('leaves a journal with little in it alone: starting it over makes the next save wait for the disk', async () => {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    await start({ quietMs: 60, longMs: 200, pages: 300, roomMs: 60_000 });
    // Nothing in it: it isn't made long either, that would start it.
    await new Promise((r) => setTimeout(r, 300));
    expect(statSync(`${file}-wal`).size).toBe(0);
    write('C:/kowari');
    const number = () => readFileSync(`${file}-wal`).subarray(16, 24).toString('hex');
    // Room is made all the same, behind what is there.
    await vi.waitFor(() => expect(statSync(`${file}-wal`).size).toBeGreaterThan(16 * 1000 * 1000), { timeout: 5000 });
    db.exec('BEGIN IMMEDIATE; ROLLBACK');
    const was = number();
    for (let i = 0; i < 4; i++) {
      write(`C:/potoroo-${i}`);
      await new Promise((r) => setTimeout(r, 150));
    }
    expect([inFile('potoroo'), number()]).toEqual([false, was]);
    write('wambenger'.repeat(200_000));
    await vi.waitFor(
      () => {
        const j = db.prepare('PRAGMA wal_checkpoint(NOOP)').get() as { log: number; checkpointed: number };
        expect(j.checkpointed).toBe(j.log);
      },
      { timeout: 5000 },
    );
    expect(inFile('potoroo-3')).toBe(true);
    write('C:/bettong');
    expect(number()).not.toBe(was);
  });

  it('is done without when the thread fails, as SQLite always did it', async () => {
    await start({ quietMs: 60 });
    const started: Worker[] = [];
    end();
    said = [];
    const post = vi.spyOn(Worker.prototype, 'unref').mockImplementation(function (this: Worker) {
      started.push(this);
      return this;
    });
    end = copyBackApart(db, file, log, { lookMs: 20 });
    post.mockRestore();
    await vi.waitFor(() => expect(pages()).toBe(65_536), { timeout: 10_000 });
    await started[0]!.terminate();
    await vi.waitFor(() => expect(said).toContain('db_copy_thread_failed'));
    expect(pages()).toBe(1000);
    // Nothing to wait for on the way out.
    const t = performance.now();
    end();
    expect(performance.now() - t).toBeLessThan(500);
    // One that can't open the file says so too.
    said = [];
    end = copyBackApart(db, path.join(dir, 'no', 'such.db'), log);
    await vi.waitFor(() => expect(said).toEqual(['db_copy_thread_failed']), { timeout: 10_000 });
  });
});
