import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import script from '../../electron/undo/hands-worker.cjs?raw';
import { halfWritten, type StoreOptions, UndoStore } from '../../electron/undo/store';
import type { PlannedFile } from '../../electron/undo/types';
import { placeholders } from '../fixtures/undo/placeholders';

// The saved copies behind undo (electron/undo/store.ts), each case on a made-up folder in the temp folder: what
// goes back, when it asks, and what it says it can't do.

const MB = 1024 * 1024;
const WIN = process.platform === 'win32';
const long = (p: string) => path.toNamespacedPath(p);
const key = Buffer.alloc(32, 9);

let root: string;
let dir: string;
let store: string;
let open: UndoStore[];

const at = (f = '') => path.join(dir, f);
const put = (file: string, data: string | Uint8Array) => {
  fs.mkdirSync(long(path.dirname(file)), { recursive: true });
  fs.writeFileSync(long(file), data);
};
const w = (f: string, data: string | Uint8Array) => put(at(f), data);
const r = (f: string) => {
  try {
    return fs.readFileSync(long(at(f)), 'utf8');
  } catch {
    return null;
  }
};
const make = (options: Partial<StoreOptions> = {}) => {
  const s = new UndoStore(store, { key, ...options });
  open.push(s);
  return s;
};
const what = (plan: PlannedFile[], f: string) => {
  const p = plan.find((x) => path.basename(x.file) === f);
  return p && [p.what, p.why];
};
const names = (files: { file: string }[]) => files.map((f) => path.basename(f.file)).sort();
const rm = (f: string) => fs.rmSync(long(at(f)), { recursive: true });
/** A file tool: it says what it is about to write. */
const tool = (s: UndoStore, turn: number, f: string, text: string) => {
  const file = path.isAbsolute(f) ? f : at(f);
  s.beforeStep(turn, [file]);
  put(file, text);
  s.afterStep(turn, [file]);
};
/** What an undo's cut leaves: the program is gone, and nobody closed anything. */
const begin = (s: UndoStore, chat = '1', folder = dir) => s.turnStart(folder, chat).turn;
const inside = (s: UndoStore) =>
  s as unknown as {
    putAllBack(todo: unknown[]): unknown;
    hands: { one(job: object): unknown };
    db: { prepare(sql: string): { all(): { hash: string }[] } };
    get(hash: string): Buffer;
  };
/** Every byte the store has on the disk. */
const bytesOf = (folder: string) =>
  fs
    .readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => fs.readFileSync(path.join(e.parentPath, e.name), 'latin1'))
    .join('');

beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), 'np-undo-')));
  dir = path.join(root, 'made-up');
  store = path.join(root, 'store');
  fs.mkdirSync(dir);
  open = [];
});
afterEach(() => {
  vi.restoreAllMocks();
  for (const s of open)
    try {
      s.close();
    } catch {
      // The test closed it.
    }
  fs.rmSync(long(root), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe('the 23 cases of the design', () => {
  it('a file tool changes and makes files, a command renames one: undo puts all of it back', () => {
    const s = make();
    w('page.html', 'old');
    w('a.txt', 'a');
    expect(s.baseline(dir)).toMatchObject({ files: 2, whole: true, problem: null });
    const t = begin(s);
    tool(s, t, 'page.html', 'new');
    tool(s, t, 'made.txt', 'made');
    fs.renameSync(at('a.txt'), at('b.txt'));
    expect(s.turnEnd(t).map((c) => [path.basename(c.file), c.kind, c.sure])).toEqual([
      ['a.txt', 'deleted', false],
      ['b.txt', 'made', false],
      ['made.txt', 'made', true],
      ['page.html', 'changed', true],
    ]);
    s.undo(t);
    expect([r('page.html'), r('made.txt'), r('a.txt'), r('b.txt')]).toEqual(['old', null, 'a', null]);
  });

  it('a command deletes a whole folder: it comes back, byte for byte', () => {
    const s = make();
    const name = (i: number) => `photos/set ${i % 5}/p${i}.bin`;
    for (let i = 0; i < 50; i++) w(name(i), Buffer.alloc(3000, i));
    s.baseline(dir);
    const t = begin(s);
    expect(s.beforeCommand(t)).toEqual({ looked: true });
    rm('photos');
    s.turnEnd(t);
    s.undo(t);
    for (let i = 0; i < 50; i++) expect(fs.readFileSync(at(name(i))).equals(Buffer.alloc(3000, i))).toBe(true);
  });

  it('a file made in one step and deleted by a command in the next still has its copy', () => {
    const s = make();
    s.baseline(dir);
    const t = begin(s);
    w('draft.txt', 'two hours of work');
    s.beforeCommand(t);
    rm('draft.txt');
    s.turnEnd(t);
    const { db, get } = inside(s);
    const copies = db.prepare('SELECT hash FROM blobs').all();
    expect(copies.map((b) => get.call(s, b.hash).toString())).toContain('two hours of work');
  });

  it('a file that a file tool made and a command deleted again comes back on a yes, and goes again', () => {
    const s = make();
    w('a.txt', 'a');
    s.baseline(dir);
    const t = begin(s);
    for (const text of ['first', 'two hours of work']) {
      s.beforeStep(t, [at('draft.txt')]);
      w('draft.txt', text);
      s.afterStep(t, [at('draft.txt')]);
    }
    // What a command makes and takes away again is not worth a question.
    w('build.tmp', 'x');
    s.beforeCommand(t);
    rm('draft.txt');
    rm('build.tmp');
    s.turnEnd(t);
    expect(s.changes(t).map((c) => [path.basename(c.file), c.kind])).toEqual([['draft.txt', 'deleted']]);
    expect(s.turns(dir)[0]).toMatchObject({ files: 1, undone: false });
    s.tidy();
    for (const plan of [s.plan(t), s.planTo(t)])
      expect(plan).toMatchObject([{ file: at('draft.txt'), what: 'ask', does: 'write', why: 'made' }]);
    expect(s.undoTo(t).files).toMatchObject([{ done: false }]);
    expect(r('draft.txt')).toBeNull();
    const u = s.undoTo(t, [at('draft.txt')]);
    expect(u.files).toMatchObject([{ done: true }]);
    expect(r('draft.txt')).toBe('two hours of work');
    // It stands there again: nothing to ask, and going back to before the message takes it away.
    expect(s.plan(t)).toEqual([]);
    expect(s.planTo(t)).toMatchObject([{ what: 'back', does: 'delete' }]);
    s.bringBack(u.turn);
    expect(r('draft.txt')).toBeNull();
    expect(s.plan(t)).toMatchObject([{ why: 'made' }]);
  });

  it('an undo can be taken back', () => {
    const s = make();
    w('page.html', 'old');
    s.baseline(dir);
    const t = begin(s);
    w('page.html', 'new');
    s.turnEnd(t);
    const u = s.undo(t);
    expect(r('page.html')).toBe('old');
    expect(s.turns(dir).map((x) => [x.turn, x.undoes, x.undone])).toEqual([
      [u.turn, t, false],
      [t, null, true],
    ]);
    s.bringBack(u.turn);
    expect(r('page.html')).toBe('new');
    expect(s.turns(dir).find((x) => x.turn === t)?.undone).toBe(false);
    expect(() => s.bringBack(t)).toThrow('nothing left to undo');
  });

  it('you changed the file yourself afterwards: undo leaves it and asks', () => {
    const s = make();
    w('page.html', 'old');
    w('other.html', 'old');
    s.baseline(dir);
    const t = begin(s);
    w('page.html', 'new');
    w('other.html', 'new');
    s.turnEnd(t);
    w('page.html', 'new and my own line');
    const u = s.undo(t);
    expect(what(u.files, 'page.html')).toEqual(['ask', 'changed']);
    expect([r('page.html'), r('other.html')]).toEqual(['new and my own line', 'old']);
    // And on a yes it goes back, with your version kept.
    const again = s.undo(t, [at('page.html')]);
    expect(r('page.html')).toBe('old');
    s.bringBack(again.turn);
    expect(r('page.html')).toBe('new and my own line');
  });

  it('two chats at once, each with file tools: undo of one leaves the other alone', () => {
    const s = make();
    w('a.txt', 'a');
    w('b.txt', 'b');
    s.baseline(dir);
    const [one, two] = [begin(s, '1'), begin(s, '2')];
    tool(s, one, 'a.txt', 'by 1');
    tool(s, two, 'b.txt', 'by 2');
    s.turnEnd(one);
    s.turnEnd(two);
    const u = s.undo(one);
    expect(names(u.files)).toEqual(['a.txt']);
    expect([r('a.txt'), r('b.txt')]).toEqual(['a', 'by 2']);
  });

  it("two chats at once and a command changed a file: whose it is can't be told, so undo asks", () => {
    const s = make();
    w('a.txt', 'a');
    s.baseline(dir);
    const [one, two] = [begin(s, '1'), begin(s, '2')];
    w('a.txt', 'by a command');
    s.turnEnd(one);
    s.turnEnd(two);
    const [p] = s.undo(one).files;
    expect(p).toMatchObject({ what: 'ask', why: 'other chat', chats: ['2'], done: false });
    expect(r('a.txt')).toBe('by a command');
  });

  it('two chats changed the same file one after the other: undo of the first asks', () => {
    const s = make();
    w('a.txt', 'a');
    s.baseline(dir);
    const ids = ['1', '2'].map((chat) => {
      const t = begin(s, chat);
      w('a.txt', `by ${chat}`);
      s.turnEnd(t);
      return t;
    });
    expect(what(s.undo(ids[0]!).files, 'a.txt')).toEqual(['ask', 'changed']);
    expect(r('a.txt')).toBe('by 2');
  });

  it('a file tool changes a file outside the folder: undo puts that back too', () => {
    const s = make();
    const out = path.join(root, 'elsewhere.txt');
    fs.writeFileSync(out, 'old');
    s.baseline(dir);
    const t = begin(s);
    tool(s, t, out, 'new');
    s.turnEnd(t);
    s.undo(t);
    expect(fs.readFileSync(out, 'utf8')).toBe('old');
  });

  it('LIMIT: a command changes a file outside the folder. It is not seen and not put back', () => {
    const s = make();
    const out = path.join(root, 'elsewhere.txt');
    fs.writeFileSync(out, 'old');
    s.baseline(dir);
    const t = begin(s);
    s.beforeCommand(t);
    fs.writeFileSync(out, 'new');
    expect(s.turnEnd(t)).toEqual([]);
    s.undo(t);
    expect(fs.readFileSync(out, 'utf8')).toBe('new');
  });

  it(".env and key files are never opened and have no copy; undo says it can't", () => {
    const s = make();
    for (const f of ['.env', 'sub/.env.local', 'server.pem', 'my-service-account.json', '.ssh/config'])
      w(f, `MADE_UP=zebra-giraffe ${f}`);
    s.baseline(dir);
    expect(s.stats.read).toBe(0);
    expect(s.notKept(dir).every((f) => f.why === 'secret')).toBe(true);
    w('.env.example', 'MADE_UP=fill-me-in');
    const t = begin(s);
    expect(s.stats.read).toBe(1);
    expect(s.beforeStep(t, [at('.env')]).notKept).toEqual([{ file: at('.env'), why: 'secret' }]);
    rm('.env');
    s.turnEnd(t);
    expect(what(s.undo(t).files, '.env')).toEqual(['cannot', 'secret']);
    expect(r('.env')).toBe(null);
  });

  it('the store is encrypted: what a file says is nowhere in it', () => {
    const s = make();
    // Too short to be squeezed: it would be found as it is.
    w('config.js', 'k = "zebra-giraffe"');
    s.baseline(dir);
    s.close();
    const all = bytesOf(store);
    expect(all.includes('config.js')).toBe(true);
    expect(all.includes('zebra-giraffe')).toBe(false);
  });

  it('a change that keeps the size and puts the old time back is still seen', () => {
    const s = make();
    w('a.txt', 'aaaa');
    s.baseline(dir);
    const was = fs.statSync(at('a.txt'));
    const t = begin(s);
    w('a.txt', 'bbbb');
    fs.utimesSync(at('a.txt'), was.atime, was.mtime);
    s.turnEnd(t);
    s.undo(t);
    expect(r('a.txt')).toBe('aaaa');
  });

  it('a big file deleted or replaced: back at once, from its second name', () => {
    const s = make({ big: MB });
    const film = Buffer.alloc(3 * MB, 7);
    w('film.mp4', film);
    w('film2.mp4', film);
    s.baseline(dir);
    expect(s.stats.read).toBe(0);
    const t = begin(s);
    rm('film.mp4');
    w('new.tmp', 'other');
    fs.renameSync(at('new.tmp'), at('film2.mp4'));
    s.turnEnd(t);
    s.undo(t);
    for (const f of ['film.mp4', 'film2.mp4']) expect(fs.readFileSync(at(f)).equals(film)).toBe(true);
  });

  it("LIMIT: a big file written over in place. Undo says it can't", () => {
    const s = make({ big: MB });
    w('film.mp4', Buffer.alloc(3 * MB, 7));
    s.baseline(dir);
    const t = begin(s);
    const fd = fs.openSync(at('film.mp4'), 'r+');
    fs.writeSync(fd, 'changed');
    fs.closeSync(fd);
    s.turnEnd(t);
    expect(what(s.undo(t).files, 'film.mp4')).toEqual(['cannot', 'big']);
  });

  it('node_modules is not copied, and your own folder called "out" is', () => {
    const s = make();
    w('node_modules/x/index.js', 'x');
    w('out/my picture.txt', 'mine');
    expect(s.baseline(dir).files).toBe(1);
    const t = begin(s);
    rm('out');
    rm('node_modules');
    s.turnEnd(t);
    expect(what(s.undo(t).files, 'node_modules')).toEqual(['cannot', 'again']);
    expect([r('out/my picture.txt'), r('node_modules/x/index.js')]).toEqual(['mine', null]);
  });

  it('names in other alphabets, very long paths and empty files come back', () => {
    const s = make();
    const part = 'long folder name '.repeat(3).trim();
    const deep = `${`${part}/`.repeat(WIN ? 7 : 4)}Gr\u00fc\u00dfe \u4f60\u597d.txt`;
    w(deep, 'hi');
    w('empty.txt', '');
    s.baseline(dir);
    const t = begin(s);
    rm(part);
    rm('empty.txt');
    s.turnEnd(t);
    s.undo(t);
    expect([r(deep), r('empty.txt')]).toEqual(['hi', '']);
    // A file tool on such a path, too.
    const u = begin(s);
    tool(s, u, deep, 'changed');
    s.turnEnd(u);
    s.undo(u);
    expect(r(deep)).toBe('hi');
  });

  it('a link to another folder is not followed: nothing behind it is copied', () => {
    const s = make();
    put(path.join(root, 'theirs/x.txt'), 'theirs');
    w('a.txt', 'a');
    fs.symlinkSync(path.join(root, 'theirs'), at('link'), 'junction');
    expect(s.baseline(dir).files).toBe(1);
    expect(s.notKept(dir)).toEqual([{ file: at('link'), why: 'link' }]);
  });

  it('stopped in the middle of copying: the store opens again, and the next look is whole', () => {
    const s = make();
    w('a.txt', 'a');
    s.baseline(dir);
    const name = (i: number) => `more/f${i}.bin`;
    for (let i = 0; i < 20; i++) w(name(i), randomBytes(1000 + i));
    const before = Array.from({ length: 20 }, (_, i) => fs.readFileSync(at(name(i))));
    const real = fs.fsyncSync;
    vi.spyOn(fs, 'fsyncSync').mockImplementationOnce(() => {
      throw new Error('stopped');
    });
    expect(() => s.look(dir)).toThrow('stopped');
    expect(fs.fsyncSync).not.toBe(real);
    const again = make();
    expect(again.look(dir).files).toBe(21);
    const t = begin(again);
    rm('more');
    again.turnEnd(t);
    again.undo(t);
    before.forEach((b, i) => expect(fs.readFileSync(at(name(i))).equals(b)).toBe(true));
    expect(r('a.txt')).toBe('a');
  });

  it('the size limit holds: the oldest turns go first, the newest still undoes', () => {
    const s = make({ capBytes: 6 * MB, packSize: MB });
    const all = Array.from({ length: 101 }, () => randomBytes(200_000));
    w('a.bin', all[0]!);
    s.baseline(dir);
    let t = 0;
    for (let i = 1; i <= 100; i++) {
      t = begin(s);
      w('a.bin', all[i]!);
      s.turnEnd(t);
    }
    expect(s.space().bytes).toBeGreaterThan(19 * MB);
    const tidied = s.tidy();
    expect(tidied.fits).toBe(true);
    expect(tidied.turns).toBeGreaterThan(50);
    expect(s.space().bytes).toBeLessThanOrEqual(6 * MB);
    s.undo(t);
    expect(fs.readFileSync(at('a.bin')).equals(all[99]!)).toBe(true);
    expect(() => s.changes(1)).toThrow('Its copies are gone');
  });

  /** A program that has a file open, in the ways Windows knows. */
  async function held(file: string, share: string, work: () => void) {
    const command = `$f = [IO.File]::Open('${file}', 'Open', 'ReadWrite', '${share}'); 'open'; [Console]::In.ReadLine() | Out-Null; $f.Close()`;
    const p = spawn('powershell.exe', ['-NoProfile', '-Command', command], { stdio: ['pipe', 'pipe', 'inherit'] });
    await new Promise((done) => p.stdout.once('data', done));
    try {
      work();
    } finally {
      p.stdin.end('\n');
      await new Promise((done) => p.on('close', done));
    }
  }

  it.runIf(WIN)('a file another program has open and shares: copied, and put back', async () => {
    const s = make();
    w('a.txt', 'old');
    await held(at('a.txt'), 'ReadWrite', () => {
      s.baseline(dir);
      const t = begin(s);
      w('a.txt', 'new');
      s.turnEnd(t);
      s.undo(t);
      expect(r('a.txt')).toBe('old');
    });
  });

  it.runIf(WIN)('a file another program keeps to itself: named as not kept, copied at the next look', async () => {
    const s = make();
    w('book.xlsx', 'old');
    await held(at('book.xlsx'), 'None', () => {
      s.baseline(dir);
      expect(s.notKept(dir)).toEqual([{ file: at('book.xlsx'), why: 'open' }]);
    });
    s.look(dir);
    expect(s.notKept(dir)).toEqual([]);
  });

  it.runIf(WIN)('a program lets nobody write the file at the undo: the others go back, this one later', async () => {
    const s = make();
    w('a.txt', 'old');
    w('book.xlsx', 'old');
    s.baseline(dir);
    const t = begin(s);
    w('a.txt', 'new');
    w('book.xlsx', 'new');
    s.turnEnd(t);
    await held(at('book.xlsx'), 'Read', () => {
      const u = s.undo(t);
      expect([what(u.files, 'book.xlsx'), r('a.txt')]).toEqual([['cannot', 'open'], 'old']);
    });
    s.undo(t);
    expect(r('book.xlsx')).toBe('old');
  });
});

describe('a file that is only online', () => {
  it.runIf(WIN)('is never opened, is named, and the ones beside it are copied', async () => {
    const s = make();
    w('here.txt', 'here');
    w('tiny here.txt', 'x');
    const cloud = placeholders(dir);
    try {
      cloud.make({ 'report.docx': 40_000, 'tiny.txt': 90, 'film.mp4': 200 * MB, folder: -1 });
      cloud.keep('tiny here.txt');
      const look = s.baseline(dir);
      expect(look.whole).toBe(true);
      expect(s.stats.read).toBe(2);
      expect(s.notKept(dir)).toEqual(
        ['film.mp4', 'report.docx', 'tiny.txt'].map((f) => ({ file: at(f), why: 'online' })),
      );
      const t = begin(s);
      expect(s.beforeStep(t, [at('report.docx'), at('tiny.txt')]).notKept.map((f) => f.why)).toEqual([
        'online',
        'online',
      ]);
      expect(s.stats.read).toBe(2);
      rm('report.docx');
      w('tiny here.txt', 'y');
      s.turnEnd(t);
      const u = s.undo(t);
      expect(what(u.files, 'report.docx')).toEqual(['cannot', 'online']);
      expect(r('tiny here.txt')).toBe('x');
    } finally {
      cloud.end();
    }
  });
});

describe('a drive that answers slowly', () => {
  /** The same program, with a disk that hangs for a while at names with "slow" in them. */
  const slow = (ms: number) => `
    for (const f of ['readdirSync', 'openSync']) {
      const disk = require('node:fs');
      const was = disk[f];
      disk[f] = (p, ...a) => { if (/made-up.*slow|slow drive/.test(String(p))) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${ms}); return was(p, ...a); };
    }
    ${script.replace("'use strict';", '')}`;

  it('a folder in it that hangs: the look ends, the rest is copied, and nothing in it is taken for new', () => {
    w('a.txt', 'a');
    w('slow/mine.txt', 'mine');
    const s = make({ script: slow(20_000), stallMs: 1000 });
    const from = performance.now();
    const look = s.baseline(dir);
    expect(performance.now() - from).toBeLessThan(10_000);
    expect(look).toMatchObject({ files: 1, whole: false, problem: { code: 'slow' } });
    const t = begin(s);
    w('a.txt', 'b');
    w('slow/mine.txt', 'changed');
    s.turnEnd(t);
    s.close();
    // The drive is quick again: the files in that folder were there all the time, so undo must not delete them.
    const quick = make();
    quick.look(dir);
    const plan = quick.plan(t);
    expect(plan).toMatchObject([{ file: at('a.txt'), what: 'ask', why: 'older' }]);
    quick.undo(t, [at('a.txt')]);
    expect([r('a.txt'), r('slow/mine.txt')]).toEqual(['a', 'changed']);
  });

  it('a file that hangs is named as not kept, and gets its copy when the drive is quick again', () => {
    w('a.txt', 'a');
    w('slow.txt', 'mine');
    const s = make({ script: slow(20_000), stallMs: 1000 });
    const from = performance.now();
    expect(s.look(dir)).toMatchObject({ files: 1, whole: false });
    expect(performance.now() - from).toBeLessThan(10_000);
    expect(s.notKept(dir)).toEqual([{ file: at('slow.txt'), why: 'slow' }]);
    const t = begin(s);
    expect(s.beforeStep(t, [at('slow.txt')]).notKept).toEqual([{ file: at('slow.txt'), why: 'slow' }]);
    s.close();
    const quick = make();
    expect(quick.look(dir)).toMatchObject({ files: 2, whole: true });
    expect(quick.notKept(dir)).toEqual([]);
  });

  it('a look over many slow folders ends at its time limit', () => {
    for (let i = 0; i < 60; i++) w(`slow ${i}/f.txt`, 'x');
    const s = make({ script: slow(1000), lookMs: 1500 });
    const from = performance.now();
    expect(s.look(dir)).toMatchObject({ whole: false, problem: { code: 'slow' } });
    expect(performance.now() - from).toBeLessThan(10_000);
  });

  it('the whole drive hangs: an answer each time, and no more than some threads are left behind', () => {
    const away = path.join(root, 'slow drive');
    fs.mkdirSync(away);
    const s = make({ script: slow(20_000), stallMs: 300 });
    const from = performance.now();
    for (let i = 0; i < 12; i++) expect(() => s.look(away)).toThrow('answers too slowly');
    expect(performance.now() - from).toBeLessThan(15_000);
  });

  it('a folder that is away is no folder whose files were all deleted', () => {
    const s = make();
    const there = path.join(root, 'stick/project');
    put(path.join(there, 'a.txt'), 'a');
    s.baseline(there);
    const t = begin(s, '1', there);
    fs.renameSync(path.join(root, 'stick'), path.join(root, 'pulled out'));
    expect(() => s.turnEnd(t)).toThrow("can't be reached");
    fs.renameSync(path.join(root, 'pulled out'), path.join(root, 'stick'));
    s.look(there);
    expect(s.changes(t)).toEqual([]);
    // But one that a command deleted comes back, with the folder itself.
    const u = begin(s, '1', there);
    fs.rmSync(there, { recursive: true });
    s.turnEnd(u);
    s.undo(u);
    expect(fs.readFileSync(path.join(there, 'a.txt'), 'utf8')).toBe('a');
  });
});

describe('a store that has no room or that nobody can write', () => {
  const noRoom = () => Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });

  it('full before the copying begins: files are named, none is taken for new, and it goes on with room', () => {
    const s = make();
    w('a.txt', 'a');
    const spy = vi.spyOn(fs, 'statfsSync').mockReturnValue({ bavail: 10, bsize: 4096 } as fs.StatsFs);
    expect(s.baseline(dir)).toMatchObject({ files: 0, problem: { code: 'full' } });
    expect(s.notKept(dir)).toEqual([{ file: at('a.txt'), why: 'full' }]);
    const t = begin(s);
    w('a.txt', 'b');
    s.turnEnd(t);
    expect(what(s.plan(t), 'a.txt')).toEqual(['cannot', 'full']);
    spy.mockRestore();
    expect(s.look(dir)).toMatchObject({ files: 1, problem: null });
  });

  it('full in the middle: what has a copy undoes, what has none says so, and the pack holds no halves', () => {
    const s = make();
    const old = Array.from({ length: 30 }, () => randomBytes(400_000));
    old.forEach((b, i) => w(`f${i}.bin`, b));
    const real = fs.writeSync;
    let bytes = 0;
    const spy = vi.spyOn(fs, 'writeSync').mockImplementation(((
      fd: number,
      data: Buffer,
      ...rest: [number, number, number]
    ) => {
      if (bytes > 8 * MB) {
        // Part of it still fits, as on a real disk.
        real(fd, data, 0, 1000, rest[2]);
        throw noRoom();
      }
      const n = real(fd, data, ...rest);
      bytes += n;
      return n;
    }) as typeof fs.writeSync);
    expect(s.baseline(dir).problem?.code).toBe('full');
    spy.mockRestore();
    const t = begin(s);
    expect(s.notKept(dir)).toEqual([]);
    rm('f0.bin');
    rm('f29.bin');
    s.turnEnd(t);
    s.undo(t);
    for (const i of [0, 29]) expect(fs.readFileSync(at(`f${i}.bin`)).equals(old[i]!)).toBe(true);
    const packed = fs.readdirSync(path.join(store, 'packs')).map((f) => fs.statSync(path.join(store, 'packs', f)).size);
    expect(packed.reduce((a, b) => a + b, 0)).toBeLessThan(30 * 400_000 + 30 * 28 + 100);
  });

  it('a look that fails at the disk changes nothing, and the next one is whole', () => {
    const s = make();
    w('a.txt', 'a');
    s.baseline(dir);
    const t = begin(s);
    w('a.txt', 'b');
    w('b.txt', 'b');
    const broken = Object.assign(new Error('disk'), { code: 'EIO' });
    const spy = vi.spyOn(fs, 'fsyncSync').mockImplementation(() => {
      throw broken;
    });
    expect(() => s.turnEnd(t)).toThrow('disk');
    spy.mockRestore();
    s.look(dir);
    expect(names(s.changes(t))).toEqual(['a.txt', 'b.txt']);
    expect(s.turns(dir)[0]!.ended).not.toBe(null);
  });

  it("a file where the store's folder should be: it says so and breaks nothing", () => {
    fs.writeFileSync(store, 'in the way');
    expect(() => make()).toThrow();
    fs.rmSync(store);
    make().look(dir);
  });

  it('a list that is no database any more is put aside, and the copies start over', () => {
    w('a.txt', 'a');
    const s = make();
    s.baseline(dir);
    s.close();
    fs.writeFileSync(path.join(store, 'undo.db'), 'not a database '.repeat(500));
    const again = make();
    expect(again.baseline(dir).files).toBe(1);
    expect(fs.existsSync(path.join(store, 'undo.db.broken'))).toBe(true);
  });

  it('another key: the old copies are gone, and undo says it', () => {
    w('a.txt', 'a');
    const s = make();
    s.baseline(dir);
    const t = begin(s);
    w('a.txt', 'b');
    s.turnEnd(t);
    s.close();
    const other = make({ key: Buffer.alloc(32, 1) });
    expect(what(other.plan(t), 'a.txt')).toEqual(['cannot', 'gone']);
    expect(other.look(dir).files).toBe(1);
  });
});

describe('one folder in another, and one folder by two names', () => {
  it('a change in the inner one counts once, for the chats of both', () => {
    const s = make();
    w('a.txt', 'a');
    w('inner/b.txt', 'b');
    s.baseline(dir);
    expect(s.baseline(at('inner')).files).toBe(1);
    const outer = begin(s, 'outer');
    const inner = begin(s, 'inner', at('inner'));
    tool(s, inner, 'inner/b.txt', 'by the inner chat');
    w('a.txt', 'by the outer chat');
    s.turnEnd(inner);
    s.turnEnd(outer);
    expect(names(s.changes(inner))).toEqual(['b.txt']);
    expect(names(s.changes(outer))).toEqual(['a.txt']);
    s.undo(inner);
    expect([r('a.txt'), r('inner/b.txt')]).toEqual(['by the outer chat', 'b']);
    // The chat of the outer folder can't be told apart from the one that was at work in the inner one.
    expect(what(s.plan(outer), 'a.txt')).toEqual(['ask', 'other chat']);
  });

  it('the inner one is looked over although the outer leaves it out, and the outer never calls it deleted', () => {
    const s = make();
    w('a.txt', 'a');
    w('node_modules/mine/b.txt', 'b');
    const inner = at('node_modules/mine');
    s.baseline(inner);
    s.baseline(dir);
    const t = begin(s);
    expect(s.turnEnd(t)).toEqual([]);
    expect(s.look(inner).files).toBe(1);
    const u = begin(s, '1', inner);
    fs.rmSync(path.join(inner, 'b.txt'));
    s.turnEnd(u);
    s.undo(u);
    expect(r('node_modules/mine/b.txt')).toBe('b');
  });

  it('deleting the copies of one keeps what the other needs', () => {
    const s = make();
    w('a.txt', 'a');
    w('inner/b.txt', 'b');
    s.baseline(dir);
    s.baseline(at('inner'));
    s.forget(dir);
    expect(s.space().folders).toEqual([{ folder: at('inner'), files: 1, turns: 0 }]);
    const t = begin(s, '1', at('inner'));
    rm('inner/b.txt');
    s.turnEnd(t);
    s.undo(t);
    expect(r('inner/b.txt')).toBe('b');
    s.forget(at('inner'));
    expect(s.space().folders).toEqual([]);
    expect(fs.readdirSync(path.join(store, 'packs'))).toEqual([]);
  });

  it('two spellings, and a link to it, are the same folder and the same file', () => {
    const s = make();
    w('Page.html', 'old');
    const link = path.join(root, 'link');
    fs.symlinkSync(dir, link, 'junction');
    s.baseline(dir);
    const other = WIN ? dir.toUpperCase().replaceAll('\\', '/') : `${dir}/../made-up/`;
    s.baseline(other);
    s.baseline(link);
    expect(s.space().folders).toEqual([{ folder: dir, files: 1, turns: 0 }]);
    const one = begin(s, '1', link);
    const two = begin(s, '2', other);
    // The tool names the file through the link, and with another spelling.
    const file = path.join(link, WIN ? 'PAGE.HTML' : 'Page.html');
    s.beforeStep(one, [file]);
    w('Page.html', 'new');
    s.afterStep(one, [file]);
    expect(s.turnEnd(one)).toEqual([{ file: at('Page.html'), kind: 'changed', sure: true }]);
    expect(s.turnEnd(two)).toEqual([]);
    s.undo(one);
    expect(r('Page.html')).toBe('old');
  });
});

describe('an undo that stops halfway', () => {
  /** Ten files changed by a turn, and an undo of it that ends after `n` of them, the next one half written. */
  const cut = (n: number) => {
    const s = make();
    for (let i = 0; i < 10; i++) w(`f${i}.txt`, `the old text of file ${i}, which is the longer one`);
    w('gone.txt', 'deleted by the turn');
    s.baseline(dir);
    const t = begin(s);
    for (let i = 0; i < 10; i++) w(`f${i}.txt`, `the new text of ${i}`);
    rm('gone.txt');
    w('made.txt', 'made by the turn');
    s.turnEnd(t);
    const { hands } = inside(s);
    const real = hands.one.bind(hands);
    let done = 0;
    hands.one = (job) => {
      const j = job as { op: string; file: string; data?: Uint8Array };
      if (['write', 'remove'].includes(j.op) && done++ === n) {
        if (j.data) {
          const fd = fs.openSync(j.file, 'r+');
          fs.writeSync(fd, j.data.subarray(0, 12), 0, 12, 0);
          fs.closeSync(fd);
        }
        throw new Error('the power went');
      }
      return real(job);
    };
    // The program is gone: nothing after this is written, and nothing is closed.
    inside(s).putAllBack = (todo) => {
      for (const p of todo as { was: string; file: string; seen: unknown }[])
        hands.one(
          p.was === '-'
            ? { op: 'remove', file: p.file, now: p.seen }
            : {
                op: 'write',
                file: p.file,
                data: inside(s).get.call(s, p.was.slice(2, 66)),
                run: false,
                now: p.seen,
              },
        );
    };
    expect(() => s.undo(t)).toThrow('the power went');
    const again = make();
    const half = again.turns(dir).find((x) => x.halfway)!;
    expect(half).toMatchObject({ undoes: t, files: 12 });
    expect(again.turns(dir).find((x) => x.turn === t)?.undone).toBe(false);
    return { s: again, t, half: half.turn };
  };
  const all = () => Array.from({ length: 10 }, (_, i) => r(`f${i}.txt`));

  it('brought back: everything is as it was before the undo', () => {
    const { s, half } = cut(5);
    s.bringBack(half);
    expect(all()).toEqual(Array.from({ length: 10 }, (_, i) => `the new text of ${i}`));
    expect([r('gone.txt'), r('made.txt')]).toEqual([null, 'made by the turn']);
    expect(s.turns(dir).some((x) => x.halfway)).toBe(false);
  });

  it('finished: everything is as it was before the turn', () => {
    const { s, t, half } = cut(5);
    s.finish(half);
    expect(all()).toEqual(Array.from({ length: 10 }, (_, i) => `the old text of file ${i}, which is the longer one`));
    expect([r('gone.txt'), r('made.txt')]).toEqual(['deleted by the turn', null]);
    expect(s.turns(dir).some((x) => x.halfway)).toBe(false);
    expect(s.turns(dir).find((x) => x.turn === t)?.undone).toBe(true);
  });

  it('a file you wrote after the cut is yours: it asks', () => {
    const { s, half } = cut(5);
    w('f1.txt', 'my own, after the power came back');
    const back = s.bringBack(half);
    expect(what(back.files, 'f1.txt')).toEqual(['ask', 'changed']);
    expect(r('f1.txt')).toBe('my own, after the power came back');
  });

  it('knows its own half of a file from anything else', () => {
    const b = (t: string) => Buffer.from(t);
    expect(halfWritten(b('NEW old'), b('old old'), b('NEW NEW'))).toBe(true);
    expect(halfWritten(b('NEW longer'), b('old longer'), b('NEW'))).toBe(true);
    expect(halfWritten(b('NEW mine'), b('old old'), b('NEW NEW'))).toBe(false);
  });

  it('the app ended in the middle of a turn: its changes are found at the next look, and undo asks', () => {
    const s = make();
    w('a.txt', 'a');
    w('b.txt', 'b');
    s.baseline(dir);
    const t = begin(s);
    w('a.txt', 'by a command');
    s.beforeStep(t, [at('b.txt')]);
    w('b.txt', 'by a tool');
    const again = make();
    again.turnStart(dir, '2');
    expect(again.turns(dir).find((x) => x.turn === t)?.ended).not.toBe(null);
    const plan = again.plan(t);
    expect([what(plan, 'a.txt'), what(plan, 'b.txt')]).toEqual([
      ['ask', 'older'],
      ['ask', 'older'],
    ]);
  });
});

describe('what undo must never do', () => {
  it('delete a file that was there and had no copy yet', () => {
    const s = make();
    for (let i = 0; i < 3000; i++) w(`d${i % 20}/f${i}.txt`, `${i}`);
    // "Start without": the first copy is stopped after its first part.
    const first = s.looking(dir, { first: true, stop: () => stop });
    let stop = false;
    first.next();
    first.next();
    stop = true;
    let end = first.next();
    while (!end.done) end = first.next();
    expect(end.value).toMatchObject({ whole: false, problem: { code: 'stopped' } });
    expect(end.value.files).toBeGreaterThan(0);
    expect(end.value.files).toBeLessThan(3000);
    const t = begin(s);
    expect(s.notKept(dir)).toEqual([]);
    rm('d3');
    s.turnEnd(t);
    s.undo(t);
    for (let i = 0; i < 3000; i++) expect(r(`d${i % 20}/f${i}.txt`)).toBe(`${i}`);
  });

  it('delete what was in a folder it left out, once that is looked over', () => {
    const s = make();
    w('Library/mine.txt', 'mine');
    w('ProjectSettings/x.asset', 'x');
    s.baseline(dir);
    const t = begin(s);
    rm('ProjectSettings');
    s.turnEnd(t);
    s.undo(t);
    expect([r('Library/mine.txt'), r('ProjectSettings/x.asset')]).toEqual(['mine', 'x']);
  });

  it('lose what is there now when that has no copy', () => {
    const s = make();
    w('a.txt', 'a');
    s.baseline(dir);
    const t = begin(s);
    w('.env', 'MADE_UP=1');
    s.turnEnd(t);
    expect(what(s.undo(t).files, '.env')).toEqual(['ask', 'lost']);
    expect(r('.env')).toBe('MADE_UP=1');
  });

  it('copy its own store, or a folder it was told to leave alone', () => {
    store = at('app data/undo');
    w('app data/keys/x.txt', 'x');
    w('a.txt', 'a');
    const s = make({ never: [at('app data/keys')] });
    expect(s.baseline(dir).files).toBe(1);
    expect(s.look(dir).files).toBe(1);
  });

  it('copy all of a folder that is over the limit: only what a tool opens to change', () => {
    const s = make({ capBytes: MB });
    for (let i = 0; i < 4; i++) w(`f${i}.bin`, randomBytes(400_000));
    const old = fs.readFileSync(at('f1.bin'));
    expect(s.baseline(dir)).toMatchObject({ files: 0, whole: true, problem: { code: 'big' } });
    const t = begin(s);
    tool(s, t, 'f1.bin', 'new');
    rm('f2.bin');
    s.turnEnd(t);
    const u = s.undo(t);
    expect(what(u.files, 'f2.bin')).toEqual(['cannot', 'whole']);
    expect(fs.readFileSync(at('f1.bin')).equals(old)).toBe(true);
  });

  it.skipIf(WIN)('forget that a script may be run', () => {
    const s = make();
    w('run.sh', '#!/bin/sh');
    fs.chmodSync(at('run.sh'), 0o755);
    s.baseline(dir);
    const t = begin(s);
    rm('run.sh');
    s.turnEnd(t);
    s.undo(t);
    expect(fs.statSync(at('run.sh')).mode & 0o111).toBe(0o111);
  });
});

it('a folder with very many files in one place is listed in parts', () => {
  const s = make();
  for (let i = 0; i < 4500; i++) w(`f${i}.txt`, '');
  expect(s.baseline(dir).files).toBe(4500);
  const t = begin(s);
  rm('f4444.txt');
  w('f1.txt', 'x');
  expect(names(s.turnEnd(t))).toEqual(['f1.txt', 'f4444.txt']);
});

it('what is older than the limit goes, and what the folder holds now stays', () => {
  const s = make();
  w('a.txt', 'a');
  s.baseline(dir);
  const t = begin(s);
  w('a.txt', 'b');
  s.turnEnd(t);
  expect(s.tidy()).toEqual({ turns: 0, fits: true });
  expect(s.tidy(Date.now() + 31 * 86_400_000)).toEqual({ turns: 1, fits: true });
  const u = begin(s);
  expect(u).toBeGreaterThan(t);
  w('a.txt', 'c');
  s.turnEnd(u);
  s.undo(u);
  expect(r('a.txt')).toBe('b');
});

describe('links, second names and folders in the way: undo never touches what is not the project', () => {
  /** A folder next to the project, with a file in it that is nobody's business here. */
  const out = (f = '') => path.join(root, 'outside', f);
  const rOut = (f: string) => fs.readFileSync(out(f), 'utf8');
  /** A link to a folder: a junction on Windows, which needs no rights. */
  const linkDir = (target: string, f: string) => fs.symlinkSync(target, at(f), 'junction');
  const linked = (f: string) => fs.lstatSync(at(f), { throwIfNoEntry: false })?.isSymbolicLink() === true;
  const kinds = (changes: { file: string; kind: string }[]) =>
    changes.map((c) => `${path.relative(dir, c.file).replaceAll('\\', '/')} ${c.kind}`).sort();
  const plans = (plan: PlannedFile[]) =>
    plan.map((p) => [path.relative(dir, p.file).replaceAll('\\', '/'), p.what, p.why].join(' ').trim()).sort();
  /** Links to files need a right on Windows that most people don't have. */
  const fileLinks = (() => {
    const probe = fs.mkdtempSync(path.join(tmpdir(), 'np-undo-probe-'));
    try {
      fs.symlinkSync('x', path.join(probe, 'l'), 'file');
      return true;
    } catch {
      return false;
    } finally {
      fs.rmSync(probe, { recursive: true, force: true });
    }
  })();

  beforeEach(() => put(out('x.txt'), 'not yours'));

  it('a file that became another name of one outside: the one outside keeps what it says', () => {
    const s = make();
    w('src/a.txt', 'project a');
    s.baseline(dir);
    const t = begin(s);
    rm('src/a.txt');
    fs.linkSync(out('x.txt'), at('src/a.txt'));
    s.turnEnd(t);
    const u = s.undo(t);
    expect([rOut('x.txt'), r('src/a.txt')]).toEqual(['not yours', 'project a']);
    s.bringBack(u.turn);
    expect([rOut('x.txt'), r('src/a.txt')]).toEqual(['not yours', 'not yours']);
  });

  it('a read-only file with a name outside keeps its mark there', () => {
    const s = make();
    w('a.txt', 'project a');
    s.baseline(dir);
    const t = begin(s);
    rm('a.txt');
    fs.linkSync(out('x.txt'), at('a.txt'));
    fs.linkSync(out('x.txt'), at('new.txt'));
    fs.chmodSync(out('x.txt'), 0o444);
    s.turnEnd(t);
    s.undo(t);
    expect([rOut('x.txt'), r('a.txt'), r('new.txt')]).toEqual(['not yours', 'project a', null]);
    expect(fs.statSync(out('x.txt')).mode & 0o222).toBe(0);
    fs.chmodSync(out('x.txt'), 0o644);
  });

  it('undo over a big file leaves the second name in the store as it was', () => {
    const s = make({ big: 1000 });
    const big = Buffer.alloc(2000, 'b');
    w('a.bin', 'small');
    s.baseline(dir);
    const t = begin(s);
    w('a.bin', big);
    s.turnEnd(t);
    const u = s.undo(t);
    expect(r('a.bin')).toBe('small');
    expect(what(s.bringBack(u.turn).files, 'a.bin')).toEqual(['back', '']);
    expect(r('a.bin')).toBe(big.toString());
  });

  it('a folder that became a link after the turn: what is behind it stays', () => {
    const s = make();
    s.baseline(dir);
    const t = begin(s);
    w('fresh/new.txt', 'made');
    s.turnEnd(t);
    put(out('new.txt'), 'made');
    rm('fresh');
    linkDir(out(), 'fresh');
    expect(plans(s.plan(t))).toEqual(['fresh/new.txt cannot link']);
    s.undo(t);
    expect(rOut('new.txt')).toBe('made');
    expect(linked('fresh')).toBe(true);
  });

  it('a folder that became a link after the turn: nothing is written behind it', () => {
    const s = make();
    w('src/a.txt', 'old');
    w('src/b.txt', 'b');
    s.baseline(dir);
    const t = begin(s);
    w('src/a.txt', 'new');
    rm('src/b.txt');
    s.turnEnd(t);
    put(out('a.txt'), 'new');
    rm('src');
    linkDir(out(), 'src');
    expect(plans(s.undo(t, [at('src/a.txt'), at('src/b.txt')]).files)).toEqual([
      'src/a.txt cannot link',
      'src/b.txt cannot link',
    ]);
    expect(fs.readdirSync(out()).sort()).toEqual(['a.txt', 'x.txt']);
    expect(rOut('a.txt')).toBe('new');
  });

  it('a folder that becomes a link between the plan and the writing: nothing behind it is touched', () => {
    const s = make();
    w('src/a.txt', 'old');
    s.baseline(dir);
    const t = begin(s);
    w('src/a.txt', 'new');
    w('src/made.txt', 'made');
    s.turnEnd(t);
    put(out('a.txt'), 'new');
    put(out('made.txt'), 'made');
    for (const f of ['a.txt', 'made.txt']) fs.utimesSync(out(f), new Date(5000), new Date(5000));
    const { putAllBack } = inside(s);
    vi.spyOn(inside(s), 'putAllBack').mockImplementation((todo) => {
      rm('src');
      linkDir(out(), 'src');
      return putAllBack.call(s, todo);
    });
    const u = s.undo(t);
    expect(plans(u.files)).toEqual(['src/a.txt cannot link', 'src/made.txt cannot link']);
    expect([rOut('a.txt'), rOut('made.txt')]).toEqual(['new', 'made']);
  });

  it('a file you save between the plan and the writing is yours', () => {
    const s = make();
    w('a.txt', 'old');
    w('b.txt', 'old');
    s.baseline(dir);
    const t = begin(s);
    w('a.txt', 'new');
    w('b.txt', 'new');
    w('made.txt', 'made');
    s.turnEnd(t);
    const { putAllBack } = inside(s);
    vi.spyOn(inside(s), 'putAllBack').mockImplementation((todo) => {
      w('a.txt', 'yours, just now');
      w('made.txt', 'yours too, now');
      return putAllBack.call(s, todo);
    });
    const u = s.undo(t);
    expect([r('a.txt'), r('made.txt'), r('b.txt')]).toEqual(['yours, just now', 'yours too, now', 'old']);
    expect([what(u.files, 'a.txt'), what(u.files, 'made.txt')]).toEqual([
      ['ask', 'changed'],
      ['ask', 'changed'],
    ]);
  });

  it('a folder deleted and made a link: its files are on the list, and a yes to the link brings them back', () => {
    const s = make();
    w('src/a.txt', 'a');
    w('src/deep/b.txt', 'b');
    s.baseline(dir);
    const t = begin(s);
    rm('src');
    linkDir(out(), 'src');
    expect(kinds(s.turnEnd(t))).toEqual(['src made', 'src/a.txt deleted', 'src/deep/b.txt deleted']);
    expect(plans(s.plan(t))).toEqual(['src ask link', 'src/a.txt ask link', 'src/deep/b.txt ask link']);
    // Without a yes to the link nothing happens, also not with one to a file behind it.
    expect(s.undo(t, [at('src/a.txt')]).files.some((f) => f.done)).toBe(false);
    expect(linked('src')).toBe(true);
    const u = s.undo(t, [at('src')]);
    expect(u.files.every((f) => f.done)).toBe(true);
    expect([linked('src'), r('src/a.txt'), r('src/deep/b.txt')]).toEqual([false, 'a', 'b']);
    expect(fs.readdirSync(out())).toEqual(['x.txt']);
    // And all the way back, and back again: nothing to ask about, it was undo's own doing.
    const v = s.bringBack(u.turn);
    expect(v.files.every((f) => f.done)).toBe(true);
    expect([linked('src'), r('src/x.txt'), rOut('x.txt')]).toEqual([true, 'not yours', 'not yours']);
    s.bringBack(v.turn);
    expect([linked('src'), r('src/a.txt'), r('src/deep/b.txt')]).toEqual([false, 'a', 'b']);
    expect(fs.readdirSync(out())).toEqual(['x.txt']);
  });

  it('a folder moved, with a link to it in its place: all of it goes back, or none', () => {
    const s = make();
    w('src/a.txt', 'a');
    s.baseline(dir);
    const t = begin(s);
    fs.renameSync(at('src'), at('real'));
    linkDir(at('real'), 'src');
    w('b.txt', 'b');
    s.turnEnd(t);
    expect(plans(s.plan(t))).toEqual(['b.txt back', 'real/a.txt ask link', 'src ask link', 'src/a.txt ask link']);
    s.undo(t);
    expect([r('src/a.txt'), r('real/a.txt'), r('b.txt')]).toEqual(['a', 'a', null]);
    s.undo(t, [at('src')]);
    expect([linked('src'), r('src/a.txt'), r('real/a.txt')]).toEqual([false, 'a', null]);
  });

  it('the whole project folder deleted and made a link: the same', () => {
    const s = make();
    w('a.txt', 'a');
    s.baseline(dir);
    const t = begin(s);
    rm('');
    fs.symlinkSync(out(), dir, 'junction');
    expect(kinds(s.turnEnd(t))).toEqual([' made', 'a.txt deleted']);
    expect(s.turns(dir).map((x) => [x.turn, x.files])).toEqual([[t, 2]]);
    expect(plans(s.plan(t))).toEqual(['a.txt ask link', 'ask link']);
    s.undo(t, [dir]);
    expect([fs.lstatSync(dir).isSymbolicLink(), r('a.txt'), rOut('x.txt')]).toEqual([false, 'a', 'not yours']);
    expect(fs.readdirSync(out())).toEqual(['x.txt']);
  });

  it('deleting the copies of a folder that is a link now leaves those of the folder behind it', () => {
    const s = make();
    w('a.txt', 'a');
    s.baseline(dir);
    s.baseline(out());
    const t = begin(s, '1', out());
    put(out('x.txt'), 'changed');
    s.turnEnd(t);
    rm('');
    fs.symlinkSync(out(), dir, 'junction');
    s.forget(dir);
    s.undo(t);
    expect(rOut('x.txt')).toBe('not yours');
  });

  it('a link that is deleted, led elsewhere or replaced by a folder comes back', () => {
    const s = make();
    put(path.join(root, 'other/y.txt'), 'y');
    for (const f of ['gone', 'turned', 'real']) linkDir(out(), f);
    s.baseline(dir);
    expect(s.notKept(dir).map((n) => n.why)).toEqual(['link', 'link', 'link']);
    const t = begin(s);
    for (const f of ['gone', 'turned', 'real']) fs.unlinkSync(at(f));
    linkDir(path.join(root, 'other'), 'turned');
    w('real/mine.txt', 'mine');
    expect(kinds(s.turnEnd(t))).toEqual(['gone deleted', 'real deleted', 'real/mine.txt made', 'turned changed']);
    const u = s.undo(t);
    expect(u.files.every((f) => f.done)).toBe(true);
    for (const f of ['gone', 'turned', 'real']) expect([linked(f), r(`${f}/x.txt`)]).toEqual([true, 'not yours']);
    expect(plans(s.plan(t)).every((p) => p.endsWith(' same'))).toBe(true);
    s.bringBack(u.turn);
    expect([linked('gone'), r('turned/y.txt'), linked('real'), r('real/mine.txt')]).toEqual([
      false,
      'y',
      false,
      'mine',
    ]);
    expect([fs.readdirSync(out()), fs.readdirSync(path.join(root, 'other'))]).toEqual([['x.txt'], ['y.txt']]);
  });

  it('a link made in the turn goes, and what is behind it stays', () => {
    const s = make();
    s.baseline(dir);
    const t = begin(s);
    linkDir(out(), 'l');
    s.turnEnd(t);
    s.undo(t);
    expect([linked('l'), rOut('x.txt')]).toEqual([false, 'not yours']);
  });

  it('an undo brought back when its folder became a link meanwhile: nothing behind it is touched', () => {
    const s = make();
    w('src/a.txt', 'old');
    s.baseline(dir);
    const t = begin(s);
    w('src/a.txt', 'new');
    s.turnEnd(t);
    const u = s.undo(t);
    put(out('a.txt'), 'old');
    rm('src');
    linkDir(out(), 'src');
    expect(plans(s.bringBack(u.turn, [at('src/a.txt')]).files)).toEqual(['src/a.txt cannot link']);
    expect(rOut('a.txt')).toBe('old');
  });

  it('a tool writes through a linked folder: the file behind it goes back, also when the link is gone by then', () => {
    const s = make();
    linkDir(out(), 'l');
    s.baseline(dir);
    const t = begin(s);
    tool(s, t, 'l/x.txt', 'by the tool');
    tool(s, t, 'l/made.txt', 'made');
    expect(
      s
        .turnEnd(t)
        .map((c) => c.file)
        .sort(),
    ).toEqual([out('made.txt'), out('x.txt')]);
    fs.unlinkSync(at('l'));
    s.undo(t);
    expect(fs.readdirSync(out())).toEqual(['x.txt']);
    expect(rOut('x.txt')).toBe('not yours');
  });

  it("a tool writes through a link into the app's own data: no copy of that", () => {
    put(path.join(root, 'app/keys/k.txt'), 'a key');
    const s = make({ never: [path.join(root, 'app')] });
    linkDir(path.join(root, 'app/keys'), 'l');
    s.baseline(dir);
    const t = begin(s);
    expect(s.beforeStep(t, [at('l/k.txt')]).notKept.map((n) => n.why)).toEqual(['secret']);
  });

  it.runIf(fileLinks)('a tool writes through a link to a file, also to one that is not there yet', () => {
    const s = make();
    fs.symlinkSync(out('x.txt'), at('l.txt'), 'file');
    fs.symlinkSync(path.join('..', 'outside', 'none.txt'), at('none.txt'), 'file');
    s.baseline(dir);
    const t = begin(s);
    tool(s, t, 'l.txt', 'by the tool');
    tool(s, t, 'none.txt', 'made');
    expect(rOut('none.txt')).toBe('made');
    expect(
      s
        .turnEnd(t)
        .map((c) => c.file)
        .sort(),
    ).toEqual([out('none.txt'), out('x.txt')]);
    s.undo(t);
    expect([linked('l.txt'), linked('none.txt'), rOut('x.txt')]).toEqual([true, true, 'not yours']);
    expect(fs.existsSync(out('none.txt'))).toBe(false);
  });

  it.runIf(fileLinks)('a tool puts a file where a link was: the link comes back', () => {
    const s = make();
    fs.symlinkSync(out('x.txt'), at('l.txt'), 'file');
    s.baseline(dir);
    const t = begin(s);
    s.beforeStep(t, [at('l.txt')]);
    w('tmp', 'a file of its own');
    fs.renameSync(at('tmp'), at('l.txt'));
    s.afterStep(t, [at('l.txt')]);
    expect(kinds(s.turnEnd(t))).toEqual(['l.txt changed']);
    s.undo(t);
    expect([linked('l.txt'), rOut('x.txt')]).toEqual([true, 'not yours']);
  });

  it.runIf(fileLinks)('a file that became a link to one outside: the file is back, the one outside untouched', () => {
    const s = make();
    w('a.txt', 'a');
    s.baseline(dir);
    const t = begin(s);
    rm('a.txt');
    fs.symlinkSync(out('x.txt'), at('a.txt'), 'file');
    s.turnEnd(t);
    s.undo(t);
    expect([linked('a.txt'), r('a.txt'), rOut('x.txt')]).toEqual([false, 'a', 'not yours']);
  });

  it.runIf(fileLinks)('a secret file by a link, whatever the one behind it is called, has no copy', () => {
    const s = make();
    fs.symlinkSync(out('x.txt'), at('.env'), 'file');
    s.baseline(dir);
    const t = begin(s);
    expect(s.beforeStep(t, [at('.env')]).notKept.map((n) => n.why)).toContain('secret');
    expect(inside(s).db.prepare('SELECT hash FROM blobs').all()).toEqual([]);
  });

  it('a folder took the place of a file: undo takes the emptied folder away and puts the file back', () => {
    const s = make();
    w('src/a.txt', 'a');
    s.baseline(dir);
    const t = begin(s);
    rm('src/a.txt');
    w('src/a.txt/in.txt', 'in');
    fs.mkdirSync(at('src/a.txt/empty/deeper'), { recursive: true });
    s.turnEnd(t);
    const u = s.undo(t);
    expect(u.files.every((f) => f.done)).toBe(true);
    expect(r('src/a.txt')).toBe('a');
  });

  it('a folder in the way that holds something of yours stays, and undo says so', () => {
    const s = make();
    w('a.txt', 'a');
    w('b', 'b');
    s.baseline(dir);
    const t = begin(s);
    rm('a.txt');
    rm('b');
    s.turnEnd(t);
    w('a.txt/deep/yours.txt', 'yours');
    const u = s.undo(t);
    expect([what(u.files, 'a.txt'), what(u.files, 'b')]).toEqual([
      ['cannot', 'taken'],
      ['back', ''],
    ]);
    expect(r('a.txt/deep/yours.txt')).toBe('yours');
  });

  it('a file where a folder has to come back is never thrown away for it', () => {
    const s = make();
    w('d/a.txt', 'a');
    s.baseline(dir);
    const t = begin(s);
    rm('d');
    s.turnEnd(t);
    w('d', 'yours');
    expect(what(s.undo(t).files, 'a.txt')).toEqual(['cannot', 'taken']);
    expect(r('d')).toBe('yours');
  });

  it('a read-only file goes back and keeps its mark', () => {
    const s = make();
    w('a.txt', 'old');
    s.baseline(dir);
    const t = begin(s);
    w('a.txt', 'new');
    fs.chmodSync(at('a.txt'), 0o444);
    s.turnEnd(t);
    expect(what(s.undo(t).files, 'a.txt')).toEqual(['back', '']);
    expect(r('a.txt')).toBe('old');
    expect(fs.statSync(at('a.txt')).mode & 0o222).toBe(0);
  });

  it('an undo cut off while it writes a file anew is finished without a question', () => {
    const s = make();
    w('a.txt', 'the old text');
    w('b.txt', 'another old text');
    s.baseline(dir);
    const t = begin(s);
    rm('a.txt');
    rm('b.txt');
    fs.linkSync(out('x.txt'), at('b.txt'));
    s.turnEnd(t);
    vi.spyOn(inside(s), 'putAllBack').mockImplementation(() => {
      w('a.txt', 'the o');
      rm('b.txt');
      throw new Error('the power went');
    });
    expect(() => s.undo(t)).toThrow('the power went');
    vi.restoreAllMocks();
    const cut = s.turns(dir).find((x) => x.halfway)!;
    expect(plans(s.plan(cut.turn))).toEqual(['a.txt back', 'b.txt back']);
    s.finish(cut.turn);
    expect([r('a.txt'), r('b.txt'), rOut('x.txt')]).toEqual(['the old text', 'another old text', 'not yours']);
  });

  describe('told to leave what lies outside', () => {
    const undone = (s: UndoStore, t: number) => s.turns(dir).find((x) => x.turn === t)!.undone;
    const half = (s: UndoStore) => s.turns(dir).find((x) => x.halfway);
    /** A turn changed a file inside and one outside, and its undo was cut off when it had done this many. */
    const cut = (did: 'nothing' | 'the one inside' | 'half of the one outside') => {
      const s = make();
      w('a.txt', 'the old text');
      s.baseline(dir);
      const t = begin(s);
      tool(s, t, out('x.txt'), 'the new text, which is longer');
      w('a.txt', 'new');
      s.turnEnd(t);
      vi.spyOn(inside(s), 'putAllBack').mockImplementation(() => {
        if (did === 'the one inside') w('a.txt', 'the old text');
        if (did === 'half of the one outside') put(out('x.txt'), 'not');
        throw new Error('the power went');
      });
      expect(() => s.undoTo(t)).toThrow('the power went');
      vi.restoreAllMocks();
      return { s, t, u: half(s)!.turn };
    };

    for (const did of ['nothing', 'the one inside', 'half of the one outside'] as const)
      for (const how of ['finish', 'bringBack'] as const)
        it(`${how} of one cut off after ${did}: the rest stays an undo that was cut off, for the PC`, () => {
          const { s, t, u } = cut(did);
          const before = rOut('x.txt');
          const r = s[how](u, [out('x.txt')], true);
          expect(r.files.find((f) => f.file === out('x.txt'))?.done ?? false).toBe(false);
          expect([r1(), rOut('x.txt')]).toEqual([how === 'finish' ? 'the old text' : 'new', before]);
          expect(undone(s, t)).toBe(false);
          // Nothing of it was done: there is nothing to take back, and no undo is left over.
          if (how === 'bringBack' && did !== 'half of the one outside') return expect(half(s)).toBeUndefined();
          const rest = half(s)!;
          expect(rest).toMatchObject({ undoes: t, files: 1 });
          // Again changes nothing more.
          s.finish(rest.turn, [], true);
          expect(rOut('x.txt')).toBe(before);
          s[how](half(s)!.turn);
          expect(rOut('x.txt')).toBe(how === 'finish' ? 'not yours' : 'the new text, which is longer');
          expect([half(s), undone(s, t)]).toEqual([undefined, how === 'finish']);
        });
    const r1 = () => r('a.txt');

    it('a link this turn made goes, and what was made behind it outside stays, also with a yes', () => {
      const s = make();
      w('src/a.txt', 'a');
      s.baseline(dir);
      const t = begin(s);
      rm('src');
      linkDir(out(), 'src');
      tool(s, t, at('src/made.txt'), 'made behind the link');
      s.turnEnd(t);
      const plan = s.plan(t, true);
      expect(plan.find((p) => p.file === out('made.txt'))).toMatchObject({ what: 'cannot', why: 'outside' });
      s.undoTo(t, [at('src'), out('made.txt')], true);
      expect([linked('src'), r('src/a.txt'), rOut('made.txt')]).toEqual([false, 'a', 'made behind the link']);
    });

    it('a file that had another name outside all along: only the one inside goes back', () => {
      const s = make();
      fs.linkSync(out('x.txt'), at('same.txt'));
      s.baseline(dir);
      const t = begin(s);
      tool(s, t, at('same.txt'), 'new');
      s.turnEnd(t);
      expect(rOut('x.txt')).toBe('new');
      s.undoTo(t, [], true);
      expect([r('same.txt'), rOut('x.txt')]).toEqual(['not yours', 'new']);
    });
  });

  it('a file an undo could not finish counts as not undone', () => {
    const s = make();
    for (const f of ['a.txt', 'b.txt']) w(f, 'old');
    s.baseline(dir);
    const t = begin(s);
    for (const f of ['a.txt', 'b.txt']) w(f, 'new');
    s.turnEnd(t);
    vi.spyOn(inside(s), 'putAllBack').mockImplementation(() => {
      throw new Error('the power went');
    });
    expect(() => s.undo(t)).toThrow('the power went');
    vi.restoreAllMocks();
    const real = inside(s).putAllBack.bind(inside(s)) as (todo: never) => Map<string, string>;
    vi.spyOn(inside(s), 'putAllBack').mockImplementation((todo) => {
      const no = real((todo as { file: string }[]).filter((p) => p.file !== at('b.txt')) as never);
      return new Map([
        ...no,
        [(todo as { k: string; file: string }[]).find((p) => p.file === at('b.txt'))!.k, 'open'],
      ]) as never;
    });
    s.finish(s.turns(dir).find((x) => x.halfway)!.turn);
    vi.restoreAllMocks();
    expect([r('a.txt'), r('b.txt')]).toEqual(['old', 'new']);
    expect(s.turns(dir).find((x) => x.turn === t)!.undone).toBe(false);
  });

  it('a link yes that was cut off is finished with the files behind it', () => {
    const s = make();
    w('src/a.txt', 'a');
    s.baseline(dir);
    const t = begin(s);
    rm('src');
    linkDir(out(), 'src');
    s.turnEnd(t);
    vi.spyOn(inside(s), 'putAllBack').mockImplementation(() => {
      throw new Error('the power went');
    });
    expect(() => s.undo(t, [at('src')])).toThrow('the power went');
    vi.restoreAllMocks();
    const cut = s.turns(dir).find((x) => x.halfway)!;
    s.finish(cut.turn);
    expect([linked('src'), r('src/a.txt'), fs.readdirSync(out())]).toEqual([false, 'a', ['x.txt']]);
  });
});

describe('back to an earlier point, and one file alone', () => {
  const plans = (plan: PlannedFile[]) =>
    plan.map((p) => [path.relative(dir, p.file).replaceAll('\\', '/'), p.what, p.why].join(' ').trim()).sort();
  /** One message that does this to the folder. */
  const message = (s: UndoStore, work: () => void, chat = '1') => {
    const t = begin(s, chat);
    work();
    s.turnEnd(t);
    return t;
  };
  const undone = (s: UndoStore) =>
    s
      .turns(dir)
      .filter((t) => t.undone)
      .map((t) => t.turn)
      .sort((a, b) => a - b);

  it('takes back that message and every later one at once, and one bring back reverses all of it', () => {
    const s = make();
    w('a.txt', '1');
    w('gone.txt', 'g');
    s.baseline(dir);
    const one = message(s, () => w('a.txt', '2'));
    const two = message(s, () => {
      w('a.txt', '3');
      w('made.txt', 'made');
      rm('gone.txt');
    });
    const three = message(s, () => w('made.txt', 'made, and more'));
    expect(plans(s.planTo(two))).toEqual(['a.txt back', 'gone.txt back', 'made.txt back']);
    expect(s.planTo(two).find((p) => p.file === at('made.txt'))!.does).toBe('delete');
    const u = s.undoTo(two);
    expect([r('a.txt'), r('gone.txt'), r('made.txt')]).toEqual(['2', 'g', null]);
    expect(undone(s)).toEqual([two, three]);
    s.bringBack(u.turn);
    expect([r('a.txt'), r('gone.txt'), r('made.txt')]).toEqual(['3', null, 'made, and more']);
    expect(undone(s)).toEqual([u.turn]);
    s.undoTo(one);
    expect([r('a.txt'), r('gone.txt'), r('made.txt')]).toEqual(['1', 'g', null]);
    expect(undone(s)).toContain(one);
  });

  it('goes on from an undo: what came after it counts from there', () => {
    const s = make();
    w('a.txt', '1');
    s.baseline(dir);
    const one = message(s, () => w('a.txt', '2'));
    const two = message(s, () => w('a.txt', '3'));
    s.undoTo(two);
    message(s, () => w('a.txt', '4'));
    expect(plans(s.planTo(one))).toEqual(['a.txt back']);
    s.undoTo(one);
    expect(r('a.txt')).toBe('1');
  });

  it('a file you changed between two messages asks, and your version can be brought back', () => {
    const s = make();
    w('a.txt', '1');
    w('b.txt', '1');
    s.baseline(dir);
    const one = message(s, () => w('a.txt', '2'));
    w('a.txt', 'my own hours of work');
    message(s, () => {
      w('a.txt', '3');
      w('b.txt', '2');
    });
    expect(plans(s.planTo(one))).toEqual(['a.txt ask changed', 'b.txt back']);
    s.undoTo(one);
    expect([r('a.txt'), r('b.txt')]).toEqual(['3', '1']);
    s.undoTo(one, [at('a.txt')]);
    expect(r('a.txt')).toBe('1');
  });

  it('another chat changed the file in between: it asks and names that chat, and leaves what is only its own', () => {
    const s = make();
    w('a.txt', '1');
    w('b.txt', '1');
    s.baseline(dir);
    const one = message(s, () => w('a.txt', '2'));
    message(
      s,
      () => {
        w('a.txt', 'by the other');
        w('b.txt', 'by the other');
      },
      '2',
    );
    message(s, () => w('a.txt', '3'));
    expect(s.planTo(one).map((p) => [path.basename(p.file), p.what, p.why, p.chats])).toEqual([
      ['a.txt', 'ask', 'changed', ['2']],
    ]);
    s.undoTo(one);
    expect([r('a.txt'), r('b.txt')]).toEqual(['3', 'by the other']);
  });

  it('a file made and deleted again is not on the list, and is never called undone by itself', () => {
    const s = make();
    w('a.txt', '1');
    s.baseline(dir);
    const one = message(s, () => w('draft.txt', 'd'));
    message(s, () => rm('draft.txt'));
    expect(s.planTo(one)).toEqual([]);
    s.undoTo(one);
    expect(undone(s)).toEqual([]);
  });

  it('one file alone: the others stay, and the message counts as undone when all of them are back', () => {
    const s = make();
    for (const f of ['a.txt', 'b.txt', 'c.txt']) w(f, 'old');
    s.baseline(dir);
    const t = message(s, () => {
      for (const f of ['a.txt', 'b.txt', 'c.txt']) w(f, 'new');
    });
    const u = s.undo(t, [], [at('a.txt')]);
    expect(names(u.files)).toEqual(['a.txt']);
    expect([r('a.txt'), r('b.txt'), r('c.txt')]).toEqual(['old', 'new', 'new']);
    expect(undone(s)).toEqual([]);
    expect(plans(s.plan(t))).toEqual(['a.txt same', 'b.txt back', 'c.txt back']);
    s.undo(t, [], [at('b.txt'), at('c.txt')]);
    expect(undone(s)).toEqual([t]);
    s.bringBack(u.turn);
    expect([r('a.txt'), r('b.txt'), r('c.txt')]).toEqual(['new', 'old', 'old']);
    expect(undone(s)).toEqual([u.turn]);
    // Nothing else was named, so nothing else moves.
    expect(s.undo(t, [], [at('not there.txt')]).files).toEqual([]);
  });

  it('one file alone that changed since needs its yes too', () => {
    const s = make();
    w('a.txt', 'old');
    s.baseline(dir);
    const t = message(s, () => w('a.txt', 'new'));
    w('a.txt', 'mine');
    expect(s.undo(t, [], [at('a.txt')]).files[0]).toMatchObject({ what: 'ask', why: 'changed', done: false });
    expect([r('a.txt'), undone(s)]).toEqual(['mine', []]);
    expect(s.undo(t, [at('a.txt')], [at('a.txt')]).files[0]!.done).toBe(true);
    expect([r('a.txt'), undone(s)]).toEqual(['old', [t]]);
  });

  it('a file that could not be put back keeps the message from counting as undone', () => {
    const s = make();
    w('a.txt', 'a');
    w('b.txt', 'b');
    s.baseline(dir);
    const t = message(s, () => {
      rm('a.txt');
      rm('b.txt');
    });
    w('a.txt/mine.txt', 'mine');
    expect(plans(s.undo(t).files)).toEqual(['a.txt cannot taken', 'b.txt back']);
    expect(undone(s)).toEqual([]);
  });

  it('going back to a point, cut off halfway: finished it is all there, brought back nothing is lost', () => {
    for (const how of ['finish', 'bringBack'] as const) {
      const s = make();
      for (const f of ['a.txt', 'b.txt']) w(f, '1');
      s.baseline(dir);
      const one = message(s, () => w('a.txt', '2'));
      message(s, () => {
        w('a.txt', '3');
        w('b.txt', '3');
      });
      vi.spyOn(inside(s), 'putAllBack').mockImplementation(() => {
        w('a.txt', '1');
        throw new Error('the power went');
      });
      expect(() => s.undoTo(one)).toThrow('the power went');
      vi.restoreAllMocks();
      const cut = s.turns(dir).find((t) => t.halfway)!;
      s[how](cut.turn);
      expect([r('a.txt'), r('b.txt')]).toEqual(how === 'finish' ? ['1', '1'] : ['3', '3']);
      expect(s.turns(dir).some((t) => t.halfway)).toBe(false);
      expect(undone(s).includes(one)).toBe(how === 'finish');
      // And from there on it is as if nothing had been cut.
      if (how === 'bringBack') {
        expect(plans(s.planTo(one))).toEqual(['a.txt back', 'b.txt back']);
        s.undoTo(one);
        expect([r('a.txt'), r('b.txt')]).toEqual(['1', '1']);
      }
      s.close();
      fs.rmSync(store, { recursive: true, force: true });
    }
  });

  it("a chat's own turns are found behind many of another one", () => {
    const s = make();
    w('a.txt', '1');
    s.baseline(dir);
    const mine = message(s, () => w('a.txt', '2'));
    for (let i = 0; i < 5; i++) message(s, () => w('b.txt', `${i}`), '2');
    expect(s.turns(dir, 2, '1').map((t) => t.turn)).toEqual([mine]);
  });
});

describe('the limits and what is deleted', () => {
  /** A file name that would only be in the store because a folder with it was copied. */
  const NAME = 'plans-for-the-made-up-garden.txt';
  const filled = (s: UndoStore, folder = dir, f = NAME) => {
    put(path.join(folder, f), 'old');
    s.baseline(folder);
    const t = begin(s, '1', folder);
    put(path.join(folder, f), 'new');
    s.turnEnd(t);
    return t;
  };

  it('where the folder alone is over the limit, the newest message still undoes and the older ones go', () => {
    const s = make({ capBytes: 3 * MB, packSize: MB });
    for (let i = 0; i < 4; i++) w(`f${i}.bin`, randomBytes(700_000));
    s.baseline(dir);
    const all = [1, 2, 3].map((i) => {
      const t = begin(s);
      w('note.txt', `${i}`);
      s.turnEnd(t);
      return t;
    });
    // Nothing of what is there now can go.
    s.limits(30, MB);
    expect(s.tidy()).toEqual({ turns: 2, fits: false });
    expect(s.turns(dir).map((t) => t.turn)).toEqual([all[2]]);
    s.undo(all[2]!);
    expect(r('note.txt')).toBe('2');
  });

  it('other limits hold right away, in days and in room', () => {
    const s = make();
    const t = filled(s);
    expect(s.space()).toMatchObject({ days: 30, limit: 5 * 1024 * MB });
    const later = Date.now() + 10 * 86_400_000;
    expect(s.tidy(later).turns).toBe(0);
    s.limits(7, 2 * MB);
    expect(s.space()).toMatchObject({ days: 7, limit: 2 * MB });
    expect(s.tidy(later).turns).toBe(1);
    expect(() => s.plan(t)).toThrow('Its copies are gone');
  });

  it('of a deleted folder nothing stays in the store, not even the name of a file', () => {
    const s = make();
    const other = path.join(root, 'other');
    fs.mkdirSync(other);
    filled(s);
    const kept = filled(s, other, 'stays.txt');
    expect(bytesOf(store)).toContain(NAME);
    s.forget([dir]);
    expect(bytesOf(store)).not.toContain(NAME);
    expect(bytesOf(store)).not.toContain('made-up');
    expect(s.space().folders).toEqual([{ folder: other, files: 1, turns: 1 }]);
    s.undo(kept);
    expect(fs.readFileSync(path.join(other, 'stays.txt'), 'utf8')).toBe('old');
    s.forget(null);
    expect(bytesOf(store)).not.toContain('stays.txt');
    expect(s.space()).toMatchObject({ folders: [], big: { files: 0, bytes: 0 } });
    expect(fs.readdirSync(path.join(store, 'packs'))).toEqual([]);
    // And it begins anew.
    s.undo(filled(s));
    expect(r(NAME)).toBe('old');
  });

  it('a folder that is gone from the disk can be deleted too, and one it never knew is not put on the list', () => {
    const s = make();
    filled(s);
    rm('');
    s.forget([dir, path.join(root, 'never')], { listed: true });
    expect(s.space().folders).toEqual([]);
    fs.mkdirSync(dir);
    expect(s.standing(dir)).toBe('none');
    expect(s.place(dir)).toBe(dir);
    expect(s.space().folders).toEqual([]);
  });

  it('nothing is deleted under an AI at work, unless the folder goes', () => {
    const s = make({ big: 1000 });
    filled(s);
    const t = begin(s);
    expect(() => s.forget([dir])).toThrow('An AI is at work there');
    expect(() => s.forget(null)).toThrow('An AI is at work there');
    expect(() => s.freeBig()).toThrow('An AI is at work there');
    s.turnEnd(t);
    begin(s);
    s.forget([dir], { force: true });
    expect(s.space().folders).toEqual([]);
    // One that was cut off with the app keeps nobody from it.
    filled(s);
    begin(s);
    s.close();
    const again = make();
    again.forget([dir]);
    expect(again.space().folders).toEqual([]);
  });

  it('a deleted big file is counted, and its room is given back on demand', () => {
    const s = make({ big: MB });
    const film = randomBytes(2 * MB);
    w('film.bin', film);
    w('kept.bin', film);
    w('a.txt', 'a');
    s.baseline(dir);
    expect(s.space().big).toEqual({ files: 0, bytes: 0 });
    const t = begin(s);
    rm('film.bin');
    w('a.txt', 'b');
    s.turnEnd(t);
    expect(s.space().big).toEqual({ files: 1, bytes: 2 * MB });
    const before = s.space().bytes;
    expect(s.freeBig()).toEqual({ files: 1, bytes: 2 * MB });
    expect(s.space().big).toEqual({ files: 0, bytes: 0 });
    expect(s.space().bytes).toBeLessThan(before - MB);
    const plan = s.plan(t);
    expect([what(plan, 'film.bin'), what(plan, 'a.txt')]).toEqual([
      ['cannot', 'gone'],
      ['back', ''],
    ]);
    s.undo(t);
    expect([r('film.bin'), r('a.txt')]).toEqual([null, 'a']);
    // The one that is still there keeps its copy.
    const u = begin(s);
    rm('kept.bin');
    s.turnEnd(u);
    s.undo(u);
    expect(fs.readFileSync(at('kept.bin')).equals(film)).toBe(true);
  });

  it('a folder is done only when its first copy is, and says when it is too big', () => {
    const s = make({ capBytes: 3 * MB });
    for (let i = 0; i < 4; i++) w(`f${i}.txt`, `${i}`);
    expect(s.standing(dir)).toBe('none');
    const first = s.looking(dir, { first: true });
    first.next();
    expect(s.standing(dir)).toBe('part');
    for (;;) {
      const n = first.next();
      if (n.done) break;
    }
    expect(s.standing(dir)).toBe('done');
    const large = path.join(root, 'large');
    for (let i = 0; i < 4; i++) put(path.join(large, `f${i}.bin`), randomBytes(MB));
    s.baseline(large);
    expect(s.standing(large)).toBe('big');
  });
});
