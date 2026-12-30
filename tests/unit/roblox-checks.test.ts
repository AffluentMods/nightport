// A Roblox game's checks on its files, through the runs, results and proofs every other game has. The games are made
// up, git is real, and a script stands in for each tool: what it writes was copied from the real ones (Rojo 7.7.0,
// luau-lsp 1.69.0, Selene 0.33.0, StyLua 2.6.0). With NIGHTPORT_REAL_ROBLOX_TOOLS=1 the last part runs those too.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { zstdCompressSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { detectGame } from '../../electron/games/detect';
import { checksForChange } from '../../electron/games/loop';
import { checksFor, commandFor } from '../../electron/games/plan';
import { readCheck } from '../../electron/games/read';
import { GameChecks } from '../../electron/games/runner';
import { GameService } from '../../electron/games/service';
import { GameStudio } from '../../electron/games/studio';
import { runGit } from '../../electron/git';
import { ROBLOX_SETTING, robloxCapabilities, robloxOn, type RobloxRecord } from '../../electron/roblox/capabilities';
import { isRobloxFile } from '../../electron/roblox/checks';
import { codeOf, otherVersion, parsePins, readTool } from '../../electron/roblox/ci-ladder';
import { tokenizeLuau } from '../../electron/roblox/luau-lexer';
import { auditLuauText } from '../../electron/roblox/place-audit';
import { gameFiles, preflight, SHADOW_LIGHTS } from '../../electron/roblox/preflight';
import { inspectRobloxBinary } from '../../electron/roblox/rbx-binary-reader';
import { MARKER_FILE, readIdentity } from '../../electron/roblox/project';
import { findTool, plainSourcemap, type ToolLook } from '../../electron/roblox/rojo';
import { GAME_CHECK_IDS, type GameCheckId, type GameRun, runState } from '../../electron/shared/game';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';

// Only to see whether they are asked.
vi.mock('../../electron/roblox/rojo', async (original) => {
  const m = await original<typeof import('../../electron/roblox/rojo')>();
  return { ...m, findTool: vi.fn(m.findTool) };
});
vi.mock('../../electron/roblox/project', async (original) => {
  const m = await original<typeof import('../../electron/roblox/project')>();
  return { ...m, readIdentity: vi.fn(m.readIdentity) };
});

/**
 * Stands in for all four. Words in a script say what is wrong with it; it waits while there is a file WAIT, and what is
 * in a file SWAP becomes the game's marker while it works.
 */
const TOOL = String.raw`
import { appendFileSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
const [check, dir, , tool, ...args] = process.argv.slice(2);
const say = (o) => console.log(typeof o === 'string' ? o : JSON.stringify(o));
const has = (f) => existsSync(path.join(dir, f));
appendFileSync(path.join(import.meta.dirname, 'calls.txt'), JSON.stringify({ check, tool, args, cwd: process.cwd() }) + '\n');
while (has('WAIT')) await new Promise((r) => setTimeout(r, 20));
if (args[0] === '--version') {
  say({ rojo: 'Rojo 7.7.0', selene: 'selene 0.33.0', stylua: 'stylua 2.6.0', 'luau-lsp': '1.69.0' }[tool]);
  process.exit(0);
}
if (has('SWAP')) writeFileSync(path.join(dir, '.nightport/NightportMarker.model.json'), readFileSync(path.join(dir, 'SWAP')));
const files = (at) => statSync(at).isDirectory()
  ? readdirSync(at).flatMap((f) => files(path.join(at, f)))
  : /\.luau$/.test(at) ? [at] : [];
const all = args.filter((a) => a.startsWith('./')).flatMap((a) => files(path.join(dir, a)))
  .map((f) => ({ f, name: path.relative(dir, f).replaceAll('/', '\\'), text: readFileSync(f, 'utf8') }));
if (tool === 'rojo') {
  const out = args[args.indexOf('-o') + 1];
  if (readFileSync(path.join(dir, 'default.project.json'), 'utf8').includes('nope')) {
    console.error('[ERROR rojo] Rojo project referred to a file using $path that could not be turned into a Roblox Instance by Rojo.\n        Check that the file exists and is a file type known by Rojo.\n        \n        Project path: ' + dir + '\n        File $path: nope\n');
    process.exit(1);
  }
  if (args[0] === 'sourcemap') {
    const filePaths = [...files(path.join(dir, 'src')), ...(has('ELSEWHERE') ? [readFileSync(path.join(dir, 'ELSEWHERE'), 'utf8')] : [])];
    writeFileSync(out, JSON.stringify({ name: 'Toy', className: 'DataModel', children: [{ name: 'S', className: 'ModuleScript', filePaths: filePaths.map((f) => (path.sep === '\\' ? '//?/' : '') + f.replaceAll('\\', '/')) }] }));
    say('Created sourcemap at ' + out);
  } else {
    say("Building project 'Toy Harbor'");
    if (!has('NO_PLACE')) writeFileSync(out, '<roblox></roblox>');
    say('Built project to build.rbxlx');
  }
} else if (tool === 'selene') {
  if (has('CRASH')) process.exit(0);
  if (readFileSync(path.join(dir, 'selene.toml'), 'utf8').includes('nonsense')) {
    console.error('ERROR: Config file not in correct format: TOML parse error at line 1, column 14');
    process.exit(1);
  }
  let errors = 0, warnings = 0;
  const one = (severity, code, message, filename) => say({ type: 'Diagnostic', severity, code, message, primary_label: { filename, span: { start: 31, start_line: 1, start_column: 21 }, message: '' }, notes: [], secondary_labels: [] });
  for (const { name, text } of all) {
    if (text.includes('LINT_ERROR')) errors++, one('Error', 'undefined_variable', 'gmae is not defined', name);
    if (text.includes('LINT_WARNING')) warnings++, one('Warning', 'unused_variable', 'unused is assigned a value, but never used', name);
  }
  say({ type: 'Summary', errors, warnings, parse_errors: 0 });
  process.exit(errors + warnings ? 1 : 0);
} else if (tool === 'stylua') {
  let bad = false;
  for (const { name, text } of all) {
    if (text.includes('UNFORMATTED')) (bad = true), say({ file: './' + name, mismatches: [{ original_start_line: 3, original_end_line: 4 }] });
    // The real one ends well after this.
    if (text.includes('= =')) console.error(JSON.stringify([{ filename: './' + name, location: { start_line: 1 }, message: 'unexpected token, expected an expression', type: 'parse_error' }]));
  }
  process.exit(bad ? 1 : 0);
} else {
  console.error('[INFO] Loading definitions file: @roblox - globalTypes.d.luau');
  console.error('[WARN] client does not allow didChangeWatchedFiles registration');
  let bad = false;
  for (const { f, name, text } of all) {
    if (text.includes('TYPE_ERROR')) (bad = true), console.error(f.replace(/^[A-Z]:/, (d) => d.toLowerCase()) + " [game/ServerScriptService/Server/Main](5,20): TypeError: Expected this to be 'number', but got 'string'");
    if (text.includes('TYPE_LINT')) (bad = true), console.error(name.replaceAll('\\', '/') + "(3,7): LocalUnused: Variable 'unused' is never used; prefix with '_' to silence");
    if (text.includes('LSP_ODD')) (bad = true), console.error('something nobody knows');
  }
  process.exit(bad ? 1 : 0);
}
`;

const PROJECT = (at = 'src/shared') =>
  JSON.stringify({
    name: 'Toy Harbor',
    tree: {
      $className: 'DataModel',
      ServerScriptService: { $className: 'ServerScriptService', Server: { $path: 'src/server' } },
      ReplicatedStorage: {
        $className: 'ReplicatedStorage',
        Shared: { $path: at },
        NightportMarker: { $path: MARKER_FILE },
      },
    },
  });
/** The way WeldBox writes it. */
const marker = (id = 'toy-harbor', more = '') =>
  `{ "className": "Configuration", "attributes": { "GameId": "${id}", "GameName": "Toy Harbor"${more} } }\n`;
const BOAT =
  '--!strict\nlocal Boat = {}\n\nfunction Boat.speed(n: number): number\n\treturn n * 2\nend\n\nreturn Boat\n';
const MAIN = '--!strict\nprint("The harbor is open")\n';
const STATIC: GameCheckId[] = ['compile', 'types', 'lint', 'format', 'preflight'];
const NONE = 'This game has no check Nightport can run.';

let root: string;
let game: string;
let tools: string;
let db: DatabaseSync;
let store: Store;
let projectId: number;
let checks: GameChecks;
let look: ToolLook;

const put = (file: string, text = 'x') => {
  const full = path.join(game, file);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, text);
};
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: game, stdio: 'pipe' });
interface Call {
  check: string;
  tool: string;
  args: string[];
  cwd: string;
}
const calls = (): Call[] => {
  const file = path.join(root, 'calls.txt');
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as Call);
};
const adopt = (on = true, change: Partial<RobloxRecord> = {}) =>
  store.setSetting(ROBLOX_SETTING, [
    {
      version: 1,
      projectId,
      dir: game,
      on,
      gameId: 'toy-harbor',
      idFrom: 'marker',
      name: 'Toy Harbor',
      placeId: null,
      stage: null,
      adoptedAt: '2026-12-29T00:00:00.000Z',
      updatedAt: '2026-12-29T00:00:00.000Z',
      ...change,
    },
  ]);

const makeChecks = (fake = true) =>
  new GameChecks({
    db,
    logs: path.join(root, 'logs'),
    look: { ...look, read: () => '', list: () => [], registry: async () => ({}), onPath: () => null },
    git: (cwd, args) => runGit(args, { cwd }),
    picked: () => null,
    testsOf: () => '',
    roblox: (id) => {
      const record = robloxOn(store, id);
      return record && { record, dir: store.getProject(id).path };
    },
    changed: () => undefined,
    ended: () => undefined,
    fake: fake ? { node: process.execPath, script: path.join(root, 'tool.mjs') } : null,
    log: () => undefined,
  });
const info = () => checks.info(game, '', projectId);
const why = async (id: GameCheckId) => {
  checks.lookAgain();
  return (await info())!.checks.find((c) => c.id === id)!.blocked;
};
const start = (ids?: GameCheckId[], at = checks) => {
  at.lookAgain();
  return at.start({ projectId, chatId: null, dir: game, copy: false, asked: 'me', ...(ids ? { ids } : {}) });
};
const run = async (ids?: GameCheckId[]): Promise<GameRun> => (await checks.wait((await start(ids)).id, 30_000))!;
const one = async (id: GameCheckId) => (await run([id])).checks[0]!;
const answered = () =>
  checks
    .latest(projectId, null)
    .map((l) => l.result.id)
    .sort();
const inGame = () =>
  readdirSync(game, { recursive: true })
    .map(String)
    .filter((f) => !f.startsWith('.git'))
    .sort();

beforeEach(() => {
  // The way adoption keeps a folder: by its real name.
  root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'np-roblox-checks-')));
  game = path.join(root, 'Toy Harbor');
  const local = path.join(root, 'local');
  tools = path.join(local, 'AffluentLabs', 'roblox-tools');
  mkdirSync(tools, { recursive: true });
  // Under both names: the service asks this computer which system it is.
  for (const n of ['rojo', 'selene', 'stylua', 'luau-lsp'])
    for (const f of [n, `${n}.exe`]) writeFileSync(path.join(tools, f), 'not a program');
  writeFileSync(path.join(tools, 'globalTypes.d.luau'), '');
  writeFileSync(path.join(root, 'tool.mjs'), TOOL);
  put('default.project.json', PROJECT());
  // WeldBox keeps it out of git.
  put('.gitignore', '.nightport/\n');
  put(MARKER_FILE, marker());
  put('selene.toml', 'std = "roblox"\n');
  put('stylua.toml', 'indent_type = "Tabs"\n');
  put('src/shared/Boat.luau', BOAT);
  put('src/server/Main.server.luau', MAIN);
  git('init', '-q');
  git('config', 'core.autocrlf', 'false');
  git('add', '.');
  git('commit', '-qm', 'one');
  look = { platform: 'win32', env: { LOCALAPPDATA: local, PATH: '' }, there: existsSync };
  db = openDatabase(':memory:');
  store = new Store(db);
  projectId = store.addProject(game, 'Toy Harbor').id;
  adopt();
  checks = makeChecks();
});
afterEach(async () => {
  rmSync(path.join(game, 'WAIT'), { force: true });
  checks.dispose();
  await checks.whenIdle();
  db.close();
  vi.unstubAllEnvs();
  // A tool that was just ended may hold its files for a moment more.
  await vi.waitFor(() => rmSync(root, { recursive: true, force: true }), { timeout: 8000, interval: 50 });
});

describe('while Roblox support is off', () => {
  it('has no check, looks for no tool and starts nothing', async () => {
    for (const off of [() => store.setSetting(ROBLOX_SETTING, []), () => adopt(false)]) {
      off();
      const there = vi.fn(() => true);
      look = { ...look, there };
      const c = makeChecks();
      expect(await c.info(game, '', projectId)).toMatchObject({ engine: 'roblox', installed: false, checks: [] });
      await expect(start(undefined, c)).rejects.toThrow(NONE);
      await expect(start(['lint'], c)).rejects.toThrow(NONE);
      expect(there).not.toHaveBeenCalled();
      expect(calls()).toEqual([]);
      c.dispose();
    }
  });

  it('is off for whoever asks without saying which project it is for', async () => {
    expect((await checks.info(game))!.checks).toEqual([]);
  });

  it('starts nothing more in a run that was asked for before', async () => {
    put('WAIT');
    const r = await start(['lint', 'format', 'preflight']);
    await vi.waitFor(() => expect(calls()).toHaveLength(1), { timeout: 10_000 });
    adopt(false);
    rmSync(path.join(game, 'WAIT'));
    const done = (await checks.wait(r.id, 20_000))!;
    expect(done.checks.slice(1).map((c) => [c.state, c.summary])).toEqual(
      Array.from({ length: 2 }, () => ['blocked', 'Roblox support is off for this project.']),
    );
    expect(calls().every((c) => c.tool === 'selene')).toBe(true);
  });
});

describe('a game in order', () => {
  it('passes each check, with the version that said so, and writes nothing into its folder', async () => {
    const before = inGame();
    const r = await run();
    expect(r.checks.map((c) => [c.id, c.state, c.summary])).toEqual([
      ['compile', 'passed', 'Rojo puts the place together (Rojo 7.7.0)'],
      ['types', 'passed', 'The types hold (luau-lsp 1.69.0)'],
      ['lint', 'passed', 'Selene finds nothing wrong (Selene 0.33.0)'],
      ['format', 'passed', 'Every script is formatted (StyLua 2.6.0)'],
      ['preflight', 'passed', '3 files read, nothing to look at. Not played in Studio'],
    ]);
    expect(runState(r)).toBe('passed');
    expect(inGame()).toEqual(before);
    // The map and the place go again; the logs stay.
    expect(readdirSync(path.join(root, 'logs', r.id)).sort()).toEqual(STATIC.map((c) => `${c}.log`).sort());
    expect(checks.logOf(r.id, 'types')!.text).toContain('Loading definitions file');
  });

  it("gives the tools only the game's own code, and nothing that reads as an option", async () => {
    put('Packages/Net.luau', 'LINT_ERROR TYPE_ERROR UNFORMATTED');
    put('tests/Boat.test.luau', 'return nil\n');
    put('tools/build.luau', 'LINT_ERROR');
    expect(runState(await run())).toBe('passed');
    const lint = calls().find((c) => c.tool === 'selene' && c.args[0] !== '--version')!;
    expect(lint.args).toEqual(['--display-style=json2', './src/server', './src/shared', './tests']);
    // macOS says its temp folder by another name.
    expect(calls().every((c) => path.basename(c.cwd) === 'Toy Harbor')).toBe(true);
  });

  it('says when the game asks for another version of a tool than the one that ran', async () => {
    put('rokit.toml', '[tools]\nrojo = "rojo-rbx/rojo@7.4.4"\nselene = "Kampfkarren/selene@0.33.0"\n');
    expect(await one('compile')).toMatchObject({
      state: 'passed',
      problems: [{ kind: 'warning', file: 'rokit.toml', text: expect.stringContaining('Rojo 7.4.4, and 7.7.0') }],
    });
    expect((await one('lint')).problems).toEqual([]);
  });
});

describe('a game with something wrong', () => {
  it('fails the check that finds it, by file and line, and still runs the others', async () => {
    put('src/server/Main.server.luau', '-- TYPE_ERROR LINT_ERROR UNFORMATTED\nprint("x")\n');
    put('default.project.json', PROJECT().replace('"tree"', '"note":"nope","tree"'));
    const r = await run();
    const at = (id: GameCheckId) => r.checks.find((c) => c.id === id)!;
    expect(at('compile')).toMatchObject({
      state: 'failed',
      problems: [{ kind: 'error', file: 'default.project.json', text: expect.stringContaining('File $path: nope') }],
    });
    // Without the map nothing can be said of the types: neither good nor bad.
    expect(at('types')).toMatchObject({ state: 'blocked', summary: expect.stringContaining("can't read the project") });
    expect(at('lint')).toMatchObject({
      state: 'failed',
      summary: '1 error (Selene 0.33.0)',
      problems: [{ kind: 'error', file: 'src/server/Main.server.luau', line: 2 }],
    });
    expect(at('format')).toMatchObject({
      state: 'failed',
      problems: [{ file: 'src/server/Main.server.luau', line: 3, text: expect.stringContaining('Not formatted') }],
    });
    expect(at('preflight').state).toBe('passed');
    expect(answered()).toEqual(['compile', 'format', 'lint', 'preflight']);
  });

  it("names a type error by the game's own file, whichever way the tool writes its path", async () => {
    put('src/server/Main.server.luau', '-- TYPE_ERROR TYPE_LINT\n');
    expect(await one('types')).toMatchObject({
      state: 'failed',
      summary: '1 error (luau-lsp 1.69.0)',
      problems: [
        { kind: 'error', file: 'src/server/Main.server.luau', line: 5 },
        { kind: 'warning', file: 'src/server/Main.server.luau', line: 3 },
      ],
    });
  });

  it('lets lints alone pass, and says how many', async () => {
    put('src/server/Main.server.luau', '-- TYPE_LINT LINT_WARNING\n');
    expect(await one('types')).toMatchObject({ state: 'passed', summary: expect.stringContaining('with 1 warning') });
    expect(await one('lint')).toMatchObject({ state: 'passed', summary: expect.stringContaining('with 1 warning') });
  });
});

describe('what never counts as a pass', () => {
  it("a script StyLua can't read, though it ends as if all were well", async () => {
    put('src/server/Main.server.luau', 'local x = = 2\n');
    expect(await one('format')).toMatchObject({
      state: 'failed',
      problems: [{ kind: 'error', file: 'src/server/Main.server.luau', line: 1 }],
    });
  });

  it('a tool that ends well without showing its work', async () => {
    put('CRASH');
    put('NO_PLACE');
    expect(await one('lint')).toMatchObject({
      state: 'failed',
      summary: expect.stringContaining('without its summary'),
    });
    expect(await one('compile')).toMatchObject({
      state: 'failed',
      summary: expect.stringContaining('without a place'),
    });
  });

  it('words nobody knows, and settings a tool stumbles over', async () => {
    put('src/server/Main.server.luau', '-- LSP_ODD TYPE_LINT\n');
    const types = await one('types');
    expect(types.state).toBe('failed');
    expect(types.problems.map((p) => p.text)).toContain('something nobody knows');
    put('selene.toml', 'nonsense = [\n');
    expect(await one('lint')).toMatchObject({
      state: 'failed',
      problems: [{ text: expect.stringContaining('Config file not in correct format') }],
    });
  });

  it('any end but a good one', () => {
    for (const check of ['compile', 'types', 'lint', 'format'] as const) {
      const text = check === 'lint' ? '{"type":"Summary"}' : '';
      expect(readTool(check, { dir: game, code: 0, text, place: 9 }).state).toBe('passed');
      for (const code of [null, 1, 2, 101])
        expect(readTool(check, { dir: game, code, text, place: 9 }).state, `${check} ${code}`).toBe('failed');
    }
  });

  it('a missing tool, for whatever needs it and nothing else', async () => {
    rmSync(path.join(tools, 'selene.exe'));
    rmSync(path.join(tools, 'rojo.exe'));
    expect(await why('lint')).toContain('found no Selene');
    expect(await why('compile')).toContain('found no Rojo');
    expect(await why('types')).toContain("Rojo's map");
    expect(await why('format')).toBeNull();
    expect((await info())!.installed).toBe(false);
    const r = await run(STATIC);
    expect(r.checks.map((c) => [c.id, c.state])).toEqual([
      ['compile', 'blocked'],
      ['types', 'blocked'],
      ['lint', 'blocked'],
      ['format', 'passed'],
      ['preflight', 'passed'],
    ]);
    expect(runState(r)).toBe('blocked');
    expect(answered()).toEqual(['format', 'preflight']);
    expect(calls().every((c) => c.tool === 'stylua')).toBe(true);
  });

  it("Roblox's own types missing, or a game that never chose its rules or its format", async () => {
    rmSync(path.join(tools, 'globalTypes.d.luau'));
    rmSync(path.join(game, 'selene.toml'));
    rmSync(path.join(game, 'stylua.toml'));
    expect(await why('types')).toContain('globalTypes.d.luau');
    expect(await why('lint')).toContain('selene.toml');
    expect(await why('format')).toContain('stylua.toml');
  });

  it('a game without a script', async () => {
    rmSync(path.join(game, 'src'), { recursive: true });
    for (const id of ['types', 'lint', 'format'] as const) expect(await why(id)).toContain('no Luau scripts');
    expect(await one('preflight')).toMatchObject({ state: 'blocked' });
    expect(answered()).toEqual([]);
  });

  it('what only Studio or the game itself can show', async () => {
    expect(await why('start')).toContain('Only Roblox Studio');
    expect(await why('tests')).toContain('came with the project');
    put('tests/Boat.test.luau', 'error("ran")\n');
    put('.lune/test.luau', 'error("ran")\n');
    const r = await run(['tests', 'start']);
    expect(r.checks.map((c) => c.state)).toEqual(['blocked', 'blocked']);
    expect(answered()).toEqual([]);
    expect(calls()).toEqual([]);
    // And they are never picked by themselves.
    expect((await run()).checks.map((c) => c.id)).toEqual(STATIC);
    expect(checksForChange((await info())!, ['src/a.luau']).ids).toEqual(STATIC);
  });
});

describe('nothing that came with a project runs', () => {
  it("not a tool in its folder, on PATH or behind a link, nor a version manager's stand-in", () => {
    const exe = 'rojo.exe';
    const own = path.join(game, 'tools');
    const rokit = path.join(root, 'home', '.rokit', 'bin');
    const elsewhere = path.join(root, 'bin');
    put(`tools/${exe}`);
    for (const d of [rokit, elsewhere]) {
      mkdirSync(d, { recursive: true });
      writeFileSync(path.join(d, exe), 'x');
    }
    const find = (PATH: string[], more: Partial<ToolLook> = {}) =>
      findTool('rojo', { ...look, env: { PATH: PATH.join(path.delimiter) }, ...more }, [game]);
    expect(find([own])).toEqual({ file: null, why: expect.stringContaining('inside this project') });
    expect(find(['tools', '.', '']).file).toBeNull();
    expect(find([rokit])).toEqual({ file: null, why: expect.stringContaining('version manager') });
    expect(find([own, rokit, elsewhere]).file).toBe(path.join(elsewhere, exe));
    expect(find([elsewhere], { real: () => path.join(own, exe) }).file).toBeNull();
    expect(findTool('rojo', { ...look, env: { PATH: elsewhere, ROKIT_ROOT: root } }, [game]).file).toBeNull();
    // A setting that names no full path would be looked for in the game's own folder.
    expect(findTool('rojo', { ...look, there: () => true, env: { LOCALAPPDATA: 'local' } }, [game]).file).toBeNull();
  });

  it('not the code luau-lsp would take its settings from, in the game, its packages or beside it', async () => {
    put('Packages/_Index/.config.luau', 'error("ran")\n');
    expect(await why('types')).toContain('Packages/_Index/.config.luau');
    rmSync(path.join(game, 'Packages'), { recursive: true });
    // Rojo can take code from outside the game: only its map says so.
    const beside = path.join(root, 'beside', 'lib');
    mkdirSync(beside, { recursive: true });
    writeFileSync(path.join(root, 'beside', '.config.luau'), 'error("ran")\n');
    put('ELSEWHERE', path.join(beside, 'Lib.luau'));
    expect(await one('types')).toMatchObject({
      state: 'blocked',
      summary: expect.stringContaining('../beside/.config.luau'),
    });
    expect(calls().some((c) => c.tool === 'luau-lsp' && c.args[0] === 'analyze')).toBe(false);
  });

  it("leaves out the project's paths that lead away from it or to its packages", () => {
    put('Packages/a.luau');
    put('-rf/a.luau');
    put('lib/default.project.json', '{}');
    const tree = {
      $className: 'DataModel',
      A: { $path: '../elsewhere' },
      B: { $path: 'Packages' },
      C: { $path: 'gone' },
      D: { $path: '-rf' },
      E: { $path: { optional: 'src/shared' } },
      F: { $path: 'src' },
      G: { $path: 'lib/default.project.json' },
      H: { $path: 'src/server/Main.server.luau' },
    };
    put('default.project.json', JSON.stringify({ name: 'x', tree }));
    expect(codeOf(game)).toEqual(['-rf', 'lib', 'src']);
    put('default.project.json', 'not json');
    expect(codeOf(game)).toEqual([]);
  });
});

describe('an answer grows old', () => {
  it('with any change to the game, also in folders other engines write for themselves', async () => {
    const r = await run(['lint']);
    expect(await checks.changedSince(r.id, game)).toEqual([]);
    put('README.md', '# notes');
    // The same marker written once more, as WeldBox does, is no change.
    put(MARKER_FILE, marker());
    expect(await checks.changedSince(r.id, game)).toEqual([]);
    put('src/shared/Library/Fish.luau', 'return 1\n');
    expect(await checks.changedSince(r.id, game)).toEqual(['src/shared/Library/Fish.luau']);
    expect(await checks.eyes(game).changedSinceRun(r.id)).toEqual(['src/shared/Library/Fish.luau']);
    put('selene.toml', 'std = "luau"\n');
    expect((await checks.changedNow(game))!.sort()).toEqual(['selene.toml', 'src/shared/Library/Fish.luau']);
    git('add', '.');
    git('commit', '-qm', 'two');
    expect(await checks.changedSince(r.id, game)).toEqual(['selene.toml', 'src/shared/Library/Fish.luau']);
  });

  it('with a marker that says something else of the same game, though git never sees it', async () => {
    const r = await run(['lint']);
    put(MARKER_FILE, marker('toy-harbor', ', "PlaceId": 77'));
    expect(git('status', '--porcelain').toString()).toBe('');
    expect(answered()).toEqual(['lint']);
    expect(await checks.changedSince(r.id, game)).toEqual([MARKER_FILE]);
    expect(await checks.eyes(game, projectId).changedSinceRun(r.id)).toEqual([MARKER_FILE]);
    put(MARKER_FILE, marker());
    expect(await checks.changedSince(r.id, game)).toEqual([]);
  });

  it('counts what is part of the game', () => {
    for (const f of ['src/a.luau', 'src/Logs/a.luau', 'src/names.txt', 'src\\a.json', '.luaurc', 'rokit.toml'])
      expect(isRobloxFile(f), f).toBe(true);
    for (const f of ['.git/x', 'docs/a.md', '.nightport/x.json', 'local-test.rbxlx', 'place.rbxl.lock'])
      expect(isRobloxFile(f), f).toBe(false);
  });
});

describe('through the service, as the app has it', () => {
  let games: GameService;
  let chat: number;
  /** Where the chat works, when that isn't the project's folder. */
  let copy: string | null;
  beforeEach(() => {
    vi.stubEnv('LOCALAPPDATA', path.join(root, 'local'));
    vi.stubEnv('PATH', [tools, process.env.PATH].join(path.delimiter));
    chat = store.createChat(projectId, 'Builder', 'claude').id;
    copy = null;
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
        chat: (id) => ({ id, title: 'Builder', model: 'Claude', projectId }),
        file: (_, given) => path.resolve(game, given),
        picture: () => ({ width: 1280, height: 720, flat: false }),
        teamOf: () => null,
        task: () => null,
        building: () => false,
        giveBack: () => undefined,
        stuck: () => undefined,
      },
      fake: { node: process.execPath, script: path.join(root, 'tool.mjs') },
      log: () => undefined,
    });
  });
  afterEach(async () => {
    games.dispose();
    await games.checks.whenIdle();
  });

  it('gives chats the tools and tasks their proof only once it is on', async () => {
    expect(games.isGame(chat)).toBe(true);
    expect(games.proofsOf(projectId)).toBe(games.proofs);
    expect((await games.status(projectId)).info!.checks.length).toBeGreaterThan(5);
    adopt(false);
    expect(games.isGame(chat)).toBe(false);
    expect(games.proofsOf(projectId)).toBeNull();
    expect((await games.status(projectId)).info!.checks).toEqual([]);
    expect(robloxCapabilities(robloxOn(store, projectId)).checks.allowed).toBe(false);
  });

  it("runs them for a chat, and says what it can't do", async () => {
    put('src/server/Main.server.luau', '-- LINT_ERROR\n');
    const said = await games.runFor(chat, { checks: ['lint', 'start'] });
    expect(said).toContain('Lint: FAILED');
    expect(said).toContain('src/server/Main.server.luau:2 error');
    expect(said).toContain('Starts: blocked. Only Roblox Studio');
    expect(await games.state(chat, {})).toContain("Starts (start): can't run. Only Roblox Studio");
    expect(await games.state(chat, { log: 'lint', find: 'undefined_variable' })).toContain('gmae');
  });

  it('runs them by themselves after a chat changed the game, once I say so', async () => {
    games.switchAuto(projectId, true);
    put('src/server/Main.server.luau', '-- fine\n');
    games.turnEnded(chat, false);
    await vi.waitFor(() => expect(games.checks.runs(projectId)[0]?.endedAt).toBeTruthy(), { timeout: 20_000 });
    expect(games.checks.runs(projectId)[0]).toMatchObject({ asked: 'auto', chatId: chat });
  });

  it('is evidence for the files it read, until they change, and never for the game as it plays', async () => {
    await games.proof(chat, {
      action: 'ask',
      title: 'Boats',
      asks: [
        { what: 'It lints', by: 'run', checks: ['lint'] },
        { what: 'It starts', by: 'run', checks: ['start'] },
        { what: 'It plays', by: 'run', checks: ['playtests'] },
        { what: 'The boat floats', by: 'picture' },
      ],
    });
    const { id } = await games.checks.start({
      projectId,
      chatId: null,
      dir: game,
      copy: false,
      asked: 'me',
      ids: ['compile', 'lint', 'format', 'preflight'],
    });
    expect(runState((await games.checks.wait(id, 30_000))!)).toBe('passed');
    const view = async () => (await games.proofs.views(projectId))[0]!;
    const v = await view();
    expect(v.points.map((p) => p.state)).toEqual(['holds', 'skipped', 'skipped', 'missing']);
    expect(v.points[1]!.why).toContain('Only Roblox Studio');
    expect(v.seen).toBe(false);
    expect(v.verdict).not.toBe('holds');
    put('src/shared/Library/Fish.luau', 'return 1\n');
    expect((await view()).points[0]).toMatchObject({ state: 'old', why: expect.stringContaining('Fish.luau') });
    expect((await games.status(projectId)).changed.lint).toBe(1);
  });

  describe('when it may not be that game any more', () => {
    const asks = [
      { what: 'It lints', by: 'run' as const, checks: ['lint' as const] },
      { what: 'The boat floats', by: 'picture' as const },
      { what: 'It feels right', by: 'person' as const },
    ];
    const states = async () => (await games.proofs.views(projectId))[0]!.points.map((p) => p.state);
    const said = async () => (await games.status(projectId)).latest.map((l) => l.id);
    const tools = async () => [...new Set((await games.status(projectId)).info!.checks.map((c) => c.blocked))];

    const moveTo = (dir: string) => db.prepare('UPDATE projects SET path = ? WHERE id = ?').run(dir, projectId);

    /** A game that passed, was seen and was found good. */
    const proven = async () => {
      await games.proof(chat, { action: 'ask', title: 'Boats', asks });
      await games.run(projectId, ['lint']);
      await vi.waitFor(() => expect(games.running()).toBeNull(), { timeout: 20_000 });
      writeFileSync(path.join(root, 'boat.png'), 'a picture');
      await games.proof(chat, { action: 'show', ask: 2, file: '../boat.png' });
      const { id } = (await games.proofs.views(projectId))[0]!;
      await games.proofs.say(id, 2, true, '');
      await games.proofs.say(id, 3, true, '');
      expect(await states()).toEqual(['holds', 'holds', 'holds']);
      expect(await said()).toEqual(['lint']);
    };

    /** Nothing starts or is even looked for, whoever asks, and nothing from before counts. */
    const refused = async (words: string) => {
      const before = calls().length;
      vi.mocked(findTool).mockClear();
      games.checks.lookAgain();
      await expect(games.run(projectId, ['lint'])).rejects.toThrow(words);
      await expect(games.run(projectId)).rejects.toThrow(words);
      await expect(games.runFor(chat, { checks: ['lint', 'compile'] })).rejects.toThrow(words);
      games.switchAuto(projectId, true);
      put('src/server/Main.server.luau', '-- new\n');
      games.turnEnded(chat, false);
      expect(await games.state(chat, {})).toContain(words);
      expect(await games.state(chat, { log: 'lint' })).toBe('That check has no log yet.');
      git('checkout', '-q', '--', 'src');
      expect((await tools()).map((why) => why?.includes(words))).toEqual([true]);
      expect(await said()).toEqual([]);
      const [ran, seen, felt] = (await games.proofs.views(projectId))[0]!.points;
      expect([ran!.state, seen!.state, felt!.state]).toEqual(['skipped', 'old', 'yours']);
      // Not merely a changed file: work that names its files would never hear of that one.
      for (const p of [ran, seen, felt]) expect(p!.why).toContain(words);
      expect(calls()).toHaveLength(before);
      expect(findTool).not.toHaveBeenCalled();
      games.switchAuto(projectId, false);
    };

    it('starts nothing and forgets its proof once only the marker says another game, until it is back', async () => {
      await proven();
      put(MARKER_FILE, marker('other-game'));
      await refused('its marker now says other-game');
      // The very same marker again: that is what was agreed to.
      put(MARKER_FILE, marker());
      expect(await said()).toEqual(['lint']);
      expect(await states()).toEqual(['holds', 'holds', 'holds']);
      expect(await games.runFor(chat, { checks: ['lint'] })).toContain('Lint: passed');
    });

    it.each([
      ['malformed', () => put(MARKER_FILE, '{ "className": '), "can't be read"],
      ['without an id', () => put(MARKER_FILE, '{ "className": "Configuration" }'), "can't be read"],
      ['gone', () => rmSync(path.join(game, MARKER_FILE)), 'is gone'],
      [
        'one of two that differ',
        () => {
          put('src/Marker.model.json', marker('other-game'));
          put('default.project.json', PROJECT().replace(MARKER_FILE, 'src/Marker.model.json'));
        },
        "can't be read",
      ],
    ])('does the same with a marker that is %s', async (_, change, words) => {
      await proven();
      change();
      await refused(words);
    });

    it('does the same when the project gets another folder, even one with the same marker', async () => {
      await proven();
      const old = game;
      const copyTo = (name: string, id: string) => {
        game = path.join(root, name);
        for (const f of ['selene.toml', 'stylua.toml', '.gitignore']) put(f, readFileSync(path.join(old, f), 'utf8'));
        put('default.project.json', PROJECT());
        put('src/shared/Boat.luau', BOAT);
        put('src/server/Main.server.luau', MAIN);
        put(MARKER_FILE, marker(id));
        git('init', '-q');
        git('add', '.');
        git('commit', '-qm', 'one');
        moveTo(game);
      };
      copyTo('Other', 'other-game');
      await refused('in another folder now');
      copyTo('Same', 'toy-harbor');
      await refused('in another folder now');
      // A new yes for this folder brings the checks back, and nothing the old one showed.
      adopt();
      expect(await said()).toEqual([]);
      expect(await states()).toEqual(['missing', 'old', 'yours']);
      await games.run(projectId, ['lint']);
      await vi.waitFor(() => expect(games.running()).toBeNull(), { timeout: 20_000 });
      expect(await states()).toEqual(['holds', 'old', 'yours']);
    });

    it('sees through a link that leads elsewhere now', async () => {
      const link = path.join(root, 'link');
      symlinkSync(game, link, 'junction');
      moveTo(link);
      expect((await tools())[0]).toBeNull();
      const old = game;
      renameSync(old, path.join(root, 'Moved'));
      rmSync(link, { recursive: true, force: true });
      symlinkSync(path.join(root, 'Moved'), link, 'junction');
      games.checks.lookAgain();
      expect((await tools())[0]).toContain('in another folder now');
    });

    it('counts nothing of a game of another engine that was here before, nor the other way round', async () => {
      const row = (id: string, standing: string | null) =>
        db
          .prepare(
            'INSERT INTO game_runs (id, project_id, chat_id, asked, copy, started_at, ended_at, standing, checks) VALUES (?, ?, NULL, ?, 0, ?, ?, ?, ?)',
          )
          .run(id, projectId, 'me', 1, 2, standing, JSON.stringify([{ id: 'compile', state: 'passed', startedAt: 1 }]));
      row('unity', null);
      expect(await said()).toEqual([]);
      await games.run(projectId, ['lint']);
      await vi.waitFor(() => expect(games.running()).toBeNull(), { timeout: 20_000 });
      expect(await said()).toEqual(['lint']);
      put('project.godot', '');
      games.checks.lookAgain();
      expect(await said()).toEqual(['compile']);
    });

    it('goes on for a game that never had a marker, and takes one with its own id', async () => {
      adopt(true, { idFrom: 'new' });
      put('default.project.json', PROJECT().replace(/,"NightportMarker":\{[^}]*\}/, ''));
      rmSync(path.join(game, MARKER_FILE));
      expect(readFileSync(path.join(game, 'default.project.json'), 'utf8')).not.toContain('NightportMarker');
      expect(await games.runFor(chat, { checks: ['lint'] })).toContain('Lint: passed');
      put(MARKER_FILE, marker());
      expect(await games.runFor(chat, { checks: ['lint'] })).toContain('Lint: passed');
      put(MARKER_FILE, marker('other-game'));
      await expect(games.runFor(chat, { checks: ['lint'] })).rejects.toThrow('now says other-game');
    });

    it("goes on in a chat's own copy: a worktree of the game, or one with its marker", async () => {
      copy = path.join(root, 'copy');
      git('worktree', 'add', '-q', '-b', 'work', copy);
      vi.spyOn(store, 'getChat').mockImplementation((id) => ({
        ...(Store.prototype.getChat.call(store, id) as ReturnType<Store['getChat']>),
        worktreePath: copy,
      }));
      const lint = () => games.runFor(chat, { checks: ['lint'] });
      const hears = async () => (await games.state(chat, {})).includes('Lint: passed');
      // Git leaves the marker behind.
      expect(existsSync(path.join(copy, MARKER_FILE))).toBe(false);
      expect(await lint()).toContain('Lint: passed');
      expect(await hears()).toBe(true);
      mkdirSync(path.join(copy, '.nightport'));
      writeFileSync(path.join(copy, MARKER_FILE), marker('toy-harbor', ', "WorktreeHash": "0123456789abcdef"'));
      expect(await lint()).toContain('Lint: passed');
      // Only the copy is another game now; the project's own folder is as it was.
      writeFileSync(path.join(copy, MARKER_FILE), marker('other-game'));
      const before = calls().length;
      await expect(lint()).rejects.toThrow('now says other-game');
      expect(await hears()).toBe(false);
      expect(calls()).toHaveLength(before);
      expect((await tools())[0]).toBeNull();
      // And the other way round: a good copy of a project that is another game now.
      writeFileSync(path.join(copy, MARKER_FILE), marker());
      put(MARKER_FILE, marker('other-game'));
      await expect(lint()).rejects.toThrow('now says other-game');
      put(MARKER_FILE, marker());
      // A folder that nothing ties to the game.
      rmSync(path.join(copy, MARKER_FILE));
      rmSync(path.join(copy, '.git'));
      await expect(lint()).rejects.toThrow('Nothing in this folder says');
      expect(calls()).toHaveLength(before);
    });

    it('stops in the middle of a run, between two checks and between two programs of one', async () => {
      put('WAIT');
      const { id } = await games.checks.start({
        projectId,
        chatId: null,
        dir: game,
        copy: false,
        asked: 'me',
        ids: ['types', 'lint', 'preflight'],
      });
      await vi.waitFor(() => expect(calls()).toHaveLength(1), { timeout: 10_000 });
      put(MARKER_FILE, marker('other-game'));
      rmSync(path.join(game, 'WAIT'));
      const done = (await games.checks.wait(id, 20_000))!;
      expect(done.checks.map((c) => [c.state, c.summary.includes('now says other-game')])).toEqual(
        Array.from({ length: 3 }, () => ['blocked', true]),
      );
      expect(calls()).toHaveLength(1);
    });

    it('takes no answer from a check during which it became another game', async () => {
      put('SWAP', marker('other-game'));
      const { id } = await start(['lint'], games.checks);
      const done = (await games.checks.wait(id, 20_000))!;
      expect(calls().filter((c) => c.args[0] !== '--version')).toHaveLength(1);
      expect(done.checks[0]).toMatchObject({
        state: 'blocked',
        summary: expect.stringContaining('now says other-game'),
      });
    });

    it('looks for no tool for a run whose turn comes after that', async () => {
      copy = path.join(root, 'copy');
      git('worktree', 'add', '-q', '-b', 'work', copy);
      put('WAIT');
      const input = { projectId, chatId: null, asked: 'me' as const, ids: ['lint' as const, 'preflight' as const] };
      const first = await games.checks.start({ ...input, dir: game, copy: false });
      const second = await games.checks.start({ ...input, dir: copy, copy: true });
      await vi.waitFor(() => expect(calls()).toHaveLength(1), { timeout: 10_000 });
      put(MARKER_FILE, marker('other-game'));
      vi.mocked(findTool).mockClear();
      rmSync(path.join(game, 'WAIT'));
      await games.checks.wait(first.id, 20_000);
      const done = (await games.checks.wait(second.id, 20_000))!;
      expect(done.checks.map((c) => c.state)).toEqual(['blocked', 'blocked']);
      expect(findTool).not.toHaveBeenCalled();
      expect(calls()).toHaveLength(1);
    });

    it('starts nothing for a run that waited while the project became another game', async () => {
      put('WAIT');
      const input = { projectId, chatId: null, copy: false, asked: 'me' as const, ids: ['lint' as const] };
      const { id } = await games.checks.start({ ...input, dir: game });
      await vi.waitFor(() => expect(calls()).toHaveLength(1), { timeout: 10_000 });
      put(MARKER_FILE, marker('other-game'));
      adopt(true, { gameId: 'other-game' });
      rmSync(path.join(game, 'WAIT'));
      const done = (await games.checks.wait(id, 20_000))!;
      expect(done.checks[0]).toMatchObject({ state: 'blocked', summary: expect.stringContaining('another game') });
      expect(calls()).toHaveLength(1);
      expect(await said()).toEqual([]);
    });

    it('reads no marker while it is off, and lets nothing from before count', async () => {
      await proven();
      adopt(false);
      put(MARKER_FILE, marker('other-game'));
      vi.mocked(readIdentity).mockClear();
      expect(await tools()).toEqual([]);
      expect(await said()).toEqual([]);
      expect((await states()).includes('holds')).toBe(false);
      await expect(games.run(projectId)).rejects.toThrow(NONE);
      expect(readIdentity).not.toHaveBeenCalled();
    });
  });
});

describe('the project setup', () => {
  it('offers the checks after each change, and tells the lead what they are worth, only once it is on', async () => {
    const auto = new Set<number>();
    const studio = new GameStudio({
      db,
      store,
      game: detectGame,
      installed: () => Promise.resolve(null),
      auto: (id) => auto.has(id),
      setAuto: (id, on) => void (on ? auto.add(id) : auto.delete(id)),
      working: () => [],
      leaveOut: () => false,
      notAProject: () => false,
      setRole: (id, role) => void store.setChatTeamRole(id, role),
      tellChat: () => undefined,
      makeChat: (id, title, seat, teamRole) =>
        Promise.resolve(store.createChat(id, title, seat.provider, { teamRole })),
      builds: () => true,
      maxBuilders: 8,
      teams: {
        list: () => [],
        make: () => 1,
        add: () => undefined,
        joined: () => undefined,
        remove: () => undefined,
        end: () => undefined,
      },
      archiveChat: () => undefined,
      inUse: () => false,
      denied: () => false,
      changed: () => undefined,
      log: () => undefined,
    });
    const chatId = store.createChat(projectId, 'Lead', 'claude').id;
    const assignments = [{ chatId, roleId: 'studio-lead' as const }];
    const testing = async () =>
      (await studio.preview(projectId, { assignments })).changes.find((c) => c.kind === 'testing');
    expect(await testing()).toMatchObject({ supported: true, selected: true, reason: null });
    put(MARKER_FILE, marker('other-game'));
    expect(await testing()).toMatchObject({
      supported: false,
      selected: false,
      reason: expect.stringContaining('now says other-game'),
    });
    put(MARKER_FILE, marker());
    adopt(false);
    expect(await testing()).toMatchObject({
      supported: false,
      selected: false,
      reason: expect.stringContaining('before Roblox support is on'),
    });
    const p = await studio.preview(projectId, { assignments });
    const changes = p.changes.filter((c) => c.selected).map(({ id, stamp }) => ({ id, stamp }));
    await studio.apply({ projectId, requestId: randomUUID(), mode: p.mode, assignments, changes });
    expect(studio.note(chatId)).toContain('Workspace lead review');
    expect(studio.note(chatId)).not.toContain('only read its files');
    adopt();
    expect(studio.note(chatId)).toContain("This game's checks only read its files");
  });
});

describe('the file check', () => {
  const read = async () => (await preflight(game))!;
  const spots = async () => (await read()).problems.map((p) => [p.file, p.line]);

  it('finds R6 in scripts, models and places', async () => {
    put(
      'src/server/Rig.luau',
      'if h.RigType == Enum.HumanoidRigType.R6 then\n\tprint(c["Left Arm"])\nend\n-- "Torso"\n',
    );
    put('models/Old.rbxmx', '<roblox>\n<Item class="Humanoid"><token name="RigType">0</token></Item></roblox>');
    put('models/New.rbxmx', '<roblox><Item class="Humanoid"><token name="RigType">1</token></Item></roblox>');
    put('models/Set.model.json', '{"className":"StarterPlayer","properties":{"GameSettingsAvatar":"PlayerChoice"}}');
    expect(await read()).toMatchObject({ state: 'failed', summary: '4 errors' });
    expect(await spots()).toEqual([
      ['models/Old.rbxmx', 2],
      ['models/Set.model.json', null],
      ['src/server/Rig.luau', 1],
      ['src/server/Rig.luau', 2],
    ]);
  });

  it('counts the lights with shadows against the budget', async () => {
    const light = '<Item class="PointLight"><Properties><bool name="Shadows">true</bool></Properties></Item>';
    put('models/Lamps.rbxmx', `<roblox>${light.repeat(SHADOW_LIGHTS)}${light.replace('true', 'false')}</roblox>`);
    // Rojo's own build of the same game would count each of them again.
    put('local-test.rbxlx', `<roblox>${light.repeat(20)}</roblox>`);
    expect((await read()).state).toBe('passed');
    put('src/server/Torch.luau', 'torch.Shadows = true\n');
    const said = await read();
    expect(said.state).toBe('failed');
    expect(said.problems.map((p) => p.file)).toEqual(['models/Lamps.rbxmx', 'src/server/Torch.luau']);
    expect(said.problems[0]!.text).toContain('9 of a budget of 8');
  });

  it('points at risky scripts, also those inside a model, and calls that no failure', async () => {
    const trusting = 'Buy.OnServerEvent:Connect(function(player, price)\n\tgive(player, price)\nend)\n';
    put('src/server/Shop.luau', trusting);
    put(
      'models/Door.rbxmx',
      `<roblox><Item class="Script"><ProtectedString name="Source"><![CDATA[${trusting}]]></ProtectedString></Item></roblox>`,
    );
    expect(await read()).toMatchObject({ state: 'passed', summary: expect.stringContaining('2 things to look at') });
    expect(await spots()).toEqual([
      ['models/Door.rbxmx', null],
      ['src/server/Shop.luau', 1],
    ]);
    put('src/server/Shop.luau', trusting.replace('\tgive', '\tif typeof(price) ~= "number" then return end\n\tgive'));
    expect((await read()).summary).toContain('1 thing to look at');
  });

  it('asks for the policy check across the whole game', async () => {
    put('src/server/Crate.luau', 'Market:PromptProductPurchase(p, 1)\nlocal roll = math.random(1, 9)\n');
    expect((await read()).problems[0]).toMatchObject({
      file: 'src/server/Crate.luau',
      text: expect.stringContaining('PolicyService'),
    });
    put('src/server/Policy.luau', 'return info.ArePaidRandomItemsRestricted\n');
    expect((await read()).problems).toEqual([]);
  });

  it('says which files it did not read, instead of calling them fine', async () => {
    put('models/Broken.rbxm', 'nothing like it');
    put('src/server/Huge.luau', '-'.repeat(2 * 1024 * 1024 + 1));
    put('src/server/bad.model.json', '{');
    expect(await read()).toMatchObject({
      state: 'passed',
      summary: expect.stringContaining('3 gaps in what was read'),
    });
    expect(await spots()).toEqual([
      ['models/Broken.rbxm', null],
      ['src/server/Huge.luau', null],
      ['src/server/bad.model.json', null],
    ]);
  });

  it('stops when it is told to, and leaves room for the rest of the app', async () => {
    for (let i = 0; i < 40; i++) put(`src/shared/M${i}.luau`, BOAT);
    let turns = 0;
    const tick = setInterval(() => turns++, 0);
    await read();
    clearInterval(tick);
    expect(turns).toBeGreaterThan(5);
    let asked = 0;
    expect(await preflight(game, () => ++asked > 5)).toBeNull();
  });

  it('leaves packages, notes and hidden folders alone', async () => {
    for (const f of ['Packages/a.luau', 'docs/b.luau', '.lune/c.luau', 'node_modules/d.luau', '.git/e.luau']) put(f);
    expect((await gameFiles(game)).files).toEqual([
      'default.project.json',
      'src/server/Main.server.luau',
      'src/shared/Boat.luau',
    ]);
  });
});

describe('a binary model', () => {
  type Pack = 'none' | 'zstd';
  const num = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32LE(n);
    return b;
  };
  const text = (s: string) => Buffer.concat([num(Buffer.byteLength(s)), Buffer.from(s)]);
  const chunk = (name: string, data: Buffer, pack: Pack) => {
    const body = pack === 'zstd' ? zstdCompressSync(data) : data;
    return Buffer.concat([Buffer.from(name), num(pack === 'zstd' ? body.length : 0), num(data.length), num(0), body]);
  };
  const model = (source: string, pack: Pack, end = true) =>
    Buffer.concat([
      Buffer.from('<roblox!\x89\xff\r\n\x1a\n', 'latin1'),
      Buffer.alloc(18),
      chunk('INST', Buffer.concat([num(0), text('Script'), Buffer.from([0]), num(1), num(0)]), pack),
      chunk('PROP', Buffer.concat([num(0), text('Source'), Buffer.from([1]), text(source)]), pack),
      ...(end ? [chunk('END\0', Buffer.from('</roblox>'), 'none')] : []),
    ]);

  it('shows its scripts, packed the way Studio does it today too', () => {
    for (const pack of ['none', 'zstd'] as const) {
      const said = inspectRobloxBinary(model('print("hi")', pack));
      expect(said.scripts).toEqual([{ className: 'Script', source: 'print("hi")' }]);
      expect(said.unparsedReason).toBeUndefined();
    }
  });

  it('says so when it is cut off or holds more than it says', () => {
    expect(inspectRobloxBinary(model('x', 'none', false)).unparsedReason).toContain('END');
    const bomb = model('a'.repeat(5000), 'zstd');
    bomb.writeUInt32LE(10, bomb.indexOf('PROP') + 8);
    const said = inspectRobloxBinary(bomb);
    expect(said.unparsedReason).toContain('PROP');
    expect(said.scripts).toEqual([]);
  });

  it('is read by the file check, which says what it leaves out', async () => {
    put('models/a.txt');
    writeFileSync(path.join(game, 'models', 'Door.rbxm'), model('local a = Enum.HumanoidRigType.R6', 'zstd'));
    const said = (await preflight(game))!;
    expect(said).toMatchObject({ state: 'failed', summary: '1 error, 1 gap in what was read' });
    expect(said.problems[0]).toMatchObject({
      file: 'models/Door.rbxm',
      line: null,
      text: expect.stringContaining('line 1'),
    });
  });
});

describe('small things', () => {
  it('read the pins of all three version managers', () => {
    const rokit = '[tools]\nrojo = "rojo-rbx/rojo@7.7.0" # x\nstylua = "J/StyLua@v2.6.0"\n[other]\nselene = "a/b@1"';
    expect(parsePins(rokit)).toEqual({ rojo: '7.7.0', stylua: '2.6.0' });
    expect(parsePins('[tools]\nselene = { github = "K/selene", version = "=0.33.0" }')).toEqual({ selene: '0.33.0' });
    expect(otherVersion(game, 'rojo', '7.7.0')).toBeNull();
  });

  it("drop Windows' long path sign from a sourcemap", () => {
    expect(plainSourcemap('{"filePaths":["//?/C:/a.luau"],"n":["//x"]}')).toBe(
      '{"filePaths":["C:/a.luau"],"n":["//x"]}',
    );
  });

  it('read code in an interpolated string, and no comment', () => {
    const words = tokenizeLuau('local a = `hi {wait(1)}` --[[ wait(2) ]] -- wait(3)');
    expect(words.filter((t) => t.value === 'wait')).toHaveLength(1);
    expect(auditLuauText('a.luau', 'x = `hi {wait(1)}`').findings).toHaveLength(1);
  });
});

describe('the other engines', () => {
  const at = (name: string, files: Record<string, string>) => {
    const d = path.join(root, name);
    for (const [f, t] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(d, f)), { recursive: true });
      writeFileSync(path.join(d, f), t);
    }
    return checksFor(detectGame(d)!, { root: d, editor: 'x' }).map((c) => c.id);
  };

  it('have the checks they had, and none of these', () => {
    expect(at('u', { 'P.uproject': '{"Modules":[{}]}', 'Source/a.cpp': '' })).toEqual([
      'compile',
      'blueprints',
      'data',
      'tests',
      'sizes',
    ]);
    expect(at('n', { 'ProjectSettings/ProjectVersion.txt': '', 'Assets/a.cs': '' })).toEqual([
      'compile',
      'tests',
      'playtests',
      'sizes',
    ]);
    expect(at('g', { 'project.godot': '' })).toEqual(['compile', 'start', 'sizes']);
  });

  it('never read or run a Roblox game', () => {
    const g = detectGame(game)!;
    const tool = { root: game, editor: 'x' };
    expect(checksFor(g, tool)).toEqual([]);
    for (const check of GAME_CHECK_IDS) {
      expect(() => commandFor(g, tool, check, { out: root, tests: '' })).toThrow();
      const log = 'Nightport read 3 scripts';
      expect(readCheck({ engine: 'roblox', check, dir: game, code: 0, log, report: null }).state).toBe('blocked');
    }
  });
});

describe.runIf(process.env.NIGHTPORT_REAL_ROBLOX_TOOLS === '1')('with the real tools of this computer', () => {
  beforeEach(() => {
    look = { ...look, env: { LOCALAPPDATA: process.env.LOCALAPPDATA ?? '', PATH: '' } };
    // Selene fetches Roblox's own words by itself; Luau's come with it.
    put('selene.toml', 'std = "luau"\n');
    checks.dispose();
    checks = makeChecks(false);
  });

  it('passes a game in order', async () => {
    const r = await run();
    expect(r.checks.map((c) => [c.id, c.state, c.problems])).toEqual(STATIC.map((id) => [id, 'passed', []]));
  }, 60_000);

  it('fails one that is not, by file and line', async () => {
    const bad = async (text: string) => {
      put('src/server/Main.server.luau', text);
      for (const id of ['types', 'lint', 'format'] as const) {
        const c = await one(id);
        expect(c.state, id).toBe('failed');
        expect(c.problems[0], id).toMatchObject({ kind: 'error', file: 'src/server/Main.server.luau' });
        expect(c.problems[0]!.line, id).toBeGreaterThan(0);
      }
      expect((await one('compile')).state).toBe('passed');
    };
    await bad('--!strict\nlocal n: number = "x"\nif n then end\nprint(  nothing)\n');
    await bad('local x = = 2\n');
    put('default.project.json', PROJECT('nope'));
    expect((await one('compile')).problems[0]).toMatchObject({ text: expect.stringContaining('File $path: nope') });
  }, 60_000);
});
