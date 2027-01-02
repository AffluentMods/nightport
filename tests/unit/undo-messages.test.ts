import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { openUndoCopies } from '../../electron/undo/copies';
import { type MessageChat, UndoMessages } from '../../electron/undo/messages';
import { beyondUndo } from '../../electron/undo/beyond';
import { stepNeeds } from '../../electron/undo/steps';
import { riskOf } from '../../electron/shared/risk';
import { type Answer, PROBLEMS, type UndoCopies } from '../../electron/undo/types';
import type { FirstCopy, ProviderId } from '../../electron/shared/types';
import { copyWords, isCopyOf } from '../../src/firstCopy';
import { builtUndo } from '../fixtures/undo/built';

// The looks around messages, with the real store in its own thread and made-up folders.

vi.setConfig({ testTimeout: 60_000 });
const key = Buffer.alloc(32, 7);
let worker: string;
let out: string;
let root: string;
let dir: string;
let made: { undo: UndoMessages; copies: UndoCopies }[];
let said: [number, string][];
let changed: [number, number][];
let shown: FirstCopy[][];

const w = (f: string, data: string) => fs.writeFileSync(path.join(dir, f), data);
const rm = (f: string) => fs.rmSync(path.join(dir, f));
const open = (more: { copies?: Partial<UndoCopies>; firstWaitMs?: number; never?: string[]; big?: number } = {}) => {
  const copies = {
    ...openUndoCopies(worker, path.join(root, 'store'), () => key, {
      never: more.never ?? [],
      ...(more.big ? { big: more.big } : {}),
    }),
    ...more.copies,
  };
  const undo = new UndoMessages({
    copies,
    say: (chat, text) => said.push([chat, text]),
    copying: (now) => shown.push(now),
    changed: (chat, message) => changed.push([chat, message]),
    words: (_chat, message) => `What message ${message} asked`,
    title: (chat) => `Chat ${chat}`,
    log: { info: () => undefined, warn: () => undefined },
    firstWaitMs: more.firstWaitMs,
  });
  made.push({ undo, copies });
  return undo;
};
const chat = (id: number, more: Partial<MessageChat> = {}): MessageChat => ({
  id,
  provider: 'claude',
  projectId: 1,
  folder: dir,
  own: false,
  ...more,
});
const value = <T>(a: Answer<T>): T => {
  if (!a.ok) throw new Error(a.problem.text);
  return a.value;
};
const filesOf = async (undo: UndoMessages, id: number, nth = 0) => {
  const list = value(await undo.list(id, dir));
  return list[nth] ? value(await undo.files(id, dir, list[nth].turn)) : null;
};
/** The looks asked for so far are over: the store does one thing after the other. */
const looked = () => made.at(-1)!.copies.space();
/** A first copy that ends when the test says so. */
const held = () => {
  let end!: (a: Answer<{ files: number; whole: boolean; problem: null; ms: number }>) => void;
  let far!: (done: number, all: number) => void;
  const baseline: UndoCopies['baseline'] = (_folder, o) => {
    far = (done, all) => o?.onProgress?.(done, all);
    return new Promise((r) => (end = r));
  };
  return {
    baseline,
    end: () => end({ ok: true, value: { files: 1, whole: true, problem: null, ms: 1 } }),
    far: (a: number, b: number) => far(a, b),
  };
};

beforeAll(async () => {
  out = fs.mkdtempSync(path.join(tmpdir(), 'np-undo-built-'));
  worker = (await builtUndo(out)).worker;
}, 120_000);
afterAll(() => fs.rmSync(out, { recursive: true, force: true }));
beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), 'np-undo-')));
  dir = path.join(root, 'made-up');
  fs.mkdirSync(dir);
  made = [];
  said = [];
  changed = [];
  shown = [];
});
afterEach(async () => {
  for (const m of made) {
    m.undo.close();
    await m.copies.close();
  }
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe('a message', () => {
  it.each(['claude', 'codex', 'gemini'] as ProviderId[])(
    'from %s: what a command deleted is on its list',
    async (provider) => {
      w('a.txt', 'old');
      w('b.txt', 'stays');
      const undo = open();
      await undo.before(chat(4, { provider }), 11);
      rm('a.txt');
      w('new.txt', 'x');
      undo.after(4);
      await vi.waitFor(() => expect(changed).toEqual([[4, 11]]));
      expect(value(await undo.list(4, dir))).toMatchObject([
        { messageId: 11, words: 'What message 11 asked', files: 2, running: false, undone: false },
      ]);
      expect(await filesOf(undo, 4)).toEqual([
        { file: 'a.txt', outside: false, kind: 'deleted', sure: false },
        { file: 'new.txt', outside: false, kind: 'made', sure: false },
      ]);
      expect(said).toEqual([]);
    },
  );

  it('to an AI that only reads is not looked at', () => {
    const undo = open();
    for (const provider of ['ollama', 'api'] as ProviderId[])
      expect(undo.before(chat(1, { provider }), 1)).toBeUndefined();
  });

  it('what somebody changed between two messages is on neither list', async () => {
    w('a.txt', '1');
    const undo = open();
    await undo.before(chat(1), 1);
    undo.after(1);
    await looked();
    w('a.txt', 'mine now');
    await undo.before(chat(1), 2);
    undo.after(1);
    expect(value(await undo.list(1, dir))).toEqual([]);
  });

  it('two chats one after the other, and each has its own list and no way to the other one', async () => {
    w('a.txt', '1');
    w('b.txt', '1');
    const undo = open();
    await undo.before(chat(1), 1);
    rm('a.txt');
    undo.after(1);
    await undo.before(chat(2, { provider: 'codex' }), 2);
    rm('b.txt');
    undo.after(2);
    expect((await filesOf(undo, 1))?.map((f) => f.file)).toEqual(['a.txt']);
    expect((await filesOf(undo, 2))?.map((f) => f.file)).toEqual(['b.txt']);
    const [theirs] = value(await undo.list(2, dir));
    expect(value(await undo.files(1, dir, theirs!.turn))).toBeNull();
  });

  it('two chats at once: the end of one leaves the other one open', async () => {
    w('a.txt', '1');
    w('b.txt', '1');
    const undo = open();
    await Promise.all([undo.before(chat(1), 1), undo.before(chat(2), 2)]);
    undo.after(1);
    await looked();
    expect(undo.turnOf(1)).toBeNull();
    expect(undo.turnOf(2)).not.toBeNull();
    rm('b.txt');
    undo.after(2);
    expect(await filesOf(undo, 2)).toMatchObject([{ file: 'b.txt', kind: 'deleted' }]);
    expect(await filesOf(undo, 1)).toBeNull();
  });

  it('stopped while it looked: its turn ends, and the next one is whole', async () => {
    w('a.txt', '1');
    const undo = open();
    const first = undo.before(chat(1), 1);
    undo.after(1);
    await first;
    expect(undo.turnOf(1)).toBeNull();
    await undo.before(chat(1), 2);
    rm('a.txt');
    undo.after(1);
    expect(value(await undo.list(1, dir)).map((m) => m.messageId)).toEqual([2]);
  });

  it('one the AI began by itself has a list too', async () => {
    w('a.txt', '1');
    const undo = open();
    await undo.before(chat(1), 1);
    undo.after(1);
    undo.byItself(chat(1), 1);
    await vi.waitFor(() => expect(undo.turnOf(1)).not.toBeNull());
    rm('a.txt');
    undo.after(1);
    expect(await filesOf(undo, 1)).toMatchObject([{ file: 'a.txt', kind: 'deleted' }]);
  });
});

describe('when there is no copy', () => {
  it('the message goes out, and its chat says why once, and again after it worked in between', async () => {
    let works = false;
    const undo = open({
      copies: {
        ready: async () => ({ ok: true, value: true }),
        turnStart: async () =>
          works
            ? { ok: true, value: { turn: 1, look: { files: 0, whole: true, problem: null, ms: 1 } } }
            : { ok: false, problem: { code: 'key', text: PROBLEMS.key } },
        turnEnd: async () => ({ ok: true, value: [] }),
      },
    });
    const line =
      "This message can't be undone, because Nightport has no safe place on this computer for the key of its saved copies.";
    await undo.before(chat(1), 1);
    await undo.before(chat(1), 2);
    expect(said).toEqual([[1, line]]);
    works = true;
    await undo.before(chat(1), 3);
    works = false;
    await undo.before(chat(1), 4);
    expect(said).toHaveLength(2);
  });

  it('a folder too slow twice in a row is left out from then on', async () => {
    const turnStart = vi.fn(async () => ({ ok: false as const, problem: { code: 'slow' as const, text: '' } }));
    const undo = open({ copies: { ready: async () => ({ ok: true, value: true }), turnStart } });
    for (const m of [1, 2, 3, 4]) await undo.before(chat(1), m);
    expect(turnStart).toHaveBeenCalledTimes(2);
    expect(said.map(([, t]) => /takes too long\. Nightport leaves it out/.test(t))).toEqual([false, true]);
  });

  it("in a folder of Nightport's own data the chat says so once, and nothing is promised", async () => {
    const own = path.join(dir, 'app data', 'accounts');
    fs.mkdirSync(own, { recursive: true });
    const undo = open({ never: [path.join(dir, 'app data')] });
    undo.added(1, own);
    for (const m of [1, 2]) await undo.before(chat(1, { folder: own }), m);
    expect(said).toEqual([
      [
        1,
        "This message can't be undone, because its folder is part of Nightport's own data, and Nightport never copies that.",
      ],
    ]);
    expect(await undo.points(1, own)).toEqual({ ok: false, problem: { code: 'own', text: PROBLEMS.own } });
    expect(await undo.canUndo(1, 'Write', { file_path: path.join(own, 'a.json') }, null)).toBe('no copies');
  });

  it('a folder that is gone keeps nobody waiting', async () => {
    const undo = open();
    await undo.before(chat(1, { folder: path.join(dir, 'not', 'there') }), 1);
    expect(said).toEqual([[1, "This message can't be undone, because its folder can't be reached right now."]]);
  });
});

describe('the first copy of a folder', () => {
  it('a message waits for it, shows how far it is, and "Start without" sends it', async () => {
    const copy = held();
    const undo = open({ copies: { baseline: copy.baseline } });
    undo.added(1, dir);
    const sent = undo.before(chat(1), 1)!;
    let out = false;
    void sent.then(() => (out = true));
    copy.far(3, 10);
    await vi.waitFor(() =>
      expect(shown.at(-1)).toMatchObject([{ projectId: 1, chatId: null, done: 3, all: 10, waiting: [1] }]),
    );
    expect(out).toBe(false);
    undo.startWithout(shown.at(-1)![0]!.id);
    await sent;
    expect(said[0]![1]).toContain('it started without the folder');
    expect(undo.copying()).toEqual([]);
    undo.after(1);
    // Nobody waits for it now, until it is done.
    await undo.before(chat(2), 2);
    expect(said).toHaveLength(2);
    copy.end();
    await vi.waitFor(async () => {
      await undo.before(chat(1), 3);
      expect(undo.turnOf(1)).not.toBeNull();
    });
  });

  it('a message goes out after a while when nobody is there', async () => {
    const copy = held();
    const undo = open({ copies: { baseline: copy.baseline }, firstWaitMs: 50 });
    await undo.before(chat(1), 1);
    expect(said[0]![1]).toContain("first copy isn't done yet");
  });

  it('Stop ends the waiting, and says nothing', async () => {
    const copy = held();
    const undo = open({ copies: { baseline: copy.baseline } });
    const sent = undo.before(chat(1), 1);
    await vi.waitFor(() => expect(undo.copying()[0]?.waiting).toEqual([1]), 5000);
    undo.after(1);
    await sent;
    expect(said).toEqual([]);
    expect(undo.copying()[0]?.waiting).toEqual([]);
  });

  it('two chats wait for the same one', async () => {
    const undo = open();
    const baseline = vi.spyOn(made[0]!.copies, 'baseline');
    await Promise.all([undo.before(chat(1), 1), undo.before(chat(2), 2)]);
    expect(baseline).toHaveBeenCalledTimes(1);
  });

  it('cut off by closing the app: the next message goes on with it, and the copies are right', async () => {
    for (let i = 0; i < 6000; i++) w(`f${i}.txt`, `file ${i}`);
    const one = open();
    const far = new Promise<void>((r) => {
      const t = setInterval(() => {
        if ((one as unknown as { firsts: Map<string, { done: number }> }).firsts.values().next().value?.done) {
          clearInterval(t);
          r();
        }
      }, 1);
    });
    one.added(1, dir);
    await far;
    one.close();
    await made[0]!.copies.close();

    const two = open();
    expect(value(await made[1]!.copies.ready(dir))).toBe(false);
    await two.before(chat(1), 1);
    expect(two.turnOf(1)).not.toBeNull();
    for (const f of ['f0.txt', 'f5999.txt']) rm(f);
    two.after(1);
    expect((await filesOf(two, 1))?.map((f) => f.file)).toEqual(['f0.txt', 'f5999.txt']);
    const [m] = value(await two.list(1, dir));
    expect(value(await made[1]!.copies.undo(m!.turn)).files.every((f) => f.done)).toBe(true);
    expect(fs.readFileSync(path.join(dir, 'f5999.txt'), 'utf8')).toBe('file 5999');
    expect(said).toEqual([]);
  });

  it('in words, and only in the chats of that folder', () => {
    expect(copyWords({ done: 0, all: null })).toBe('Reading the folder.');
    expect(copyWords({ done: 1200, all: 30000 })).toBe('1,200 of 30,000 files.');
    const copy = { id: 1, projectId: 1, chatId: null, done: 0, all: null, waiting: [] };
    expect(isCopyOf(copy, { id: 5, projectId: 1, worktreePath: null })).toBe(true);
    expect(isCopyOf(copy, { id: 5, projectId: 2, worktreePath: null })).toBe(false);
    expect(isCopyOf(copy, { id: 5, projectId: 1, worktreePath: 'C:/made-up' })).toBe(false);
    expect(isCopyOf({ ...copy, chatId: 5 }, { id: 5, projectId: 1, worktreePath: 'C:/made-up' })).toBe(true);
  });
});

describe('what is said about a folder', () => {
  it('nothing before its first copy is done, nor when that was cut off', async () => {
    w('a.txt', '1');
    const copy = held();
    const undo = open({ copies: { baseline: copy.baseline } });
    expect(await undo.promise(dir)).toBe('not yet');
    undo.added(1, dir);
    copy.far(9, 10);
    expect(await undo.promise(dir)).toBe('not yet');
    copy.end();
    await vi.waitFor(() => expect(undo.copying()).toEqual([]));
    // It said that it ended, and the store holds no copy: the store is what counts.
    expect(await undo.promise(dir)).toBe('not yet');
  });

  it('asked all the while the real first copy is made, "ready" comes only once all of it is there', async () => {
    for (let i = 0; i < 3000; i++) w(`f${i}.txt`, `file ${i}`);
    const undo = open();
    undo.added(1, dir);
    const { firsts } = undo as unknown as { firsts: Map<string, unknown> };
    let early = 0;
    for (;;) {
      const under = firsts.size > 0;
      const p = await undo.promise(dir);
      if (p === 'ready') break;
      expect(p).toBe('not yet');
      if (under) early++;
      await new Promise((r) => setImmediate(r));
    }
    expect(early).toBeGreaterThan(0);
    expect(value(await made[0]!.copies.ready(dir))).toBe(true);
    expect(value(await undo.space()).folders).toMatchObject([{ files: 3000 }]);
  });

  it('a folder that is too big says so, and one that is gone or whose copies were deleted says nothing', async () => {
    w('a.txt', '1');
    const undo = open();
    await undo.before(chat(1), 1);
    undo.after(1);
    expect(await undo.promise(dir)).toBe('ready');
    value(await undo.forget(null));
    expect(await undo.promise(dir)).toBe('not yet');
    expect(await undo.promise(path.join(root, 'never'))).toBe('not yet');
    const big = open({ copies: { standing: () => Promise.resolve({ ok: true, value: 'big' }) } });
    expect(await big.promise(dir)).toBe('big');
  });
});

describe('deleting the copies', () => {
  it('a removed project: its first copy stops, nothing stays, and the other project keeps its own', async () => {
    const other = path.join(root, 'other');
    fs.mkdirSync(other);
    fs.writeFileSync(path.join(other, 'b.txt'), '1');
    for (let i = 0; i < 3000; i++) w(`f${i}.txt`, `file ${i}`);
    const undo = open();
    await undo.before(chat(2, { projectId: 2, folder: other }), 1);
    undo.after(2);
    undo.added(1, dir);
    const { firsts } = undo as unknown as { firsts: Map<string, { done: number }> };
    while (!firsts.values().next().value?.done) await new Promise((r) => setImmediate(r));
    await undo.removed(1, [dir]);
    expect(undo.copying()).toEqual([]);
    expect(value(await undo.space()).folders.map((f) => path.basename(f.folder))).toEqual(['other']);
    expect(await undo.promise(other)).toBe('ready');
  });

  it('with an AI at work it refuses, and a removed project goes anyway; then the chat says nothing', async () => {
    w('a.txt', '1');
    const undo = open();
    await undo.before(chat(1), 1);
    const no = await undo.forget([dir]);
    expect(no.ok ? null : no.problem.code).toBe('busy');
    await undo.removed(1, [dir]);
    w('a.txt', '2');
    undo.after(1);
    await looked();
    expect(value(await undo.space()).folders).toEqual([]);
    expect(said).toEqual([]);
  });

  it('the next message copies the folder again, and can be undone', async () => {
    w('a.txt', '1');
    const undo = open();
    await undo.before(chat(1), 1);
    undo.after(1);
    value(await undo.forget([dir]));
    await undo.before(chat(1), 2);
    w('a.txt', '2');
    undo.after(1);
    expect((await filesOf(undo, 1))?.map((f) => f.file)).toEqual(['a.txt']);
  });

  it('what was left of a removed project goes later, unless a project is the same folder by another name', async () => {
    w('a.txt', '1');
    const undo = open();
    await undo.before(chat(1), 1);
    undo.after(1);
    const link = path.join(root, 'link');
    fs.symlinkSync(dir, link, 'junction');
    await undo.forgetGone([dir], [link]);
    expect(value(await undo.space()).folders).toHaveLength(1);
    await undo.forgetGone([dir], []);
    expect(value(await undo.space()).folders).toEqual([]);
  });
});

describe('a step', () => {
  const edit = (f: string) => ['Write', { file_path: path.join(dir, f), content: 'x' }] as const;

  it('says which copy it needs: of its file, a look before a command, or none', () => {
    expect(stepNeeds('Edit', { file_path: 'a.txt', old_string: 'a', new_string: 'b' }, dir)).toEqual({
      files: [path.join(dir, 'a.txt')],
    });
    expect(stepNeeds('Bash', { command: 'rm a.txt' }, dir)).toBe('look');
    expect(stepNeeds('PowerShell', { command: 'del a.txt' }, dir)).toBe('look');
    expect(stepNeeds('Read', { file_path: 'a.txt' }, dir)).toBeNull();
    expect(stepNeeds('Bash', null, dir)).toBeNull();
  });

  it('a file made in one step and deleted in the next comes back with what was in it', async () => {
    w('stays.txt', 's');
    const undo = open();
    await undo.before(chat(1), 1);
    await undo.beforeStep(1, ...edit('made.txt'), dir);
    w('made.txt', 'made in step one');
    undo.afterStep(1, ...edit('made.txt'), dir);
    await undo.beforeStep(1, 'Bash', { command: 'rm made.txt' }, dir);
    rm('made.txt');
    undo.after(1);
    const [point] = value(await undo.points(1, dir));
    expect(point).toMatchObject({ files: 1, messageId: 1, label: 'What message 1 asked' });
    expect(await filesOf(undo, 1)).toMatchObject([{ file: 'made.txt', kind: 'deleted' }]);
    // Before the message it was not there either: it only comes back on a yes.
    const plan = value(await undo.plan(1, dir, point!.turn, true))!;
    expect(plan).toMatchObject([{ name: 'made.txt', what: 'ask', why: 'made' }]);
    value(await undo.act(1, dir, { how: 'undoTo', turn: point!.turn }));
    expect(fs.existsSync(path.join(dir, 'made.txt'))).toBe(false);
    expect(said).toEqual([]);
    value(await undo.act(1, dir, { how: 'undoTo', turn: point!.turn, also: [plan[0]!.file] }));
    expect(fs.readFileSync(path.join(dir, 'made.txt'), 'utf8')).toBe('made in step one');
  });

  it('without a message under way does nothing, and one without its copy goes on and says so once', async () => {
    w('a.txt', '1');
    const problem = { ok: false, problem: { code: 'full', text: PROBLEMS.full } } as const;
    const undo = open({ copies: { beforeStep: async () => problem } });
    await undo.beforeStep(1, ...edit('a.txt'), dir);
    expect(said).toEqual([]);
    await undo.before(chat(1), 1);
    await undo.beforeStep(1, ...edit('a.txt'), dir);
    await undo.beforeStep(1, ...edit('a.txt'), dir);
    expect(said).toHaveLength(1);
    expect(said[0]![1]).toContain("couldn't save a copy before a step, because the drive is full");
  });
});

describe('undo in a chat', () => {
  /** Chat 1 changed a.txt and made new.txt, then deleted b.txt with its next message. */
  const two = async (undo: UndoMessages) => {
    w('a.txt', 'old');
    w('b.txt', 'b');
    await undo.before(chat(1), 1);
    w('a.txt', 'new');
    w('new.txt', 'n');
    undo.after(1);
    await undo.before(chat(1), 2);
    rm('b.txt');
    undo.after(1);
    return value(await undo.points(1, dir)).toReversed();
  };
  const at = (f: string) => (fs.existsSync(path.join(dir, f)) ? fs.readFileSync(path.join(dir, f), 'utf8') : null);

  it('goes back to before a message and every later one, says so in the chat, and comes forward again', async () => {
    const undo = open();
    const [first] = await two(undo);
    const plan = value(await undo.plan(1, dir, first!.turn, true))!;
    expect(plan.map((f) => [f.name, f.what]).sort()).toEqual([
      ['a.txt', 'back'],
      ['b.txt', 'back'],
      ['new.txt', 'back'],
    ]);
    const back = value(await undo.act(1, dir, { how: 'undoTo', turn: first!.turn }))!;
    expect([at('a.txt'), at('b.txt'), at('new.txt')]).toEqual(['old', 'b', null]);
    expect(said.at(-1)![1]).toMatch(/^Files went back to before "What message 1 asked": /);
    expect(value(await undo.points(1, dir)).map((p) => [p.undoes !== null, p.undone])).toEqual([
      [true, false],
      [false, true],
      [false, true],
    ]);
    value(await undo.act(1, dir, { how: 'bringBack', turn: back.turn }));
    expect([at('a.txt'), at('b.txt'), at('new.txt')]).toEqual(['new', null, 'n']);
    expect(said.at(-1)![1]).toMatch(/^Took an undo back\. /);
  });

  it('asks about a file I changed, and names the chat that changed it too', async () => {
    const undo = open();
    const [first] = await two(undo);
    w('a.txt', 'mine');
    await undo.before(chat(2), 3);
    w('new.txt', 'theirs');
    undo.after(2);
    await looked();
    const plan = value(await undo.plan(1, dir, first!.turn, true))!;
    expect(plan.find((f) => f.name === 'a.txt')).toMatchObject({ what: 'ask', why: 'changed' });
    expect(plan.find((f) => f.name === 'new.txt')).toMatchObject({ what: 'ask', chats: ['Chat 2'] });
    value(await undo.act(1, dir, { how: 'undoTo', turn: first!.turn }));
    expect([at('a.txt'), at('b.txt'), at('new.txt')]).toEqual(['mine', 'b', 'theirs']);
  });

  it("another chat's message is none of this one's, for a plan and for an undo", async () => {
    const undo = open();
    const [first] = await two(undo);
    expect(value(await undo.plan(2, dir, first!.turn))).toBeNull();
    for (const how of ['undo', 'undoTo', 'bringBack', 'finish'] as const)
      expect(value(await undo.act(2, dir, { how, turn: first!.turn }))).toBeNull();
    expect(at('a.txt')).toBe('new');
    expect(said).toEqual([]);
  });

  it('names a file without a copy below the folder', async () => {
    w('.env', 'GATE=made-up');
    w('a.txt', 'a');
    const undo = open();
    await undo.before(chat(1), 1);
    undo.after(1);
    expect(value(await undo.notKept(dir))).toMatchObject([{ name: '.env', why: 'secret' }]);
  });
});

describe('under the last answer, where there is no Git', () => {
  const turn = async (undo: UndoMessages, id: number, message: number, work: () => unknown) => {
    await undo.before(chat(id), message);
    await work();
    undo.after(id);
    await looked();
  };
  const now = async (undo: UndoMessages, id: number, message: number) => {
    const a = value(await undo.answer(id, dir, message));
    return [a.state, ...a.files.map((f) => `${f.kind} ${f.name}${f.stays ? ` stays: ${f.stays}` : ''}`)];
  };

  it('the files of that answer and no others, message after message, and none for one that changed nothing', async () => {
    w('old.txt', 'one');
    w('gone.txt', 'here');
    const undo = open();
    await turn(undo, 1, 1, () => w('first.txt', 'a'));
    expect(await now(undo, 1, 1)).toEqual(['ready', 'made first.txt']);
    await turn(undo, 1, 2, () => {
      w('old.txt', 'two');
      rm('gone.txt');
      w('sub.txt', 'b');
    });
    expect(await now(undo, 1, 2)).toEqual(['ready', 'deleted gone.txt', 'changed old.txt', 'made sub.txt']);
    await turn(undo, 1, 3, () => undefined);
    expect(await now(undo, 1, 3)).toEqual(['ready']);
  });

  it('nothing while it works, after its undo, or for what you put back by hand; and again when it is brought back', async () => {
    w('a.txt', 'one');
    const undo = open();
    await undo.before(chat(1), 1);
    w('a.txt', 'two');
    w('b.txt', 'new');
    expect(await now(undo, 1, 1)).toEqual(['running']);
    undo.after(1);
    await looked();
    w('a.txt', 'one');
    expect(await now(undo, 1, 1)).toEqual(['ready', 'made b.txt']);
    const { turn: first } = value(await undo.answer(1, dir, 1));
    const undone = value(await undo.act(1, dir, { how: 'undoTo', turn: first! }))!;
    expect(fs.existsSync(path.join(dir, 'b.txt'))).toBe(false);
    expect(await now(undo, 1, 1)).toEqual(['ready']);
    value(await undo.act(1, dir, { how: 'bringBack', turn: undone.turn }));
    expect(await now(undo, 1, 1)).toEqual(['ready', 'made b.txt']);
  });

  it('an undo further back does not put the files of older messages under the last one', async () => {
    const undo = open();
    await turn(undo, 1, 1, () => w('a.txt', 'a'));
    await turn(undo, 1, 2, () => w('b.txt', 'b'));
    const older = value(await undo.answer(1, dir, 1)).turn!;
    w('b.txt', 'mine');
    value(await undo.act(1, dir, { how: 'undoTo', turn: older }));
    expect(fs.existsSync(path.join(dir, 'a.txt'))).toBe(false);
    expect(await now(undo, 1, 2)).toEqual(['ready', 'made b.txt']);
  });

  it('is the same after a start, and goes on when the AI goes on by itself', async () => {
    w('a.txt', 'one');
    const before = open();
    await turn(before, 1, 1, () => w('a.txt', 'two'));
    before.close();
    await made.at(-1)!.copies.close();
    const undo = open();
    const was = value(await undo.answer(1, dir, 1));
    expect(was.files.map((f) => f.name)).toEqual(['a.txt']);
    undo.byItself(chat(1), 1);
    await vi.waitFor(() => expect(undo.turnOf(1)).not.toBeNull());
    w('a.txt', 'three');
    w('more.txt', 'x');
    undo.after(1);
    await looked();
    const is = value(await undo.answer(1, dir, 1));
    expect(is.files.map((f) => f.name)).toEqual(['a.txt', 'more.txt']);
    expect(is.turn).toBeGreaterThan(was.turn!);
    expect(value(await undo.lines(1, dir, 1, path.join(dir, 'a.txt')))).toEqual({
      was: 'one',
      now: 'three',
      why: null,
    });
  });

  it("another chat's files are not this one's; where that can't be told, it names the other chat", async () => {
    w('mine.txt', '1');
    const undo = open();
    const write = async (id: number, name: string) => {
      const input = { file_path: path.join(dir, name) };
      await undo.beforeStep(id, 'Write', input, dir);
      w(name, `by ${id}`);
      undo.afterStep(id, 'Write', input, dir);
    };
    await Promise.all([undo.before(chat(1), 1), undo.before(chat(2), 2)]);
    await write(1, 'mine.txt');
    await write(2, 'theirs.txt');
    w('by-command.txt', 'x');
    undo.after(1);
    undo.after(2);
    await looked();
    const files = value(await undo.answer(1, dir, 1)).files;
    expect(files.map((f) => [f.name, f.chats])).toEqual([
      ['by-command.txt', ['Chat 2']],
      ['mine.txt', []],
    ]);
    expect(value(await undo.answer(1, dir, 2)).state).toBe('no copies');
    expect(value(await undo.lines(1, dir, 1, path.join(dir, 'theirs.txt')))).toBeNull();
  });

  it('says when nothing was saved before it: copies that are off, or not done yet', async () => {
    const off = open({
      copies: { turnStart: async () => ({ ok: false, problem: { code: 'key', text: PROBLEMS.key } }) },
    });
    await turn(off, 1, 1, () => w('a.txt', 'x'));
    expect(await now(off, 1, 1)).toEqual(['no copies']);
    // Without its key, or in Nightport's own folder, the store answers nothing at all.
    for (const code of ['key', 'own'] as const) {
      const none = open({ copies: { turns: async () => ({ ok: false, problem: { code, text: PROBLEMS[code] } }) } });
      expect(await now(none, 1, 1)).toEqual(['no copies']);
    }
    const slow = held();
    const undo = open({
      copies: { baseline: slow.baseline, ready: async () => ({ ok: true, value: false }) },
      firstWaitMs: 5,
    });
    await turn(undo, 2, 2, () => w('b.txt', 'x'));
    expect(await now(undo, 2, 2)).toEqual(['no copies']);
    slow.end();
  });

  it('names what can not go back: too large, or maybe with keys in it', async () => {
    w('film.bin', 'a'.repeat(3000));
    w('.env', 'made up');
    w('note.txt', 'one');
    const undo = open({ big: 2000 });
    await turn(undo, 1, 1, () => {
      fs.writeFileSync(path.join(dir, 'film.bin'), 'b'.repeat(3000), { flag: 'r+' });
      w('.env', 'made up, and more');
      w('note.txt', 'two');
    });
    expect(await now(undo, 1, 1)).toEqual([
      'ready',
      'changed .env stays: secret',
      'changed film.bin stays: big',
      'changed note.txt',
    ]);
    expect(value(await undo.lines(1, dir, 1, path.join(dir, '.env')))).toEqual({ was: null, now: null, why: 'secret' });
  });

  it('the old and the new lines come from the copies; what is no text or too long says so', async () => {
    w('a.txt', 'one\n');
    const undo = open();
    await turn(undo, 1, 1, () => {
      w('a.txt', 'two\n');
      w('empty.txt', '');
      w('pic.bin', 'a\0b');
      w('long.txt', 'x'.repeat(2 * 1024 * 1024 + 1));
    });
    w('a.txt', 'later, by hand\n');
    const of = async (f: string) => value(await undo.lines(1, dir, 1, path.join(dir, f)));
    expect(await of('a.txt')).toEqual({ was: 'one\n', now: 'two\n', why: null });
    expect(await of('empty.txt')).toEqual({ was: null, now: '', why: null });
    expect((await of('pic.bin'))!.why).toBe('binary');
    expect((await of('long.txt'))!.why).toBe('size');
  });

  it("never shows lines of Nightport's own data, also when an older list still names it", async () => {
    fs.mkdirSync(path.join(dir, 'data'));
    w('data/state.txt', 'one');
    const before = open();
    await turn(before, 1, 1, () => w('data/state.txt', 'two'));
    before.close();
    await made.at(-1)!.copies.close();
    const undo = open({ never: [path.join(dir, 'data')] });
    expect(value(await undo.lines(1, dir, 1, path.join(dir, 'data', 'state.txt')))).toEqual({
      was: null,
      now: null,
      why: 'secret',
    });
  });

  it("Git's own folder is not among the files without a copy", async () => {
    fs.mkdirSync(path.join(dir, '.git'));
    w('.git/HEAD', 'ref');
    w('.env', 'made up');
    const undo = open();
    await turn(undo, 1, 1, () => undefined);
    expect(value(await made.at(-1)!.copies.notKept(dir)).map((n) => n.why)).toContain('git');
    expect(value(await undo.notKept(dir)).map((n) => n.name)).toEqual(['.env']);
  });
});

describe('what no undo takes back', () => {
  const step = (command: string, ok: boolean | null = true) => ({ tool: 'Bash', input: { command }, ok });

  it('is said where a step shows it, each once', () => {
    expect(beyondUndo([])).toEqual([]);
    expect(beyondUndo([{ tool: 'Edit', input: { file_path: 'a.txt' }, ok: true }])).toEqual([]);
    expect(beyondUndo([step('ls -la'), step('git status')])).toEqual([]);
    expect(beyondUndo([step('npm test')])).toEqual([expect.stringContaining('outside this folder')]);
    const pushed = beyondUndo([step('git push origin main'), step('git push origin main')]);
    expect(pushed).toHaveLength(2);
    expect(pushed[0]).toContain("can't call it back");
    // It failed, so nothing was sent.
    expect(beyondUndo([step('git push origin main', false)])).toEqual([expect.stringContaining('outside')]);
  });
});

describe('whether a step that waits for a yes can be undone', () => {
  const ask = async (undo: UndoMessages, tool: string, input: unknown, cwd = dir, risk = riskOf(input)) => {
    await undo.beforeStep(1, tool, input, cwd);
    return undo.canUndo(1, tool, input, risk);
  };
  const bash = (command: string) => ({ command });
  const begun = async () => {
    fs.mkdirSync(path.join(dir, 'build', 'deep'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'node_modules', 'made-up'), { recursive: true });
    w('notes.txt', 'mine');
    w('.env', 'made up');
    w('build/app.txt', 'built');
    w('build/deep/more.txt', 'built too');
    w('node_modules/made-up/index.js', 'x');
    const undo = open();
    await undo.before(chat(1), 10);
    return undo;
  };

  it('says yes only for what the store really holds', async () => {
    const undo = await begun();
    expect(await ask(undo, 'Write', { file_path: path.join(dir, 'notes.txt'), content: 'new' })).toBe('yes');
    expect(await ask(undo, 'Write', { file_path: 'made-now.txt', content: 'new' })).toBe('yes');
    expect(await ask(undo, 'Edit', { file_path: path.join(dir, '.env') })).toBe('no');
    expect(await ask(undo, 'Bash', bash('rm -rf build'))).toBe('yes');
    expect(await ask(undo, 'Bash', bash('rm notes.txt build/app.txt'))).toBe('yes');
    expect(await ask(undo, 'Bash', bash('rm -rf node_modules'))).toBe('no');
    expect(await ask(undo, 'Bash', bash('rm -rf node_modules/made-up'))).toBe('no');
    expect(await ask(undo, 'Bash', bash('rm .env'))).toBe('no');
    expect(await ask(undo, 'Bash', bash('rm -rf build node_modules'))).toBe('part');
  });

  it('goes by the folder the command runs in, and by nothing outside the project', async () => {
    const undo = await begun();
    fs.mkdirSync(path.join(root, 'elsewhere'));
    fs.writeFileSync(path.join(root, 'elsewhere', 'app.txt'), 'mine');
    expect(await ask(undo, 'Bash', bash('rm app.txt'), path.join(dir, 'build'))).toBe('yes');
    expect(await ask(undo, 'Bash', bash('rm app.txt'), path.join(root, 'elsewhere'))).toBe('no');
    expect(await ask(undo, 'Bash', bash('rm ../elsewhere/app.txt'))).toBe('no');
    // Nothing like that is there: no promise about it.
    expect(await ask(undo, 'Bash', bash('rm gone.txt'))).toBe('some files');
  });

  it('promises nothing for what a command may do, sends or changes elsewhere', async () => {
    const undo = await begun();
    expect(await ask(undo, 'Bash', bash('npm run build'))).toBe('some files');
    expect(await ask(undo, 'Bash', bash('rm -rf *'))).toBe('some files');
    expect(await ask(undo, 'Bash', bash('git push --force origin main'))).toBe('no');
    expect(await ask(undo, 'mcp__mail__send', { to: 'someone' })).toBe('not files');
    expect(await ask(undo, 'Read', { file_path: 'notes.txt' })).toBe('not files');
  });

  it('has no copies outside a message, or for a step nobody looked at', async () => {
    const undo = await begun();
    expect(await undo.canUndo(2, 'Write', { file_path: path.join(dir, 'notes.txt') }, null)).toBe('no copies');
    // Gemini has no look right before a step: what the message's look found counts.
    expect(await undo.canUndo(1, 'Write', { file_path: path.join(dir, 'notes.txt'), content: 'a' }, null)).toBe('yes');
    expect(await undo.canUndo(1, 'Write', { file_path: path.join(root, 'outside.txt'), content: 'a' }, null)).toBe(
      'no',
    );
    expect(await undo.canUndo(1, 'Bash', bash('rm -rf build'), riskOf(bash('rm -rf build')))).toBe('some files');
    undo.close();
    expect(await undo.canUndo(1, 'Write', { file_path: path.join(dir, 'notes.txt') }, null)).toBe('no copies');
  });
});
