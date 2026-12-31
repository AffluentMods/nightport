// What Nightport runs for each check, and what each check is. Every command is put together here from the engine's
// own programs and the game's own path: nothing a chat or a file in the project says becomes a command. Checked
// against the engine's source (5.9): its two commandlets know no -ProjectOnly, and say success with an exit code
// of their own, so read.ts reads what they wrote instead.
import { closeSync, openSync, readdirSync } from 'node:fs';
import path from 'node:path';
import type { GameCheck, GameCheckId } from '../shared/game';
import type { FoundGame } from './detect';
import type { EngineTools } from './engines';
import { unrealSizesScript } from './sizes';

export interface Command {
  file: string;
  args: string[];
  cwd: string;
  /** cmd.exe takes its line as it is written here. */
  verbatim?: boolean;
  /** Added to its environment. */
  env?: Record<string, string>;
  /** After this long it is ended. */
  minutes: number;
  /** Where the engine writes its own report, when it does. */
  report?: string;
  /** The same program run before it, with these; what it wrote counts too. */
  first?: string[];
  /** A file this needs, written beside the logs. */
  write?: { file: string; text: string };
}

/** Loads every script of a Godot game but its addons', which says what is wrong in each; a mark at its end. */
const READ_SCRIPTS = `extends SceneTree

var count := 0

func _initialize() -> void:
\tlook("res://")
\tprint("Nightport read %d scripts" % count)
\tquit()

func look(folder: String) -> void:
\tfor file in DirAccess.get_files_at(folder):
\t\tif file.get_extension() == "gd":
\t\t\tcount += 1
\t\t\tload(folder.path_join(file))
\tfor inner in DirAccess.get_directories_at(folder):
\t\tif not inner.begins_with(".") and folder.path_join(inner) != "res://addons":
\t\t\tlook(folder.path_join(inner))
`;

/** What a test filter may be: names, dots, + between several. It goes into the engine's own command line. */
export const TEST_FILTER = /^[\w .+:/-]{0,200}$/;

const TITLES: Record<GameCheckId, string> = {
  compile: 'Compile',
  blueprints: 'Blueprints',
  data: 'Data validation',
  tests: 'Tests',
  playtests: 'Play mode tests',
  start: 'Starts',
  sizes: 'Model and texture sizes',
  package: 'Quest package',
  types: 'Types',
  lint: 'Lint',
  format: 'Format',
  preflight: 'File check',
};

export const checkTitle = (id: GameCheckId) => TITLES[id];

/** Unreal's tests, when no name of one is known. With a filter of its own a run needs none, so then this blocks nothing. */
export const NO_TESTS_FOUND = 'Nightport found no automation tests in this game. Ask a chat to write the first one.';

/** Why every check is out of reach, or null. */
function blockedAll(game: FoundGame, tools: EngineTools | null): string | null {
  if (tools) return null;
  if (game.engine === 'unreal')
    return `Unreal Engine ${game.version ?? ''} isn't on this computer, or Nightport can't find it.`.replace('  ', ' ');
  if (game.engine === 'unity')
    return `Unity ${game.version ?? ''} isn't on this computer. Add it in Unity Hub.`.replace('  ', ' ');
  return "Nightport can't find Godot on this computer. Choose its program once.";
}

/** A Roblox game's are in electron/roblox/checks.ts, since they need its project's own yes. */
export function checksFor(game: FoundGame, tools: EngineTools | null, filter = ''): GameCheck[] {
  const none = blockedAll(game, tools);
  const check = (id: GameCheckId, about: string, quick: boolean, blocked: string | null = null): GameCheck => ({
    id,
    title: id === 'package' && !game.vr ? 'Android package' : TITLES[id],
    about,
    quick,
    blocked: none ?? blocked,
  });
  const sizes = (quick: boolean) =>
    check(
      'sizes',
      `Finds models and textures that are heavy for ${!game.android ? 'a computer' : game.vr ? 'a standalone headset' : 'a phone'}. Only ever warns.`,
      quick,
    );
  if (game.engine === 'unreal')
    return [
      ...(game.code ? [check('compile', "Builds the game's C++ for the editor.", true)] : []),
      check('blueprints', 'Opens and compiles every Blueprint of the game.', false),
      check('data', "Runs Unreal's data validation on the game's assets, with your own rules.", false),
      check(
        'tests',
        game.tests.length
          ? `Runs the automation tests that start with ${game.tests.slice(0, 3).join(', ')}.`
          : 'Runs automation tests.',
        true,
        game.tests.length || filter.trim() ? null : NO_TESTS_FOUND,
      ),
      sizes(false),
      ...(game.android
        ? [check('package', 'Builds, cooks and packages for Android. This can take an hour the first time.', false)]
        : []),
    ];
  if (game.engine === 'unity') {
    const noTests = game.tests.length ? null : "This game doesn't have Unity's test package yet.";
    return [
      check('compile', "Compiles the game's scripts.", true),
      check('tests', 'Runs the edit mode tests.', true, noTests),
      check('playtests', 'Runs the play mode tests.', false, noTests),
      sizes(true),
    ];
  }
  if (game.engine === 'godot')
    return [
      check('compile', 'Imports the project and reads each GDScript of the game. Addons and C# are left out.', true),
      check('start', 'Starts the main scene for a few seconds without a window and listens for errors.', true),
      sizes(true),
    ];
  return [];
}

/**
 * A .bat runs only through cmd.exe, which reads % and quotes its own way: a path with one of those is refused
 * rather than guessed at. & ^ ( ) are safe inside the quotes.
 */
export function batch(
  file: string,
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
): Pick<Command, 'file' | 'args' | 'verbatim'> {
  const all = [file, ...args];
  if (all.some((a) => /["%\r\n]/.test(a)))
    throw new Error('This path has a % or a quote in it, which Windows batch files misread.');
  const line = all.map((a) => (/^[\w:.=\\/-]+$/.test(a) ? a : `"${a}"`)).join(' ');
  return {
    file: path.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'cmd.exe'),
    args: ['/d', '/s', '/c', `"${line}"`],
    verbatim: true,
  };
}

const script = (root: string, name: string, platform: NodeJS.Platform) => {
  const at = path.join(root, 'Engine', 'Build', 'BatchFiles');
  if (platform === 'win32') return path.join(at, `${name}.bat`);
  if (name === 'Build') return path.join(at, platform === 'darwin' ? 'Mac' : 'Linux', 'Build.sh');
  return path.join(at, `${name}.sh`);
};

/**
 * The same filter as Unity takes it: a list with ; between, each a regular expression found anywhere in a test's full
 * name. A + there would mean "once or more", and a value that begins with - would be read as an option of its own, and
 * every test would run. '' for every test.
 */
export function unityFilter(tests: string): string {
  if (!tests.trim()) return '';
  if (!TEST_FILTER.test(tests)) throw new Error('That test filter has characters Unity would misread.');
  const names = tests
    .split('+')
    .map((t) => t.trim())
    .filter(Boolean)
    .map((t) => {
      const start = /^StartsWith:/i.test(t);
      const name = start ? t.slice('StartsWith:'.length).trim() : t;
      if (!name) throw new Error('StartsWith: in the test filter needs the start of a name.');
      if (/^(?:Group|Filter):/i.test(name))
        throw new Error(
          "Unity has no Group: or Filter: in a test filter. Use the tests' names, with + between several.",
        );
      return `${start ? '^' : ''}${name.replace(/[.-]/g, '\\$&')}`;
    });
  // Nothing left would run them all.
  if (!names.length) throw new Error('That test filter names no test.');
  return names.join(';');
}

/** The command for one check. `out` is a folder of this run's own, for the engine's report. */
export function commandFor(
  game: FoundGame,
  tools: EngineTools,
  id: GameCheckId,
  o: {
    out: string;
    tests: string;
    /** Unreal: a file with the game's own assets, one on a line, named from the game's folder (blueprintList). */
    assets?: string | null;
    platform?: NodeJS.Platform;
  },
): Command {
  const platform = o.platform ?? process.platform;
  const cwd = game.dir;
  if (game.engine === 'unreal') {
    const shell = (name: string, args: string[]) => {
      const f = script(tools.root, name, platform);
      return platform === 'win32' ? batch(f, args) : { file: f, args };
    };
    const host = platform === 'win32' ? 'Win64' : platform === 'darwin' ? 'Mac' : 'Linux';
    const editor = (args: string[], minutes: number, report?: string): Command => ({
      file: tools.editor,
      args: [game.file, ...args, '-unattended', '-nopause', '-nosplash', '-NullRHI', '-stdout', '-FullStdOutLogOutput'],
      cwd,
      minutes,
      ...(report ? { report } : {}),
    });
    if (id === 'compile') {
      const target = editorTarget(game);
      return {
        ...shell('Build', [target, host, 'Development', `-Project=${game.file}`, '-NoHotReloadFromIDE', '-WaitMutex']),
        cwd,
        minutes: 90,
      };
    }
    // Without a list the engine compiles its own plugins' Blueprints too, minutes of them.
    if (id === 'blueprints')
      return editor(
        ['-run=CompileAllBlueprints', o.assets ? `-AllowListFile=${o.assets}` : '-IgnoreFolder=/Engine/'],
        60,
      );
    if (id === 'data') return editor(['-run=DataValidation'], 60);
    if (id === 'tests') {
      const tests = o.tests.trim() || ownTests(game);
      if (!tests || !TEST_FILTER.test(tests)) throw new Error('That test filter has characters Unreal would misread.');
      return editor(
        [`-ExecCmds=Automation RunTests ${tests};Quit`, `-ReportExportPath=${o.out}`],
        180, // Large Unreal automation suites can exceed an hour. Keep the proof scope intact.
        path.join(o.out, 'index.json'),
      );
    }
    if (id === 'sizes') {
      // Unreal reads \n in a quoted path as a new line, so it gets forward slashes.
      const script = path.join(o.out, 'sizes.py').replaceAll('\\', '/');
      const report = path.join(o.out, 'sizes.json');
      return {
        ...editor(['-run=pythonscript', `-script=${script}`, '-EnablePlugins=PythonScriptPlugin'], 30, report),
        write: {
          file: script,
          text: unrealSizesScript(
            report,
            mounts(game).map((m) => m.name),
          ),
        },
      };
    }
    if (id === 'package')
      return {
        ...shell('RunUAT', [
          'BuildCookRun',
          `-project=${game.file}`,
          '-noP4',
          '-utf8output',
          '-platform=Android',
          '-cookflavor=ASTC',
          '-clientconfig=Development',
          '-build',
          '-cook',
          '-stage',
          '-package',
          '-pak',
          '-iostore',
          '-compressed',
          '-archive',
          `-archivedirectory=${path.join(game.dir, 'Saved', 'NightportPackage')}`,
        ]),
        cwd,
        minutes: 240,
      };
  }
  if (game.engine === 'unity') {
    const base = ['-batchmode', '-nographics', '-projectPath', game.dir, '-logFile', '-'];
    if (id === 'compile') return { file: tools.editor, args: [...base, '-quit'], cwd, minutes: 60 };
    if (id === 'tests' || id === 'playtests') {
      const report = path.join(o.out, `${id}.xml`);
      const filter = unityFilter(o.tests);
      // Never -quit here: Unity would close before its tests ran.
      return {
        file: tools.editor,
        args: [
          ...base,
          '-runTests',
          '-testPlatform',
          id === 'tests' ? 'EditMode' : 'PlayMode',
          '-testResults',
          report,
          ...(filter ? ['-testFilter', filter] : []),
        ],
        cwd,
        minutes: 60,
        report,
      };
    }
  }
  if (game.engine === 'godot') {
    if (id === 'compile') {
      // An import alone passes over a script no scene uses yet, so afterwards each one is loaded.
      const reader = path.join(o.out, 'read-scripts.gd');
      return {
        file: tools.editor,
        first: ['--headless', '--path', game.dir, '--import'],
        args: ['--headless', '--path', game.dir, '--script', reader],
        write: { file: reader, text: READ_SCRIPTS },
        cwd,
        minutes: 30,
      };
    }
    if (id === 'start')
      return { file: tools.editor, args: ['--headless', '--path', game.dir, '--quit-after', '300'], cwd, minutes: 5 };
  }
  throw new Error(`There is no such check for this game: ${id}`);
}

/** A bare word matches anywhere in a name, the engine's own tests included, so the game's are asked for by their start. */
export const ownTests = (game: FoundGame) =>
  game.tests
    .slice(0, 8)
    .map((t) => `StartsWith:${t}`)
    .join('+');

/** The target the editor is built as: the game's own Editor target, whatever its file is called. */
export function editorTarget(game: FoundGame, list: (dir: string) => string[] = names): string {
  const targets = list(path.join(game.dir, 'Source'))
    .map((f) => /^(\w+Editor)\.Target\.cs$/i.exec(f)?.[1])
    .filter((t): t is string => Boolean(t));
  const usual = `${game.name}Editor`;
  return targets.find((t) => t.toLowerCase() === usual.toLowerCase()) ?? targets[0] ?? usual;
}

function names(dir: string): string[] {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/**
 * Every asset of the game's own Content and its plugins', by the engine's name for it (/Game/Folder/BP_X.BP_X). Null
 * when one has a name the engine's plain text list can't hold: then the engine picks for itself. `only` keeps the
 * ones whose files it names, from the game's folder.
 */
export function blueprintList(game: FoundGame, only: string[] | null = null): string[] | null {
  const out: string[] = [];
  let plain = true;
  const wanted = only && new Set(only.map((f) => f.toLowerCase()));
  const walk = (dir: string, mount: string) => {
    for (const d of entriesOf(dir)) {
      if (d.isDirectory()) {
        // One file for each actor of a level: none of them is a Blueprint.
        if (!/^__External(Actors|Objects)__$/.test(d.name)) walk(path.join(dir, d.name), `${mount}/${d.name}`);
      } else if (/\.uasset$/i.test(d.name)) {
        const file = path.relative(game.dir, path.join(dir, d.name)).replaceAll('\\', '/');
        if (wanted && !wanted.has(file.toLowerCase())) continue;
        const name = d.name.slice(0, -'.uasset'.length);
        // eslint-disable-next-line no-control-regex
        if (!/^[\x20-\x7e]+$/.test(`${mount}/${name}`)) plain = false;
        out.push(`${mount}/${name}.${name}`);
      }
    }
  };
  for (const m of mounts(game)) walk(m.dir, m.name);
  return plain ? out : null;
}

/** Where the game's own assets are, with the engine's name for each place: its Content and its plugins'. */
function mounts(game: FoundGame): { dir: string; name: string }[] {
  const out = [{ dir: path.join(game.dir, 'Content'), name: '/Game' }];
  const plugins = (dir: string, depth: number) => {
    const here = entriesOf(dir);
    const own = here.find((d) => d.isFile() && /\.uplugin$/i.test(d.name));
    if (own) out.push({ dir: path.join(dir, 'Content'), name: `/${own.name.replace(/\.uplugin$/i, '')}` });
    else if (depth < 3) for (const d of here) if (d.isDirectory()) plugins(path.join(dir, d.name), depth + 1);
  };
  plugins(path.join(game.dir, 'Plugins'), 0);
  return out;
}

const entriesOf = (dir: string) => {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};

/** Whether another program has this file open for itself. Only Windows can say so. */
function held(file: string): boolean {
  try {
    closeSync(openSync(file, 'r+'));
    return false;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ENOENT';
  }
}

/** Something that has to be closed or done first; null when the check can start. */
export function busyNow(game: FoundGame, open: (f: string) => boolean = held): string | null {
  // Unity holds this file while the project is open in its editor. After a crash the file stays, held by nobody.
  // On macOS and Linux Unity says it itself, and read.ts hears it.
  if (game.engine === 'unity' && open(path.join(game.dir, 'Temp', 'UnityLockfile'))) return UNITY_IS_OPEN;
  return null;
}

export const UNITY_IS_OPEN =
  'This game is open in Unity, and Unity lets nothing else in meanwhile. Close it there and check again.';
