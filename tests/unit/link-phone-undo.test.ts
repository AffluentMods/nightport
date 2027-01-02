// Undo from a phone. The PC's side: who may, the same request twice, files that changed since they were shown, and
// that a file with keys in it is counted and never named. With the real store in its own thread, and made-up folders.
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PhoneUndoDone, PhoneUndoList, PhoneUndoPlan, Result } from '../../electron/shared/types';
import { phoneUndo, type PhoneUndoDeps, phoneUndoList, phoneUndoPlan } from '../../electron/link/phone-undo';
import { LinkService } from '../../electron/link/service';
import { lastUndo } from '../../electron/shared/undo-words';
import { openUndoCopies } from '../../electron/undo/copies';
import { type MessageChat, UndoMessages } from '../../electron/undo/messages';
import type { Answer, UndoCopies } from '../../electron/undo/types';
import { builtUndo } from '../fixtures/undo/built';

vi.setConfig({ testTimeout: 60_000 });
const CHAT = 7;
let worker: string;
let out: string;
let root: string;
let dir: string;
let copies: UndoCopies;
let undo: UndoMessages;
let said: string[];
let acts: number;
let closed: string | null;
let service: LinkService;
let phone: string;

const value = <T>(a: Answer<T>): T => {
  if (!a.ok) throw new Error(a.problem.text);
  return a.value;
};
const at = (f: string) => path.join(dir, f);
const w = (f: string, data: string) => fs.writeFileSync(at(f), data);
const read = (f: string) => fs.readFileSync(at(f), 'utf8');
const refused = (abs: string) => Promise.resolve(abs === closed ? 'it is kept closed' : null);

const deps = (): PhoneUndoDeps => ({
  home: root,
  turns: async (limit) => value(await undo.points(CHAT, dir, limit)),
  plan: async (turn, to, inside) => value(await undo.plan(CHAT, dir, turn, to, inside)) ?? [],
  beyond: () => Promise.resolve([]),
  act: async (what) => {
    acts++;
    return value(await undo.act(CHAT, dir, { ...what, closed: refused }))!;
  },
  notKept: async () => value(await undo.notKept(dir)),
  refused,
});
const message = async (id: number, work: () => void) => {
  const chat: MessageChat = { id: CHAT, provider: 'claude', projectId: 1, folder: dir, own: false };
  await undo.before(chat, id);
  work();
  undo.after(CHAT);
  await copies.space();
};

const ask = async (method: string, route: string, body?: unknown, remote = false) => {
  const r = await service.core.handle(phone, {
    method,
    path: `/api/v1/${route}`.split('?')[0]!,
    query: Object.fromEntries(new URLSearchParams(route.split('?')[1] ?? '')),
    json: () => Promise.resolve(body ?? null),
    remote,
  });
  return { status: r.status, ...(r.body as { data?: unknown; code?: string; error?: string }) };
};
const list = async () => (await ask('GET', 'chats/7/undo')).data as PhoneUndoList;
const plan = async (turn: number) => (await ask('GET', `chats/7/undo/plan?turn=${turn}`)).data as PhoneUndoPlan;
const go = (b: Record<string, unknown>, remote = false) =>
  ask('POST', 'chats/7/undo', { how: 'undoTo', also: [], clientId: 'request-1', ...b }, remote);

beforeAll(async () => {
  out = fs.mkdtempSync(path.join(tmpdir(), 'np-undo-built-'));
  worker = (await builtUndo(out)).worker;
}, 120_000);
afterAll(() => fs.rmSync(out, { recursive: true, force: true }));
beforeEach(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(tmpdir(), 'np-undo-')));
  dir = path.join(root, 'made-up');
  fs.mkdirSync(dir);
  said = [];
  acts = 0;
  closed = null;
  copies = openUndoCopies(worker, path.join(root, 'store'), () => Buffer.alloc(32, 7), { never: [] });
  undo = new UndoMessages({
    copies,
    say: (_chat, text) => said.push(text),
    copying: () => undefined,
    changed: () => undefined,
    words: (_chat, m) => `What message ${m} asked`,
    title: (c) => `Chat ${c}`,
    log: { info: () => undefined, warn: () => undefined },
  });
  const settings = new Map<string, unknown>();
  const secrets = new Map<string, string | null>();
  const handlers: Record<string, (i: never) => unknown> = {
    'recording:get': () => ({ on: false }),
    'undo:phoneList': () => phoneUndoList(deps()),
    'undo:phonePlan': ({ turn }: { turn: number }) => phoneUndoPlan(deps(), turn),
    'undo:phoneUndo': (i: Parameters<typeof phoneUndo>[1]) => phoneUndo(deps(), i),
  };
  service = new LinkService({
    settings: {
      getSetting: <T>(k: string, f: T) => (settings.has(k) ? (settings.get(k) as T) : f),
      setSetting: (k, v) => void settings.set(k, v),
    },
    secrets: { get: (n) => secrets.get(n) ?? null, set: (n, v) => void secrets.set(n, v) },
    call: async (channel, input) => {
      const h = handlers[channel];
      if (!h) return undefined as never;
      try {
        return { ok: true, data: await h(input as never) } as Result<unknown>;
      } catch (e) {
        return { ok: false, error: (e as Error).message } as Result<unknown>;
      }
    },
    isTemp: () => false,
    log: { info: () => undefined, warn: () => undefined },
    notify: () => undefined,
    appVersion: '2.0.0',
    edition: 'public',
  });
  phone = service.devices.pair('Test phone').device.id;
  service.devices.setApproveRemote(phone, true);
});
afterEach(async () => {
  undo.close();
  await copies.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

describe('undo from a phone', () => {
  it('shows the points, goes back to one and comes forward again', async () => {
    w('a.txt', 'one');
    await message(11, () => w('a.txt', 'two'));
    await message(12, () => w('a.txt', 'three'));
    const { points, recent } = await list();
    expect(points.map((p) => p.label)).toEqual(['What message 12 asked', 'What message 11 asked']);
    expect(recent).toBeNull();
    const first = points[1]!.turn;
    const p = await plan(first);
    expect(p).toMatchObject({ back: 1, hiddenStays: 0, files: [{ id: '0', name: 'a.txt', what: 'back' }] });
    const r = await go({ turn: first, seen: p.seen });
    expect(r).toMatchObject({ status: 200, data: { moved: 1, left: [] } });
    expect(read('a.txt')).toBe('one');
    const after = (r.data as PhoneUndoDone).list;
    const back = await go({ how: 'bringBack', turn: after.recent!.turn, seen: after.seen, clientId: 'request-2' });
    expect(back.status).toBe(200);
    expect(read('a.txt')).toBe('three');
  });

  it('does the same request once: one after the other, and both at the same time', async () => {
    w('a.txt', 'one');
    await message(11, () => w('a.txt', 'two'));
    const turn = (await list()).points[0]!.turn;
    const { seen } = await plan(turn);
    const [a, b] = await Promise.all([go({ turn, seen }), go({ turn, seen })]);
    expect(a.status).toBe(200);
    expect(b).toEqual(a);
    w('a.txt', 'mine, written after the undo');
    expect(await go({ turn, seen })).toEqual(a);
    expect(read('a.txt')).toBe('mine, written after the undo');
    expect([acts, said.length]).toEqual([1, 1]);
  });

  it('sent again when nobody remembers it (Nightport was started again): nothing happens a second time', async () => {
    w('a.txt', 'one');
    await message(11, () => w('a.txt', 'two'));
    const turn = (await list()).points[0]!.turn;
    const { seen } = await plan(turn);
    await go({ turn, seen });
    w('a.txt', 'mine');
    expect(await go({ turn, seen, clientId: 'nobody-knows-it' })).toMatchObject({ status: 409, code: 'changed' });
    expect([acts, read('a.txt')]).toEqual([1, 'mine']);
  });

  it('files written since the phone looked: nothing goes back, and a new look does it', async () => {
    w('a.txt', 'one');
    await message(11, () => w('a.txt', 'two'));
    const turn = (await list()).points[0]!.turn;
    const { seen } = await plan(turn);
    w('a.txt', 'I wrote this meanwhile');
    expect(await go({ turn, seen })).toMatchObject({ status: 409, code: 'changed' });
    const now = await plan(turn);
    expect(now.files).toMatchObject([{ name: 'a.txt', what: 'ask', why: 'changed' }]);
    expect(await go({ turn, seen: now.seen, clientId: 'request-2' })).toMatchObject({ data: { moved: 0 } });
    expect(read('a.txt')).toBe('I wrote this meanwhile');
    const again = await plan(turn);
    await go({ turn, seen: again.seen, also: [again.files[0]!.id], clientId: 'request-3' });
    expect(read('a.txt')).toBe('one');
  });

  it('a file with keys in it, or one the app keeps closed, is counted and never named, also in the chat', async () => {
    w('a.txt', 'one');
    w('closed.txt', 'one');
    closed = at('closed.txt');
    await message(11, () => {
      w('a.txt', 'two');
      w('closed.txt', 'two');
      w('.env', 'MADE_UP=1');
    });
    const l = await list();
    const turn = l.points[0]!.turn;
    const p = await plan(turn);
    expect(p.files.map((f) => f.name)).toEqual(['a.txt']);
    expect(p.hiddenBack + p.hiddenStays).toBeGreaterThanOrEqual(1);
    // A hidden file can't get a yes from a phone that guesses its id.
    for (const id of ['1', '2', '9', '-1', 'x'])
      expect((await go({ turn, seen: p.seen, also: [id], clientId: `guess-${id}` })).status, id).not.toBe(200);
    expect(acts).toBe(0);
    const r = await go({ turn, seen: p.seen });
    expect(read('closed.txt')).toBe('one');
    for (const text of [JSON.stringify([l, p, r]), said.join()]) expect(text).not.toMatch(/\.env|closed\.txt/);
    expect(said.join()).toContain('a.txt');
  });

  it('no path of this PC goes to the phone', async () => {
    w('a.txt', 'one');
    await message(11, () => w('a.txt', 'two'));
    const l = await list();
    const p = await plan(l.points[0]!.turn);
    const r = await go({ turn: p.turn, seen: p.seen });
    expect(JSON.stringify([l, p, r])).not.toContain(path.basename(root));
  });

  it('only for a phone that may answer from anywhere, at home too; looking stays allowed', async () => {
    w('a.txt', 'one');
    await message(11, () => w('a.txt', 'two'));
    const turn = (await list()).points[0]!.turn;
    const { seen } = await plan(turn);
    service.devices.setApproveRemote(phone, false);
    for (const remote of [false, true]) {
      const r = await go({ turn, seen }, remote);
      expect(r).toMatchObject({ status: 403, code: 'forbidden' });
      expect(r.error).toContain('Answer from anywhere');
    }
    expect([acts, read('a.txt')]).toEqual([0, 'two']);
    service.devices.setApproveRemote(phone, true);
    expect((await go({ turn, seen }, true)).status).toBe(200);
  });

  it('needs an id for the request, and a way it knows', async () => {
    for (const b of [{ clientId: undefined }, { how: 'forget' }, { turn: '1' }])
      expect((await go({ turn: 1, seen: 'x', ...b })).status).toBe(400);
    expect(acts).toBe(0);
  });
});

describe('a file outside the folder', () => {
  const out = (f = 'plan.txt') => path.join(root, 'elsewhere', f);
  const readOut = (f?: string) => fs.readFileSync(out(f), 'utf8');
  /** A file tool's step on each of these, by the path the AI gave. */
  const steps = (id: number, files: string[], data: string, more: () => void = () => undefined) =>
    (async () => {
      const chat: MessageChat = { id: CHAT, provider: 'claude', projectId: 1, folder: dir, own: false };
      await undo.before(chat, id);
      const turn = value(await copies.turns(dir, 1))[0]!.turn;
      value(await copies.beforeStep(turn, files));
      for (const f of files) fs.writeFileSync(f, data);
      value(await copies.afterStep(turn, files));
      more();
      undo.after(CHAT);
      await copies.space();
      return turn;
    })();
  const pcPlan = async (turn: number) => value(await undo.plan(CHAT, dir, turn, true))!;
  const points = async () => value(await undo.points(CHAT, dir));

  beforeEach(() => {
    fs.mkdirSync(path.join(root, 'elsewhere'));
    fs.writeFileSync(out(), 'one');
    w('a.txt', 'one');
  });

  it('by "..", a full path or a folder that is a link: it stays, the phone hears why, and the PC takes it back', async () => {
    fs.symlinkSync(path.join(root, 'elsewhere'), at('linked'), 'junction');
    for (const [i, name] of [path.join(dir, '..', 'elsewhere', 'plan.txt'), out(), at('linked/plan.txt')].entries()) {
      fs.writeFileSync(out(), 'one');
      const turn = await steps(20 + i, [name, at('a.txt')], 'two');
      const p = await plan(turn);
      expect(p, name).toMatchObject({ back: 1 });
      const there = p.files.find((f) => f.outside);
      expect(there).toMatchObject({ name: 'plan.txt', what: 'cannot', why: 'outside' });
      expect(there!.because).toContain('on your computer');
      // Not with a yes either.
      const yes = await go({ turn, seen: p.seen, also: [there!.id], clientId: `with-a-yes-${i}` });
      expect(yes.status).not.toBe(200);
      const r = await go({ turn, seen: p.seen, clientId: `without-it-${i}` });
      expect(r).toMatchObject({ data: { moved: 1, left: [{ name: 'plan.txt', why: 'outside' }] } });
      expect([read('a.txt'), readOut()]).toEqual(['one', 'two']);
      expect(JSON.stringify([p, r])).not.toContain(path.basename(root));
      expect(said.at(-1)).toContain("1 file outside this project's folder stayed as now.");
      // On the PC that message still stands, and says the whole path.
      expect((await points()).find((t) => t.turn === turn)!.undone).toBe(false);
      const here = (await pcPlan(turn)).filter((f) => f.what !== 'same');
      expect(here).toMatchObject([{ name: fs.realpathSync.native(out()), what: 'back' }]);
      value(await undo.act(CHAT, dir, { how: 'undoTo', turn }));
      expect(readOut()).toBe('one');
      expect((await points()).find((t) => t.turn === turn)!.undone).toBe(true);
    }
  });

  it('a store that was not told to leave it: nothing is done at all', async () => {
    const turn = await steps(40, [out(), at('a.txt')], 'two');
    const loose = { ...deps(), plan: async (t: number, to: boolean) => value(await undo.plan(CHAT, dir, t, to))! };
    await expect(phoneUndoPlan(loose, turn)).rejects.toThrow('on your computer');
    await expect(phoneUndo(loose, { how: 'undoTo', turn, seen: 'x', also: [] })).rejects.toThrow('on your computer');
    expect([acts, read('a.txt'), readOut()]).toEqual([0, 'two', 'two']);
  });

  it('taking back an undo of the PC: what is inside comes back, the rest is offered on the PC only', async () => {
    const turn = await steps(30, [out(), at('a.txt')], 'two');
    value(await undo.act(CHAT, dir, { how: 'undoTo', turn }));
    expect([read('a.txt'), readOut()]).toEqual(['one', 'one']);
    const l = await list();
    expect(l).toMatchObject({ recent: {}, onComputer: false });
    const r = await go({ how: 'bringBack', turn: l.recent!.turn, seen: l.seen });
    expect(r).toMatchObject({ data: { moved: 1, left: [{ name: 'plan.txt', why: 'outside' }] } });
    expect([read('a.txt'), readOut()]).toEqual(['two', 'one']);
    expect(await list()).toMatchObject({ recent: null, halfway: null, onComputer: true });
    const rest = lastUndo(await points());
    expect(rest?.turn).toBe(l.recent!.turn);
    value(await undo.act(CHAT, dir, { how: 'bringBack', turn: rest!.turn }));
    expect([read('a.txt'), readOut()]).toEqual(['two', 'two']);
    expect(lastUndo(await points())).toBeNull();
    expect(await list()).toMatchObject({ recent: null, halfway: null, onComputer: false });
  });
});
