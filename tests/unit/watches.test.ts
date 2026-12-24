// The thread that keeps the system's watches: what comes over from it, and that nothing is missed when it opens a
// watch later than this one asked, or ends.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import worker from '../../electron/folder-watch-worker.cjs?raw';
import { FolderWatch } from '../../electron/watch-folder';
import { type Watch, watchApart, type Watching } from '../../electron/watches';

const threads = vi.hoisted(() => [] as Worker[]);
vi.mock('node:worker_threads', async (original) => {
  const real = await original<typeof import('node:worker_threads')>();
  class Kept extends real.Worker {
    constructor(...a: ConstructorParameters<typeof Worker>) {
      super(...a);
      threads.push(this);
    }
  }
  return { ...real, Worker: Kept, default: { ...real, Worker: Kept } };
});

let tmp: string;
let dir: string;
let failed: string[];
let seen: string[];
let over: unknown[];
let watch: Watch;
const open: { close(): void }[] = [];

const until = (check: () => void) => vi.waitFor(check, { timeout: 8000, interval: 10 });
const rest = (ms: number) => new Promise((r) => setTimeout(r, ms));
const write = (rel: string, text = 'x') => {
  const file = path.join(dir, ...rel.split('/'));
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text);
};
const names = () => [...new Set(seen)].sort();

beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'np-watches-'));
  dir = path.join(tmp, 'project');
  for (const d of ['docs', 'node_modules/a', 'src', '.git', 'skills/one'])
    mkdirSync(path.join(dir, d), { recursive: true });
  [failed, seen, over] = [[], [], []];
  watch = watchApart((e) => failed.push(e));
});
afterEach(async () => {
  for (const w of open.splice(0)) w.close();
  for (const t of threads.splice(0)) await t.terminate();
  rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const watched = async (o: Parameters<Watch>[1]): Promise<Watching> => {
  const w = watch(dir, o, {
    seen: (_event, name) => seen.push(name === null ? '(lost)' : name.split(path.sep).join('/')),
    over: (e) => over.push(e),
  });
  open.push(w);
  await w.opening;
  return w;
};

describe('a watch in the other thread', () => {
  it('tells every name when nobody says which count', async () => {
    await watched({ recursive: true });
    write('src/a.ts');
    write('node_modules/a/b.js');
    await until(() => expect(names()).toEqual(expect.arrayContaining(['src/a.ts', 'node_modules/a/b.js'])));
  });

  it('tells notes and what may be a folder, and nothing of the places that never count', async () => {
    await watched({ recursive: true, worth: { never: ['node_modules'] } });
    for (const rel of ['src/a.ts', 'node_modules/a/README.md', '.git/x.md', 'docs/b.png', 'docs/c.md.tmp']) write(rel);
    mkdirSync(path.join(dir, 'docs', 'new'));
    write('docs/a.md');
    await until(() => expect(names()).toEqual(expect.arrayContaining(['docs/a.md', 'docs/new'])));
    // A folder something changed in has its own word on Windows, which is no news.
    expect(names().filter((n) => !['docs', 'docs/a.md', 'docs/new', '.'].includes(n))).toEqual([]);
  });

  it('tells everything in the folder that always counts, and folders with an ending in their name', async () => {
    await watched({ recursive: true, worth: { never: ['node_modules'], always: 'skills', dotted: true } });
    write('skills/one/run.py');
    write('skills/one/node_modules/x.js');
    mkdirSync(path.join(dir, 'docs', 'Version 1.2'));
    await until(() =>
      expect(names()).toEqual(
        expect.arrayContaining(['skills/one/run.py', 'skills/one/node_modules/x.js', 'docs/Version 1.2']),
      ),
    );
  });

  it('tells a file that only changed in the folder that always counts', async () => {
    write('skills/one/run.py');
    write('src/a.py');
    await watched({ recursive: true, worth: { never: ['node_modules'], always: 'skills' } });
    write('src/a.py', 'y');
    write('skills/one/run.py', 'y');
    await until(() => expect(seen).toContain('skills/one/run.py'));
    expect(seen).not.toContain('src/a.py');
  });

  it('says once that its folder went, and never names it', async () => {
    await watched({ recursive: true });
    rmSync(dir, { recursive: true, maxRetries: 10, retryDelay: 50 });
    await until(() => expect(over).toHaveLength(1));
    await rest(300);
    expect(over).toHaveLength(1);
    expect(seen.filter((n) => path.isAbsolute(n))).toEqual([]);
  });

  it('says now and then that something changed that counts for nothing', async () => {
    await watched({ recursive: true, worth: { never: ['node_modules'] } });
    for (let i = 0; i < 20; i++) write(`src/${i}.js`);
    // On Windows a folder something changed in has its own word, which says nothing either.
    await until(() => expect(seen).toEqual(['.']));
  }, 10_000);

  it('says each name once however often it changed just then', async () => {
    await watched({ recursive: true, worth: { never: [] } });
    for (let i = 0; i < 200; i++) write('docs/a.md', String(i));
    await until(() => expect(names()).toContain('docs/a.md'));
    await rest(300);
    expect(seen.filter((n) => n === 'docs/a.md').length).toBeLessThan(40);
  });

  it('has told what was on the disk before it was asked', async () => {
    const w = await watched({ recursive: true, worth: { never: [] } });
    for (let i = 0; i < 20; i++) {
      write(`docs/n${i}.md`);
      await w.told!();
      expect(seen).toContain(`docs/n${i}.md`);
    }
  });

  it('goes on when the system throws out of a watch, and has everything looked through again', async () => {
    // As Node does on Linux when there are no watches left.
    const code = `
      const { EventEmitter } = require('node:events');
      require('node:fs').watch = () => {
        setTimeout(() => { throw new Error('ENOSPC'); }, 20);
        return Object.assign(new EventEmitter(), { close() {} });
      };
      ${worker}`;
    const thread = new Worker(code, { eval: true });
    const said: unknown[] = [];
    thread.on('message', (m) => said.push(m));
    thread.on('error', (e) => failed.push(String(e)));
    thread.postMessage({ n: 1, dir, recursive: true });
    await until(() =>
      expect(said).toEqual([
        { n: 1, open: true },
        { n: 0, trouble: 'ENOSPC' },
        { n: 1, names: [], lost: true },
      ]),
    );
    thread.postMessage({ n: 1, tell: true });
    await until(() => expect(said).toContainEqual({ n: 1, told: true }));
    expect(failed).toEqual([]);
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'passes over a folder that is closed to it, there before or new, and goes on with the rest',
    async () => {
      const shut = (name: string) => {
        mkdirSync(path.join(dir, name));
        chmodSync(path.join(dir, name), 0);
      };
      shut('before');
      symlinkSync('loop', path.join(dir, 'loop'));
      await watched({ recursive: true, worth: { never: ['node_modules'] } });
      shut('after');
      symlinkSync('ring', path.join(dir, 'ring'));
      await rest(100);
      write('docs/a.md');
      await until(() => expect(seen).toContain('docs/a.md'));
      expect([failed, over]).toEqual([[], []]);
      for (const name of ['before', 'after']) chmodSync(path.join(dir, name), 0o700);
    },
  );

  it('that cannot be opened is over with the reason, and its opening ends', async () => {
    const w = watch(
      path.join(tmp, 'nowhere'),
      { recursive: true },
      { seen: () => undefined, over: (e) => over.push(e) },
    );
    await w.opening;
    expect(over).toEqual([expect.objectContaining({ code: 'ENOENT' })]);
    expect(failed).toEqual([]);
  });

  it('closed: says nothing more, also of what it had seen by then', async () => {
    const w = await watched({ recursive: true });
    write('docs/a.md');
    w.close();
    await rest(300);
    expect([seen, over]).toEqual([[], []]);
    // Closed before it was open: nobody waits for ever.
    const never = watch(dir, { recursive: true }, { seen: () => undefined, over: () => undefined });
    never.close();
    await never.opening;
  });
});

describe('a folder watched from the other thread', () => {
  let back: number;
  let gone: number;
  const folder = () => {
    [back, gone] = [0, 0];
    const w = new FolderWatch({
      dir,
      recursive: true,
      watch,
      worth: { never: ['node_modules'] },
      seen: (_event, rel) => seen.push(rel),
      back: () => (back += 1),
      gone: () => (gone += 1),
      failed: (e) => failed.push(String(e)),
      lookAgainMs: 40,
    });
    open.push(w);
    return w;
  };

  it('names what changes from the moment it is open', async () => {
    const w = folder();
    w.look();
    await w.opened();
    write('docs/a.md');
    await until(() => expect(seen).toContain('docs/a.md'));
    expect([back, failed]).toEqual([0, []]);
  });

  it('deleted and made again, or replaced, is watched again and says so once it is', async () => {
    const w = folder();
    w.look();
    await w.opened();
    rmSync(dir, { recursive: true, maxRetries: 10, retryDelay: 50 });
    await until(() => expect(gone).toBe(1));
    expect(seen.some((s) => path.isAbsolute(s))).toBe(false);
    mkdirSync(dir);
    await until(() => expect(back).toBe(1));
    write('b.md');
    await until(() => expect(seen).toContain('b.md'));
    renameSync(dir, path.join(tmp, 'old'));
    mkdirSync(dir);
    await until(() => expect(back).toBe(2));
    write('c.md');
    await until(() => expect(seen).toContain('c.md'));
    expect(failed).toEqual([]);
  });

  it('moved away and back at once is still heard of', async () => {
    const w = folder();
    w.look();
    await w.opened();
    for (const ms of [0, 5, 60]) {
      renameSync(dir, path.join(tmp, 'aside'));
      await rest(ms);
      renameSync(path.join(tmp, 'aside'), dir);
      await rest(150);
      seen = [];
      const looked = back;
      write(`docs/after${ms}.md`);
      // Named, or the whole of it is looked through again.
      await until(() => expect(seen.includes(`docs/after${ms}.md`) || back > looked).toBe(true));
      if (back > looked) await rest(100);
    }
    expect(failed).toEqual([]);
  });

  it('is watched in this thread from then on when the other one ends, and whoever listens looks again', async () => {
    const w = folder();
    w.look();
    await w.opened();
    await threads[0]!.terminate();
    await until(() => expect(back).toBe(1));
    expect(failed).toEqual([expect.stringContaining('it ended')]);
    write('docs/a.md');
    await until(() => expect(seen).toContain('docs/a.md'));
  });

  it('does not wait for ever for one that does not open, and says when it did after all', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      let opened!: () => void;
      const w = new FolderWatch({
        dir,
        watch: () => ({ close: () => undefined, opening: new Promise((done) => (opened = done)) }),
        seen: () => undefined,
        back: () => (back += 1),
        failed: () => undefined,
      });
      back = 0;
      w.look();
      let ended = false;
      void w.opened().then(() => (ended = true));
      await vi.advanceTimersByTimeAsync(4000);
      expect(ended).toBe(false);
      await vi.advanceTimersByTimeAsync(1500);
      expect([ended, back]).toEqual([true, 0]);
      opened();
      await vi.advanceTimersByTimeAsync(0);
      expect(back).toBe(1);
      w.close();
    } finally {
      vi.useRealTimers();
    }
  });
});
