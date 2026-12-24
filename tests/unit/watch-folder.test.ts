import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FolderWatch } from '../../electron/watch-folder';

const { opened, watch, asked } = vi.hoisted(() => ({
  opened: { times: 0, fail: null as Error | null, say: null as null | ((event: string, name: string | null) => void) },
  watch: { real: null as unknown as typeof import('node:fs').watch },
  /** What the disk says of a folder: `as` may change it. `here` counts the questions this thread waited for. */
  asked: {
    here: 0,
    away: 0,
    atOnce: 0,
    most: 0,
    ms: 0,
    as: null as null | ((st: import('node:fs').BigIntStats) => object),
  },
}));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  watch.real = fs.watch;
  const counted = (dir: string, o: { recursive?: boolean }, seen: (event: string, name: string | null) => void) => {
    opened.times += 1;
    if (opened.fail) throw opened.fail;
    opened.say = seen;
    return watch.real(dir, o, seen as never);
  };
  const statSync = (...a: unknown[]) => {
    asked.here += 1;
    const st = (fs.statSync as (...x: unknown[]) => import('node:fs').BigIntStats)(...a);
    return asked.as ? Object.assign(st, asked.as(st)) : st;
  };
  return { ...fs, watch: counted, statSync, default: { ...fs, watch: counted, statSync } };
});
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  const stat = async (...a: unknown[]) => {
    asked.away += 1;
    asked.most = Math.max(asked.most, (asked.atOnce += 1));
    try {
      if (asked.ms) await new Promise((r) => setTimeout(r, asked.ms));
      const st = await (fs.stat as unknown as (...x: unknown[]) => Promise<import('node:fs').BigIntStats>)(...a);
      return asked.as ? Object.assign(st, asked.as(st)) : st;
    } finally {
      asked.atOnce -= 1;
    }
  };
  return { ...fs, stat, default: { ...fs, stat } };
});

let tmp: string;
let dir: string;
let w: FolderWatch;
let seen: string[];
let back: number;
let failed: unknown[];

const until = (check: () => void) => vi.waitFor(check, { timeout: 5000 });
const rest = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'np-watch-'));
  dir = path.join(tmp, 'project');
  mkdirSync(path.join(dir, 'docs'), { recursive: true });
  Object.assign(opened, { times: 0, fail: null, say: null });
  Object.assign(asked, { here: 0, away: 0, atOnce: 0, most: 0, ms: 0, as: null });
  [seen, back, failed] = [[], 0, []];
  w = new FolderWatch({
    dir,
    recursive: true,
    seen: (_event, rel) => seen.push(rel),
    back: () => (back += 1),
    failed: (e) => failed.push(e),
    lookAgainMs: 40,
  });
});
afterEach(async () => {
  w.close();
  // Questions still waiting for their turn would be counted in the next test.
  asked.ms = 0;
  for (let before = -1; before !== asked.away || asked.atOnce > 0; ) {
    before = asked.away;
    await rest(30);
  }
  rmSync(tmp, { recursive: true, force: true });
});

describe('a watched folder', () => {
  it('names what changed in it with forward slashes, and stays open while it is the same folder', async () => {
    w.look();
    w.look();
    writeFileSync(path.join(dir, 'docs', 'a.md'), 'x');
    await until(() => expect(seen).toContain('docs/a.md'));
    expect([opened.times, back, failed]).toEqual([1, 0, []]);
  });

  it('deleted: says nothing more, and is watched again by itself once it is back', async () => {
    w.look();
    await rest(100);
    rmSync(dir, { recursive: true });
    await rest(400);
    // Windows goes on about the folder itself for ever, some hundred thousand times a second.
    expect(seen.length).toBeLessThan(20);
    expect(seen.some((s) => path.isAbsolute(s))).toBe(false);
    mkdirSync(dir);
    w.look();
    await until(() => expect(back).toBe(1));
    writeFileSync(path.join(dir, 'b.md'), 'x');
    await until(() => expect(seen).toContain('b.md'));
    expect(failed).toEqual([]);
  });

  it('the word of its end is its own full path: one is enough, and nobody has to ask for it to come back', async () => {
    w.look();
    const say = opened.say!;
    say('rename', dir);
    for (let i = 0; i < 1000; i++) say('rename', dir);
    expect(seen).toEqual([]);
    await until(() => expect(back).toBe(1));
    expect(opened.times).toBe(2);
    // The old watch has nothing to say any more.
    say('change', 'docs/a.md');
    expect(seen).toEqual([]);
  });

  it('that is missing at first is watched once it comes', async () => {
    rmSync(dir, { recursive: true });
    w.look();
    await rest(150);
    expect([opened.times, failed]).toEqual([0, []]);
    mkdirSync(dir);
    await until(() => expect([opened.times, back]).toEqual([1, 1]));
  });

  it('that another folder took the place of is the other one after a look', async () => {
    w.look();
    renameSync(dir, path.join(tmp, 'old'));
    mkdirSync(dir);
    w.look();
    expect([opened.times, back]).toEqual([2, 1]);
    writeFileSync(path.join(tmp, 'old', 'stray.md'), 'x');
    writeFileSync(path.join(dir, 'mine.md'), 'x');
    await until(() => expect(seen).toContain('mine.md'));
    expect(seen).not.toContain('stray.md');
  });

  it('that another folder took the place of is noticed when nobody looks', async () => {
    w.look();
    renameSync(dir, path.join(tmp, 'old'));
    mkdirSync(dir);
    await until(() => expect([opened.times, back]).toEqual([2, 1]));
    writeFileSync(path.join(dir, 'mine.md'), 'x');
    await until(() => expect(seen).toContain('mine.md'));
    // From here on it is the same one, however often it is looked at.
    const looks = asked.away;
    await until(() => expect(asked.away).toBeGreaterThan(looks + 3));
    expect([opened.times, back]).toEqual([2, 1]);
  });

  it('that has the number of the one before it is told by when it was made', async () => {
    asked.as = () => ({ ino: 7n, birthtimeNs: 100n });
    w.look();
    w.look();
    expect(back).toBe(0);
    asked.as = () => ({ ino: 7n, birthtimeNs: 200n });
    w.look();
    expect([opened.times, back]).toEqual([2, 1]);
    // One just made, and then changed: the same one, and told from the one before it either way.
    asked.as = () => ({ ino: 7n, birthtimeNs: 300n, ctimeNs: 300n });
    w.look();
    expect([opened.times, back]).toEqual([3, 2]);
    asked.as = () => ({ ino: 7n, birthtimeNs: 300n, ctimeNs: 350n });
    w.look();
    expect([opened.times, back]).toEqual([3, 2]);
    // One just made in the place of one just made.
    asked.as = () => ({ ino: 7n, birthtimeNs: 400n, ctimeNs: 400n });
    w.look();
    asked.as = () => ({ ino: 7n, birthtimeNs: 500n, ctimeNs: 500n });
    w.look();
    expect([opened.times, back]).toEqual([5, 4]);
    w.close();
  });

  it("on a drive that doesn't know when it was made stays the same one", async () => {
    // Linux gives 0 for a Windows drive or a network one.
    let changed = 300n;
    asked.as = () => ({ ino: 7n, birthtimeNs: 0n, ctimeNs: changed++ });
    for (let i = 0; i < 6; i++) w.look();
    expect([opened.times, back]).toEqual([1, 0]);
  });

  it('is told from the one before it as often as that happens, when it stays a while', async () => {
    for (let n = 1n; n <= 6n; n++) {
      asked.as = () => ({ ino: n });
      w.look();
      w.look();
    }
    expect([opened.times, back]).toEqual([6, 5]);
  });

  it('on a drive that gives a new number every time is not taken for another one for ever', async () => {
    let n = 1n;
    asked.as = () => ({ ino: n++ });
    w.look();
    for (let i = 0; i < 20; i++) w.look();
    await rest(300);
    expect([opened.times, back]).toEqual([4, 3]);
    await vi.waitFor(() => expect(asked.away).toBeGreaterThan(2), { timeout: 5000 });
  });

  it('swapped again and again is told from the one before it, also when it is looked at once each time', async () => {
    let n = 1n;
    asked.as = () => ({ ino: n });
    for (; n <= 4n; n++) w.look();
    expect([opened.times, back]).toEqual([4, 3]);
    // A fifth: it could be the drive. Seen twice, it is not.
    w.look();
    expect([opened.times, back]).toEqual([4, 3]);
    w.look();
    expect([opened.times, back]).toEqual([5, 4]);
    n = 6n;
    w.look();
    expect([opened.times, back]).toEqual([6, 5]);
  });

  it('says once that it is gone, each time it goes', async () => {
    let gone = 0;
    const own = new FolderWatch({
      dir,
      seen: () => undefined,
      back: () => (back += 1),
      gone: () => (gone += 1),
      failed: (e) => failed.push(e),
      lookAgainMs: 40,
    });
    try {
      own.look();
      for (const times of [1, 2]) {
        renameSync(dir, path.join(tmp, 'away'));
        // Nobody looks.
        await until(() => expect(gone).toBe(times));
        own.look();
        own.look(false);
        await rest(150);
        expect(gone).toBe(times);
        renameSync(path.join(tmp, 'away'), dir);
        await until(() => expect(back).toBe(times));
      }
      expect(failed).toEqual([]);
    } finally {
      own.close();
    }
  });

  it('hears of its own end as Linux says it, and of something in it by the same name', async () => {
    const name = path.basename(dir);
    for (const [recursive, end] of [
      [true, ''],
      [false, name],
    ] as const) {
      w.close();
      [seen, back] = [[], 0];
      w = new FolderWatch({
        dir,
        recursive,
        seen: (_event, rel) => seen.push(rel),
        back: () => (back += 1),
        failed: (e) => failed.push(e),
        lookAgainMs: 40,
      });
      asked.as = () => ({ ino: 7n, birthtimeNs: 100n });
      w.look();
      // The folder is still there, and the same.
      opened.say!('rename', name);
      expect(seen).toEqual([name]);
      const say = opened.say!;
      asked.as = () => ({ ino: 7n, birthtimeNs: 200n });
      say('rename', end);
      expect(seen).toEqual([name]);
      await until(() => expect(back).toBe(1));
    }
  });

  it('known to be missing is asked for off this thread only, and one folder at a time', async () => {
    const others = ['a', 'b', 'c'].map(
      (name) =>
        new FolderWatch({
          dir: path.join(tmp, name),
          seen: () => undefined,
          back: () => (back += 1),
          failed: (e) => failed.push(e),
          lookAgainMs: 20,
        }),
    );
    try {
      for (let i = 0; i < 3; i++) for (const o of others) o.look(false);
      await rest(300);
      expect(asked.here).toBe(0);
      expect(asked.away).toBeGreaterThan(5);
      expect([asked.most, opened.times, failed]).toEqual([1, 0, []]);
      mkdirSync(path.join(tmp, 'b'));
      await until(() => expect([opened.times, back]).toEqual([1, 1]));
      // One that was there and is known to be gone: closed, and waited for.
      others[1]!.look(false);
      await until(() => expect([opened.times, back]).toEqual([2, 2]));
    } finally {
      for (const o of others) o.close();
    }
  });

  it('on a drive that takes long to answer is asked for less often', async () => {
    asked.ms = 100;
    w.look();
    await rest(1000);
    // Every 40 ms it would be seven times: an answer takes 100, and then it rests for 500.
    expect(asked.away).toBeGreaterThan(0);
    expect(asked.away).toBeLessThan(4);
  });

  it("that can't be watched is tried a few times and said once, then only when somebody looks", async () => {
    opened.fail = new Error('too many files are watched');
    w.look();
    await rest(400);
    expect([opened.times, failed.length, back]).toEqual([3, 1, 0]);
    opened.fail = null;
    w.look();
    expect([opened.times, back]).toEqual([4, 1]);
  });

  it('closed: nothing is opened again', async () => {
    w.look();
    opened.say!('rename', dir);
    w.close();
    w.look();
    await rest(150);
    expect([opened.times, back]).toEqual([1, 0]);
  });
});
