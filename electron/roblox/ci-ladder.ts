// The steps a Roblox game's files go through before anybody plays it, each on its own: the place is put together,
// its types, its lints and its format are checked, and Nightport reads the rest itself (preflight.ts). Every command is
// written here, with the project's folder only as something to read: no script, test or program of the project runs,
// and nothing is written into its folder. A step that couldn't do its work never counts as a pass. No Electron imports.
import { existsSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type { Reading } from '../games/read';
import type { GameCheckId, GameProblem } from '../shared/game';
import { readLuauLsp, readRojo, readSelene, readStylua, type RobloxTool, TOOL_NAMES, type ToolSaid } from './rojo';

/** The steps that need a program. */
export type ToolCheck = Extract<GameCheckId, 'compile' | 'types' | 'lint' | 'format'>;
export const TOOL_CHECKS: readonly ToolCheck[] = ['compile', 'types', 'lint', 'format'];

/** Dependencies, and what no part of the game is made of. */
export const NOT_OWN = /^(?:\.[^/\\]*|node_modules|Packages|DevPackages|ServerPackages)$/i;

export const PROJECT = 'default.project.json';

/**
 * The game's own code, as its project file names it: folders and files from the game's folder, without what lies
 * elsewhere, its packages, and what isn't there. Its tests too, which no place has in it.
 */
export function codeOf(dir: string): string[] {
  const found = new Set<string>();
  const add = (given: unknown) => {
    const p = typeof given === 'object' && given !== null ? (given as { optional?: unknown }).optional : given;
    if (typeof p !== 'string' || !p) return;
    let own = path.relative(dir, path.resolve(dir, p)).replaceAll('\\', '/');
    if (own.endsWith('.project.json')) own = path.posix.dirname(own);
    if (!own || own === '.' || own.startsWith('..') || path.isAbsolute(own)) return;
    if (own.split('/').some((s) => NOT_OWN.test(s)) || !existsSync(path.join(dir, own))) return;
    if (statSync(path.join(dir, own)).isDirectory() || /\.luau?$/i.test(own)) found.add(own);
  };
  const visit = (node: unknown) => {
    if (typeof node !== 'object' || node === null) return;
    for (const [k, v] of Object.entries(node))
      if (k === '$path') add(v);
      else visit(v);
  };
  try {
    visit((JSON.parse(readFileSync(path.join(dir, PROJECT), 'utf8')) as { tree?: unknown }).tree);
  } catch {
    // Rojo says what is wrong with it.
  }
  add('tests');
  const all = [...found].sort();
  // src/server is in src already.
  return all.filter((p) => !all.some((q) => q !== p && p.startsWith(`${q}/`)));
}

/** Named so that none of them can be read as an option. */
const here = (code: readonly string[]) => code.map((p) => `./${p}`);

export const sourcemapArgs = (map: string) => ['sourcemap', PROJECT, '--absolute', '-o', map];

export function argsFor(
  check: ToolCheck,
  o: { code: readonly string[]; place: string; map: string; definitions: string },
): string[] {
  if (check === 'compile') return ['build', PROJECT, '-o', o.place];
  if (check === 'types')
    return [
      'analyze',
      `--sourcemap=${o.map}`,
      `--definitions:@roblox=${o.definitions}`,
      '--flag:LuauSolverV2=true',
      ...here(o.code),
    ];
  if (check === 'lint') return ['--display-style=json2', ...here(o.code)];
  return ['--check', '--output-format=json', ...here(o.code)];
}

export const TOOL_OF: Record<ToolCheck, RobloxTool> = {
  compile: 'rojo',
  types: 'luau-lsp',
  lint: 'selene',
  format: 'stylua',
};

/** Where a game writes down which version of each tool it wants. */
const PIN_FILES = ['rokit.toml', 'aftman.toml', 'foreman.toml'] as const;

/** `rojo = "rojo-rbx/rojo@7.7.0"` (Rokit, Aftman) and `rojo = { ..., version = "=7.7.0" }` (Foreman). */
export function parsePins(toml: string): Record<string, string> {
  const pins: Record<string, string> = {};
  let inTools = false;
  for (const raw of toml.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const section = /^\[([^\]]+)\]$/.exec(line);
    if (section) inTools = section[1]!.trim() === 'tools';
    const kv = inTools ? /^([\w-]+)\s*=\s*(.+)$/.exec(line) : null;
    if (!kv) continue;
    const version =
      /^"[^"@]+@v?(\d[^"]*)"$/.exec(kv[2]!)?.[1] ?? /\bversion\s*=\s*"[=^~v]*(\d[^"]*)"/.exec(kv[2]!)?.[1];
    if (version) pins[kv[1]!.toLowerCase()] = version;
  }
  return pins;
}

export const versionIn = (text: string) => /\d+\.\d+\.\d+/.exec(text)?.[0] ?? null;

/** The version of a tool the game asks for, when it isn't the one that ran: its answer can differ then. */
export function otherVersion(dir: string, tool: RobloxTool, version: string): GameProblem | null {
  for (const file of PIN_FILES) {
    let toml: string;
    try {
      toml = readFileSync(path.join(dir, file), 'utf8');
    } catch {
      continue;
    }
    const want = parsePins(toml)[tool];
    if (!want || want === version) return null;
    return {
      kind: 'warning',
      file,
      line: null,
      text: `This game asks for ${TOOL_NAMES[tool]} ${want}, and ${version} did this check. Another version can say something else.`,
    };
  }
  return null;
}

const count = (n: number, one: string) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`;

/** What passed, by check. None of it says how the game plays. */
const GOOD: Record<ToolCheck, string> = {
  compile: 'Rojo puts the place together',
  types: 'The types hold',
  lint: 'Selene finds nothing wrong',
  format: 'Every script is formatted',
};

/**
 * What a tool said. It passed only when the tool ended well, everything it wrote was understood, and it showed that it
 * did its work.
 */
export function readTool(
  check: ToolCheck,
  o: {
    dir: string;
    code: number | null;
    text: string;
    /** compile: the place's size; null when there is none. */ place: number | null;
  },
): Reading {
  const said: ToolSaid & { done?: boolean } =
    check === 'compile'
      ? readRojo(o.text, o.dir)
      : check === 'types'
        ? readLuauLsp(o.text, o.dir)
        : check === 'lint'
          ? readSelene(o.text, o.dir)
          : readStylua(o.text, o.dir);
  const tool = TOOL_NAMES[TOOL_OF[check]];
  // The errors first, as every other check has them.
  const problems = [
    ...said.problems.filter((p) => p.kind === 'error'),
    ...said.problems.filter((p) => p.kind === 'warning'),
  ];
  const errors = said.problems.filter((p) => p.kind === 'error').length;
  if (errors) return { state: 'failed', summary: count(errors, 'error'), problems };
  const fail = (summary: string): Reading => ({
    state: 'failed',
    summary,
    problems: [
      ...said.rest
        .slice(0, 5)
        .map((text): GameProblem => ({ kind: 'error', file: null, line: null, text: text.trim() })),
      ...problems,
    ],
  });
  // Rojo tells how far it is in words of its own; the others write nothing Nightport doesn't know when all is well.
  if (check !== 'compile' && said.rest.length) return fail(`${tool} couldn't do its work`);
  // Lints alone end these two with a 1 as well.
  const lints = (check === 'types' || check === 'lint') && o.code === 1 && problems.length > 0;
  if (o.code !== 0 && !lints) return fail(`${tool} ended with code ${o.code ?? 'none'}`);
  if (check === 'compile' && !o.place) return fail('Rojo ended without a place');
  if (check === 'lint' && !said.done) return fail('Selene ended without its summary');
  return {
    state: 'passed',
    summary: problems.length ? `${GOOD[check]}, with ${count(problems.length, 'warning')}` : GOOD[check],
    problems,
  };
}
