// Roblox support as the window has it (electron/roblox/ipc.ts), with the checks and proofs it opens. The games are made
// up and git is real; a script stands in for each tool. With NIGHTPORT_REAL_ROBLOX_TOOLS=1 one test runs Rojo and the
// others for real.
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameService } from '../../electron/games/service';
import { type Channel, parseInput } from '../../electron/ipc/contract';
import { mayChangeStatus } from '../../electron/ipc/reads';
import { DESKTOP_ONLY, PHONE_CHANNELS } from '../../electron/remote/wire';
import { ROBLOX_SETTING, type RobloxRecord } from '../../electron/roblox/capabilities';
import { RobloxDesktop } from '../../electron/roblox/ipc';
import { MARKER_FILE, readIdentity } from '../../electron/roblox/project';
import { type GameCheckId, type GameRun, runState } from '../../electron/shared/game';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { checksWords } from '../../src/components/ChecksPane';

// The words of the Checks page are tested without its window.
vi.mock('../../src/api', () => ({ api: {}, unwrap: async (p: unknown) => p }));
// Only to see whether it is asked.
vi.mock('../../electron/roblox/project', async (original) => {
  const m = await original<typeof import('../../electron/roblox/project')>();
  return { ...m, readIdentity: vi.fn(m.readIdentity) };
});

const REAL = process.env.NIGHTPORT_REAL_ROBLOX_TOOLS === '1';
const TOOL = `
import { writeFileSync } from 'node:fs';
const [, , , tool, ...args] = process.argv.slice(2);
if (args[0] === '--version') {
  console.log({ rojo: 'Rojo 7.7.0', selene: 'selene 0.33.0', stylua: 'stylua 2.6.0', 'luau-lsp': '1.69.0' }[tool]);
} else if (tool === 'rojo') {
  const out = args[args.indexOf('-o') + 1];
  writeFileSync(out, args[0] === 'sourcemap' ? '{"name":"Toy","className":"DataModel"}' : '<roblox></roblox>');
  console.log(args[0] === 'sourcemap' ? 'Created sourcemap at ' + out : 'Built project to build.rbxlx');
} else if (tool === 'selene') {
  console.log(JSON.stringify({ type: 'Summary', errors: 0, warnings: 0, parse_errors: 0 }));
}
`;
const PROJECT = (more: object = {}, linked = true) =>
  JSON.stringify({
    name: 'Toy Harbor',
    ...more,
    tree: {
      $className: 'DataModel',
      ServerScriptService: { $className: 'ServerScriptService', Server: { $path: 'src' } },
      ReplicatedStorage: {
        $className: 'ReplicatedStorage',
        ...(linked ? { NightportMarker: { $path: MARKER_FILE } } : {}),
      },
    },
  });
const marker = (id = 'toy-harbor') =>
  `${JSON.stringify({ className: 'Configuration', attributes: { GameId: id, GameName: 'Toy Harbor' } })}\n`;

let root: string;
let game: string;
let db: DatabaseSync;
let store: Store;
let projectId: number;
let games: GameService;
let roblox: RobloxDesktop;
let copy: string | null;
let told: number[];
let looked: ReturnType<typeof vi.fn<(dir: string) => string>>;

const put = (file: string, text: string, at = game) => {
  const full = path.join(at, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, text);
};
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: game, stdio: 'pipe' });
/** Every file with what it holds and when it was written, git's own left out. */
const everything = (dir = game) =>
  readdirSync(dir, { recursive: true })
    .map(String)
    .filter((f) => !/^\.git([\\/]|$)/.test(f) && statSync(path.join(dir, f)).isFile())
    .sort()
    .map((f) => [f, readFileSync(path.join(dir, f), 'utf8'), statSync(path.join(dir, f)).mtimeMs]);
const makeGame = (dir: string, id: string | null = 'toy-harbor') => {
  put('default.project.json', PROJECT({}, id !== null), dir);
  put('.gitignore', '.nightport/\n', dir);
  if (id !== null) put(MARKER_FILE, marker(id), dir);
  put('selene.toml', 'std = "luau"\n', dir);
  put('stylua.toml', 'indent_type = "Tabs"\n', dir);
  put('src/Main.server.luau', '--!strict\nprint("The harbor is open")\n', dir);
};
/** The look and the yes, the way the window does them. */
const turnOn = async (useId?: string, choices?: { placeId?: number | null; newId?: boolean }) => {
  const look = await roblox.look(projectId, useId);
  return roblox.enable({
    projectId,
    fingerprint: look.fingerprint,
    ...(useId ? { useId } : {}),
    ...(choices ? { choices } : {}),
  });
};
const done = async () => vi.waitFor(() => expect(games.running()).toBeNull(), { timeout: 30_000 });
const run = async (ids?: GameCheckId[]) => {
  await games.run(projectId, ids);
  await done();
  return games.status(projectId);
};
const kept = () => store.getSetting<RobloxRecord[]>(ROBLOX_SETTING, []);

beforeEach(() => {
  root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'np-roblox-desktop-')));
  game = path.join(root, 'Toy Harbor');
  if (!REAL) {
    const tools = path.join(root, 'local', 'AffluentLabs', 'roblox-tools');
    mkdirSync(tools, { recursive: true });
    for (const n of ['rojo', 'selene', 'stylua', 'luau-lsp'])
      for (const f of [n, `${n}.exe`]) writeFileSync(path.join(tools, f), 'not a program');
    writeFileSync(path.join(tools, 'globalTypes.d.luau'), '');
    vi.stubEnv('LOCALAPPDATA', path.join(root, 'local'));
    // For Mac and Linux, which have no shared tools folder.
    vi.stubEnv('PATH', [tools, process.env.PATH].join(path.delimiter));
  }
  writeFileSync(path.join(root, 'tool.mjs'), TOOL);
  makeGame(game);
  git('init', '-q');
  git('config', 'core.autocrlf', 'false');
  git('add', '.');
  git('commit', '-qm', 'one');
  db = openDatabase(':memory:');
  store = new Store(db);
  projectId = store.addProject(game, 'Toy Harbor').id;
  copy = null;
  told = [];
  games = new GameService({
    db,
    userData: root,
    store,
    cwd: () => copy ?? store.getProject(projectId).path,
    working: () => [],
    leaveAlone: () => false,
    send: () => undefined,
    note: () => undefined,
    tell: () => undefined,
    changed: () => undefined,
    proof: {
      chat: (id) => ({ id, title: 'Builder', model: 'Model', projectId }),
      file: (_, given) => path.resolve(game, given),
      picture: () => null,
      teamOf: () => null,
      task: () => null,
      building: () => false,
      giveBack: () => undefined,
      stuck: () => undefined,
    },
    fake: REAL ? null : { node: process.execPath, script: path.join(root, 'tool.mjs') },
    log: () => undefined,
  });
  looked = vi.fn((dir: string) => games.checks.game(dir)?.dir ?? dir);
  // As electron/ipc/handlers.ts makes it.
  roblox = new RobloxDesktop({
    getSetting: (key, fallback) => store.getSetting(key, fallback),
    setSetting: (key, value) => store.setSetting(key, value),
    folder: (id) => store.getProject(id).path,
    game: looked,
    changed: (id) => {
      games.checks.lookAgain();
      told.push(id);
    },
    log: () => undefined,
    cards: () => ({ count: 0, scope: null, examples: [] }),
    indexed: async () => undefined,
  });
});
afterEach(async () => {
  games.dispose();
  await games.checks.whenIdle();
  db.close();
  vi.unstubAllEnvs();
  await vi.waitFor(() => rmSync(root, { recursive: true, force: true }), { timeout: 8000, interval: 50 });
});

describe('the channels', () => {
  const channels: Channel[] = ['roblox:state', 'roblox:look', 'roblox:enable', 'roblox:disable'];

  it("are the window's alone, and only a yes or a no may change anything", () => {
    for (const c of channels) {
      expect(DESKTOP_ONLY.has(c), c).toBe(true);
      expect(PHONE_CHANNELS.has(c), c).toBe(false);
    }
    expect(channels.map(mayChangeStatus)).toEqual([false, false, true, true]);
  });

  it('take a project and never a folder, and only a real fingerprint', () => {
    for (const c of channels) {
      const ok = { projectId: 1, ...(c === 'roblox:enable' ? { fingerprint: 'a'.repeat(64) } : {}) };
      expect(parseInput(c, ok).success, c).toBe(true);
      expect(parseInput(c, { ...ok, dir: 'C:\\somewhere' }).success, c).toBe(false);
    }
    const yes = { projectId: 1, fingerprint: 'a'.repeat(64) };
    expect(parseInput('roblox:enable', { projectId: 1 }).success).toBe(false);
    expect(parseInput('roblox:enable', { ...yes, fingerprint: 'yes' }).success).toBe(false);
    expect(parseInput('roblox:enable', { ...yes, useId: '../other' }).success).toBe(false);
    expect(parseInput('roblox:enable', { ...yes, choices: { placeId: null, newId: true } }).success).toBe(true);
    expect(parseInput('roblox:enable', { ...yes, choices: { trustTools: true } }).success).toBe(false);
  });
});

describe('off, on and off again', () => {
  it('is off at first, and saying so reads nothing of the game', () => {
    vi.mocked(readIdentity).mockClear();
    expect(roblox.state(projectId)).toEqual({
      on: false,
      gameId: null,
      name: null,
      stage: null,
      placeId: null,
      refused: null,
      cannot: [],
      knowledge: false,
    });
    expect(looked).not.toHaveBeenCalled();
    expect(readIdentity).not.toHaveBeenCalled();
    expect(() => roblox.state(999)).toThrow();
  });

  it('shows what it found, turns nothing on by looking, and never writes in the game', async () => {
    put('knowledge/human/idea.md', '# Boats\n');
    put('wally.toml', '[package]\n');
    const before = everything();
    const look = await roblox.look(projectId);
    expect(look).toMatchObject({
      status: 'ready',
      name: 'Toy Harbor',
      dir: game,
      gameId: 'toy-harbor',
      marker: { state: 'found', file: MARKER_FILE },
      stage: null,
      placeId: null,
      notes: { human: 1, agent: 0 },
      tools: { files: ['wally.toml'], more: 0 },
    });
    expect(kept()).toEqual([]);
    expect(roblox.state(projectId).on).toBe(false);
    expect((await games.status(projectId)).info!.checks).toEqual([]);

    expect(await turnOn()).toMatchObject({ on: true, gameId: 'toy-harbor', refused: null });
    expect(roblox.state(projectId).cannot.join(' ')).toContain('Studio');
    const s = await run();
    expect(s.latest.map((c) => c.state)).not.toContain('failed');
    roblox.disable(projectId);
    expect(everything()).toEqual(before);
    expect(told).toEqual([projectId, projectId]);
  });

  it('checks the game and holds as proof while it is on, and neither once it is off', async () => {
    const chat = store.createChat(projectId, 'Builder', 'claude').id;
    await turnOn();
    await games.proof(chat, {
      action: 'ask',
      title: 'Boats',
      asks: [
        { what: 'It lints', by: 'run', checks: ['lint'] },
        { what: 'It starts', by: 'run', checks: ['start'] },
      ],
    });
    const points = async () => (await games.proofs.views(projectId))[0]!.points.map((p) => p.state);
    expect(checksWords(await games.status(projectId)).text).toBe('Not checked yet');
    const s = await run(['lint', 'preflight']);
    expect(checksWords(s)).toEqual({ text: "The files checked so far pass. It wasn't played", tone: 'ok' });
    // Nothing that reads files stands for a game that ran.
    expect(await points()).toEqual(['holds', 'skipped']);

    expect(roblox.disable(projectId)).toMatchObject({ on: false, gameId: 'toy-harbor', refused: null, cannot: [] });
    const off = await games.status(projectId);
    expect(off.info!.checks).toEqual([]);
    expect(off.latest).toEqual([]);
    expect(checksWords(off).text).toBe('Roblox checks are off for this project');
    expect(await points()).toEqual(['skipped', 'skipped']);
    await expect(games.run(projectId)).rejects.toThrow();

    // The same game once more: what was found of it then still stands.
    await turnOn();
    expect(await points()).toEqual(['holds', 'skipped']);
  });

  it('is a yes for one project only', async () => {
    await turnOn();
    const other = path.join(root, 'Other');
    makeGame(other, 'other-game');
    const second = store.addProject(other, 'Other').id;
    expect(roblox.state(second).on).toBe(false);
    expect((await games.status(second)).info!.checks).toEqual([]);
  });

  it('finds a game that lies in a folder of the project', async () => {
    const outer = path.join(root, 'Repo');
    makeGame(path.join(outer, 'game'));
    projectId = store.addProject(outer, 'Repo').id;
    expect((await roblox.look(projectId)).dir).toBe(path.join(outer, 'game'));
    expect(await turnOn()).toMatchObject({ on: true, refused: null });
    expect(runState((await run(['lint'])).runs[0]!)).toBe('passed');
  });
});

describe('a yes to what is no longer there', () => {
  it('is refused, and everything stays as it was', async () => {
    const { fingerprint } = await roblox.look(projectId);
    put(MARKER_FILE, marker('other-game'));
    await expect(roblox.enable({ projectId, fingerprint })).rejects.toThrow('changed since you looked');
    expect(kept()).toEqual([]);
    expect(told).toEqual([]);
    const now = await roblox.look(projectId);
    expect(now.gameId).toBe('other-game');
    expect(now.fingerprint).not.toBe(fingerprint);
  });

  it('is refused for the look of another project', async () => {
    const other = path.join(root, 'Other');
    makeGame(other, 'other-game');
    const second = store.addProject(other, 'Other').id;
    const { fingerprint } = await roblox.look(second);
    await expect(roblox.enable({ projectId, fingerprint })).rejects.toThrow('changed since you looked');
    expect(kept()).toEqual([]);
  });

  it("changes nothing when what Nightport kept can't be read", async () => {
    store.setSetting(ROBLOX_SETTING, { from: 'a newer Nightport' });
    expect(roblox.state(projectId)).toMatchObject({ on: false, gameId: null });
    await expect(roblox.look(projectId)).rejects.toThrow('changed nothing');
    expect(() => roblox.disable(projectId)).toThrow('changed nothing');
    expect(store.getSetting(ROBLOX_SETTING, null)).toEqual({ from: 'a newer Nightport' });
  });
});

describe('questions', () => {
  it('asks which place it is, and takes that it stays open', async () => {
    put('default.project.json', PROJECT({ servePlaceIds: [11, 22] }));
    const look = await roblox.look(projectId);
    expect(look).toMatchObject({ status: 'choose', placeId: null });
    expect(look.issues.filter((i) => i.level === 'ask').map((i) => i.code)).toEqual(['several-places']);
    await expect(turnOn()).rejects.toThrow('More than one place');
    await expect(turnOn(undefined, { placeId: 33 })).rejects.toThrow("isn't one of those");
    expect(await turnOn(undefined, { placeId: 22 })).toMatchObject({ on: true, placeId: 22 });
  });

  it('leaves the place unknown when I say so', async () => {
    put('default.project.json', PROJECT({ servePlaceIds: [11, 22] }));
    expect(await turnOn(undefined, { placeId: null })).toMatchObject({ on: true, placeId: null });
  });

  it('asks which of two ids it is, and shows what comes with the one I pick', async () => {
    put('default.project.json', PROJECT({}, false));
    rmSync(path.join(game, MARKER_FILE));
    const entry = (id: string, of: number, stage: string): RobloxRecord => ({
      version: 1,
      projectId: of,
      dir: game,
      on: false,
      gameId: id,
      idFrom: 'new',
      name: 'Toy Harbor',
      placeId: null,
      stage,
      adoptedAt: '2026-12-29T00:00:00.000Z',
      updatedAt: '2026-12-29T00:00:00.000Z',
    });
    store.setSetting(ROBLOX_SETTING, [entry('old-harbor', 98, 'idea'), entry('new-harbor', 99, 'slice')]);
    const look = await roblox.look(projectId);
    expect(look).toMatchObject({ status: 'choose', gameId: null, ids: ['old-harbor', 'new-harbor'] });
    await expect(turnOn()).rejects.toThrow('more than one game id');
    const picked = await roblox.look(projectId, 'new-harbor');
    expect(picked).toMatchObject({ status: 'ready', useId: 'new-harbor', gameId: 'new-harbor', stage: 'slice' });
    // A yes to one look is none to the other.
    await expect(roblox.enable({ projectId, fingerprint: look.fingerprint, useId: 'new-harbor' })).rejects.toThrow(
      'changed since you looked',
    );
    expect(await turnOn('new-harbor')).toMatchObject({ on: true, gameId: 'new-harbor', stage: 'slice' });
  });

  it('asks before a game that had an id gets a new one', async () => {
    rmSync(path.join(game, MARKER_FILE));
    expect((await roblox.look(projectId)).issues.filter((i) => i.level === 'ask').map((i) => i.code)).toEqual([
      'id-unknown',
    ]);
    await expect(turnOn()).rejects.toThrow('that file is gone');
    const s = await turnOn(undefined, { newId: true });
    expect(s).toMatchObject({ on: true, refused: null });
    expect(s.gameId).toMatch(/^toy-harbor-/);
  });

  it('says what is in the way for a folder that is no Roblox game', async () => {
    rmSync(path.join(game, 'default.project.json'));
    games.checks.lookAgain();
    const look = await roblox.look(projectId);
    expect(look.status).toBe('blocked');
    expect(look.issues[0]!.text).toContain("isn't a Rojo project");
    await expect(turnOn()).rejects.toThrow("isn't a Rojo project");
  });
});

describe('when the game is another one now', () => {
  const words = async () => checksWords(await games.status(projectId));

  it('says so, checks nothing, and a new yes to that marker is not given', async () => {
    await turnOn();
    await run(['lint']);
    put(MARKER_FILE, marker('other-game'));
    expect(roblox.state(projectId)).toMatchObject({ on: true, refused: expect.stringContaining('other-game') });
    expect(await words()).toEqual({ text: "This isn't the game you turned on", tone: 'bad' });
    await expect(games.run(projectId)).rejects.toThrow('other-game');
    const look = await roblox.look(projectId);
    expect(look.status).toBe('blocked');
    expect(look.issues.map((i) => i.code)).toContain('identity-changed');
    await expect(turnOn()).rejects.toThrow('Put the marker back');
    put(MARKER_FILE, marker());
    expect(roblox.state(projectId).refused).toBeNull();
    expect((await words()).tone).toBe('ok');
  });

  it('goes on after a new yes when only its marker is gone, and still knows another one', async () => {
    await turnOn();
    rmSync(path.join(game, MARKER_FILE));
    expect(roblox.state(projectId).refused).toContain('is gone');
    const look = await roblox.look(projectId);
    expect(look.gameId).toBe('toy-harbor');
    expect(look.issues.map((i) => i.code)).toContain('marker-gone');
    expect(await turnOn()).toMatchObject({ on: true, gameId: 'toy-harbor', refused: null });
    // Only a chat's copy is excused for the missing file. In the game's own folder Rojo is asked, and says what it says.
    const compile = (await games.status(projectId)).info!.checks.find((c) => c.id === 'compile');
    expect(compile!.blocked).toBeNull();
    put(MARKER_FILE, marker('other-game'));
    expect(roblox.state(projectId).refused).toContain('other-game');
    // Once its own marker is back it is needed again.
    put(MARKER_FILE, marker());
    await turnOn();
    expect(kept()[0]!.idFrom).toBe('marker');
  });

  it('wants a new yes for another folder', async () => {
    await turnOn();
    const next = path.join(root, 'Moved');
    renameSync(game, next);
    game = next;
    db.prepare('UPDATE projects SET path = ? WHERE id = ?').run(next, projectId);
    games.checks.lookAgain();
    expect(roblox.state(projectId).refused).toContain('in another folder now');
    const look = await roblox.look(projectId);
    expect(look.dir).toBe(next);
    expect(look.issues.map((i) => i.code)).toContain('moved');
    expect(await turnOn()).toMatchObject({ on: true, gameId: 'toy-harbor', refused: null });
  });
});

describe("a chat's own copy, without the marker git leaves out", () => {
  it('reads the scripts there, and says that no place can be made of it instead of passing or failing it', async () => {
    await turnOn();
    const chat = store.createChat(projectId, 'Builder', 'claude').id;
    copy = path.join(root, 'copy');
    git('worktree', 'add', '-q', '-b', 'work', copy);
    expect(existsSync(path.join(copy, MARKER_FILE))).toBe(false);
    const start = async (dir: string, own: boolean): Promise<GameRun> => {
      const { id } = await games.checks.start({ projectId, chatId: chat, dir, copy: !own, asked: 'chat' });
      return (await games.checks.wait(id, 60_000))!;
    };
    const ids: GameCheckId[] = ['compile', 'types', 'lint', 'format'];
    const states = (r: GameRun) => ids.map((id) => r.checks.find((c) => c.id === id)?.state ?? 'left out');
    // Luau's own types come only from the shared tools folder, which is Windows'.
    const types = process.platform === 'win32' ? 'passed' : 'left out';
    expect(states(await start(game, true))).toEqual(['passed', types, 'passed', 'passed']);
    expect(states(await start(copy, false))).toEqual(['left out', 'left out', 'passed', 'passed']);
    const said = (await games.checks.info(copy, '', projectId))!.checks;
    for (const id of ['compile', 'types'] as const)
      expect(said.find((c) => c.id === id)!.blocked).toContain(
        id === 'compile' || types === 'passed' ? `git left ${MARKER_FILE} out of it` : '',
      );
    const { id } = await games.checks.start({
      projectId,
      chatId: chat,
      dir: copy,
      copy: true,
      asked: 'chat',
      ids: ['compile'],
    });
    expect((await games.checks.wait(id, 60_000))!.checks[0]).toMatchObject({
      state: 'blocked',
      summary: expect.stringContaining("In the project's own folder it can"),
    });
  }, 90_000);
});
