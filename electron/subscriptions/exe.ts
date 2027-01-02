// Where the Claude Code and Codex programs are. The private build ships both (unpacked next to
// app.asar) and uses its own copies first (electron/private/programs.ts). The public build ships
// neither: it runs the ones the person installed and signed in to themselves, found the way their
// terminal would find them.
// No Electron imports.
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runProgram } from '../programs';
import { firstThere, isThere, nodeProgram, placesOnPath, Program } from '../providers/find';

const WIN = process.platform === 'win32';

/** Files inside app.asar that other programs run are unpacked next to it (see forge.config.mts). */
export const unpacked = (p: string) =>
  p.replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);

/** A file inside an installed package, when the package and the file are there. */
export function packageFile(pkg: string, ...rel: string[]): string | null {
  try {
    const p = unpacked(path.join(path.dirname(require.resolve(`${pkg}/package.json`)), ...rel));
    return existsSync(p) ? p : null;
  } catch {
    return null;
  }
}

/**
 * How to run a program without a shell: Claude Code installed from npm is a script (its cli.js),
 * run with the system's Node; anything else runs as itself.
 */
export const programCommand = (file: string, args: string[]): [string, string[]] =>
  // With no Node on PATH, one beside the script, as npm's own starters do.
  file.endsWith('.js') ? [nodeProgram() ?? path.join(path.dirname(file), 'node'), [file, ...args]] : [file, args];

/** What a folder holds; nothing when it isn't there. */
const list = (dir: string): Promise<string[]> => readdir(dir).catch(() => []);

/** npm's global folder on Windows (where `npm i -g` puts packages and their .cmd shims). */
const npmGlobal = (env: NodeJS.ProcessEnv) => (env.APPDATA ? path.join(env.APPDATA, 'npm') : null);

/**
 * Where Claude Code is as the person installed it: the native installer's program (~/.local/bin),
 * one on PATH, or the npm package's own entry point (a .cmd shim can't be run without a shell).
 */
export function claudePlaces(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string[] {
  const name = WIN ? 'claude.exe' : 'claude';
  const npm = npmGlobal(env);
  const npmPkg = npm ? path.join(npm, 'node_modules', '@anthropic-ai', 'claude-code') : null;
  return [
    path.join(home, '.local', 'bin', name),
    ...placesOnPath(name, env.PATH ?? ''),
    ...(npmPkg ? [path.join(npmPkg, 'bin', name), path.join(npmPkg, 'cli.js')] : []),
  ];
}

/** The Codex program this build ships (private), or null. */
export const bundledCodex = () =>
  WIN
    ? packageFile(
        `@openai/codex-${process.platform}-${process.arch}`,
        'vendor',
        'x86_64-pc-windows-msvc',
        'bin',
        'codex.exe',
      )
    : null;

/** Codex's native program inside an npm-installed @openai/codex (its vendor folder's layout varies). */
async function codexInPackage(pkgDir: string): Promise<string | null> {
  const exe = WIN ? 'codex.exe' : 'codex';
  const roots = [path.join(pkgDir, 'vendor')];
  const nested = path.join(pkgDir, 'node_modules', '@openai');
  for (const d of await list(nested)) if (d.startsWith('codex-')) roots.push(path.join(nested, d, 'vendor'));
  for (const root of roots) {
    const triples = await list(root);
    const hit = await firstThere(
      triples.flatMap((t) => [path.join(root, t, 'bin', exe), path.join(root, t, 'codex', exe)]),
    );
    if (hit) return hit;
  }
  return null;
}

const STORE_PACKAGES =
  'HKCU\\Software\\Classes\\Local Settings\\Software\\Microsoft\\Windows\\CurrentVersion\\AppModel\\Repository\\Packages';

/**
 * The folders of the Codex desktop app from the Microsoft Store (OpenAI.Codex), newest first, from
 * the registry: a person can't list WindowsApps, but can run a program inside a package they have.
 */
async function codexStoreFolders(): Promise<string[]> {
  if (!WIN) return [];
  const reg = async (args: string[]) => {
    const { error, stdout } = await runProgram(
      path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe'),
      ['query', ...args],
      { timeout: 5000 },
    );
    if (error) throw error;
    return stdout;
  };
  try {
    const keys = (await reg([STORE_PACKAGES, '/f', 'OpenAI.Codex_', '/k']))
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => /\\OpenAI\.Codex_[^\\]+$/.test(l));
    const folders: string[] = [];
    for (const key of keys) {
      const m = /PackageRootFolder\s+REG_SZ\s+(.+)$/m.exec(await reg([key, '/v', 'PackageRootFolder']));
      if (m) folders.push(m[1]!.trim());
    }
    const version = (f: string) => (/_(\d+(?:\.\d+)*)_/.exec(path.basename(f))?.[1] ?? '0').split('.').map(Number);
    return folders.sort((a, b) => {
      const [x, y] = [version(a), version(b)];
      for (let i = 0; i < Math.max(x.length, y.length); i++)
        if ((x[i] ?? 0) !== (y[i] ?? 0)) return (y[i] ?? 0) - (x[i] ?? 0);
      return 0;
    });
  } catch {
    return [];
  }
}

let storeCodexSeen: string | null = null;

/**
 * The Codex program inside the Codex desktop app. Kept while it is there (an update moves it), so
 * status checks don't ask the registry each time.
 */
async function storeCodex(): Promise<string | null> {
  if (storeCodexSeen && (await isThere(storeCodexSeen))) return storeCodexSeen;
  return (storeCodexSeen = await codexInStoreFolders(await codexStoreFolders()));
}

/** The first of these Codex app folders (newest first) that has the Codex program. */
const codexInStoreFolders = (folders: string[]) =>
  firstThere(folders.map((f) => path.join(f, 'app', 'resources', 'codex.exe')));

/** Whether this profile has the Codex desktop app (its per-user data folder, made on install). */
async function hasCodexApp(env: NodeJS.ProcessEnv): Promise<boolean> {
  const packages = env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Packages') : null;
  return !!packages && (await list(packages)).some((d) => d.startsWith('OpenAI.Codex_'));
}

/**
 * Codex as the person installed it: on PATH as a program, or where OpenAI's installer puts it. A Nightport that was
 * open during the install still has the old PATH. Else codexElsewhere.
 */
export function codexOnPath(env: NodeJS.ProcessEnv = process.env, home = os.homedir()): string[] {
  const name = WIN ? 'codex.exe' : 'codex';
  const own = WIN
    ? env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'bin')
    : path.join(home, '.local', 'bin');
  return [...placesOnPath(name, env.PATH ?? ''), ...(own ? [path.join(own, name)] : [])];
}

/**
 * Inside npm's global @openai/codex, or inside the Codex desktop app (Windows). `storeFolders` stands
 * in for the registry in tests.
 */
export async function codexElsewhere(
  env: NodeJS.ProcessEnv = process.env,
  storeFolders?: string[],
): Promise<string | null> {
  const npm = npmGlobal(env);
  const fromNpm = npm ? await codexInPackage(path.join(npm, 'node_modules', '@openai', 'codex')) : null;
  if (fromNpm || !WIN || !(await hasCodexApp(env))) return fromNpm;
  return storeFolders ? codexInStoreFolders(storeFolders) : storeCodex();
}

/** Which copies a build runs: its own first (private), or only the person's own (public). */
export interface CliPrograms {
  claude: Program;
  codex: Program;
}

export const INSTALLED_ONLY: CliPrograms = {
  claude: new Program(() => claudePlaces()),
  codex: new Program(
    () => codexOnPath(),
    () => codexElsewhere(),
  ),
};
