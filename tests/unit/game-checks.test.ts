// A game project's checks: found from its files, run one after another, kept, and sent back to the chat that broke
// something. A script stands in for the engine.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectGame } from '../../electron/games/detect';
import { type EngineLook, findEngine, registryValues } from '../../electron/games/engines';
import { checksForChange, GameLoop, MAX_TRIES } from '../../electron/games/loop';
import {
  batch,
  blueprintList,
  checksFor,
  commandFor,
  editorTarget,
  ownTests,
  TEST_FILTER,
  unityFilter,
} from '../../electron/games/plan';
import { GameChecks } from '../../electron/games/runner';
import { changedSince, standing } from '../../electron/games/state';
import { gameRunArgs, gameStateArgs, logText, runText } from '../../electron/games/tools';
import { runGit } from '../../electron/git';
import type { GameRun } from '../../electron/shared/game';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';

let dir: string;
let game: string;
let db: DatabaseSync | null = null;
let checks: GameChecks | null = null;

const put = (file: string, text = 'x') => {
  const full = path.join(game, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, text);
};
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: game, stdio: 'pipe' });

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'np-game-'));
  game = path.join(dir, 'Probe');
  put(
    'Probe.uproject',
    JSON.stringify({
      EngineAssociation: '5.9',
      Modules: [{ Name: 'Probe' }],
      Plugins: [{ Name: 'OpenXR', Enabled: true }],
      TargetPlatforms: ['Android', 'Windows'],
    }),
  );
  put('Source/ProbeEditor.Target.cs');
  put(
    'Source/Probe/ProbeTests.cpp',
    'IMPLEMENT_SIMPLE_AUTOMATION_TEST(FAdds, "Probe.Math.Adds", EAutomationTestFlags::EditorContext)',
  );
  put('Content/BP_Door.uasset');
  put('Content/Props/BP_Key.uasset');
});
afterEach(() => {
  checks?.dispose();
  checks = null;
  db?.close();
  db = null;
  rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});

describe('finding the game', () => {
  it('reads an Unreal project, also one folder down', () => {
    const found = detectGame(dir)!;
    expect(found).toMatchObject({
      engine: 'unreal',
      name: 'Probe',
      version: '5.9',
      vr: true,
      android: true,
      code: true,
    });
    expect(found.tests).toEqual(['Probe']);
    expect(detectGame(game)!.dir).toBe(game);
  });
  it('knows Unity, Godot and Roblox, and says nothing of other folders', () => {
    const at = (name: string, files: Record<string, string>) => {
      const d = path.join(dir, 'other', name);
      for (const [f, t] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(d, f)), { recursive: true });
        writeFileSync(path.join(d, f), t);
      }
      return detectGame(d);
    };
    expect(
      at('u', {
        'ProjectSettings/ProjectVersion.txt': 'm_EditorVersion: 6000.6.9f1\n',
        'Assets/a.cs': '',
        'Packages/manifest.json': '{"dependencies":{"com.unity.test-framework":"1.5"}}',
      }),
    ).toMatchObject({ engine: 'unity', version: '6000.6.9f1', tests: ['tests'] });
    // The version leads to the program that is started, so a project can't put a path there.
    expect(
      at('evil', {
        'ProjectSettings/ProjectVersion.txt': 'm_EditorVersion: ../../../Games/evil\n',
        'Assets/a.cs': '',
      }),
    ).toMatchObject({ engine: 'unity', version: null });
    expect(at('g', { 'project.godot': 'config/name="Hop"\nconfig/features=PackedStringArray("4.7")\n' })).toMatchObject(
      {
        engine: 'godot',
        name: 'Hop',
        version: '4.7',
      },
    );
    expect(at('r', { 'default.project.json': '{"name":"Obby","tree":{"$className":"DataModel"}}' })).toMatchObject({
      engine: 'roblox',
    });
    expect(at('web', { 'package.json': '{}' })).toBeNull();
  });
});

describe('finding the engine', () => {
  const look = (o: Partial<EngineLook>): EngineLook => ({
    platform: 'win32',
    env: {},
    there: () => false,
    read: () => '',
    list: () => [],
    registry: async () => ({}),
    onPath: () => null,
    ...o,
  });
  it('reads what reg prints', () => {
    expect(registryValues('\r\nHKEY_LOCAL_MACHINE\\X\r\n    InstalledDirectory    REG_SZ    D:\\UE 5.9\r\n')).toEqual({
      InstalledDirectory: 'D:\\UE 5.9',
    });
  });
  it.runIf(process.platform === 'win32')('takes the version the game asks for, and no other', async () => {
    const found = detectGame(game)!;
    const l = look({
      registry: async (k): Promise<Record<string, string>> =>
        k.endsWith('\\5.9') ? { InstalledDirectory: 'D:\\UE' } : {},
      there: (f) => f === 'D:\\UE\\Engine\\Binaries\\Win64\\UnrealEditor-Cmd.exe',
    });
    expect((await findEngine(found, l))?.root).toBe('D:\\UE');
    expect(await findEngine({ ...found, version: '5.8' }, l)).toBeNull();
  });
});

describe('what is run', () => {
  const tools = { root: 'D:\\UE 5', editor: 'D:\\UE 5\\Engine\\Binaries\\Win64\\UnrealEditor-Cmd.exe' };
  it('asks for the own tests by their start, so the engine keeps its own out', () => {
    const c = commandFor(detectGame(game)!, tools, 'tests', { out: 'D:\\out', tests: '', platform: 'win32' });
    expect(c.minutes).toBe(180);
    expect(c.args).toContain('-ExecCmds=Automation RunTests StartsWith:Probe;Quit');
    expect(ownTests(detectGame(game)!)).toBe('StartsWith:Probe');
  });
  it('never lets a test filter become another console command', () => {
    for (const bad of ['A;Quit', 'A" -x', 'A\nB', 'A|B', '%PATH%']) expect(TEST_FILTER.test(bad)).toBe(false);
    expect(() =>
      commandFor(detectGame(game)!, tools, 'tests', { out: 'D:\\out', tests: 'A;Quit', platform: 'win32' }),
    ).toThrow(/filter/);
  });
  it('hands Unity its own kind of filter, for edit and play mode', () => {
    const unity = { ...detectGame(game)!, engine: 'unity' as const };
    const args = (id: 'tests' | 'playtests', tests: string) =>
      commandFor(unity, tools, id, { out: path.join('D:', 'out'), tests, platform: 'win32' }).args;
    for (const [id, mode] of [
      ['tests', 'EditMode'],
      ['playtests', 'PlayMode'],
    ] as const)
      expect(args(id, 'Tidy+World')).toEqual([
        ...['-batchmode', '-nographics', '-projectPath', unity.dir, '-logFile', '-', '-runTests'],
        ...['-testPlatform', mode, '-testResults', path.join('D:', 'out', `${id}.xml`), '-testFilter', 'Tidy;World'],
      ]);
    for (const none of ['', '  ']) expect(args('tests', none)).not.toContain('-testFilter');
    // Unreal hears it as it was written.
    const unreal = commandFor(detectGame(game)!, tools, 'tests', { out: 'D:\\out', tests: 'Tidy+World' });
    expect(unreal.args).toContain('-ExecCmds=Automation RunTests Tidy+World;Quit');
  });
  it("keeps what a filter means in Unity's words", () => {
    // Nearly every filter a project has is one name.
    expect(unityFilter('PlayerTests')).toBe('PlayerTests');
    expect(unityFilter('Game.Player')).toBe('Game\\.Player');
    expect(unityFilter('StartsWith:Game.Tidy + World')).toBe('^Game\\.Tidy;World');
    // A value that begins with - is no value to Unity, which then runs everything.
    expect(unityFilter('-Odd')).toBe('\\-Odd');
    for (const bad of ['Group:Smoke', 'Tidy+Filter:Product', 'StartsWith:', '+', 'A;B', 'A|B'])
      expect(() => unityFilter(bad), bad).toThrow();
    const picked = ['Game.Tidy.Stacks', 'Old.Game.Tidy', 'Game.World.Loads', 'GameXTidy.No', 'Game.Combat.Hits'].filter(
      (t) =>
        unityFilter('StartsWith:Game.Tidy+World')
          .split(';')
          .some((r) => new RegExp(r).test(t)),
    );
    expect(picked).toEqual(['Game.Tidy.Stacks', 'Game.World.Loads']);
  });
  it('quotes a batch file for cmd.exe, and refuses what cmd would misread', () => {
    const b = batch('C:\\Program Files\\UE & Co\\Build.bat', ['ProbeEditor', '-Project=D:\\My Game\\P.uproject'], {
      SystemRoot: 'C:\\Windows',
    });
    expect(b.args.at(-1)).toBe(
      '""C:\\Program Files\\UE & Co\\Build.bat" ProbeEditor "-Project=D:\\My Game\\P.uproject""',
    );
    expect(b.verbatim).toBe(true);
    expect(() => batch('C:\\100%\\Build.bat', [])).toThrow(/%/);
  });
  it('builds the target that is there', () => {
    const found = detectGame(game)!;
    expect(editorTarget(found)).toBe('ProbeEditor');
    expect(editorTarget(found, () => ['Hunt.Target.cs', 'HuntEditor.Target.cs'])).toBe('HuntEditor');
  });
  it('lists the own assets as the engine names them', () => {
    put('Plugins/Tools/Kit/Kit.uplugin', '{}');
    put('Plugins/Tools/Kit/Content/BP_Kit.uasset');
    put('Content/__ExternalActors__/L/1.uasset');
    const found = detectGame(game)!;
    expect(blueprintList(found)!.sort()).toEqual([
      '/Game/BP_Door.BP_Door',
      '/Game/Props/BP_Key.BP_Key',
      '/Kit/BP_Kit.BP_Kit',
    ]);
    expect(blueprintList(found, ['Content/Props/BP_Key.uasset'])).toEqual(['/Game/Props/BP_Key.BP_Key']);
    put('Content/BP_Tür.uasset');
    expect(blueprintList(found)).toBeNull();
  });
  it('says why a check is out of reach', () => {
    const all = checksFor(detectGame(game)!, null);
    expect(all.every((c) => c.blocked?.includes("isn't on this computer"))).toBe(true);
  });
  it('finds tests in any file of the game, and runs the ones I name without finding any', () => {
    rmSync(path.join(game, 'Source'), { recursive: true });
    const tools = { root: 'x', editor: 'y' };
    const blocked = (filter?: string) =>
      checksFor(detectGame(game)!, tools, filter).find((c) => c.id === 'tests')!.blocked;
    put('Source/Hunt/Combat.cpp', '');
    expect(blocked()).toMatch(/no automation tests/);
    expect(blocked('Hunt.Combat')).toBeNull();
    put('Source/Hunt/Combat.cpp', 'IMPLEMENT_SIMPLE_AUTOMATION_TEST(FHits, "Hunt.Combat.Hits", 0)');
    expect(detectGame(game)!.tests).toEqual(['Hunt']);
    expect(blocked()).toBeNull();
  });
});

describe('a run', () => {
  let ended: GameRun[];
  let projectId: number;
  let store: Store;
  const make = () =>
    new GameChecks({
      db: db!,
      logs: path.join(dir, 'logs'),
      look: {
        platform: process.platform,
        env: {},
        there: () => false,
        read: () => '',
        list: () => [],
        registry: async () => ({}),
        onPath: () => null,
      },
      git: (cwd, args) => runGit(args, { cwd }),
      picked: () => null,
      testsOf: () => '',
      changed: () => undefined,
      ended: (r) => ended.push(r),
      fake: { node: process.execPath, script: path.resolve('tests/fixtures/fake-engine.mjs') },
      log: () => undefined,
    });
  beforeEach(() => {
    db = openDatabase(path.join(dir, 'n.db'));
    store = new Store(db);
    projectId = store.addProject(game, 'Probe').id;
    ended = [];
    checks = make();
    git('init', '-q');
    git('add', '.');
    git('commit', '-qm', 'one');
  });
  const run = async (more: Partial<Parameters<GameChecks['start']>[0]> = {}) => {
    const r = await checks!.start({ projectId, chatId: null, dir: game, copy: false, asked: 'me', ...more });
    return (await checks!.wait(r.id, 30_000))!;
  };

  it('runs everything but the package, and keeps what was found', async () => {
    const r = await run();
    expect(r.checks.map((c) => [c.id, c.state, c.summary])).toEqual([
      ['compile', 'passed', 'The code builds'],
      ['blueprints', 'passed', '2 Blueprints compile'],
      ['data', 'passed', '3 assets looked at, nothing wrong'],
      ['tests', 'passed', '1 test passed'],
      ['sizes', 'passed', '2 assets looked at, 1 heavy'],
    ]);
    expect(readdirSync(path.join(game, 'Saved')).filter((f) => f.startsWith('Nightport'))).toEqual([]);
    expect(checks!.run(r.id)).toEqual(r);
    expect(checks!.logOf(r.id, 'data')!.text).toContain('Starting to validate');
    expect(ended).toHaveLength(1);
  });
  it.runIf(process.platform === 'win32')('writes nothing through a Saved folder that is a link', async () => {
    const other = path.join(dir, 'elsewhere');
    mkdirSync(other);
    rmSync(path.join(game, 'Saved'), { recursive: true, force: true });
    symlinkSync(other, path.join(game, 'Saved'), 'junction');
    let seen = 0;
    const watch = setInterval(() => (seen += readdirSync(other).length), 5);
    const r = await run({ ids: ['blueprints'] });
    clearInterval(watch);
    expect(r.checks[0]!.state).toBe('passed');
    expect(seen).toBe(0);
  });
  it('stops at code that does not compile', async () => {
    put('Source/Probe/BROKEN');
    const r = await run();
    expect(r.checks.map((c) => c.state)).toEqual(['failed', 'blocked', 'blocked', 'blocked', 'passed']);
    expect(runText(r)).toContain("Source/Probe/Player.cpp:12 error: C2065: 'Stamina': undeclared identifier");
  });
  it('knows what changed since, a commit of the same files not counted', async () => {
    put('Source/Probe/Player.cpp', 'one');
    const r = await run({ ids: ['compile'] });
    expect(await checks!.changedSince(r.id, game)).toEqual([]);
    git('add', '.');
    git('commit', '-qm', 'two');
    expect(await checks!.changedSince(r.id, game)).toEqual([]);
    put('Source/Probe/Player.cpp', 'two!');
    put('Content/BP_New.uasset');
    put('Saved/x.log');
    put('README.md');
    expect(await checks!.changedSince(r.id, game)).toEqual(['Content/BP_New.uasset', 'Source/Probe/Player.cpp']);
  });
  it('stops, and ends what it started', async () => {
    put('Source/Probe/SLOW');
    const r = await checks!.start({ projectId, chatId: null, dir: game, copy: false, asked: 'me' });
    await expect(checks!.start({ projectId, chatId: null, dir: game, copy: false, asked: 'me' })).rejects.toThrow(
      /running already/,
    );
    let released = false;
    const idle = checks!.whenIdle().then(() => {
      released = true;
    });
    await new Promise((s) => setTimeout(s, 700));
    expect(released).toBe(false);
    checks!.stop(r.id);
    await idle;
    expect(checks!.running()).toBeNull();
    const done = (await checks!.wait(r.id, 15_000))!;
    expect(done.checks.every((c) => c.state === 'stopped')).toBe(true);
  });
  it('keeps the last full pass apart from later picks, and a failure since until the same tests pass', async () => {
    let at = 1000;
    const ran = (state: string, filter: string, more = {}) => {
      const result = { id: 'tests', title: 'Tests', state, startedAt: ++at, problems: [], more: 0 };
      const some = filter && state === 'passed' ? { partly: true } : {};
      const said = { filter, passed: state === 'passed' ? 2 : 0, left: 0, unmatched: [], ...more };
      db!
        .prepare(
          'INSERT INTO game_runs (id, project_id, asked, started_at, ended_at, checks) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(`r${at}`, projectId, 'me', at, at, JSON.stringify([{ ...result, ...some, ran: said }]));
      return `r${at}`;
    };
    const now = () => {
      const l = checks!.latest(projectId, null)[0]!;
      return { newest: l.runId, full: l.full?.runId ?? null, failed: l.failed?.runId ?? null };
    };
    const some = ran('passed', 'Tidy');
    expect(now()).toEqual({ newest: some, full: null, failed: null });
    ran('failed', 'Combat');
    const full = ran('passed', '');
    const pick = ran('passed', 'Tidy');
    expect(now()).toEqual({ newest: pick, full, failed: null });
    const failed = ran('failed', 'Combat');
    expect(now()).toEqual({ newest: failed, full, failed });
    let newest = ran('passed', 'Tidy');
    expect(now()).toEqual({ newest, full, failed });
    newest = ran('passed', 'Combat', { left: 1 });
    expect(now()).toEqual({ newest, full, failed });
    newest = ran('passed', 'Combat');
    expect(now()).toEqual({ newest, full, failed: null });
  });
  it('marks a run the app was closed in', async () => {
    db!
      .prepare('INSERT INTO game_runs (id, project_id, asked, started_at, checks) VALUES (?, ?, ?, ?, ?)')
      .run(
        'a',
        projectId,
        'me',
        5,
        JSON.stringify([{ id: 'compile', title: 'Compile', state: 'running', problems: [], more: 0 }]),
      );
    const again = make();
    expect(again.run('a')!.checks[0]).toMatchObject({ state: 'stopped', summary: 'Nightport was closed meanwhile' });
    again.dispose();
  });

  describe('after a turn', () => {
    let chatId: number;
    let sent: string[];
    let notes: string[];
    let tells: string[];
    let on: boolean;
    let shared: boolean;
    let filter: string;
    let loop: GameLoop;
    const turn = async () => {
      const before = ended.length;
      await loop.turnEnded(chatId, false);
      const going = checks!.runningIn(game);
      if (going) await checks!.wait(going.id, 30_000);
      for (const r of ended.slice(before)) loop.ended(r);
    };
    beforeEach(() => {
      chatId = store.createChat(projectId, 'Builder', 'claude').id;
      sent = [];
      notes = [];
      tells = [];
      on = true;
      shared = false;
      filter = '';
      loop = new GameLoop({
        games: checks!,
        on: () => on,
        where: () => ({ projectId, dir: game, copy: false }),
        tests: () => filter,
        shared: () => shared,
        send: (_, t) => sent.push(t),
        note: (_, t) => notes.push(t),
        tell: (_, t) => tells.push(t),
        log: () => undefined,
      });
    });

    it('lets only the latest builder start checks if both turns finish before git answers', async () => {
      const next = store.createChat(projectId, 'Next builder', 'claude').id;
      const changes = vi.spyOn(checks!, 'changedNow');
      let first!: (files: string[]) => void;
      let second!: (files: string[]) => void;
      changes
        .mockReturnValueOnce(
          new Promise((resolve) => {
            first = resolve;
          }),
        )
        .mockReturnValueOnce(
          new Promise((resolve) => {
            second = resolve;
          }),
        );
      const earlier = loop.turnEnded(chatId, false);
      await vi.waitFor(() => expect(changes).toHaveBeenCalledTimes(1), { timeout: 10000 });
      const later = loop.turnEnded(next, false);
      await vi.waitFor(() => expect(changes).toHaveBeenCalledTimes(2), { timeout: 10000 });
      first(['Source/Probe/Player.cpp']);
      await earlier;
      const premature = checks!.runningIn(game);
      second(['Source/Probe/Player.cpp']);
      await later;
      const going = checks!.runningIn(game);
      if (going) await checks!.wait(going.id, 30_000);
      expect(premature).toBeNull();
      expect(ended.map((r) => r.chatId)).toEqual([next]);
    });
    it('says nothing when the game did not change, is off, or another chat works there too', async () => {
      await turn();
      put('Source/Probe/BROKEN');
      on = false;
      await turn();
      on = true;
      shared = true;
      await turn();
      expect(ended).toHaveLength(0);
    });
    it('sends the errors back, at most a few times, until I write again', async () => {
      put('Source/Probe/BROKEN');
      for (let i = 0; i < MAX_TRIES + 2; i++) {
        put('Source/Probe/Player.cpp', `try ${'x'.repeat(i)}`);
        await turn();
      }
      expect(sent).toHaveLength(MAX_TRIES - 1);
      expect(sent[0]).toContain('Source/Probe/Player.cpp:12');
      expect(tells).toHaveLength(1);
      expect(ended).toHaveLength(MAX_TRIES);
      loop.wrote(chatId);
      rmSync(path.join(game, 'Source/Probe/BROKEN'));
      await turn();
      expect(notes.at(-1)).toMatch(/^Game checks passed: Compile, Tests/);
    });
    it('does not go round again when the chat changed nothing', async () => {
      put('Source/Probe/BROKEN');
      await turn();
      await turn();
      expect(ended).toHaveLength(1);
    });
    it("counts the rounds of a chat that waited for its own checks, so it can't go on for ever", async () => {
      put('Source/Probe/BROKEN');
      const r = await run({ asked: 'auto', chatId, ids: ['compile'] });
      for (let i = 0; i < MAX_TRIES; i++) {
        loop.owes(r.id, chatId);
        loop.ended(r);
      }
      // Each time it hears the result once, and then I am told that it stopped.
      expect(sent.every((t) => t.includes('you waited for'))).toBe(true);
      expect(sent).toHaveLength(MAX_TRIES);
      expect(tells).toHaveLength(1);
      put('Source/Probe/Player.cpp', 'again');
      await turn();
      expect(ended).toHaveLength(1);
    });
    it('runs the tests my own filter names, though none are found in the files', async () => {
      rmSync(path.join(game, 'Source/Probe/ProbeTests.cpp'));
      put('Source/Probe/Player.cpp', 'new');
      filter = 'Elsewhere.Suite';
      await turn();
      expect(ended[0]!.checks.map((c) => c.id)).toEqual(['compile', 'tests']);
    });
    it('looks at the changed Blueprints alone', async () => {
      put('Content/BP_Door.uasset', 'new');
      await turn();
      expect(ended[0]!.checks.map((c) => [c.id, c.summary])).toEqual([
        ['blueprints', '1 Blueprint compiles, of the changed ones'],
      ]);
    });
    it('tells a chat whose tool stopped waiting', async () => {
      const r = await run({ asked: 'chat', chatId, ids: ['compile'] });
      loop.owes(r.id, chatId);
      loop.ended(r);
      expect(sent[0]).toContain('The checks passed.');
    });
    it('tells everyone who waited, and still sends the errors of a change back', async () => {
      put('Source/Probe/BROKEN');
      const r = await run({ asked: 'auto', chatId, ids: ['compile'] });
      loop.owes(r.id, chatId + 1);
      loop.owes(r.id, chatId + 2);
      loop.ended(r);
      expect(sent.map((t) => t.includes('you waited for'))).toEqual([true, true, false]);
      expect(sent[2]).toContain('round 1 of');
      // The chat that made the change waited itself: once is enough.
      loop.owes(r.id, chatId);
      loop.ended(r);
      expect(sent).toHaveLength(4);
    });
  });
});

describe('what changed since', () => {
  it("can't be told when there was more than it remembers", async () => {
    const many = Array.from({ length: 5001 }, (_, i) => `?? Assets/${i}.cs`).join('\0');
    const git = async (_: string, args: string[]) => ({ error: null, stdout: args[0] === 'status' ? many : '' });
    const now = (await standing(git, dir))!;
    expect(now.cut).toBe(true);
    expect(await changedSince(git, dir, now)).toBeNull();
    expect(await changedSince(git, dir, { head: null, dirty: {} })).toBeNull();
  });
});

describe('the tools', () => {
  it('take only what they know', () => {
    expect(gameRunArgs({ checks: ['compile', 'compile'], tests: ' Probe.Math ' })).toEqual({
      checks: ['compile'],
      tests: 'Probe.Math',
    });
    expect(() => gameRunArgs({ checks: ['rm'] })).toThrow();
    expect(() => gameRunArgs({ tests: 'a;b' })).toThrow();
    expect(() => gameStateArgs({ log: 'x' })).toThrow();
  });
  it('find lines in a log', () => {
    expect(logText('one\ntwo Error\nthree', 'error')).toBe('two Error');
    expect(logText('one', 'nope')).toContain('No line');
  });
  it('leave the slow checks to me', () => {
    const info = {
      engine: 'unreal' as const,
      name: 'P',
      folder: '',
      version: '5.9',
      installed: true,
      vr: false,
      android: true,
      checks: checksFor(detectGame(game)!, { root: 'x', editor: 'y' }),
    };
    expect(checksForChange(info, ['Source/a.cpp'])).toEqual({ ids: ['compile', 'tests'] });
    expect(checksForChange(info, ['Content/a.uasset']).ids).toEqual(['blueprints']);
    expect(checksForChange(info, ['Content/a.umap']).ids).toEqual([]);
  });
});
