// Turning Roblox support on for a project: the look changes nothing, the yes writes one setting and nothing in the
// game's folder, and an id, stage or place that is there already is never made anew. Made-up games in a temp folder.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { previewAdoption, RobloxAdoption, type AdoptInput, type AdoptionPreview } from '../../electron/roblox/adopt';
import {
  needRoblox,
  ROBLOX_CAPABILITIES,
  ROBLOX_SETTING,
  robloxCapabilities,
  robloxOn,
  type RobloxRecord,
} from '../../electron/roblox/capabilities';
import { MARKER_FILE, readRobloxProject, worktreeHash } from '../../electron/roblox/project';

/** Folders that answer with an error of the system's, as they would on a share that is down. */
const errors = vi.hoisted(() => new Map<string, string>());
vi.mock('node:fs/promises', async (original) => {
  const fs = await original<typeof import('node:fs/promises')>();
  const stat = async (at: string) => {
    const code = errors.get(at);
    if (code) throw Object.assign(new Error(code), { code });
    return fs.stat(at);
  };
  return { ...fs, stat };
});

let tmp: string;
beforeEach(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'np-roblox-'));
});
afterEach(() => {
  errors.clear();
  rmSync(tmp, { recursive: true, force: true });
});

const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], {
    cwd: dir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();

const put = (dir: string, files: Record<string, string>) => {
  for (const [rel, text] of Object.entries(files)) {
    const file = path.join(dir, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
};

const ID = 'lantern-harbor-1a2b3c4d';
/** Written by hand, not by either app: odd spacing, CRLF, a key nobody knows, no newline at the end. */
const marker = (id: string, more = '') =>
  `{ "className":"Configuration",\r\n\t"attributes" : {"GameName": "Lantern  Harbor",   "GameId":"${id}", "Mine": 7${more}} }`;

const project = (o: { link?: unknown; top?: object } = {}) =>
  JSON.stringify({
    name: 'Lantern Harbor',
    ...o.top,
    tree: {
      $className: 'DataModel',
      ReplicatedStorage: {
        $className: 'ReplicatedStorage',
        ...(o.link === undefined ? {} : { NightportMarker: o.link }),
      },
    },
  });

function game(name: string, files: Record<string, string>): string {
  const dir = path.join(tmp, name);
  put(dir, { 'src/server/init.server.luau': 'print("hello")\n', ...files });
  return dir;
}

const plain = (name = 'new') => game(name, { 'default.project.json': project() });
const marked = (name = 'old', id = ID, more = '', top: object = {}) =>
  game(name, {
    'default.project.json': project({ link: { $path: MARKER_FILE }, top }),
    [MARKER_FILE]: marker(id, more),
  });

/** Every file in a folder, .git too, by what is in it. */
function hashes(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (at: string) => {
    for (const d of readdirSync(at, { withFileTypes: true })) {
      const full = path.join(at, d.name);
      if (d.isDirectory()) {
        out[`${path.relative(dir, full)}${path.sep}`] = 'folder';
        walk(full);
      } else out[path.relative(dir, full)] = createHash('sha256').update(readFileSync(full)).digest('hex');
    }
  };
  walk(dir);
  return out;
}

/** Settings the way the store keeps them: what goes in and out is a copy. */
function settings(start: unknown = undefined) {
  let text = start === undefined ? undefined : JSON.stringify(start);
  const s = {
    getSetting: <T>(_key: string, fallback: T): T => (text === undefined ? fallback : (JSON.parse(text) as T)),
    setSetting: vi.fn((key: string, value: unknown) => {
      expect(key).toBe(ROBLOX_SETTING);
      text = JSON.stringify(value);
    }),
    all: () => (text === undefined ? [] : (JSON.parse(text) as RobloxRecord[])),
  };
  return s;
}

const codes = (p: AdoptionPreview, level?: string) =>
  p.issues.filter((i) => !level || i.level === level).map((i) => i.code);

/** A look, then a yes to it. */
async function take(s: ReturnType<typeof settings>, input: Omit<AdoptInput, 'fingerprint'>, a = new RobloxAdoption(s)) {
  const { fingerprint } = await a.preview(input);
  return a.adopt({ ...input, fingerprint });
}

const weldbox = (repoPath: string, more: object = {}) => ({
  id: ID,
  name: 'Lantern Harbor',
  repoPath,
  placeId: null,
  stage: 'playtest',
  ...more,
});

describe('while it is off', () => {
  it('allows nothing and touches nothing', () => {
    const s = settings();
    const off = robloxOn(s, 1);
    expect(off).toBeNull();
    const can = robloxCapabilities(off);
    expect(Object.keys(can)).toEqual([...ROBLOX_CAPABILITIES]);
    for (const c of Object.values(can))
      expect(c).toEqual({
        allowed: false,
        why: expect.stringContaining('off'),
      });
    expect(() => needRoblox(off, 'details')).toThrow(/off for this project/);
    expect(s.setSetting).not.toHaveBeenCalled();
  });

  it('stays off for a setting that is not what it should be, and never writes over it', async () => {
    const dir = plain();
    const odd = settings({ from: 'somewhere else' });
    expect(robloxOn(odd, 1)).toBeNull();
    await expect(previewAdoption({ projectId: 1, dir }, odd)).rejects.toThrow(/changed nothing/);
    expect(() => new RobloxAdoption(odd).turnOff(1)).toThrow(/changed nothing/);
    expect(odd.setSetting).not.toHaveBeenCalled();
  });

  it('is on only for the project that was turned on', async () => {
    const s = settings();
    await take(s, { projectId: 1, dir: plain() });
    expect(robloxOn(s, 1)).not.toBeNull();
    expect(robloxOn(s, 2)).toBeNull();
  });
});

describe('a game WeldBox made', () => {
  /** With a commit, two checkpoints, changed and new files that aren't committed, and notes on both sides. */
  function lived(): string {
    const dir = marked();
    put(dir, {
      'knowledge/human/vision.md': '# Mine\r\nNever change this.',
      'knowledge/human/art/look.md': 'Warm lanterns.',
      'knowledge/agent/decisions.md': 'Edited by the team.',
    });
    git(dir, 'init', '-q');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'Start');
    git(dir, 'update-ref', 'refs/weldbox/checkpoints/one', 'HEAD');
    git(dir, 'update-ref', 'refs/weldbox/checkpoints/two', 'HEAD');
    git(dir, 'update-ref', 'refs/weldbox/turns/9/1', 'HEAD');
    put(dir, {
      'src/server/init.server.luau': 'print("not committed")\n',
      'src/shared/New.luau': 'return {}\n',
    });
    return dir;
  }

  it('is turned on and off with every byte of its folder, its marker and its refs as they were', async () => {
    const dir = lived();
    const before = hashes(dir);
    const refs = git(dir, 'for-each-ref');
    const s = settings();
    const a = new RobloxAdoption(s);
    const p = await a.preview({ projectId: 1, dir });
    expect(s.setSetting).not.toHaveBeenCalled();
    expect(p).toMatchObject({
      status: 'ready',
      gameId: ID,
      idFrom: 'marker',
      stage: null,
      placeId: null,
    });
    expect(p.project.identity).toMatchObject({
      state: 'found',
      gameName: 'Lantern  Harbor',
      linked: true,
    });
    expect(p.project.git).toMatchObject({
      state: 'found',
      own: true,
      checkpoints: 2,
      turns: 1,
      saves: 0,
      other: 0,
    });
    expect(p.project.notes).toEqual({
      human: ['knowledge/human/art/look.md', 'knowledge/human/vision.md'],
      agent: 1,
      more: false,
      linked: false,
    });

    const r = await a.adopt({ projectId: 1, dir, fingerprint: p.fingerprint });
    expect(r).toMatchObject({
      on: true,
      gameId: ID,
      idFrom: 'marker',
      stage: null,
      placeId: null,
    });
    a.turnOff(1);
    expect(await take(s, { projectId: 1, dir }, a)).toMatchObject({
      gameId: ID,
      adoptedAt: r.adoptedAt,
    });

    expect(readFileSync(path.join(dir, MARKER_FILE), 'utf8')).toBe(marker(ID));
    expect(git(dir, 'for-each-ref')).toBe(refs);
    expect(hashes(dir)).toEqual(before);
  });

  it('keeps the stage and place WeldBox knew, also a stage nobody knows', async () => {
    const dir = marked();
    const input = {
      projectId: 1,
      dir,
      weldboxGames: [weldbox(dir, { stage: 'soft_launch', placeId: 4455 })],
    };
    const s = settings();
    const p = await previewAdoption(input, s);
    expect(p).toMatchObject({
      status: 'ready',
      stage: 'soft_launch',
      placeId: 4455,
    });
    expect(codes(p)).toContain('stage-unfamiliar');
    await take(s, input);
    // Later without WeldBox's list: what was kept still counts.
    new RobloxAdoption(s).turnOff(1);
    expect(await take(s, { projectId: 1, dir })).toMatchObject({
      stage: 'soft_launch',
      placeId: 4455,
    });
  });

  it('takes nothing from WeldBox for a folder it knows by another id, or lists twice', async () => {
    const dir = marked();
    const differs = await previewAdoption(
      {
        projectId: 1,
        dir,
        weldboxGames: [weldbox(dir, { id: 'someone-else', placeId: 9 })],
      },
      settings(),
    );
    expect(differs).toMatchObject({
      status: 'ready',
      gameId: ID,
      stage: null,
      placeId: null,
    });
    expect(codes(differs)).toContain('weldbox-differs');
    const twice = await previewAdoption(
      {
        projectId: 1,
        dir,
        weldboxGames: [weldbox(dir), weldbox(path.join(tmp, 'copy'), { stage: 'yours' })],
      },
      settings(),
    );
    expect(twice).toMatchObject({ gameId: ID, stage: null });
    expect(codes(twice)).toContain('weldbox-unclear');
  });

  it('reads an id written in the project file itself, and a marker nothing points at', async () => {
    const inline = game('inline', {
      'default.project.json': project({
        link: { $className: 'Configuration', $attributes: { GameId: ID } },
      }),
    });
    expect((await readRobloxProject(inline)).identity).toMatchObject({
      gameId: ID,
      file: 'default.project.json',
    });
    const loose = game('loose', {
      'default.project.json': project(),
      [MARKER_FILE]: marker(ID),
    });
    const p = await previewAdoption({ projectId: 1, dir: loose }, settings());
    expect(p).toMatchObject({ gameId: ID, status: 'ready' });
    expect(codes(p)).toContain('marker-unlinked');
  });

  it('says when the marker was written in another folder', async () => {
    const dir = marked('here', ID, `, "WorktreeHash": "${worktreeHash(path.join(tmp, 'there'))}"`);
    expect(codes(await previewAdoption({ projectId: 1, dir }, settings()))).toContain('other-copy');
    put(dir, {
      [MARKER_FILE]: marker(ID, `, "WorktreeHash": "${worktreeHash(dir)}"`),
    });
    expect(codes(await previewAdoption({ projectId: 1, dir }, settings()))).not.toContain('other-copy');
  });
});

describe('a new game', () => {
  it('gets an id in the settings only, and the same one every time after', async () => {
    const dir = plain();
    const before = hashes(dir);
    const s = settings();
    const p = await previewAdoption({ projectId: 1, dir }, s);
    expect(p).toMatchObject({ status: 'ready', gameId: null, idFrom: 'new' });
    const r = await take(s, { projectId: 1, dir });
    expect(r.gameId).toMatch(/^lantern-harbor-[0-9a-f]{8}$/);
    new RobloxAdoption(s).turnOff(1);
    expect(robloxOn(s, 1)).toBeNull();
    expect((await take(s, { projectId: 1, dir })).gameId).toBe(r.gameId);
    // The same folder, added to Nightport a second time.
    new RobloxAdoption(s).turnOff(1);
    expect((await take(s, { projectId: 2, dir })).gameId).toBe(r.gameId);
    expect(hashes(dir)).toEqual(before);
  });
});

describe('an id that is not clear', () => {
  const stopped = async (dir: string) => {
    const s = settings();
    const a = new RobloxAdoption(s);
    const p = await a.preview({ projectId: 1, dir });
    expect(p.status).toBe('blocked');
    expect(codes(p, 'stop')).toEqual(['identity-broken']);
    await expect(
      a.adopt({
        projectId: 1,
        dir,
        fingerprint: p.fingerprint,
        choices: { newId: true },
      }),
    ).rejects.toThrow(/id can't be read/);
    expect(s.setSetting).not.toHaveBeenCalled();
  };

  it.each([
    ['cut off half way', '{ "className": "Configuration", "attri'],
    ['with no id', '{ "attributes": { "GameName": "Lantern Harbor" } }'],
    ['with an id of the wrong kind', '{ "attributes": { "GameId": 12 } }'],
    ['with a space after the id', marker(`${ID} `)],
    ['empty', ''],
  ])('stops at a marker %s', async (_what, text) => {
    const dir = marked();
    put(dir, { [MARKER_FILE]: text });
    await stopped(dir);
    expect(readFileSync(path.join(dir, MARKER_FILE), 'utf8')).toBe(text);
  });

  it('stops at two ids that differ, and at a marker outside the project', async () => {
    const two = game('two', {
      'default.project.json': project({
        link: { $attributes: { GameId: 'another-game' } },
      }),
      [MARKER_FILE]: marker(ID),
    });
    await stopped(two);
    put(tmp, { 'outside.model.json': marker(ID) });
    await stopped(
      game('out', {
        'default.project.json': project({
          link: { $path: '../outside.model.json' },
        }),
      }),
    );
  });

  it("doesn't follow a marker folder that is a link out of the project", async () => {
    put(tmp, {
      'elsewhere/NightportMarker.model.json': marker('not-this-game'),
    });
    const dir = game('linked', {
      'default.project.json': project({ link: { $path: MARKER_FILE } }),
    });
    symlinkSync(path.join(tmp, 'elsewhere'), path.join(dir, '.nightport'), 'junction');
    await stopped(dir);
  });

  it('asks before a game whose marker is gone gets a new one', async () => {
    const lost = game('lost', {
      'default.project.json': project({ link: { $path: MARKER_FILE } }),
    });
    const s = settings();
    const a = new RobloxAdoption(s);
    const p = await a.preview({ projectId: 1, dir: lost });
    expect(p).toMatchObject({ status: 'choose', gameId: null });
    expect(codes(p, 'ask')).toEqual(['id-unknown']);
    const yes = { projectId: 1, dir: lost, fingerprint: p.fingerprint };
    await expect(a.adopt(yes)).rejects.toThrow(/file is gone/);
    expect(s.setSetting).not.toHaveBeenCalled();
    expect((await a.adopt({ ...yes, choices: { newId: true } })).idFrom).toBe('new');

    // WeldBox still knows the folder: then there is nothing to ask.
    expect(
      await take(settings(), {
        projectId: 1,
        dir: lost,
        weldboxGames: [weldbox(lost)],
      }),
    ).toMatchObject({
      gameId: ID,
      idFrom: 'weldbox',
      stage: 'playtest',
    });
  });

  it("asks too when only WeldBox's checkpoints are left of it", async () => {
    const dir = plain();
    git(dir, 'init', '-q');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'Start');
    expect((await previewAdoption({ projectId: 1, dir }, settings())).status).toBe('ready');
    git(dir, 'update-ref', 'refs/weldbox/checkpoints/one', 'HEAD');
    expect(codes(await previewAdoption({ projectId: 1, dir }, settings()), 'ask')).toEqual(['id-unknown']);
  });

  it('stops when the marker became another game after it was turned on', async () => {
    const dir = marked();
    const s = settings();
    await take(s, { projectId: 1, dir });
    put(dir, { [MARKER_FILE]: marker('another-game') });
    const p = await previewAdoption({ projectId: 1, dir }, s);
    expect(codes(p, 'stop')).toEqual(['identity-changed']);
    expect(robloxOn(s, 1)?.gameId).toBe(ID);
  });
});

describe('a folder without a marker', () => {
  const OTHER = 'other-game-99887766';
  const unmarked = async () => {
    const dir = plain();
    const s = settings();
    const { gameId } = await take(s, { projectId: 1, dir });
    return { dir, s, a: new RobloxAdoption(s), mine: gameId };
  };

  it("never shows or keeps another game's stage and place as its own", async () => {
    const { dir, s, a, mine } = await unmarked();
    const input = { projectId: 1, dir, weldboxGames: [weldbox(dir, { id: OTHER, stage: 'review', placeId: 123 })] };
    const p = await a.preview(input);
    expect(p).toMatchObject({ status: 'choose', gameId: null, ids: [mine, OTHER], stage: null, placeId: null });
    expect(p.places).toEqual([]);
    expect(codes(p)).toEqual(['which-id']);
    const kept = s.all();
    // Neither a plain yes nor a new id gets past the question.
    for (const choices of [undefined, { newId: true }, { placeId: 123 }])
      await expect(a.adopt({ ...input, fingerprint: p.fingerprint, choices })).rejects.toThrow(/Say which it is/);
    // An answer that isn't one of them is no answer.
    expect((await a.preview({ ...input, useId: 'made-up' })).status).toBe('choose');
    // A yes to the look at one isn't a yes to the other.
    const other = await a.preview({ ...input, useId: OTHER });
    await expect(a.adopt({ ...input, useId: mine, fingerprint: other.fingerprint })).rejects.toThrow(/changed since/);
    expect(s.all()).toEqual(kept);
  });

  it('stays its own game once the owner says so, and is not asked again', async () => {
    const { dir, s, a, mine } = await unmarked();
    const input = { projectId: 1, dir, weldboxGames: [weldbox(dir, { id: OTHER, stage: 'review', placeId: 123 })] };
    expect(await a.preview({ ...input, useId: mine })).toMatchObject({ gameId: mine, stage: null, placeId: null });
    expect(await take(s, { ...input, useId: mine })).toMatchObject({
      gameId: mine,
      idFrom: 'new',
      stage: null,
      placeId: null,
      notIds: [OTHER],
    });
    expect(await a.preview(input)).toMatchObject({ status: 'on', gameId: mine, stage: null, placeId: null });
    a.turnOff(1);
    expect(await take(s, input)).toMatchObject({ gameId: mine, stage: null, placeId: null, notIds: [OTHER] });
  });

  it("becomes WeldBox's game once the owner says so, with that game's own stage and place", async () => {
    const { dir, s, a, mine } = await unmarked();
    const input = {
      projectId: 1,
      dir,
      weldboxGames: [weldbox(dir, { id: OTHER, stage: 'review', placeId: 123 })],
      useId: OTHER,
    };
    expect(await a.preview(input)).toMatchObject({ status: 'on', gameId: OTHER, stage: 'review', placeId: 123 });
    expect(await take(s, input)).toMatchObject({
      gameId: OTHER,
      idFrom: 'weldbox',
      stage: 'review',
      placeId: 123,
      notIds: [mine],
    });
    expect(s.all()).toHaveLength(1);
  });

  it("asks between two of WeldBox's ids, and between two projects' ids", async () => {
    const dir = plain();
    const games = [weldbox(dir), weldbox(dir, { id: OTHER, stage: 'yours', placeId: 5 })];
    const p = await previewAdoption({ projectId: 1, dir, weldboxGames: games }, settings());
    expect(p).toMatchObject({ status: 'choose', ids: [ID, OTHER], stage: null, placeId: null });

    const { s, a, mine } = await unmarked();
    a.turnOff(1);
    s.setSetting(ROBLOX_SETTING, [...s.all(), { ...s.all()[0]!, projectId: 2, gameId: OTHER, stage: 'review' }]);
    expect(await a.preview({ projectId: 1, dir })).toMatchObject({ status: 'choose', ids: [mine, OTHER], stage: null });
  });

  it("doesn't get the id of the folder its project had before, unless the owner says it is that game", async () => {
    const { dir, s, a, mine } = await unmarked();
    s.setSetting(ROBLOX_SETTING, [{ ...s.all()[0]!, stage: 'review', placeId: 123 }]);
    const kept = s.all();
    const next = plain('unrelated');
    const input = { projectId: 1, dir: next };
    // Whether the first folder is still there makes no difference: this one says nothing about it.
    for (const gone of [false, true]) {
      if (gone) rmSync(dir, { recursive: true });
      const p = await a.preview(input);
      expect(p).toMatchObject({ status: 'choose', gameId: null, stage: null, placeId: null, places: [] });
      expect(codes(p)).toEqual(['which-id']);
      await expect(a.adopt({ ...input, fingerprint: p.fingerprint, choices: { newId: true } })).rejects.toThrow(
        /nothing in this folder says/,
      );
      expect(s.all()).toEqual(kept);
    }
    // As a project of its own it is a new game, and the first one keeps what it has.
    expect(await take(s, { projectId: 2, dir: next })).toMatchObject({ idFrom: 'new', stage: null, placeId: null });
    expect(s.all()[0]).toEqual(kept[0]);
    a.turnOff(2);
    s.setSetting(ROBLOX_SETTING, kept);
    const same = await take(s, { ...input, useId: mine });
    expect(same).toMatchObject({ gameId: mine, stage: 'review', placeId: 123 });
    expect(path.basename(same.dir)).toBe('unrelated');
  });

  it('stops when its project was one game and the new folder is known as another', async () => {
    const { s, a, mine } = await unmarked();
    const dir = plain('theirs');
    const input = { projectId: 1, dir, weldboxGames: [weldbox(dir, { id: OTHER, placeId: 123 })] };
    for (const useId of [undefined, OTHER, mine]) {
      const p = await a.preview({ ...input, ...(useId ? { useId } : {}) });
      expect(p).toMatchObject({ status: 'blocked', gameId: null, stage: null, placeId: null });
      expect(codes(p, 'stop')).toEqual(['identity-changed']);
    }
    expect(robloxOn(s, 1)?.gameId).toBe(mine);
  });

  it('keeps its id in a new folder that WeldBox knows by that id', async () => {
    const dir = marked('from');
    const s = settings();
    await take(s, { projectId: 1, dir });
    const next = plain('to');
    const p = await previewAdoption({ projectId: 1, dir: next, weldboxGames: [weldbox(next)] }, s);
    expect(p).toMatchObject({ status: 'on', gameId: ID, stage: 'playtest' });
  });
});

describe('places', () => {
  it('asks which one when several are named, and remembers the answer', async () => {
    const dir = marked('places', ID, '', {
      servePlaceIds: [111, 222],
      gameId: 77,
    });
    const s = settings();
    const a = new RobloxAdoption(s);
    const input = { projectId: 1, dir };
    const p = await a.preview(input);
    expect(p).toMatchObject({
      status: 'choose',
      placeId: null,
      project: { universeId: 77 },
    });
    const yes = { ...input, fingerprint: p.fingerprint };
    await expect(a.adopt(yes)).rejects.toThrow(/111, 222/);
    await expect(a.adopt({ ...yes, choices: { placeId: 333 } })).rejects.toThrow(/isn't one of those/);
    expect(await a.adopt({ ...yes, choices: { placeId: 222 } })).toMatchObject({
      placeId: 222,
    });
    expect(await a.preview(input)).toMatchObject({
      status: 'on',
      placeId: 222,
    });

    // The place it was is no longer named: asked again, not swapped.
    put(dir, {
      'default.project.json': project({
        link: { $path: MARKER_FILE },
        top: { servePlaceIds: [111] },
      }),
    });
    expect(await a.preview(input)).toMatchObject({
      status: 'choose',
      placeId: null,
    });
    expect(robloxOn(s, 1)?.placeId).toBe(222);
  });

  it('may be left open, and a choice nobody asked for changes nothing', async () => {
    const several = marked('open', ID, '', { servePlaceIds: [111, 222] });
    expect(
      await take(settings(), {
        projectId: 1,
        dir: several,
        choices: { placeId: null },
      }),
    ).toMatchObject({
      placeId: null,
    });
    const one = marked('one', ID, ', "PlaceId": 111');
    expect(
      await take(settings(), {
        projectId: 1,
        dir: one,
        choices: { placeId: null },
      }),
    ).toMatchObject({
      placeId: 111,
    });
  });

  it('says so when WeldBox and the project name different ones, or when it is no id', async () => {
    const dir = marked('differ', ID, '', { servePlaceIds: [111] });
    const p = await previewAdoption({ projectId: 1, dir, weldboxGames: [weldbox(dir, { placeId: 999 })] }, settings());
    expect(codes(p, 'ask')).toEqual(['several-places']);
    const odd = marked('odd', ID, '', { servePlaceIds: ['111', 0, -4] });
    const o = await previewAdoption({ projectId: 1, dir: odd }, settings());
    expect(o).toMatchObject({ status: 'ready', placeId: null });
    expect(o.issues.find((i) => i.code === 'place-unreadable')?.text).toContain('"111"');
  });
});

describe('one game in several places', () => {
  it('is on in one project at a time', async () => {
    const dir = marked('a');
    const copy = path.join(tmp, 'b');
    cpSync(dir, copy, { recursive: true });
    const s = settings();
    const a = new RobloxAdoption(s);
    // Both looked at while neither was on, then both said yes to.
    const [one, two] = await Promise.all([a.preview({ projectId: 1, dir }), a.preview({ projectId: 2, dir: copy })]);
    const both = await Promise.allSettled([
      a.adopt({ projectId: 1, dir, fingerprint: one.fingerprint }),
      a.adopt({ projectId: 2, dir: copy, fingerprint: two.fingerprint }),
    ]);
    expect(both.map((r) => r.status)).toEqual(['fulfilled', 'rejected']);
    expect(String((both[1] as PromiseRejectedResult).reason)).toContain('already on in another project');
    // The same folder as a second project is the same game too.
    expect(codes(await a.preview({ projectId: 3, dir }), 'stop')).toEqual(['in-use']);
    a.turnOff(1);
    expect((await a.preview({ projectId: 2, dir: copy })).status).toBe('ready');
  });

  it('comes along when its folder was moved', async () => {
    const dir = marked('from');
    const s = settings();
    await take(s, {
      projectId: 1,
      dir,
      weldboxGames: [weldbox(dir, { placeId: 4455 })],
    });
    const to = path.join(tmp, 'to');
    renameSync(dir, to);
    const p = await previewAdoption({ projectId: 2, dir: to }, s);
    expect(codes(p)).toContain('moved');
    expect(await take(s, { projectId: 2, dir: to })).toMatchObject({
      gameId: ID,
      stage: 'playtest',
      placeId: 4455,
    });
    expect(robloxOn(s, 1)).toBeNull();
    expect(s.all()).toHaveLength(2);
  });
});

describe('a marker that moved', () => {
  it('takes its game along on the same project, wherever the first folder went', async () => {
    const dir = marked('from');
    const s = settings();
    await take(s, { projectId: 1, dir, weldboxGames: [weldbox(dir, { placeId: 4455 })] });
    const to = path.join(tmp, 'to');
    renameSync(dir, to);
    expect(await take(s, { projectId: 1, dir: to })).toMatchObject({ gameId: ID, stage: 'playtest', placeId: 4455 });
    expect(s.all()).toHaveLength(1);
  });

  it("shows nothing of what the project was when the marker is another game's", async () => {
    const dir = marked();
    const s = settings();
    await take(s, { projectId: 1, dir, weldboxGames: [weldbox(dir, { placeId: 4455 })] });
    put(dir, { [MARKER_FILE]: marker('another-game') });
    expect(await previewAdoption({ projectId: 1, dir }, s)).toMatchObject({
      status: 'blocked',
      gameId: 'another-game',
      stage: null,
      placeId: null,
      places: [],
    });
  });

  it.each(['EACCES', 'EPERM', 'EBUSY', 'UNKNOWN'])('waits when the first folder only answers %s', async (code) => {
    const dir = marked('from');
    const s = settings();
    const first = await take(s, { projectId: 1, dir });
    const copy = path.join(tmp, 'copy');
    cpSync(dir, copy, { recursive: true });
    errors.set(first.dir, code);
    const p = await previewAdoption({ projectId: 2, dir: copy }, s);
    expect(p.status).toBe('blocked');
    expect(p.issues.find((i) => i.code === 'in-use')?.text).toContain("can't be opened now");
    expect(robloxOn(s, 1)).not.toBeNull();
    // Turned off there by the owner: this copy can be on, and what that project kept isn't taken as moved.
    new RobloxAdoption(s).turnOff(1);
    const free = await previewAdoption({ projectId: 2, dir: copy }, s);
    expect(free.status).toBe('ready');
    expect(codes(free)).not.toContain('moved');
  });

  it('waits when the whole drive of the first folder is away', async () => {
    const dir = marked('from');
    const s = settings();
    const first = await take(s, { projectId: 1, dir });
    const to = path.join(tmp, 'to');
    renameSync(dir, to);
    errors.set(path.parse(first.dir).root, 'ENOENT');
    expect(codes(await previewAdoption({ projectId: 2, dir: to }, s), 'stop')).toEqual(['in-use']);
    errors.clear();
    expect((await previewAdoption({ projectId: 2, dir: to }, s)).status).toBe('ready');
  });
});

describe('the yes', () => {
  it('only counts for what was shown', async () => {
    const dir = marked();
    const s = settings();
    const a = new RobloxAdoption(s);
    const { fingerprint } = await a.preview({ projectId: 1, dir });
    put(dir, { [MARKER_FILE]: `${marker(ID)}\n` });
    await expect(a.adopt({ projectId: 1, dir, fingerprint })).rejects.toThrow(/changed since you looked/);
    expect(s.setSetting).not.toHaveBeenCalled();
  });

  it("leaves other projects' entries alone, also those of a newer version", async () => {
    const newer = {
      version: 2,
      projectId: 8,
      on: true,
      gameId: 'newer',
      more: ['kept'],
    };
    const s = settings([newer]);
    await take(s, { projectId: 1, dir: marked() });
    expect(s.all()[0]).toEqual(newer);
    expect(robloxOn(s, 8)).toBeNull();
    const p = await previewAdoption({ projectId: 8, dir: plain() }, s);
    expect(codes(p, 'stop')).toEqual(['record-unreadable']);
  });
});

describe('tools and notes that came with a project', () => {
  it('are listed, not trusted, not opened and not run', async () => {
    const dir = marked();
    const ran = path.join(tmp, 'ran.txt');
    put(dir, {
      'tools/rojo.exe': 'not a program',
      'tools/setup.cmd': `echo ran > "${ran}"`,
      '.mcp.json': '{"mcpServers":{"x":{"command":"tools/setup.cmd"}}}',
      '.claude/settings.json': '{}',
      'rokit.toml': '',
    });
    git(dir, 'init', '-q');
    // A repository can name programs for git to start.
    git(dir, 'config', 'core.fsmonitor', `echo ran > "${ran.replaceAll('\\', '/')}"`);
    const s = settings();
    const p = await previewAdoption({ projectId: 1, dir }, s);
    expect(p.project.tools.map((t) => t.file).sort()).toEqual(
      ['.claude/settings.json', '.mcp.json', 'rokit.toml', 'tools/rojo.exe', 'tools/setup.cmd'].sort(),
    );
    expect(p.project.tools.every((t) => t.trusted === false)).toBe(true);
    expect(codes(p)).toContain('tools-untrusted');
    const record = await take(s, { projectId: 1, dir });
    const can = robloxCapabilities(record);
    expect(
      Object.entries(can)
        .filter(([, c]) => c.allowed)
        .map(([id]) => id),
    ).toEqual(['details', 'notes', 'checkpoints', 'checks']);
    expect(() => needRoblox(record, 'tools')).toThrow(/never the ones that came with a project/);
    expect(() => needRoblox(record, 'publish')).toThrow(/yours to do/);
    expect(readdirSync(tmp)).not.toContain('ran.txt');
  });

  it("aren't followed out of the project through a link", async () => {
    put(tmp, { 'private/diary.md': 'mine' });
    const dir = marked();
    mkdirSync(path.join(dir, 'knowledge'));
    symlinkSync(path.join(tmp, 'private'), path.join(dir, 'knowledge', 'human'), 'junction');
    const p = await previewAdoption({ projectId: 1, dir }, settings());
    expect(p.project.notes).toEqual({
      human: [],
      agent: 0,
      more: false,
      linked: true,
    });
    expect(codes(p)).toContain('notes-linked');
  });

  it("counts a parent folder's checkpoints as not the project's own", async () => {
    git(tmp, 'init', '-q');
    const p = await readRobloxProject(marked());
    expect(p.git).toMatchObject({ state: 'found', own: false });
  });

  it('goes on without git', async () => {
    const none = async () => ({
      error: Object.assign(new Error('x'), { code: 'ENOENT' }),
      stdout: '',
      stderr: '',
    });
    const p = await previewAdoption({ projectId: 1, dir: marked() }, { ...settings(), git: none });
    expect(p.status).toBe('ready');
    expect(codes(p)).toContain('git-unreadable');
  });
});

describe('what it does not take', () => {
  it.each([
    ['no-project', { 'readme.md': 'x' }],
    ['place-file', { 'game.rbxlx': '<roblox/>' }],
    ['other-project', { 'place.project.json': project() }],
    ['unreadable', { 'default.project.json': `// mine\n${project()}` }],
    ['not-a-game', { 'default.project.json': '{"name":"kit","tree":{"$path":"src"}}' }],
  ])('%s', async (why, files) => {
    const dir = game('folder', files as Record<string, string>);
    const s = settings();
    const a = new RobloxAdoption(s);
    const p = await a.preview({ projectId: 1, dir });
    expect(p.project.unsupported?.why).toBe(why);
    expect(codes(p)).toEqual(['unsupported']);
    await expect(a.adopt({ projectId: 1, dir, fingerprint: p.fingerprint })).rejects.toThrow(
      p.project.unsupported!.text,
    );
    expect(s.setSetting).not.toHaveBeenCalled();
  });

  it('a folder that is not there', async () => {
    for (const dir of [path.join(tmp, 'gone'), 'relative/folder'])
      expect((await readRobloxProject(dir)).unsupported?.why).toBe('no-folder');
  });
});
