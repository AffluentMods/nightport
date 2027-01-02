import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  cleanupWorkingFiles,
  cleanupWorkingFilesSlowly,
  lastCleanup,
  oldWorkingBytes,
  undoLastCleanup,
  workingChats,
} from '../../electron/vault/working-cleanup';

// A chat's attachments and artifacts go to the vault's trash once it has gone a month untouched.
// Nothing is deleted, and Undo puts the last batch back.

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 11, 14, 30);
const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

function vault() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'np-working-'));
  roots.push(root);
  const put = (rel: string, text = rel) => {
    const abs = path.join(root, 'chats', ...rel.split('/'));
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, text);
  };
  const at = (rel: string) => path.join(root, 'chats', ...rel.split('/'));
  return { root, put, at };
}

describe('old working files', () => {
  it("moves an untouched chat's files and artifacts, and leaves its notes, transcript and logs", () => {
    const v = vault();
    const old = 'Harbor/2026-10-01 Brief (4)';
    v.put(`${old}/files/handoff.md`);
    v.put(`${old}/artifacts/mockup.html`);
    v.put(`${old}/artifacts/shots/one.png`);
    v.put(`${old}/notes.md`);
    v.put(`${old}/2026-10-01 Brief (4).md`);
    v.put(`${old}/logs/tools.jsonl`);
    const fresh = '2026-12-01 Today (9)';
    v.put(`${fresh}/files/keep.md`);
    const r = cleanupWorkingFiles({
      root: v.root,
      now: NOW,
      chats: [
        { folder: old, lastUsed: NOW - 31 * DAY },
        { folder: fresh, lastUsed: NOW - 2 * DAY },
      ],
    });
    expect(r).toMatchObject({ files: 3, chats: 1 });
    expect(existsSync(v.at(`${old}/files/handoff.md`))).toBe(false);
    expect(existsSync(v.at(`${old}/artifacts/shots`))).toBe(false);
    for (const stays of ['notes.md', '2026-10-01 Brief (4).md', 'logs/tools.jsonl'])
      expect(existsSync(v.at(`${old}/${stays}`))).toBe(true);
    expect(existsSync(v.at(`${fresh}/files/keep.md`))).toBe(true);
    const trashed = path.join(v.root, '.trash', 'working-files', r.batch!, 'Harbor', '2026-10-01 Brief (4)');
    expect(readFileSync(path.join(trashed, 'artifacts', 'shots', 'one.png'), 'utf8')).toBe(
      `${old}/artifacts/shots/one.png`,
    );
    expect(lastCleanup(v.root)).toMatchObject({ batch: r.batch, files: 3, chats: 1, at: NOW });
  });

  it('Undo puts the last batch back, and keeps one whose name was taken again', () => {
    const v = vault();
    const old = '2026-09-01 Old (2)';
    v.put(`${old}/files/a.md`, 'first a');
    v.put(`${old}/files/b.md`, 'first b');
    cleanupWorkingFiles({ root: v.root, now: NOW, chats: [{ folder: old, lastUsed: 0 }] });
    v.put(`${old}/files/b.md`, 'new b');
    const r = undoLastCleanup(v.root);
    expect(r).toMatchObject({ restored: 1, kept: 1 });
    expect(readFileSync(v.at(`${old}/files/a.md`), 'utf8')).toBe('first a');
    expect(readFileSync(v.at(`${old}/files/b.md`), 'utf8')).toBe('new b');
    // The kept one stays in the trash, and that batch is done: Undo doesn't offer it again.
    expect(lastCleanup(v.root)).toBeNull();
    expect(undoLastCleanup(v.root)).toMatchObject({ restored: 0, batch: null });
  });

  it("Undo puts files back in the chat's folder under its name now, after a rename", () => {
    const v = vault();
    v.put('Old name (7)/files/a.md', 'a');
    cleanupWorkingFiles({ root: v.root, now: NOW, chats: [{ chatId: 7, folder: 'Old name (7)', lastUsed: 0 }] });
    const r = undoLastCleanup(v.root, (id) => (id === 7 ? 'Harbor/2026-09-01 New name (7)' : null));
    expect(r.restored).toBe(1);
    expect(readFileSync(v.at('Harbor/2026-09-01 New name (7)/files/a.md'), 'utf8')).toBe('a');
  });

  it('a clean Undo removes the batch, and an empty run makes none', () => {
    const v = vault();
    v.put('2026-09-01 Old (2)/files/a.md');
    const first = cleanupWorkingFiles({
      root: v.root,
      now: NOW,
      chats: [{ folder: '2026-09-01 Old (2)', lastUsed: 0 }],
    });
    expect(undoLastCleanup(v.root)).toMatchObject({ restored: 1, kept: 0 });
    expect(existsSync(path.join(v.root, '.trash', 'working-files', first.batch!))).toBe(false);
    const none = cleanupWorkingFiles({ root: v.root, now: NOW, chats: [{ folder: 'missing (3)', lastUsed: 0 }] });
    expect(none).toEqual({ batch: null, files: 0, chats: 0 });
  });

  it('the daily run moves the same in one batch, and leaves a chat that was used while it looked', async () => {
    const v = vault();
    const chats = Array.from({ length: 30 }, (_, i) => ({ chatId: i, folder: `Old (${i})`, lastUsed: 0 }));
    v.put('Old (3)/files/a.md');
    v.put('Old (3)/artifacts/deep/b.md');
    v.put('Old (4)/files/half.md.tmp');
    v.put('Old (5)/files/c.md');
    v.put('Old (6)/files/d.md');
    v.put('New (40)/files/e.md');
    chats.push({ chatId: 40, folder: 'New (40)', lastUsed: NOW - DAY });
    let asked = 0;
    const run = () =>
      cleanupWorkingFilesSlowly({
        root: v.root,
        now: NOW,
        chats: () => {
          // Opened again after the first look at the list.
          if (asked++) chats[5]!.lastUsed = NOW;
          return chats;
        },
      });
    const r = await run();
    expect(r).toMatchObject({ files: 3, chats: 2 });
    expect(lastCleanup(v.root)).toMatchObject({ batch: r.batch, files: 3, chats: 2 });
    for (const [rel, stays] of [
      ['Old (3)/files/a.md', false],
      ['Old (3)/artifacts/deep/b.md', false],
      ['Old (4)/files/half.md.tmp', true],
      ['Old (5)/files/c.md', true],
      ['Old (6)/files/d.md', false],
      ['New (40)/files/e.md', true],
    ] as const)
      expect([rel, existsSync(v.at(rel))]).toEqual([rel, stays]);
    expect(await run()).toEqual({ batch: null, files: 0, chats: 0 });
    expect(undoLastCleanup(v.root)).toMatchObject({ restored: 3, kept: 0 });
  });

  it('says beforehand how much a clean-up would move', async () => {
    const v = vault();
    v.put('Old (1)/files/a.md', 'x'.repeat(700));
    v.put('Old (1)/artifacts/b.md', 'x'.repeat(300));
    v.put('Old (1)/notes.md', 'x'.repeat(5000));
    v.put('New (2)/files/c.md', 'x'.repeat(9000));
    const chats = workingChats([
      { id: 1, folder: 'Old (1)', times: ['2026-10-01 08:00:00'] },
      { id: 2, folder: 'New (2)', times: ['2026-12-10 08:00:00'] },
      { id: 3, folder: '../library', times: ['2026-10-01 08:00:00'] },
    ]);
    expect(await oldWorkingBytes(v.root, chats, NOW)).toEqual({ bytes: 1000, whole: true });
  });

  it('never reaches outside chats, or into a hidden folder', async () => {
    const v = vault();
    mkdirSync(path.join(v.root, 'library', 'files'), { recursive: true });
    writeFileSync(path.join(v.root, 'library', 'files', 'mine.md'), 'x');
    v.put('.huddles/h (5)/files/x.md');
    const chats = [
      { folder: '../library', lastUsed: 0 },
      { folder: '.huddles/h (5)', lastUsed: 0 },
      { folder: path.join(v.root, 'library'), lastUsed: 0 },
    ];
    expect(cleanupWorkingFiles({ root: v.root, now: NOW, chats }).files).toBe(0);
    expect((await cleanupWorkingFilesSlowly({ root: v.root, now: NOW, chats: () => chats })).files).toBe(0);
    expect(existsSync(path.join(v.root, 'library', 'files', 'mine.md'))).toBe(true);
  });

  it("last used is the newest of a chat's times, in either stored format", () => {
    const [c] = workingChats([
      { id: 1, folder: 'x (1)', times: ['2026-11-01 10:00:00', '2026-12-10T09:00:00.000Z', '2026-10-01 08:00:00'] },
    ]);
    expect(c).toMatchObject({ chatId: 1, lastUsed: Date.UTC(2026, 11, 10, 9) });
  });
});
