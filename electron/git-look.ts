// Looking at a project with git without starting a program the project itself names. A repository's own settings can
// name programs git runs while it only reads (a filter's above all), and a folder that was copied or unpacked brings
// such settings along. What I set up on this PC (Git LFS, say) goes on working. No Electron.
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { runGit } from './git';
import type { ProgramOptions, Ran } from './programs';
import { gitProgram } from './providers/find';
import { UserError } from './store/repo';

/** Commands that only look, or write nothing but what Nightport keeps for itself. All others are asked for by me. */
const LOOKS = new Set(
  (
    'status diff diff-tree log show grep ls-files ls-tree rev-parse for-each-ref merge-base config remote symbolic-ref ' +
    'hash-object cat-file check-attr write-tree commit-tree update-ref'
  ).split(' '),
);
/** Those that read the files themselves, in repositories inside this one too. */
const READS_FILES = new Set(['status', 'diff', 'ls-files', 'add', 'reset', 'restore']);

/** Held in every look. Git hands these on to the git it starts in a submodule. */
const HELD = [
  'core.fsmonitor=false',
  'log.showSignature=false',
  'diff.external=',
  // Any other way of showing a submodule starts a diff in it, with its own diff programs.
  'diff.submodule=short',
].flatMap((c) => ['-c', c]);
/**
 * No hooks: a folder that can't be, under the file git itself is. Not /dev/null, which Windows takes for a folder's
 * name, nor an empty folder: Git LFS puts its own hooks wherever this points, also while it only looks.
 */
export const noHooks = async (): Promise<string[]> => [
  '-c',
  `core.hooksPath=${(await gitProgram()) ?? '/dev/null'}/none`,
];

/** Settings that can start a program in a look and have names of their own, and those that bring in more settings. */
const ASKED =
  '^(filter\\..*\\.(clean|smudge|process|required)|lfs\\.extension\\..*|hook\\..*|core\\.(sshcommand|askpass|gitproxy)' +
  '|credential\\.(.*\\.)?helper|remote\\..*\\.(uploadpack|vcs)|protocol\\..*|include\\.path|includeif\\..*\\.path' +
  '|core\\.(worktree|repositoryformatversion))$';
/** Used when git fetches an object that a partial clone left out. */
const FETCHES = /^(core\.(sshcommand|askpass|gitproxy)|credential\..*|remote\..*|protocol\..*)$/s;
/** What `git lfs install --local` writes: git finds git-lfs along PATH, as it does for the whole PC's. */
const LFS = /^git-lfs (clean -- %f|smudge (--skip )?-- %f|filter-process( --skip)?)$/;

interface Setting {
  /** The project's own, not this PC's. */
  own: boolean;
  key: string;
  value: string;
  origin: string;
}

interface Repo {
  top: string;
  gitDir: string;
  config: string;
}

export interface Look {
  /** Go before the git command. */
  flags: string[];
  env: Record<string, string>;
  /** The project's filters that don't run in it: files with one can look changed when a commit would change nothing. */
  off: string[];
}

/** The command in git's arguments. */
export function verbOf(args: readonly string[]): string {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-c' || args[i] === '-C') i++;
    else if (!args[i]!.startsWith('-')) return args[i]!;
  }
  return '';
}

export const isLook = (args: readonly string[]): boolean => LOOKS.has(verbOf(args));

/** A file as it is on the disk now: another one for each writing of it. */
async function stamp(file: string): Promise<string> {
  try {
    const s = await stat(file, { bigint: true });
    return `${s.dev}:${s.ino}:${s.size}:${s.mtimeNs}:${s.ctimeNs}`;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'none' : 'unsure';
  }
}

/** Where git most likely keeps what it knows of this folder. Only good once git named the same file (settingsOf). */
async function repoOf(cwd: string): Promise<Repo | null> {
  let top = await realpath(cwd).catch(() => null);
  while (top) {
    const at = path.join(top, '.git');
    const is = await stat(at).catch(() => null);
    if (is) {
      let gitDir = at;
      if (!is.isDirectory()) {
        const to = /^gitdir: (.+?)\s*$/.exec(await readFile(at, 'utf8').catch(() => ''))?.[1];
        if (!to) return null;
        gitDir = path.resolve(top, to);
      }
      const read = (name: string) => readFile(path.join(gitDir, name), 'utf8').catch(() => '');
      const common = path.resolve(gitDir, (await read('commondir')).trim());
      const isFolder = (name: string) =>
        stat(path.join(common, name)).then(
          (s) => s.isDirectory(),
          () => false,
        );
      // What git asks of it before it stops here. One that is broken it passes by, for the repository further up.
      const whole =
        /^(ref:\s*refs\/|[0-9a-f]{40,64}\s*$)/.test(await read('HEAD')) &&
        (await isFolder('objects')) &&
        (await isFolder('refs'));
      return whole ? { top, gitDir, config: path.join(common, 'config') } : null;
    }
    const up = path.dirname(top);
    top = up === top ? null : up;
  }
  return null;
}

const samePlace = async (a: string, b: string) => {
  const [x, y] = await Promise.all([a, b].map((p) => realpath(p).catch(() => null)));
  return x !== null && x === y;
};

/** Reads the settings with where each comes from. This starts nothing. */
async function readSettings(cwd: string): Promise<Setting[]> {
  const ask = (...more: string[]) =>
    runGit(['config', ...more, '--show-origin', '--includes', '-z', '--get-regexp', ASKED], { cwd, timeout: 60_000 });
  let ran = await ask('--show-scope');
  // A git before 2.26 can't say whose a setting is: then each counts as the project's.
  const scoped = ran.error?.code !== 129;
  if (!scoped) ran = await ask();
  // No git, or no such folder: the command itself says so.
  if (ran.error?.code === 'ENOENT') return [];
  // 1: there are none.
  if (ran.error && ran.error.code !== 1) throw new UserError("Git couldn't read this project's settings.");
  const parts = ran.stdout.split('\0');
  const found: Setting[] = [];
  const step = scoped ? 3 : 2;
  for (let i = 0; i + step <= parts.length; i += step) {
    const scope = scoped ? parts[i]! : 'local';
    const entry = parts[i + step - 1]!;
    const end = entry.indexOf('\n');
    found.push({
      own: !['system', 'global', 'command'].includes(scope),
      key: end < 0 ? entry : entry.slice(0, end),
      value: end < 0 ? '' : entry.slice(end + 1),
      origin: parts[i + step - 2]!,
    });
  }
  return found;
}

const isInclude = (s: Setting) => /^include(if\..*)?\.path$/s.test(s.key);
const nameIn = (key: string) => key.slice(key.indexOf('.') + 1, key.lastIndexOf('.'));
const lastIn = (key: string) => key.slice(key.lastIndexOf('.') + 1);
const isProgram = (s: Setting) => s.key.startsWith('filter.') && lastIn(s.key) !== 'required';

/** Git ends a name on its command line at the first "=". A sign that isn't text came out of git as another one. */
const isOdd = (name: string) => /[=\uFFFD]/.test(name);

/** From git 2.54 on, settings can name hooks too, which core.hooksPath doesn't hold. */
const namedHooks = (own: readonly Setting[]): string[] => [
  ...new Set(own.filter((s) => s.own && /^hook\..*\./s.test(s.key)).map((s) => nameIn(s.key))),
];

/** What these settings ask a look to hold back. `odd`: a name that can't be given to git on its command line. */
function holdBack(all: readonly Setting[]): Look & { odd: string | null } {
  const own = all.filter((s) => s.own);
  const mine = all.filter((s) => !s.own);
  const flags: string[] = [];
  const off: string[] = [];
  let odd: string | null = null;
  const set = (key: string, value: string) => {
    if (isOdd(key)) odd ??= nameIn(key);
    flags.push('-c', `${key}=${value}`);
  };
  const filters = (from: readonly Setting[]) => [...new Set(from.filter(isProgram).map((s) => nameIn(s.key)))];
  const valueIn = (from: readonly Setting[], key: string) => from.findLast((s) => s.key === key)?.value;

  // Git LFS starts the programs of its extensions by itself, whoever set it up.
  const extended = own.some((s) => s.key.startsWith('lfs.extension.'));
  for (const name of filters(extended ? all : own)) {
    const programs = own.filter((s) => isProgram(s) && nameIn(s.key) === name);
    const lfs = all.some((s) => isProgram(s) && nameIn(s.key) === name && s.value.includes('git-lfs'));
    const stop = extended && lfs;
    if (!stop && programs.every((s) => LFS.test(s.value))) continue;
    // As this PC has it without the project, or not at all. A process counts before the other two, also an empty
    // one: where only the project has one, this PC's own can't be had back.
    const had = (part: string) => valueIn(mine, `filter.${name}.${part}`);
    const process = programs.some((s) => lastIn(s.key) === 'process');
    const back = !stop && (!process || Boolean(had('process')));
    for (const part of ['clean', 'smudge', 'process'])
      if (part !== 'process' || process || stop || had(part)) set(`filter.${name}.${part}`, (back && had(part)) || '');
    set(`filter.${name}.required`, (back && had('required')) || 'false');
    if (stop || programs.some((s) => s.value && lastIn(s.key) !== 'smudge')) off.push(name);
  }
  for (const name of namedHooks(own)) set(`hook.${name}.enabled`, 'false');
  const fetches = own.some((s) => FETCHES.test(s.key));
  return { flags, off, odd, env: fetches ? { GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: 'none' } : {} };
}

/** Repositories whose settings hold nothing back, by their settings as they were then. Nothing else is remembered. */
const plain = new Map<string, string>();
/** The repositories inside one, by its index as it was then. */
const inner = new Map<string, { stamp: string; paths: string[] }>();
const MOST_KEPT = 500;
/** Looks that start together ask once. */
const asking = new Map<string, Promise<unknown>>();

function once<T>(key: string, ask: () => Promise<T>): Promise<T> {
  const had = asking.get(key) as Promise<T> | undefined;
  if (had) return had;
  const now = ask().finally(() => asking.delete(key));
  asking.set(key, now);
  return now;
}

function keep<T>(where: Map<string, T>, key: string, value: T): void {
  if (where.size >= MOST_KEPT) where.clear();
  where.set(key, value);
}

/** Null when this repository's settings hold nothing back. */
async function settingsOf(cwd: string, repo: Repo | null): Promise<Setting[] | null> {
  const files = repo ? [repo.config, path.join(repo.gitDir, 'config.worktree')] : [];
  const now = (await Promise.all(files.map(stamp))).join('|');
  if (repo && plain.get(repo.gitDir) === now) return null;
  return once(`settings|${repo?.gitDir ?? cwd}|${now}`, async () => {
    const all = await readSettings(cwd);
    const { flags, env } = holdBack(all);
    if (flags.length || Object.keys(env).length) return all;
    // Remembered only when git read the very file that is watched here, and that file brings in no other.
    const from = all.find((s) => s.own && s.key === 'core.repositoryformatversion')?.origin;
    const tree = all.findLast((s) => s.own && s.key === 'core.worktree')?.value;
    if (
      repo &&
      from?.startsWith('file:') &&
      !now.includes('unsure') &&
      !all.some((s) => s.own && isInclude(s)) &&
      (await samePlace(path.resolve(repo.top, from.slice(5)), repo.config)) &&
      (tree === undefined || (await samePlace(path.resolve(repo.gitDir, tree), repo.top)))
    )
      keep(plain, repo.gitDir, now);
    return null;
  });
}

/** The folders of the repositories inside this one that git goes into: submodules, and others it was given. */
async function reposIn(cwd: string, repo: Repo | null, settings: Promise<unknown>): Promise<string[]> {
  const index = repo && path.join(repo.gitDir, 'index');
  const now = index ? await stamp(index) : 'unsure';
  const had = index ? inner.get(index) : undefined;
  if (had && had.stamp === now) return had.paths;
  return once(`inner|${index ?? cwd}|${now}`, async () => {
    const hooks = await noHooks();
    const ask = (...args: string[]) =>
      runGit([...HELD, ...hooks, ...args], { cwd, timeout: 60_000, maxBuffer: 256 * 1024 * 1024 });
    const [top, listed] = await Promise.all([
      repo ? repo.top : ask('rev-parse', '--show-toplevel').then((r) => r.stdout.trim()),
      ask('ls-files', '--stage', '-z', '--full-name', '--', ':/'),
    ]);
    if (listed.error) {
      // No repository, or none of its files here: git says so itself when it is asked to look.
      if (listed.error.code === 128) return [];
      throw new UserError("Git couldn't list this project's files.");
    }
    const paths = listed.stdout
      .split('\0')
      .filter((l) => l.startsWith('160000 '))
      .map((l) => path.join(top, l.slice(l.indexOf('\t') + 1)));
    await settings;
    // Only for a repository known to be this one (settingsOf).
    if (index && now !== 'unsure' && plain.has(repo.gitDir)) keep(inner, index, { stamp: now, paths });
    return paths;
  });
}

/** Every setting that counts in a look at this folder, with those of the repositories git goes into. */
async function gather(cwd: string, deep: boolean, seen: Set<string>): Promise<Setting[]> {
  const repo = await repoOf(cwd);
  const key = repo?.gitDir ?? path.resolve(cwd);
  if (seen.has(key)) return [];
  seen.add(key);
  const settings = settingsOf(cwd, repo);
  const [own, inside] = await Promise.all([settings, deep ? reposIn(cwd, repo, settings) : []]);
  const there = await Promise.all(
    inside.map(async (dir) => ((await stamp(path.join(dir, '.git'))) === 'none' ? [] : gather(dir, true, seen))),
  );
  return [...(own ?? []), ...there.flat()];
}

/** What goes with a git command that only looks at `cwd`. Throws, in words, when it can't be done safely. */
export async function lookAt(cwd: string, args: readonly string[]): Promise<Look> {
  const verb = verbOf(args);
  const files = READS_FILES.has(verb);
  const { flags, env, off, odd } = holdBack(await gather(cwd, files, new Set()));
  if (odd !== null && (files || verb === 'update-ref'))
    throw new UserError(
      `This project's own Git settings name a program in a way Nightport can't switch off (${shownName(odd)}), so it didn't look at the changes. Use git in a terminal here, or take that setting out.`,
    );
  return {
    flags: [...HELD, ...(await noHooks()), ...flags],
    env,
    off: [...new Set(off)].map(shownName),
  };
}

/**
 * What goes with a git command that I asked for and that runs no hooks: neither files in a folder nor those the
 * project's settings name, in submodules too. All else of the project works. Throws, in words, when it can't be done.
 */
export async function withoutHooks(cwd: string): Promise<string[]> {
  const names = namedHooks(await gather(cwd, true, new Set()));
  const odd = names.find(isOdd);
  if (odd !== undefined)
    throw new UserError(
      `This project's own Git settings name a hook in a way Nightport can't switch off (${shownName(odd)}), so nothing was done. Use git in a terminal here, or take that setting out.`,
    );
  return [...(await noHooks()), ...names.flatMap((name) => ['-c', `hook.${name}.enabled=false`])];
}

const shownName = (name: string) => name.replace(/[\p{C}]/gu, '?').slice(0, 40) || 'no name';

/** Runs a git command that only looks. Refused, it fails with a UserError. */
export async function gitLook(args: string[], options: ProgramOptions & { cwd: string }): Promise<Ran> {
  try {
    const { flags, env } = await lookAt(options.cwd, args);
    return await runGit([...flags, ...args], { ...options, env: { ...process.env, ...options.env, ...env } });
  } catch (e) {
    if (!(e instanceof UserError)) throw e;
    return { error: e, stdout: '', stderr: e.message };
  }
}
