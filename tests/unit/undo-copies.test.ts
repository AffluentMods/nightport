import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Secrets } from '../../electron/secrets';
import { openUndoCopies, undoWorkerFile } from '../../electron/undo/copies';
import { undoKey } from '../../electron/undo/key';
import type { Answer, UndoCopies } from '../../electron/undo/types';
import { builtUndo } from '../fixtures/undo/built';

// The saved copies as the app uses them: in a thread of their own, with answers and never an error, and with a
// program that is really killed in the middle of an undo.

const key = Buffer.alloc(32, 9);
let built: Awaited<ReturnType<typeof builtUndo>>;
let out: string;
let root: string;
let dir: string;
let open: UndoCopies[];

const at = (f = '') => path.join(dir, f);
const w = (f: string, data: string | Uint8Array) => {
  fs.mkdirSync(path.dirname(at(f)), { recursive: true });
  fs.writeFileSync(at(f), data);
};
const make = (...more: [options?: object, failed?: (e: string) => void]) => {
  const c = openUndoCopies(built.worker, path.join(root, 'store'), () => key, ...more);
  open.push(c);
  return c;
};
const value = <T>(a: Answer<T>): T => {
  if (!a.ok) throw new Error(a.problem.text);
  return a.value;
};

beforeAll(async () => {
  out = fs.mkdtempSync(path.join(tmpdir(), 'np-undo-built-'));
  built = await builtUndo(out);
}, 120_000);
afterAll(() => fs.rmSync(out, { recursive: true, force: true }));
beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), 'np-undo-')));
  dir = path.join(root, 'made-up');
  fs.mkdirSync(dir);
  open = [];
});
afterEach(async () => {
  for (const c of open) await c.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe('the thread', () => {
  it('copies, undoes, brings back, and opens again with all of it', async () => {
    w('a.txt', 'old');
    const c = make();
    const steps: number[] = [];
    expect(value(await c.baseline(dir, { onProgress: (done) => steps.push(done) }))).toMatchObject({
      files: 1,
      whole: true,
    });
    expect(steps).toEqual([0, 1]);
    const { turn } = value(await c.turnStart(dir, '7', 'Make it new'));
    value(await c.beforeStep(turn, [at('a.txt')]));
    w('a.txt', 'new');
    value(await c.afterStep(turn, [at('a.txt')]));
    expect(value(await c.turnEnd(turn))).toEqual([{ file: at('a.txt'), kind: 'changed', sure: true }]);
    await c.close();
    expect((await c.space()).ok).toBe(false);

    const again = make();
    expect(value(await again.turns(dir))).toMatchObject([
      { turn, chat: '7', label: 'Make it new', files: 1, undone: false },
    ]);
    expect(value(await again.plan(turn))).toMatchObject([{ what: 'back', does: 'write' }]);
    const undo = value(await again.undo(turn));
    expect(undo.files).toMatchObject([{ done: true }]);
    expect(fs.readFileSync(at('a.txt'), 'utf8')).toBe('old');
    value(await again.bringBack(undo.turn));
    expect(fs.readFileSync(at('a.txt'), 'utf8')).toBe('new');
    expect(value(await again.space())).toMatchObject({
      days: 30,
      limit: 5 * 1024 ** 3,
      folders: [{ files: 1, turns: 1 }],
    });
  });

  it('a step in one folder does not wait for the first copy of another', async () => {
    const big = path.join(root, 'big');
    fs.mkdirSync(big);
    for (let i = 0; i < 6000; i++) fs.writeFileSync(path.join(big, `${i}.txt`), `${i}`);
    w('a.txt', 'a');
    const c = make();
    const { turn } = value(await c.turnStart(dir, '1'));
    const order: string[] = [];
    await new Promise<void>((done) => {
      const copying = c.baseline(big, {
        onProgress: (n) => {
          if (n === 0) void c.beforeStep(turn, [at('a.txt')]).then(() => order.push('step'));
        },
      });
      void copying.then(() => done(void order.push('first copy')));
    });
    expect(order).toEqual(['step', 'first copy']);
  });

  it('the first copy can be stopped, and the next message does the rest', async () => {
    for (let i = 0; i < 6000; i++) w(`${i}.txt`, `${i}`);
    const c = make();
    const stop = new AbortController();
    const look = value(
      await c.baseline(dir, { signal: stop.signal, onProgress: (done) => void (done > 0 && stop.abort()) }),
    );
    expect(look).toMatchObject({ whole: false, problem: { code: 'stopped' } });
    expect(look.files).toBeLessThan(6000);
    expect(value(await c.turnStart(dir, '1')).look).toMatchObject({ files: 6000, whole: true });
  });

  it('every trouble is an answer with a sentence, and the next call tries again', async () => {
    const failures: string[] = [];
    fs.writeFileSync(path.join(root, 'store'), 'in the way');
    w('a.txt', 'a');
    const c = make({}, (e) => failures.push(e));
    expect(await c.turnStart(dir, '1')).toEqual({
      ok: false,
      problem: { code: 'store', text: "Nightport can't write its saved copies. New changes can't be undone for now." },
    });
    fs.rmSync(path.join(root, 'store'));
    expect((await c.turnStart(dir, '1')).ok).toBe(true);
    expect(await c.undo(99)).toMatchObject({ ok: false, problem: { code: 'unknown' } });
    expect(await c.look(path.join(root, 'nowhere', 'at all'))).toMatchObject({ ok: false, problem: { code: 'away' } });
    expect(failures).toEqual([]);
  });

  it('an AI never waits longer than the limit, and a turn nobody knows of ends by itself', async () => {
    for (let i = 0; i < 3000; i++) w(`${i}.txt`, `${i}`);
    const c = make({ waitMs: 20 });
    expect(await c.turnStart(dir, '1')).toMatchObject({ ok: false, problem: { code: 'slow' } });
    await expect.poll(async () => value(await c.turns(dir))[0]?.ended ?? null, { timeout: 20_000 }).not.toBe(null);
  });
});

describe('a program killed in the middle of an undo', () => {
  const N = 400;
  const text = (i: number, v: string) => `${v} ${i} `.repeat(400);

  it.each(['bringBack', 'finish'] as const)('%s: nothing that was there is lost', async (how) => {
    for (let i = 0; i < N; i++) w(`f${i}.txt`, text(i, 'old'));
    const c = make();
    value(await c.baseline(dir));
    const { turn } = value(await c.turnStart(dir, '1'));
    for (let i = 0; i < N; i++) w(`f${i}.txt`, text(i, 'new'));
    value(await c.turnEnd(turn));
    await c.close();

    const program = `const { UndoStore } = require(process.argv[1]);
      const s = new UndoStore(process.argv[2], { key: Buffer.alloc(32, 9) }); s.undo(${turn}); console.log('done');`;
    const p = spawn(process.execPath, ['-e', program, built.store, path.join(root, 'store')], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    let said = '';
    p.stdout.on('data', (d) => (said += String(d)));
    const ended = new Promise((r) => p.once('exit', r));
    // Files go back in the order of their names.
    while (fs.readFileSync(at('f100.txt'), 'utf8').startsWith('new')) await new Promise((r) => setTimeout(r, 1));
    p.kill('SIGKILL');
    await ended;
    expect(said).toBe('');
    const now = Array.from({ length: N }, (_, i) => fs.readFileSync(at(`f${i}.txt`), 'utf8'));
    expect(now.some((t) => t.startsWith('old'))).toBe(true);
    expect(now.some((t) => t.startsWith('new'))).toBe(true);

    const again = make();
    const half = value(await again.turns(dir)).find((t) => t.halfway)!;
    expect(half).toMatchObject({ undoes: turn, files: N });
    value(await again[how](half.turn));
    const v = how === 'finish' ? 'old' : 'new';
    for (let i = 0; i < N; i++) expect(fs.readFileSync(at(`f${i}.txt`), 'utf8')).toBe(text(i, v));
    expect(value(await again.turns(dir)).some((t) => t.halfway)).toBe(false);
  });
});

describe('the key', () => {
  const cipher = (seal: string, available = true) => ({
    available: () => available,
    encrypt: (s: string) => Buffer.from(seal + s),
    decrypt: (b: Buffer) => b.toString().slice(seal.length),
  });
  const code = (secrets: Secrets) => {
    try {
      undoKey(secrets);
      return null;
    } catch (e) {
      return (e as { code: string }).code;
    }
  };
  const files = () => (fs.existsSync(at('keys')) ? fs.readdirSync(at('keys')) : []);

  it('is made once and stays the same', () => {
    const made = undoKey(new Secrets(at('keys'), cipher('ok ')));
    expect(made.length).toBe(32);
    expect(undoKey(new Secrets(at('keys'), cipher('ok ')))).toEqual(made);
    expect(undoKey(new Secrets(at('other'), cipher('ok ')))).not.toEqual(made);
  });

  it("is never saved where there is no safe place, nor under Linux's public password", () => {
    expect(code(new Secrets(at('keys'), cipher('ok ', false)))).toBe('key');
    expect(code(new Secrets(at('keys'), cipher('v10'), 'linux'))).toBe('key');
    expect(files()).toEqual([]);
    expect(code(new Secrets(at('keys'), cipher('v11'), 'linux'))).toBe(null);
  });

  it("one that can't be read right now is not replaced", () => {
    const made = undoKey(new Secrets(at('keys'), cipher('ok ')));
    const locked = new Secrets(at('keys'), {
      ...cipher('ok '),
      decrypt: () => {
        throw new Error('locked');
      },
    });
    expect(code(locked)).toBe('key');
    expect(undoKey(new Secrets(at('keys'), cipher('ok ')))).toEqual(made);
  });

  it('no key: no store is made, the answer says why, and it is asked again', async () => {
    let locked = true;
    const c = openUndoCopies(built.worker, path.join(root, 'store'), () => {
      if (locked) return undoKey(new Secrets(at('keys'), cipher('', false)));
      return randomBytes(32);
    });
    open.push(c);
    expect(await c.turnStart(dir, '1')).toMatchObject({ ok: false, problem: { code: 'key' } });
    expect(fs.existsSync(path.join(root, 'store'))).toBe(false);
    locked = false;
    expect((await c.turnStart(dir, '1')).ok).toBe(true);
  });
});

it('the packaged thread lies beside the archive', () => {
  expect(undoWorkerFile(path.join('app', 'app.asar', '.vite', 'build'))).toBe(
    path.join('app', 'app.asar.unpacked', '.vite', 'build', 'undo-worker.cjs'),
  );
});
