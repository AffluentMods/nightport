// Which Roblox Studio window is a chat's own. The games are made up, git is real, and Studio is the simulator in
// tests/fakes/roblox-studio.ts: nothing here starts, asks or changes a real one.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ResourceLockManager } from '../../electron/chat/resource-lock';
import { detectGame } from '../../electron/games/detect';
import { ROBLOX_SETTING, type RobloxRecord } from '../../electron/roblox/capabilities';
import { RobloxDesktop } from '../../electron/roblox/ipc';
import { MARKER_FILE, worktreeHash } from '../../electron/roblox/project';
import { StudioTargets, studioLockFor } from '../../electron/roblox/studio';
import {
  readMarker,
  readWindows,
  studioCapabilities,
  studioToolKind,
  type StudioWindow,
} from '../../electron/roblox/studio-policy';
import { type StudioChat, targetOf } from '../../electron/roblox/studio-target';
import { FakeStudio, type FakeWindow, STUDIO_TOOLS } from '../fakes/roblox-studio';

const ANA = 11;
const BEN = 12;
const COPY = 13;

let tmp: string;
let game: string;
let copy: string;
let settings: Map<string, unknown>;
let folders: Map<number, string>;
let chats: Map<number, StudioChat>;
let roblox: RobloxDesktop;
let studio: FakeStudio;
let locks: ResourceLockManager;
let targets: StudioTargets;
let before: unknown;

const write = (dir: string, file: string, text: string) => {
  const full = path.join(dir, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, text);
};
const setMarker = (dir: string, id: string) =>
  write(dir, MARKER_FILE, `${JSON.stringify({ className: 'Configuration', attributes: { GameId: id } })}\n`);
const makeGame = (dir: string, id: string) => {
  const ReplicatedStorage = { $className: 'ReplicatedStorage', NightportMarker: { $path: MARKER_FILE } };
  write(
    dir,
    'default.project.json',
    JSON.stringify({ name: 'Toy Harbor', tree: { $className: 'DataModel', ReplicatedStorage } }),
  );
  setMarker(dir, id);
  write(dir, 'src/Main.server.luau', 'print("open")\n');
};
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: game, stdio: 'pipe' });
const files = (dir: string) =>
  readdirSync(dir, { recursive: true })
    .map(String)
    .filter((f) => !/^\.git([\\/]|$)/.test(f) && statSync(path.join(dir, f)).isFile())
    .sort()
    .map((f) => [f, readFileSync(path.join(dir, f), 'utf8'), statSync(path.join(dir, f)).mtimeMs]);

/** A place built from this folder. */
const built = (dir = game, id = 'toy-harbor') => [{ attributes: { GameId: id, WorktreeHash: worktreeHash(dir) } }];
const record = (change: Partial<RobloxRecord>) =>
  settings.set(
    ROBLOX_SETTING,
    (settings.get(ROBLOX_SETTING) as RobloxRecord[]).map((r) => ({ ...r, ...change })),
  );
const lock = () => locks.list().filter((l) => l.state !== 'free');
const make = (waitMs = {}) =>
  new StudioTargets({
    getSetting: <T>(key: string, fallback: T) => (settings.has(key) ? (settings.get(key) as T) : fallback),
    chat: (id) => chats.get(id) ?? null,
    locks,
    connect: studio.connect,
    waitMs: { connect: 2000, tools: 2000, window: 2000, ...waitMs },
  });
/** The code of a refusal; the window's id when it went well. */
const said = async (r: Promise<{ ok: true; window: { studioId: string } } | { ok: false; code: string }>) => {
  const a = await r;
  return a.ok ? a.window.studioId : a.code;
};
const looked = async (chatId = ANA) => {
  const r = await targets.look(chatId);
  return r.ok ? Object.fromEntries(r.windows.map((w) => [w.studioId, w.code])) : r.code;
};

beforeEach(async () => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'np-roblox-studio-'));
  game = path.join(tmp, 'Toy Harbor');
  makeGame(game, 'toy-harbor');
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'start');
  copy = path.join(tmp, 'copy');
  git('worktree', 'add', '-q', '-b', 'side', copy);
  settings = new Map();
  folders = new Map([[1, game]]);
  roblox = new RobloxDesktop({
    getSetting: <T>(key: string, fallback: T) => (settings.has(key) ? (settings.get(key) as T) : fallback),
    setSetting: (key, value) => void settings.set(key, value),
    folder: (id) => folders.get(id)!,
    game: (dir) => detectGame(dir)?.dir ?? dir,
    changed: () => undefined,
    log: () => undefined,
    cards: () => ({ count: 0, scope: null, examples: [] }),
    indexed: async () => undefined,
  });
  await roblox.enable({ projectId: 1, fingerprint: (await roblox.look(1)).fingerprint });
  const chat = (label: string, folder = game): StudioChat => ({ projectId: 1, label, project: game, folder });
  chats = new Map([
    [ANA, chat('Scripter')],
    [BEN, chat('Playtester')],
    [COPY, chat('Side work', copy)],
  ]);
  studio = new FakeStudio();
  locks = new ResourceLockManager();
  targets = make();
  before = [files(game), files(copy)];
});

afterEach(async () => {
  // In every test: Studio was only looked at, each time at a window named by its id.
  for (const c of studio.calls) {
    expect(['list_roblox_studios', 'inspect_instance']).toContain(c.tool);
    if (c.tool === 'inspect_instance')
      expect(c.args).toEqual({
        path: 'ReplicatedStorage.NightportMarker',
        datamodel_type: 'Edit',
        studio_id: expect.any(String),
      });
  }
  await targets.close();
  expect(lock()).toEqual([]);
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
});

const untouched = () => expect([files(game), files(copy)]).toEqual(before);

describe('what the tools are', () => {
  it('goes by its own lists, never by a name that sounds harmless', () => {
    expect(studioToolKind('inspect_instance')).toBe('looks');
    expect(studioToolKind('execute_luau')).toBe('acts');
    expect(studioToolKind('open_place')).toBe('acts');
    for (const name of ['open_cloud_invoke', 'upload_image', 'http_get', 'subagent', 'request_permission_change'])
      expect(studioToolKind(name)).toBe('never');
    for (const name of ['read_everything', 'INSPECT_INSTANCE', 'constructor', ''])
      expect(studioToolKind(name)).toBe('unknown');
  });

  it('says for each one why a chat does not have it, and that none acts yet', async () => {
    studio.tools.push({ name: 'get_shiny', description: '', inputSchema: {}, readOnly: true });
    const r = await targets.capabilities();
    const by = Object.fromEntries((r.ok ? r.tools : []).map((t) => [t.name, t]));
    expect(by.inspect_instance).toMatchObject({ ready: true, why: null });
    expect(by.script_grep).toMatchObject({ ready: false, why: "This Roblox Studio doesn't have it." });
    expect(by.execute_luau!.why).toContain("doesn't work in Roblox Studio for a game yet");
    expect(by.open_cloud_invoke!.why).toContain('never uses it');
    expect(by.get_shiny!.why).toContain("doesn't know this tool");
    expect(Object.values(by).filter((t) => t.ready && t.kind !== 'looks')).toEqual([]);
    expect(studio.calls).toEqual([]);
  });

  it('leaves alone a tool that cannot be told which window to use', () => {
    const [t] = studioCapabilities([{ name: 'script_read', inputSchema: { properties: { path: {} } } }]).filter(
      (c) => c.name === 'script_read',
    );
    expect(t).toMatchObject({ ready: false, why: expect.stringContaining("can't be told which Studio window") });
  });
});

describe('what Studio answers', () => {
  it('reads a list only when every window in it has an id of its own', () => {
    const one = { id: 'a', name: 'Harbor\n\u202eevil', persistedToCloud: true, placeId: '42' };
    expect(readWindows(JSON.stringify([one]))).toEqual([
      expect.objectContaining({ studioId: 'a', name: 'Harbor evil', saved: 'roblox', placeId: 42 }),
    ]);
    expect(readWindows(JSON.stringify({ studios: [] }))).toEqual([]);
    for (const bad of [
      'studio_id: a',
      `Here you are: ${JSON.stringify([one])}`,
      '{}',
      JSON.stringify([one, one]),
      JSON.stringify([one, { name: 'No id' }]),
      JSON.stringify([{ ...one, id: 'a b' }]),
      JSON.stringify([{ ...one, id: 7 }]),
    ])
      expect(readWindows(bad)).toBeNull();
  });

  it('takes silence about where a place is kept for no answer', () => {
    const saved = (w: object) => (readWindows(JSON.stringify([{ id: 'a', ...w }])) as StudioWindow[])[0]!.saved;
    expect(saved({})).toBe('unsaid');
    expect(saved({ persistedToCloud: false })).toBe('local');
    expect(saved({ file: 'C:\\a.rbxl' })).toBe('local');
    expect(saved({ file: 'C:\\a.rbxl', placeId: 5 })).toBe('roblox');
    expect(saved({ persistedToCloud: false, universeId: 5 })).toBe('roblox');
  });

  it("reads the marker's own attributes and nothing else in the answer", () => {
    const text = (v: unknown) => ({ ok: true, text: JSON.stringify(v) });
    const good = { name: 'NightportMarker', attributes: { GameId: 'toy-harbor', WorktreeHash: 'ABCDEF0123456789' } };
    const found = { state: 'found', gameId: 'toy-harbor', worktreeHash: 'abcdef0123456789', uniqueId: null };
    expect(readMarker(text(good))).toEqual(found);
    expect(readMarker(text({ matches: [good], count: 1 }))).toEqual(found);
    expect(readMarker(text({ matches: [] })).state).toBe('none');
    expect(readMarker({ ok: false, text: JSON.stringify(good) }).state).toBe('none');
    for (const bad of [
      { matches: [good, good] },
      { name: 'NightportMarker', attributes: {}, children: [good] },
      { name: 'NightportMarker', GameId: 'toy-harbor' },
      { name: 'nightportmarker', attributes: good.attributes },
      { ...good, attributes: { GameId: 'toy harbor' } },
      [good],
    ])
      expect(readMarker(text(bad)).state).toBe('broken');
    expect(readMarker({ ok: true, text: 'GameId = toy-harbor' }).state).toBe('broken');
  });
});

describe('finding the window', () => {
  it('takes the one that shows the game, once it is named, and holds its lock', async () => {
    const w = studio.open({ markers: built() });
    expect(await looked()).toEqual({ [w.id]: null });
    expect(targets.chosen(ANA)).toBeNull();
    expect(lock()).toEqual([]);
    expect(await said(targets.check(ANA))).toBe('not-chosen');

    const r = await targets.choose(ANA, w.id);
    expect(r).toMatchObject({
      ok: true,
      window: { studioId: w.id, gameId: 'toy-harbor', placeId: null, onRoblox: false },
    });
    expect(lock()).toEqual([
      expect.objectContaining({ holderChatId: ANA, holderLabel: 'Scripter', gameId: 'toy-harbor', instanceId: w.id }),
    ]);
    expect(await said(targets.check(ANA))).toBe(w.id);
    untouched();
  });

  it('says for every open window what is wrong with it', async () => {
    const hash = worktreeHash(game);
    const open = (id: string, w: Partial<FakeWindow>) => studio.open({ id, markers: built(), ...w });
    open('fits', {});
    open('empty', { markers: [] });
    open('two', { markers: [...built(), ...built()] });
    open('no-id', { markers: [{ attributes: { WorktreeHash: hash } }] });
    open('other-game', { markers: built(game, 'bakery') });
    open('no-hash', { markers: [{ attributes: { GameId: 'toy-harbor' } }] });
    open('other-folder', { markers: built(copy) });
    open('on-roblox', { placeId: 77, persistedToCloud: true });
    open('no-place', { persistedToCloud: true });
    open('silent', { persistedToCloud: undefined });
    expect(await looked()).toEqual({
      fits: null,
      empty: 'no-marker',
      two: 'broken-marker',
      'no-id': 'broken-marker',
      'other-game': 'wrong-game',
      'no-hash': 'no-worktree',
      'other-folder': 'wrong-worktree',
      'on-roblox': 'unknown-place',
      'no-place': 'unknown-place',
      silent: 'unknown-place',
    });
    expect(await targets.choose(ANA, 'silent')).toMatchObject({ why: expect.stringContaining("doesn't say whether") });
    for (const id of ['empty', 'other-game', 'other-folder', 'on-roblox', 'silent'])
      expect(await said(targets.choose(ANA, id))).not.toBe(id);
    expect(lock()).toEqual([]);
    untouched();
  });

  it('takes a place on Roblox only when it is the one the project names', async () => {
    const w = studio.open({ placeId: 77, persistedToCloud: true, markers: built() });
    record({ placeId: 78 });
    expect(await said(targets.choose(ANA, w.id))).toBe('wrong-place');
    record({ placeId: 77 });
    expect(await targets.choose(ANA, w.id)).toMatchObject({ window: { placeId: 77, onRoblox: true } });
    record({ placeId: 78 });
    expect(await said(targets.check(ANA))).toBe('changed');
  });

  it("goes by the chat's own folder, so a copy needs a window of its own", async () => {
    const main = studio.open({ markers: built() });
    const side = studio.open({ markers: built(copy) });
    expect(await looked(COPY)).toEqual({ [main.id]: 'wrong-worktree', [side.id]: null });
    expect(await said(targets.choose(COPY, side.id))).toBe(side.id);
    expect(await said(targets.choose(ANA, main.id))).toBe(main.id);
    expect(lock()).toHaveLength(2);
  });

  it('never fills in an id, also with one window open', async () => {
    studio.open({ markers: built() });
    for (const id of ['', 'active', 'studio-9']) expect(await said(targets.choose(ANA, id))).toBe('window-gone');
    expect(lock()).toEqual([]);
  });
});

describe('two windows with the same marker', () => {
  it('leaves the choice to the owner', async () => {
    const [a, b] = [studio.open({ markers: built() }), studio.open({ markers: built() })];
    const r = await targets.choose(ANA, a.id);
    expect(r).toMatchObject({ ok: false, code: 'ambiguous', why: expect.stringContaining('2 Studio windows') });
    expect(lock()).toEqual([]);
    expect(await said(targets.choose(ANA, b.id, 'owner'))).toBe(b.id);
    expect(await said(targets.check(ANA))).toBe(b.id);
  });

  it('asks again when another one turns up later', async () => {
    const [a, b] = [studio.open({ markers: built() }), studio.open({ markers: built() })];
    await targets.choose(ANA, a.id, 'owner');
    studio.close(b.id);
    expect(await said(targets.check(ANA))).toBe(a.id);
    studio.open({ markers: built() });
    expect(await said(targets.check(ANA))).toBe('ambiguous');
    expect(lock()).toEqual([]);
    expect(await said(targets.check(ANA))).toBe('not-chosen');
  });
});

describe('two chats', () => {
  it('gives a folder to one of them, by name to the other', async () => {
    const w = studio.open({ markers: built() });
    const both = await Promise.all([targets.choose(ANA, w.id), targets.choose(BEN, w.id)]);
    expect(both.map((r) => r.ok)).toEqual([true, false]);
    expect(both[1]).toMatchObject({ code: 'busy', why: 'Scripter is using Studio for this folder.' });
    expect(await said(targets.check(ANA))).toBe(w.id);
    targets.release(ANA);
    expect(await said(targets.choose(BEN, w.id))).toBe(w.id);
    expect(await said(targets.check(ANA))).toBe('not-chosen');
    expect(lock()).toEqual([expect.objectContaining({ holderChatId: BEN })]);
  });

  it('gives a window to one of them, whatever folder it was taken for', async () => {
    const w = studio.open({ markers: built() });
    locks.acquire('studio:elsewhere', { chatId: BEN, holderLabel: 'Playtester', instanceId: w.id });
    expect(await targets.choose(ANA, w.id)).toMatchObject({
      code: 'busy',
      why: 'Playtester is using that Studio window.',
    });
    locks.releaseForChat(BEN);
    expect(await said(targets.choose(ANA, w.id))).toBe(w.id);
  });

  it('keeps no window for a chat that works in another folder now', async () => {
    const w = studio.open({ markers: built() });
    await targets.choose(ANA, w.id);
    chats.set(ANA, { ...chats.get(ANA)!, folder: copy });
    expect(await said(targets.choose(BEN, w.id))).toBe(w.id);
    expect(await said(targets.check(ANA))).toBe('changed');
  });

  it("ends with the turn, or when the owner takes it, and leaves the next chat's hold alone", async () => {
    const w = studio.open({ markers: built() });
    await targets.choose(ANA, w.id);
    locks.releaseForChat(ANA);
    expect(targets.chosen(ANA)).toBeNull();
    expect(await said(targets.check(ANA))).toBe('let-go');

    await targets.choose(ANA, w.id);
    locks.forceRelease(lock()[0]!.resource);
    expect(await said(targets.choose(BEN, w.id))).toBe(w.id);
    expect(await said(targets.check(ANA))).toBe('let-go');
    targets.release(ANA);
    expect(await said(targets.check(BEN))).toBe(w.id);
  });

  it('waits for a folder whose Studio still has to be looked at', async () => {
    const w = studio.open({ markers: built() });
    const t = targetOf({ getSetting: (k, f) => (settings.get(k) as typeof f) ?? f, chat: (id) => chats.get(id)! }, ANA);
    const name = studioLockFor(t.ok ? t.target : (undefined as never));
    locks.markReconciling(name, 'A playtest was cut off');
    expect(await targets.choose(ANA, w.id)).toMatchObject({
      code: 'busy',
      why: expect.stringContaining('looked at before'),
    });
    locks.completeReconcile(name, { ok: true });
    expect(await said(targets.choose(ANA, w.id))).toBe(w.id);
  });

  it('keeps the last of two choices, whichever is answered first', async () => {
    const [a, b] = [studio.open({ markers: built() }), studio.open({ markers: built() })];
    let slow = true;
    studio.during = async (c) => {
      if (c.tool !== 'list_roblox_studios' || !slow) return;
      slow = false;
      await new Promise((r) => setTimeout(r, 40));
    };
    const first = targets.choose(ANA, a.id, 'owner');
    const second = targets.choose(ANA, b.id, 'owner');
    expect(await Promise.all([said(first), said(second)])).toEqual(['changed', b.id]);
    expect(targets.chosen(ANA)?.studioId).toBe(b.id);
    expect(lock()).toHaveLength(1);
  });

  it('gives nothing to a chat that let go while it was choosing', async () => {
    const w = studio.open({ markers: built() });
    studio.during = () => targets.release(ANA);
    expect(await said(targets.choose(ANA, w.id))).toBe('changed');
    expect(lock()).toEqual([]);
  });
});

describe('Studio that is not all there', () => {
  it('gives nothing when the project changed while Studio was asked', async () => {
    const w = studio.open({ placeId: 77, persistedToCloud: true, markers: built() });
    record({ placeId: 77 });
    studio.during = (c) => void (c.tool === 'inspect_instance' && record({ placeId: 78 }));
    expect(await said(targets.choose(ANA, w.id))).toBe('changed');
    expect(lock()).toEqual([]);
  });

  it('says so when a tool is missing or cannot be aimed', async () => {
    const w = studio.open({ markers: built() });
    await targets.choose(ANA, w.id);
    for (const name of ['list_roblox_studios', 'inspect_instance']) {
      studio.tools = STUDIO_TOOLS.filter((t) => t.name !== name);
      expect(await targets.look(ANA)).toMatchObject({ code: 'missing-tools', why: expect.stringContaining(name) });
    }
    expect(await said(targets.check(ANA))).toBe('missing-tools');
    expect(lock()).toEqual([]);
    studio.tools = STUDIO_TOOLS.map((t) =>
      t.name === 'inspect_instance' ? { ...t, inputSchema: { properties: { path: {} }, required: [] } } : t,
    );
    expect(await said(targets.choose(ANA, w.id))).toBe('missing-tools');
  });

  it('says so when there is no server, no Studio or no window, and tries again the next time', async () => {
    studio.refuses = 'spawn mcp.bat ENOENT';
    expect(await targets.look(ANA)).toMatchObject({ code: 'no-connection', why: expect.stringContaining('ENOENT') });
    studio.refuses = null;
    studio.tools = [];
    expect(await looked()).toBe('no-windows');
    studio.tools = [...STUDIO_TOOLS];
    expect(await looked()).toBe('no-windows');
    const w = studio.open({ markers: built() });
    expect(await looked()).toEqual({ [w.id]: null });
    expect(studio.connects).toBe(2);
  });

  it('uses no list it cannot read', async () => {
    const w = studio.open({ markers: built() });
    studio.says = { list_roblox_studios: { ok: true, text: `Open: ${w.id}` } };
    expect(await said(targets.choose(ANA, w.id))).toBe('unreadable');
    studio.says = { list_roblox_studios: { ok: false, text: 'Studio is\nstarting' } };
    expect(await targets.look(ANA)).toMatchObject({
      code: 'no-answer',
      why: expect.stringContaining('Studio is start'),
    });
  });

  it('is not held up by a window that never answers', async () => {
    targets = make({ window: 60 });
    const w = studio.open({ markers: built() });
    const stuck = studio.open({ markers: built(), hangs: true });
    expect(await looked()).toEqual({ [w.id]: null, [stuck.id]: 'no-answer' });
    expect(await said(targets.choose(ANA, w.id))).toBe(w.id);
    w.hangs = true;
    expect(await said(targets.check(ANA))).toBe('no-answer');
    expect(lock()).toEqual([]);
  });

  it('closes a connection that came too late', async () => {
    let closed = 0;
    const real = studio.connect;
    const slow = new StudioTargets({
      getSetting: <T>(key: string, fallback: T) => (settings.has(key) ? (settings.get(key) as T) : fallback),
      chat: (id) => chats.get(id) ?? null,
      locks,
      waitMs: { connect: 20 },
      connect: async () => {
        await new Promise((r) => setTimeout(r, 60));
        const link = await real();
        return { ...link, close: async () => void closed++ };
      },
    });
    expect(await said(slow.choose(ANA, 'studio-1'))).toBe('no-connection');
    await expect.poll(() => closed).toBe(1);
  });
});

describe('a list that is out of date by the time the markers are read', () => {
  let w: FakeWindow;
  beforeEach(() => {
    w = studio.open({ markers: built(), universeId: undefined });
  });
  /** Changes Studio once, while the marker of the window is read. */
  const meanwhile = (change: () => void) => {
    studio.during = (c) => {
      if (c.tool !== 'inspect_instance') return;
      studio.during = null;
      change();
    };
  };
  const CHANGES: [string, string, () => void][] = [
    ['was put on Roblox', 'changed', () => Object.assign(w, { persistedToCloud: true, placeId: 77 })],
    ['has another universe', 'changed', () => (w.universeId = 5)],
    ['is another file', 'changed', () => (w.file = 'C:\\Places\\other.rbxl')],
    ['says nothing about where it is kept', 'changed', () => ((w.persistedToCloud = undefined), (w.file = undefined))],
    ['came back under another id', 'changed', () => (w.id = 'studio-new')],
    ['got a second one beside it', 'changed', () => studio.open({ markers: built() })],
    ['got an unrelated one beside it', 'changed', () => studio.open({ markers: [] })],
    ['closed', 'no-windows', () => studio.close(w.id)],
    [
      'can no longer be read in the list',
      'unreadable',
      () => (studio.says = { list_roblox_studios: { ok: true, text: '?' } }),
    ],
    [
      'is in a list Studio refuses to give',
      'no-answer',
      () => (studio.says = { list_roblox_studios: { ok: false, text: '' } }),
    ],
  ];

  it.each(CHANGES)('refuses a window that %s', async (_, code, change) => {
    meanwhile(change);
    expect(await said(targets.choose(ANA, w.id))).toBe(code);
    expect(targets.chosen(ANA)).toBeNull();
    expect(lock()).toEqual([]);
  });

  it.each(CHANGES)('lets go of a chosen window that %s', async (_, code, change) => {
    expect(await said(targets.choose(ANA, w.id))).toBe(w.id);
    meanwhile(change);
    expect(await said(targets.check(ANA))).toBe(code);
    expect(targets.chosen(ANA)).toBeNull();
    expect(lock()).toEqual([]);
  });

  it('refuses a place on Roblox that became another one, or was taken off it', async () => {
    Object.assign(w, { persistedToCloud: true, placeId: 77, file: undefined });
    record({ placeId: 77 });
    for (const change of [{ placeId: 78 }, { placeId: undefined }, { persistedToCloud: false, placeId: undefined }]) {
      Object.assign(w, { persistedToCloud: true, placeId: 77 });
      expect(await said(targets.choose(ANA, w.id))).toBe(w.id);
      meanwhile(() => Object.assign(w, change));
      expect(await said(targets.check(ANA))).toBe('changed');
      expect(lock()).toEqual([]);
    }
  });

  it('shows no windows from a look that something came between', async () => {
    meanwhile(() => (w.file = 'C:\\Places\\other.rbxl'));
    expect(await looked()).toBe('changed');
    expect(await looked()).toEqual({ [w.id]: null });
  });

  it('minds neither a new title, nor a playtest, nor another order, nor nothing at all', async () => {
    const other = studio.open({ markers: [] });
    const same: (() => void)[] = [
      () => undefined,
      () => (w.name = 'Toy Harbor.rbxl *'),
      () => (w.mode = 'Play'),
      () => studio.windows.reverse(),
      () => (other.name = 'Baseplate'),
    ];
    for (const change of same) {
      meanwhile(change);
      expect(await said(targets.choose(ANA, w.id))).toBe(w.id);
      meanwhile(change);
      expect(await said(targets.check(ANA))).toBe(w.id);
      expect(lock()).toHaveLength(1);
    }
  });
});

describe('a choice that is over', () => {
  let w: FakeWindow;
  beforeEach(async () => {
    w = studio.open({ markers: built() });
    expect(await said(targets.choose(ANA, w.id))).toBe(w.id);
  });
  const ends = async (code: string) => {
    expect(await said(targets.check(ANA))).toBe(code);
    expect(targets.chosen(ANA)).toBeNull();
    expect(lock()).toEqual([]);
    expect(await said(targets.check(ANA))).toBe('not-chosen');
  };

  it('ends with the connection, also when the same ids come back', async () => {
    studio.disconnect();
    expect(lock()).toEqual([]);
    expect(targets.chosen(ANA)).toBeNull();
    await ends('reconnected');
    expect(await said(targets.choose(ANA, w.id))).toBe(w.id);
    expect(studio.connects).toBe(2);
  });

  it('ends with a connection that only shows itself lost when it is used', async () => {
    studio.disconnect(false);
    await ends('reconnected');
    expect(await said(targets.choose(ANA, w.id))).toBe(w.id);
  });

  it('ends when the connection goes while Studio is asked', async () => {
    studio.during = (c) => (c.tool === 'inspect_instance' ? studio.disconnect() : undefined);
    await ends('reconnected');
    expect(await said(targets.choose(ANA, w.id))).toBe('reconnected');
    expect(lock()).toEqual([]);
  });

  it('ends when the window closes', async () => {
    studio.close(w.id);
    studio.open({ markers: built() });
    await ends('window-gone');
  });

  it('ends when its place was closed and another opened under the same id', async () => {
    studio.close(w.id);
    studio.open({ id: w.id, file: w.file, markers: [{ ...built()[0], uniqueId: 'built-again' }] });
    await ends('changed');
  });

  it('ends when its place is kept somewhere else now', async () => {
    w.file = 'C:\\Places\\other.rbxl';
    await ends('changed');
  });

  it('ends when another game or an empty place is in the window', async () => {
    w.markers = built(game, 'bakery');
    await ends('wrong-game');
    w.markers = built();
    await targets.choose(ANA, w.id);
    w.markers = [];
    await ends('no-marker');
  });

  it('goes on while the place is played or has a new title', async () => {
    w.mode = 'Play';
    w.name = 'Toy Harbor.rbxl *';
    expect(await said(targets.check(ANA))).toBe(w.id);
  });

  it('ends when Roblox support is turned off, without a word to Studio', async () => {
    roblox.disable(1);
    const asked = studio.calls.length;
    await ends('off');
    expect(await looked()).toBe('off');
    expect(studio.calls).toHaveLength(asked);
    untouched();
  });

  it('frees its window for others as soon as the project is off', async () => {
    roblox.disable(1);
    expect(targets.chosen(BEN)).toBeNull();
    expect(lock()).toEqual([]);
  });

  it('ends when support is turned off while Studio is asked', async () => {
    studio.during = (c) => void (c.tool === 'inspect_instance' && roblox.disable(1));
    await ends('off');
  });

  it('ends when the folder holds another game', async () => {
    setMarker(game, 'bakery');
    await ends('other-game');
    expect(await said(targets.choose(ANA, w.id))).toBe('other-game');
  });

  it('ends when the chat works in another folder now, or is gone', async () => {
    chats.set(ANA, { ...chats.get(ANA)!, folder: copy });
    await ends('changed');
    chats.delete(ANA);
    expect(await said(targets.choose(ANA, w.id))).toBe('no-chat');
  });

  it('ends when the project cannot be read any more', async () => {
    chats.get = () => {
      throw new Error('database is closed');
    };
    await ends('changed');
  });

  it('ends when it is closed', async () => {
    await targets.close();
    expect(lock()).toEqual([]);
    expect(await said(targets.check(ANA))).toBe('reconnected');
  });
});
