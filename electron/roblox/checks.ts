// A Roblox game's checks on its files, for the same runs, results and proofs every other game has
// (electron/games/runner.ts). They exist only where Roblox support is on for the project, and each says in its own
// words why it can't run. They are static: nothing here plays a game, so nothing here can stand for a test in Roblox
// Studio, and those are listed as what Nightport can't do. No Electron imports.
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { FoundGame } from '../games/detect';
import type { Reading } from '../games/read';
import type { GameCheck, GameCheckId } from '../shared/game';
import {
  argsFor,
  codeOf,
  otherVersion,
  readTool,
  sourcemapArgs,
  TOOL_CHECKS,
  TOOL_OF,
  type ToolCheck,
  versionIn,
} from './ci-ladder';
import { gameFiles, type GameFiles, preflight } from './preflight';
import { readIdentity } from './project';
import {
  findDefinitions,
  findTool,
  plainSourcemap,
  readRojo,
  ROBLOX_TOOLS,
  type RobloxTool,
  sourcemapFiles,
  TOOL_NAMES,
  type ToolFound,
  type ToolLook,
} from './rojo';

/**
 * Whether a change in this file can change what a check says. Not the list other engines have: a Roblox game's own
 * code may well lie in a folder called Library or Logs, and a .txt is a part of the game. Notes, the tools' own folders
 * and the place Rojo builds beside the game are none of it.
 */
export const isRobloxFile = (file: string) =>
  !/(?:^|\/)\.[^/]+\/|\.(?:md|base|log|lock)$|(?:^|\/)local-test\.rbxlx?$/i.test(file.replaceAll('\\', '/'));

/** What there is to check a game with, and what of it can be checked. */
export interface RobloxKit {
  tools: Record<RobloxTool, ToolFound>;
  definitions: string | null;
  files: GameFiles;
  code: string[];
  /** A chat's copy that lacks a file Rojo needs, though the game is in order: why no place can be made of it. */
  bare: string | null;
}

/** `inside`: the project's own folder, then the one it is asked for: findTool() never settles for their programs. */
export async function lookForKit(game: FoundGame, look: ToolLook, inside: readonly string[]): Promise<RobloxKit> {
  return {
    tools: Object.fromEntries(ROBLOX_TOOLS.map((t) => [t, findTool(t, look, inside)])) as RobloxKit['tools'],
    definitions: findDefinitions(look),
    files: await gameFiles(game.dir),
    code: codeOf(game.dir),
    bare: inside[0] === inside[1] ? null : bareCopy(game.dir),
  };
}

/** WeldBox keeps the marker out of git, so a worktree starts without it, and Rojo builds nothing with a file missing. */
function bareCopy(dir: string): string | null {
  const { identity } = readIdentity(dir);
  return identity.state === 'missing'
    ? `This is a chat's own copy, and git left ${identity.file} out of it. The project file needs that one, so Rojo can't put the place together here. In the project's own folder it can.`
    : null;
}

const own = (kit: RobloxKit) =>
  kit.files.files.some((f) => /\.luau?$/i.test(f) && kit.code.some((c) => f === c || f.startsWith(`${c}/`)));

/** luau-lsp runs such a file to know its settings, and Nightport runs no code that came with a project. */
const CONFIG_IS_CODE = (file: string) =>
  `This game sets Luau up with ${file}, which is code that luau-lsp would run. Nightport runs no code that came with a project. A .luaurc file does the same without it.`;

/** Why a check can't run now, or null. */
function whyNot(id: ToolCheck, game: FoundGame, kit: RobloxKit): string | null {
  const has = (...names: string[]) => names.some((n) => existsSync(path.join(game.dir, n)));
  const none = kit.tools[TOOL_OF[id]].why;
  if (none) return none;
  if (id === 'compile') return kit.bare;
  if (!own(kit)) return 'The project file names no Luau scripts to check yet.';
  if (id === 'lint')
    return has('selene.toml')
      ? null
      : 'This game has no selene.toml, so Selene can\'t know Roblox\'s own words. Add one with std = "roblox".';
  if (id === 'format')
    return has('stylua.toml', '.stylua.toml', '.editorconfig')
      ? null
      : 'This game has no stylua.toml, so it has no format to be checked against.';
  if (kit.tools.rojo.why) return `The types need Rojo's map of the game first. ${kit.tools.rojo.why}`;
  if (kit.bare) return kit.bare;
  if (!kit.definitions)
    return "Roblox's own types (globalTypes.d.luau) aren't in the Roblox tools folder, so nothing would be known of them.";
  if (kit.files.cut) return 'This folder has more files than Nightport goes through, so its types are left alone.';
  return kit.files.configs.length ? CONFIG_IS_CODE(kit.files.configs[0]!) : null;
}

const ABOUT: Record<ToolCheck, [string, string]> = {
  compile: ['Rojo build', "Has Rojo put the place together from the game's files. It doesn't read the scripts."],
  types: ['Types', "Checks the scripts' types with luau-lsp and Roblox's own types."],
  lint: ['Lint', 'Looks for mistakes in the scripts with Selene and the rules in selene.toml.'],
  format: ['Format', "Checks that StyLua's format is kept. It changes nothing."],
};

const NEEDS_STUDIO =
  "Only Roblox Studio can play it, and Nightport doesn't work in Studio for a game yet. Its other checks read files and don't stand for this.";

/** Every check a Roblox game has, with those Nightport can't do. Words for a kit: why none of them can run. */
export function robloxChecks(game: FoundGame, kit: RobloxKit | string): GameCheck[] {
  const all = checksWith(game, typeof kit === 'string' ? null : kit);
  return typeof kit === 'string' ? all.map((c) => ({ ...c, blocked: kit })) : all;
}

function checksWith(game: FoundGame, kit: RobloxKit | null): GameCheck[] {
  return [
    ...TOOL_CHECKS.map((id): GameCheck => {
      const [title, about] = ABOUT[id];
      return { id, title, about, quick: true, blocked: kit && whyNot(id, game, kit) };
    }),
    {
      id: 'preflight',
      title: 'File check',
      about:
        "Reads the game's files for R6 leftovers, too many shadows and risky scripts. Studio's own settings aren't in them.",
      quick: true,
      blocked: null,
    },
    {
      id: 'tests',
      title: 'Tests',
      about: "Would run the game's own tests.",
      quick: false,
      blocked: "The game's tests are code that came with the project, and Nightport doesn't run that for Roblox.",
    },
    { id: 'start', title: 'Starts', about: 'Would play the game for a moment.', quick: false, blocked: NEEDS_STUDIO },
  ];
}

export interface RobloxStep {
  tool: RobloxTool;
  file: string;
  args: string[];
  cwd: string;
  minutes: number;
}

export interface StepEnded {
  code: number | null;
  late: boolean;
  error: string | null;
  /** Everything it wrote, each output whole. */
  text: string;
}

export interface RobloxWork {
  game: FoundGame;
  kit: RobloxKit;
  /** This run's own folder. Nothing is written anywhere else. */
  out: string;
  stopped(): boolean;
  run(step: RobloxStep): Promise<StepEnded>;
}

const blocked = (summary: string): Reading => ({ state: 'blocked', summary, problems: [] });
const failed = (summary: string): Reading => ({ state: 'failed', summary, problems: [] });

/** The first `.config.luau` on the way up from any of these files, wherever they are. */
function configAbove(files: readonly string[]): string | null {
  const seen = new Set<string>();
  for (const f of files)
    for (let d = path.dirname(path.resolve(f)); !seen.has(d); d = path.dirname(d)) {
      seen.add(d);
      const at = path.join(d, '.config.luau');
      if (existsSync(at)) return at;
    }
  return null;
}

/** One check. Null when it was stopped. */
export async function runRobloxCheck(id: GameCheckId, w: RobloxWork): Promise<Reading | null> {
  if (id === 'preflight') return preflight(w.game.dir, w.stopped);
  if (!(TOOL_CHECKS as readonly string[]).includes(id)) return blocked(NEEDS_STUDIO);
  const check = id as ToolCheck;
  const why = whyNot(check, w.game, w.kit);
  if (why) return blocked(why);
  const { dir } = w.game;
  const map = path.join(w.out, 'sourcemap.json');
  const place = path.join(w.out, 'build.rbxlx');
  const step = async (tool: RobloxTool, args: string[], minutes: number): Promise<StepEnded | Reading | null> => {
    const ended = await w.run({ tool, file: w.kit.tools[tool].file!, args, cwd: dir, minutes });
    if (w.stopped()) return null;
    if (ended.error) return failed(`${TOOL_NAMES[tool]} didn't start: ${ended.error}`);
    if (ended.late) return failed(`${TOOL_NAMES[tool]} took longer than ${minutes} minutes, so Nightport ended it`);
    return ended;
  };
  try {
    const tool = TOOL_OF[check];
    const asked = await step(tool, ['--version'], 1);
    if (!asked || 'state' in asked) return asked;
    const version = versionIn(asked.text);
    if (asked.code !== 0 || !version) return failed(`${TOOL_NAMES[tool]} doesn't say which version it is`);
    if (check === 'types') {
      const made = await step('rojo', sourcemapArgs(map), 5);
      if (!made || 'state' in made) return made;
      if (made.code !== 0)
        return {
          ...blocked("The types weren't checked: Rojo can't read the project"),
          problems: readRojo(made.text, dir).problems,
        };
      const text = plainSourcemap(readFileSync(map, 'utf8'));
      writeFileSync(map, text);
      const config = configAbove([...sourcemapFiles(text), path.join(dir, 'x')]);
      if (config) return blocked(CONFIG_IS_CODE(path.relative(dir, config).replaceAll('\\', '/')));
    }
    const ended = await step(
      tool,
      argsFor(check, { code: w.kit.code, place, map, definitions: w.kit.definitions ?? '' }),
      10,
    );
    if (!ended || 'state' in ended) return ended;
    const size = check === 'compile' ? (statSync(place, { throwIfNoEntry: false })?.size ?? null) : null;
    const said = readTool(check, { dir, code: ended.code, text: ended.text, place: size });
    const other = otherVersion(dir, tool, version);
    return {
      ...said,
      // The very program that said it: another version can say something else.
      summary: `${said.summary} (${TOOL_NAMES[tool]} ${version})`,
      problems: other ? [...said.problems, other] : said.problems,
    };
  } finally {
    // As big as the game, and the result is all anybody asks for.
    rmSync(map, { force: true });
    rmSync(place, { force: true });
  }
}
