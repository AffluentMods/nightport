// Git for the changes pane and worktree chats. Every call runs git directly (no shell) with settings
// that stop a repository from making the app run code: no fsmonitor, no external diff or textconv
// drivers, and no hooks on commits, merges and pushes the app makes. What only looks starts no program the project's
// settings name either (git-look.ts); what I ask for (stage, commit, merge) works as git does. It pushes one branch,
// and only when I press the button for it (electron/pull-requests.ts).
import { existsSync, mkdirSync } from 'node:fs';
import {
  appendFile,
  copyFile,
  lstat,
  mkdir,
  open,
  readFile,
  readlink,
  rm,
  rmdir,
  stat,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { runGit, TOP_LEVEL_MESSAGES } from './git';
import { isLook, lookAt, withoutHooks } from './git-look';
import { gitProgram, isThere } from './providers/find';
import { UserError } from './store/repo';
import type { FileDiff, GitCommit, GitFile, GitStatus, SavePoint } from './shared/types';

export type { FileDiff, GitCommit, GitFile, GitStatus };

const MAX_DIFF = 2 * 1024 * 1024;
/** Settings that name a program git starts for a push. */
const RUNS_ON_PUSH =
  '^(core\\.(sshcommand|askpass|gitproxy)|credential\\.(.*\\.)?helper|remote\\..*\\.(receivepack|vcs|proxy)|push\\.gpgsign|gpg\\..*program|lfs\\.customtransfer\\..*\\.path)$';

export class GitError extends Error {
  override name = 'GitError';
  constructor(
    message: string,
    readonly stderr: string,
    readonly code: number | null,
  ) {
    super(message);
  }
}

/** Where the kept states of chats' copies are, out of sight of branches and tags. */
const SAVES = 'refs/nightport/saved';
/** How a copy was before each message, kept by itself: the newest few, and never a reason to hold on to a copy. */
const TURNS = 'refs/nightport/turns';
const TURNS_KEPT = 15;
/** In the text of a kept state: the files in it that are as they were in the folder, not as a filter makes them. */
const AS_THEY_WERE = 'Files-as-they-were: ';
/** A message waits no longer than this for its checkpoint. */
export const TURN_MS = 5000;

/**
 * Goes before a git command that is given a file's name: git takes names for patterns, so `x[12].txt` would mean
 * `x1.txt` too, and discarding one file would throw away what changed in the other. A switch of the one command,
 * not the environment of all: a repository's own hooks may use patterns.
 */
const BY_NAME = '--literal-pathspecs';
const PLAIN_DIFF = ['--no-ext-diff', '--no-textconv'];

/** Who a commit is by when this PC's git has no name for me. */
const AS_NIGHTPORT = ['-c', 'user.name=Nightport', '-c', 'user.email=nightport@localhost'];
/** A first version holds at most this much: it is a second copy of every file, made while I wait. */
const FIRST_FILES = 20_000;
const FIRST_BYTES = 1024 ** 3;
/** Installed packages: never part of a first version. */
const PACKAGES = ['node_modules/', '.venv/', 'venv/', '__pycache__/'];

/** What git knows of a folder: `none` has no repository, `empty` has one without a commit. */
type History = 'ready' | 'none' | 'empty' | 'missing' | 'gone' | 'owner' | 'unreadable';

export class GitOps {
  /** `dir`: where the copy of an index lies while a state is kept. */
  constructor(private readonly dir: string) {
    mkdirSync(dir, { recursive: true });
  }

  private static readonly SAFE = [
    '-c',
    'core.fsmonitor=false',
    '-c',
    'core.longpaths=true',
    '-c',
    'core.quotepath=false',
    '-c',
    'color.ui=false',
    '-c',
    'diff.external=',
  ];

  async run(
    cwd: string,
    args: string[],
    opts: {
      noHooks?: boolean;
      /** Whether it only looks (git-look.ts), where the command itself doesn't say. */
      look?: boolean;
      allowFail?: boolean;
      env?: Record<string, string>;
      timeout?: number;
      input?: string;
    } = {},
  ): Promise<string> {
    const look = (opts.look ?? isLook(args)) ? await lookAt(cwd, args) : null;
    const full = [...GitOps.SAFE, ...(look?.flags ?? (opts.noHooks ? await withoutHooks(cwd) : [])), ...args];
    const env = { ...opts.env, ...look?.env };
    const { error, stdout, stderr } = await runGit(full, {
      cwd,
      ...(Object.keys(env).length ? { env: { ...process.env, ...env } } : {}),
      ...(opts.input === undefined ? {} : { input: opts.input }),
      timeout: opts.timeout ?? 60_000,
      maxBuffer: 64 * 1024 * 1024,
    });
    if (error && !opts.allowFail) {
      const first = stderr.trim().split('\n').find(Boolean) ?? error.message;
      const name = args.find((a) => !a.startsWith('-')) ?? args[0];
      throw new GitError(`git ${name} failed: ${first}`, stderr, typeof error.code === 'number' ? error.code : null);
    }
    return stdout;
  }

  private async tryRun(cwd: string, args: string[], env?: Record<string, string>): Promise<string | null> {
    try {
      return (await this.run(cwd, args, env ? { env } : {})).trim();
    } catch {
      return null;
    }
  }

  async currentBranch(cwd: string): Promise<string> {
    const b = await this.tryRun(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
    if (b && b !== 'HEAD') return b;
    const sha = await this.tryRun(cwd, ['rev-parse', 'HEAD']);
    if (!sha) throw await this.whyNoHistory(cwd);
    return sha;
  }

  async hasHead(cwd: string): Promise<boolean> {
    return (await this.tryRun(cwd, ['rev-parse', '--verify', '-q', 'HEAD'])) !== null;
  }

  /** What to compare with: the last commit, or nothing at all before the first, by git's own name for it here. */
  async lastOrNothing(cwd: string): Promise<string> {
    if (await this.hasHead(cwd)) return 'HEAD';
    return (await this.run(cwd, ['hash-object', '-t', 'tree', '--stdin'], { input: '' })).trim();
  }

  /** Asked only once something failed. What isn't sure is `unreadable`: nothing may be made in such a folder. */
  private async history(cwd: string): Promise<History> {
    if (!(await gitProgram())) return 'missing';
    if (!(await isThere(cwd))) return 'gone';
    const env = { LC_ALL: 'C' };
    try {
      await this.run(cwd, ['rev-parse', '--show-toplevel'], { env });
    } catch (e) {
      const said = e instanceof GitError ? e.stderr : '';
      if (/dubious ownership/i.test(said)) return 'owner';
      const none = /not a git repository/i.test(said) && !(await isThere(path.join(cwd, '.git')));
      return none ? 'none' : 'unreadable';
    }
    try {
      await this.run(cwd, ['rev-parse', '--verify', '-q', 'HEAD'], { env });
      return 'ready';
    } catch (e) {
      // Without a commit git says nothing and ends with 1.
      return e instanceof GitError && e.code === 1 && !e.stderr.trim() ? 'empty' : 'unreadable';
    }
  }

  private async whyNoHistory(cwd: string): Promise<UserError> {
    const is = await this.history(cwd);
    return new UserError(...NO_HISTORY[is === 'ready' ? 'unreadable' : is]);
  }

  /**
   * Starts the history of a folder I picked, after my yes: a repository where there is none, and a first commit of
   * the files as they are. Installed packages and what `keepOut` names are left out, in git's own list of ignored
   * files: no file of the folder is touched. If it fails, a repository made here goes again.
   */
  async startHistory(cwd: string, keepOut: (rel: string) => boolean): Promise<void> {
    const was = await this.history(cwd);
    if (was === 'ready') return;
    if (was !== 'none' && was !== 'empty') throw new UserError(...NO_HISTORY[was]);
    const made = path.join(cwd, '.git');
    try {
      if (was === 'none') await this.run(cwd, ['init', '-q']);
      const ignored = path.resolve(cwd, (await this.run(cwd, ['rev-parse', '--git-path', 'info/exclude'])).trim());
      const top = (await this.run(cwd, ['rev-parse', '--show-prefix'])).trim();
      await mkdir(path.dirname(ignored), { recursive: true });
      await appendFile(ignored, `\n${PACKAGES.join('\n')}\n`);
      const files = await this.listFiles(cwd, FIRST_FILES + 1);
      const secret = files.filter(keepOut);
      // Each by its full name, with the signs git reads as a pattern taken as they are.
      const names = secret.map((f) => `/${top}${f}`.replace(/[\\*?[\]]| $/g, '\\$&'));
      if (names.length) await appendFile(ignored, `${names.join('\n')}\n`);
      let bytes = 0;
      for (const f of files) bytes += (await lstat(path.join(cwd, f)).catch(() => null))?.size ?? 0;
      if (files.length > FIRST_FILES || bytes > FIRST_BYTES)
        throw new UserError(
          'This folder is too big to turn this on with one press. Ask the chat to set up Git here and to leave out the large files.',
        );
      await this.run(cwd, ['add', '-A', '--', '.'], { noHooks: true, timeout: 5 * 60_000 });
      await this.firstCommit(cwd, 'The files as they were when history was turned on');
    } catch (e) {
      if (was === 'none') await rm(made, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      throw e;
    }
  }

  private async firstCommit(cwd: string, message: string): Promise<void> {
    const mine =
      (await this.tryRun(cwd, ['config', 'user.name'])) && (await this.tryRun(cwd, ['config', 'user.email']));
    const args = ['commit', '-q', '--no-verify', '--no-gpg-sign', '--allow-empty', '-m', message];
    await this.run(cwd, [...(mine ? [] : AS_NIGHTPORT), ...args], { noHooks: true, timeout: 5 * 60_000 });
  }

  /**
   * The history of Nightport's own folder for chats, where none has been started or it was left half made: an empty
   * first commit, so branches, worktrees and diffs have something to start from. True when it had to be made.
   */
  async ownHistory(dir: string): Promise<boolean> {
    const at = path.join(dir, '.git');
    // Git writes this with the first commit: looked at each time, it costs no program.
    if (await isThere(path.join(at, 'logs', 'HEAD'))) return false;
    // By its full name: with .git half made, git would take a repository around this folder for it.
    const has = async () =>
      (await this.tryRun(dir, [`--git-dir=${at}`, 'rev-parse', '--verify', '-q', 'HEAD'])) !== null;
    if (await has()) return false;
    await this.run(dir, ['init', '-q']);
    if (await has()) return true;
    const args = ['commit', '-q', '--no-verify', '--no-gpg-sign', '--allow-empty', '-m', 'Chats outside any project'];
    await this.run(dir, [`--git-dir=${at}`, `--work-tree=${dir}`, ...AS_NIGHTPORT, ...args], { noHooks: true });
    return true;
  }

  /**
   * Files and folders git ignores in `cwd`, repo-relative (with a trailing `/` for ignored directories).
   * Uses `status --ignored=matching` so ignored directories like `node_modules/` are reported as one
   * entry without listing intermediate parent folders or descending into tens of thousands of files.
   * Returns null when git cannot list them, so callers that must not delete unknown files leave them alone.
   */
  async ignoredFiles(cwd: string): Promise<string[] | null> {
    try {
      const out = await this.run(cwd, [
        '--no-optional-locks',
        'status',
        '--porcelain=v1',
        '--ignored=matching',
        '--untracked-files=all',
        '-z',
      ]);
      const ignored: string[] = [];
      const parts = out.split('\0');
      for (let i = 0; i < parts.length; i++) {
        const entry = parts[i];
        if (!entry || entry.length < 4) continue;
        const index = entry[0]!;
        const worktree = entry[1]!;
        if (index === 'R' || index === 'C') {
          i++;
          continue;
        }
        if (index === '!' && worktree === '!') ignored.push(entry.slice(3));
      }
      return ignored;
    } catch {
      return null;
    }
  }

  async createWorktree(repo: string, dir: string, branch: string, base: string): Promise<void> {
    await mkdir(path.dirname(dir), { recursive: true });
    await this.run(repo, ['worktree', 'add', '-b', branch, dir, base]);
  }

  async removeWorktree(repo: string, dir: string, branch: string | null): Promise<void> {
    // Never git's own removal: on Windows it goes through a junction (node_modules linked to the real
    // one, say) and empties the folder behind it. Node takes the link away and leaves what it points at.
    try {
      await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch (e) {
      throw new UserError(
        `Couldn't delete this chat's worktree folder, so it isn't archived yet: a program still has something in it open. Close it and try again. (${dir}: ${(e as NodeJS.ErrnoException).code ?? String(e)})`,
      );
    }
    await this.run(repo, ['worktree', 'prune'], { look: true, allowFail: true });
    if (branch) await this.run(repo, ['branch', '-D', branch], { look: true, allowFail: true });
  }

  parseStatus(out: string): GitFile[] {
    const files: GitFile[] = [];
    const parts = out.split('\0');
    for (let i = 0; i < parts.length; i++) {
      const entry = parts[i];
      if (!entry || entry.length < 4) continue;
      const index = entry[0]!;
      const worktree = entry[1]!;
      const p = entry.slice(3);
      let origPath: string | null = null;
      if (index === 'R' || index === 'C') origPath = parts[++i] ?? null;
      files.push({ path: p, index, worktree, untracked: index === '?', origPath });
    }
    return files;
  }

  async log(cwd: string, range: string): Promise<GitCommit[]> {
    return (await this.tryLog(cwd, range)) ?? [];
  }

  /** The commits in a range, or null when git couldn't say. */
  private async tryLog(cwd: string, range: string): Promise<GitCommit[] | null> {
    const out = await this.tryRun(cwd, ['log', '--format=%H%x09%s', range]);
    if (out === null) return null;
    return out
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [sha, ...rest] = l.split('\t');
        return { sha: sha ?? '', subject: rest.join('\t') };
      });
  }

  async installHint(cwd: string): Promise<string | null> {
    const has = (f: string) => isThere(path.join(cwd, f));
    if (!(await has('package.json')) || (await has('node_modules'))) return null;
    if (await has('pnpm-lock.yaml')) return 'pnpm install';
    if (await has('yarn.lock')) return 'yarn install';
    if ((await has('bun.lockb')) || (await has('bun.lock'))) return 'bun install';
    if (await has('package-lock.json')) return 'npm ci';
    return 'npm install';
  }

  /** The folders where the look beside git status failed the last time. */
  private readonly statusWaits = new Set<string>();

  /**
   * What git status says, read beside another look at the same folder. It takes no lock: someone's own git add
   * would fail on it. Where the other look failed (a folder with no commit yet), nobody waited for this one,
   * and it went through every file there is: the next time it starts only once the other look went well.
   */
  private async besideStatus<T>(cwd: string, other: Promise<T>): Promise<[T, GitFile[]]> {
    const read = () =>
      this.run(cwd, ['--no-optional-locks', 'status', '--porcelain=v1', '-z', '--untracked-files=all']);
    const beside = this.statusWaits.has(cwd) ? null : read();
    // It can fail before the other look is over, whose error comes first; its own is thrown below.
    beside?.catch(() => {});
    let first: T;
    try {
      first = await other;
    } catch (e) {
      this.statusWaits.add(cwd);
      throw e;
    }
    this.statusWaits.delete(cwd);
    return [first, this.parseStatus(await (beside ?? read()))];
  }

  /**
   * The Changes panel's reading, asked for again and again beside a working chat: two gits side by side, and a
   * third for a worktree. git status names the branch along with the files.
   */
  async status(cwd: string, base: string | null, isWorktree: boolean): Promise<GitStatus> {
    if (this.statusWaits.has(cwd) && !(await this.hasHead(cwd))) throw await this.whyNoHistory(cwd);
    const v2 = ['--porcelain=v2', '--branch', '--no-ahead-behind', '-z', '--untracked-files=all'];
    const [{ branch, files }, lines, work, installHint, { off }] = await Promise.all([
      this.run(cwd, ['--no-optional-locks', 'status', ...v2]).then(parseStatusV2, async (e: unknown) => {
        if (await this.hasHead(cwd)) throw e;
        return { branch: null, files: [] };
      }),
      // None of these three fails: what git can't say is empty.
      this.tryRun(cwd, ['diff', '--numstat', '-z', '--no-ext-diff', '--no-textconv', 'HEAD', '--']),
      base ? this.sinceBase(cwd, base) : { ahead: 0, behind: 0, commits: [] },
      this.installHint(cwd),
      // With the others, which ask for the same: the settings are read once for all. They fail on what this fails on.
      lookAt(cwd, ['status']).catch(() => ({ off: [] as string[] })),
    ]);
    if (branch === null) {
      this.statusWaits.add(cwd);
      throw await this.whyNoHistory(cwd);
    }
    this.statusWaits.delete(cwd);
    await this.lineCounts(cwd, files, lines ?? '');
    const filtersOff = off.length && files.length ? { filtersOff: off } : {};
    return { cwd, branch, base, files, ...work, isWorktree, installHint, ...filtersOff };
  }

  /** The commits the branch has since its base, and how many the base has that the branch doesn't: one git for both. */
  private async sinceBase(cwd: string, base: string): Promise<Pick<GitStatus, 'ahead' | 'behind' | 'commits'>> {
    const out = await this.tryRun(cwd, ['log', '--left-right', '--format=%m%x09%H%x09%s', `${base}...HEAD`]);
    const lines = (out ?? '').split('\n').map((l) => l.split('\t'));
    const commits = lines
      .filter(([side]) => side === '>')
      .map(([, sha, ...rest]) => ({ sha: sha ?? '', subject: rest.join('\t') }));
    return { ahead: commits.length, behind: lines.filter(([side]) => side === '<').length, commits };
  }

  /** Resolves a repo-relative path and refuses anything outside the working folder. */
  private inside(cwd: string, rel: string): string {
    // A Windows-style path is refused everywhere, so one that would escape on Windows can't slip
    // through as an odd file name on macOS or Linux either.
    if (process.platform !== 'win32' && (rel.includes('\\') || /^[A-Za-z]:/.test(rel)))
      throw new UserError("That path is outside this chat's folder.");
    const full = path.resolve(cwd, rel);
    const root = path.resolve(cwd);
    if (full !== root && !full.startsWith(root + path.sep))
      throw new UserError("That path is outside this chat's folder.");
    if (path.relative(root, full).split(path.sep)[0] === '.git')
      throw new UserError('Paths inside .git are off limits.');
    return full;
  }

  async diff(cwd: string, rel: string): Promise<FileDiff> {
    this.inside(cwd, rel);
    const since = (commit: string) =>
      this.run(cwd, [BY_NAME, 'diff', '--no-ext-diff', '--no-textconv', '--no-color', commit, '--', rel]);
    // Asked beside whether git has the file: nearly always it does, and there is a commit. Both are waited for,
    // or a git would still be at work in the folder after the answer.
    const [listed, ran] = await Promise.all([
      this.tryRun(cwd, [BY_NAME, 'ls-files', '--error-unmatch', '--', rel]),
      since('HEAD').catch((error: unknown) => ({ error })),
    ]);
    if (listed === null) return this.newFileDiff(cwd, rel);
    let out = typeof ran === 'string' ? ran : '';
    if (typeof ran !== 'string') {
      const against = await this.lastOrNothing(cwd);
      if (against === 'HEAD') throw ran.error;
      out = await since(against);
    }
    if (out.length > MAX_DIFF) return { path: rel, diff: '', binary: false, tooLarge: true, untracked: false };
    return { path: rel, diff: out, binary: /^Binary files /m.test(out), tooLarge: false, untracked: false };
  }

  /** A file git doesn't have yet, all of it added: read as it is, no git needed. */
  private async newFileDiff(cwd: string, rel: string): Promise<FileDiff> {
    const full = this.inside(cwd, rel);
    const none = { path: rel, diff: '', binary: false, tooLarge: false, untracked: true };
    const st = await lstat(full).catch(() => null);
    // Of a link git keeps where it points, never what is there.
    if (st?.isSymbolicLink()) return { ...none, diff: `@@ -0,0 +1,1 @@\n+${await readlink(full).catch(() => '')}` };
    if (!st?.isFile()) return none;
    if (st.size > MAX_DIFF) return { ...none, tooLarge: true };
    let buf: Buffer;
    try {
      buf = await readFile(full);
    } catch (e) {
      // Deleted since the look before.
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return none;
      throw e;
    }
    if (buf.includes(0)) return { ...none, binary: true };
    const lines = buf.toString('utf8').replace(/\n$/, '').split('\n');
    const body = lines.map((l) => `+${l}`).join('\n');
    return { ...none, diff: `@@ -0,0 +1,${lines.length} @@\n${body}` };
  }

  async stage(cwd: string, paths: string[], stage: boolean): Promise<void> {
    for (const p of paths) this.inside(cwd, p);
    if (stage) await this.runOn(cwd, ['add'], paths);
    else if (await this.hasHead(cwd)) await this.runOn(cwd, ['restore', '--staged'], paths);
    else await this.runOn(cwd, ['rm', '--cached', '-q'], paths);
  }

  /** Runs git on files by name. They go in as input: many of them are more than a command line holds. */
  private runOn(
    cwd: string,
    args: string[],
    files: readonly string[],
    opts: { noHooks?: boolean; look?: boolean } = {},
  ) {
    const given = ['--pathspec-from-file=-', '--pathspec-file-nul'];
    return this.run(cwd, [BY_NAME, ...args, ...given], { ...opts, input: files.join('\0') });
  }

  /** `file`: for one that is shown as a file, so a folder that came in its place meanwhile isn't thrown away. */
  async discard(cwd: string, rel: string, file = false): Promise<void> {
    const full = this.inside(cwd, rel);
    const tracked = (await this.tryRun(cwd, [BY_NAME, 'ls-files', '--error-unmatch', '--', rel])) !== null;
    if (file && (await lstat(full).catch(() => null))?.isDirectory())
      throw new UserError('That is a whole folder. Do this on your computer, where you can see what is in it.');
    if (!tracked) {
      await rm(full, { recursive: !file, force: true });
      return;
    }
    if (!(await this.hasHead(cwd)))
      throw new UserError("This file isn't in any commit yet, so there's nothing to restore it to.");
    await this.run(cwd, [BY_NAME, 'restore', '--source=HEAD', '--staged', '--worktree', '--', rel]);
  }

  /**
   * `only`: just these files (a renamed one with both its names). What else is staged stays staged. `env`: another
   * index than the repository's own, for a commit put together beside it (link/phone-commit.ts).
   */
  async commit(
    cwd: string,
    message: string,
    all: boolean,
    only?: readonly string[],
    env?: { GIT_INDEX_FILE: string },
  ): Promise<GitCommit> {
    for (const rel of only ?? []) this.inside(cwd, rel);
    // As git lists them. A project inside this one has a slash at its end in one list and none in another.
    const listed = (rel: string) => rel.replace(/\\/g, '/').replace(/\/$/, '');
    if (only) {
      // The old name of a file that was renamed is in neither place any more, and git won't add what it can't find.
      const known = new Set((await this.run(cwd, ['ls-files', '-z'])).split('\0'));
      const there = only.filter((rel) => known.has(listed(rel)) || existsSync(path.join(cwd, rel)));
      if (there.length) await this.runOn(cwd, ['add', '-A'], there, { noHooks: true });
    } else if (all) await this.run(cwd, ['add', '-A'], { noHooks: true });
    const names = ['diff', '--cached', '--no-renames', '--name-only', '-z'];
    const staged = (await this.run(cwd, names, { allowFail: true, env })).split('\0').filter(Boolean);
    const asked = only && new Set(only.map((rel) => listed(path.normalize(rel))));
    // By its own name, or by a folder it is in.
    const named = (rel: string): boolean => !asked || asked.has(rel) || (rel !== '.' && named(path.posix.dirname(rel)));
    if (!staged.some(named)) throw new UserError('Nothing is staged to commit.');
    try {
      const args = ['commit', '-q', '--no-verify', '-m', message];
      if (only) await this.runOn(cwd, args, only, { noHooks: true });
      else await this.run(cwd, args, { noHooks: true, env });
    } catch (e) {
      if (e instanceof GitError && /user\.(name|email)|identity/i.test(e.stderr)) {
        throw new UserError('Git needs your name and email first: git config --global user.name and user.email.');
      }
      throw e;
    }
    const [c] = await this.log(cwd, '-1');
    return c ?? { sha: '', subject: message };
  }

  /** Everything a reviewer should see: the branch's work since the base (worktrees) or since HEAD, plus new files. */
  async reviewDiff(cwd: string, base: string | null, max = 200_000): Promise<string> {
    let against = await this.lastOrNothing(cwd);
    if (base) {
      const mb = await this.tryRun(cwd, ['merge-base', base, 'HEAD']);
      if (mb) against = mb;
    }
    const diff = this.run(cwd, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', against, '--']);
    let [out, files] = await this.besideStatus(cwd, diff);
    for (const { path: f } of files.filter((x) => x.untracked).slice(0, 50)) {
      const d = await this.newFileDiff(cwd, f);
      if (!d.binary && !d.tooLarge) out += `\n--- /dev/null\n+++ b/${f}\n${d.diff}\n`;
    }
    return out.length > max ? `${out.slice(0, max)}\n[diff cut at ${max} characters]` : out;
  }

  async stagedDiff(cwd: string, max = 40_000): Promise<string> {
    const against = await this.lastOrNothing(cwd);
    let out = await this.run(cwd, ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color', against, '--']);
    if (!out.trim()) out = await this.run(cwd, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', against, '--']);
    return out.length > max ? `${out.slice(0, max)}\n[diff cut at ${max} characters]` : out;
  }

  /**
   * Keeps how a chat's copy is now (its commits, its changed and its new files, not the ignored ones)
   * as a commit nothing points at but our own ref. The folder, its index and its branch stay as they are. Nobody
   * asked for it at that moment, so it is a look: files the project has a filter for are kept as they are.
   */
  async savePoint(cwd: string, chatId: number, label: string, now = Date.now()): Promise<SavePoint> {
    await this.run(cwd, ['update-ref', `${SAVES}/${chatId}/${now}`, await this.stateOf(cwd, chatId, label, now)]);
    return { id: now, label };
  }

  /**
   * The same before a message goes out, for the AIs that keep nothing to go back to themselves. Null when nothing
   * changed since the last one; 'late' when it took so long that the message went without it, so that the answer's
   * own first changes may be in it.
   */
  async turnPoint(cwd: string, chatId: number, label: string, now = Date.now()): Promise<SavePoint | null | 'late'> {
    const before = await this.pointsIn(cwd, TURNS, chatId);
    const sha = await this.stateOf(cwd, chatId, label, now);
    if (Date.now() - now > TURN_MS) return 'late';
    // Its files, its commit, and what was staged apart from them.
    const what = async (rev: string) => {
      const files = await this.tryRun(cwd, ['rev-parse', `${rev}^{tree}`, `${rev}^`]);
      return files && `${files} ${(await this.tryRun(cwd, ['rev-parse', '--verify', '-q', `${rev}^2^{tree}`])) ?? ''}`;
    };
    const last = before[0] && (await what(`${TURNS}/${chatId}/${before[0].id}`));
    if (last && last === (await what(sha))) return null;
    await this.run(cwd, ['update-ref', `${TURNS}/${chatId}/${now}`, sha]);
    for (const old of before.slice(TURNS_KEPT - 1))
      await this.run(cwd, ['update-ref', '-d', `${TURNS}/${chatId}/${old.id}`], { allowFail: true });
    return { id: now, label };
  }

  private async stateOf(cwd: string, chatId: number, label: string, now: number): Promise<string> {
    const own = await this.run(cwd, ['rev-parse', '--path-format=absolute', '--git-path', 'index']);
    const index = path.join(this.dir, `save-${chatId}-${now}.index`);
    const env = { GIT_INDEX_FILE: index };
    try {
      // Git's own index first: what hasn't changed since isn't read again.
      const had = await copyFile(own.trim(), index).then(
        () => true,
        (e: NodeJS.ErrnoException) => {
          // A copy with nothing in it yet has none. Anything else would leave what is staged out unseen.
          if (e.code === 'ENOENT') return false;
          throw e;
        },
      );
      const who = ['-c', 'user.name=Nightport', '-c', 'user.email=nightport@localhost'];
      const commit = async (tree: string, more: string[], raw: string[] = []) => {
        const args = [...who, 'commit-tree', tree, '-p', 'HEAD', ...more];
        if (!raw.length) return (await this.run(cwd, [...args, '-m', label])).trim();
        const input = `${label}\n\n${AS_THEY_WERE}${JSON.stringify(raw)}\n`;
        return (await this.run(cwd, [...args, '-F', '-'], { input })).trim();
      };
      // What was staged can differ from the file itself: kept beside it, as a second parent, as git stash does.
      // In the middle of a merge a file with conflicts has no staged version: both sides are in commits, and what
      // was made of them so far is in the file. It counts as not staged; what is resolved and staged is kept.
      const unresolved = had ? await this.run(cwd, ['diff', '--name-only', '--diff-filter=U', '-z'], { env }) : '';
      if (unresolved) {
        await writeFile(`${index}.paths`, unresolved);
        await this.run(cwd, ['reset', '-q', `--pathspec-from-file=${index}.paths`, '--pathspec-file-nul'], {
          env: { ...env, GIT_LITERAL_PATHSPECS: '1' },
          look: true,
        });
      }
      const staged = had ? (await this.run(cwd, ['write-tree'], { env })).trim() : null;
      const apart = staged && staged !== (await this.tryRun(cwd, ['rev-parse', 'HEAD^{tree}']));
      const beside = apart ? ['-p', await commit(staged, [])] : [];
      await this.run(cwd, ['add', '-A'], { env, look: true });
      const tree = (await this.run(cwd, ['write-tree'], { env })).trim();
      return await commit(tree, beside, await this.asTheyWere(cwd, staged ?? 'HEAD', tree));
    } finally {
      await rm(index, { force: true });
      await rm(`${index}.lock`, { force: true });
      await rm(`${index}.paths`, { force: true });
    }
  }

  /** The files of a kept state that a filter of the project's would have changed on the way in. */
  private async asTheyWere(cwd: string, from: string, tree: string): Promise<string[]> {
    const { off } = await lookAt(cwd, ['add']);
    if (!off.length) return [];
    const names = ['diff-tree', '-r', '--no-renames', '--diff-filter=d', '--name-only', '-z', from, tree];
    const input = await this.run(cwd, names);
    const top = (await this.run(cwd, ['rev-parse', '--show-toplevel'])).trim();
    const said = (await this.run(top, ['check-attr', '-z', '--stdin', 'filter'], { input })).split('\0');
    // The path, the attribute, what it is. Which filters run is settled by name, so any filter at all counts.
    const raw: string[] = [];
    for (let i = 0; i + 2 < said.length; i += 3)
      if (!['unspecified', 'unset', 'set'].includes(said[i + 2]!)) raw.push(said[i]!);
    return raw;
  }

  /** Whether anything is kept for a chat that could still be brought back. Throws when git can't say. */
  async hasSavePoints(cwd: string, chatId: number): Promise<boolean> {
    return (await this.run(cwd, ['for-each-ref', '--count=1', `${SAVES}/${chatId}/`])).trim() !== '';
  }

  /**
   * The checkpoints before a message that hold work which is nowhere else: a file they changed that is as it was
   * before in the branch, in its base and in the folder (`open`: what isn't committed there). An answer that threw
   * work away leaves these. One that git can't compare counts. Throws when git can't say which there are.
   */
  async lostWork(
    cwd: string,
    chatId: number,
    branch: string,
    base: string,
    open: readonly string[] = [],
  ): Promise<SavePoint[]> {
    const names = async (from: string, to: string) =>
      (await this.tryRun(cwd, ['diff', '--name-only', '--no-renames', '-z', from, to, '--']))
        ?.split('\0')
        .filter(Boolean);
    const elsewhere = new Map<string, Promise<Set<string> | null>>();
    const lost: SavePoint[] = [];
    for (const p of await this.pointsIn(cwd, TURNS, chatId, true)) {
      const ref = `${TURNS}/${chatId}/${p.id}`;
      const from = await this.tryRun(cwd, ['merge-base', `${ref}^`, base]);
      if (from && !elsewhere.has(from))
        elsewhere.set(
          from,
          Promise.all([names(from, branch), names(from, base)]).then(([a, b]) =>
            a && b ? new Set([...a, ...b]) : null,
          ),
        );
      const kept = from ? await elsewhere.get(from) : null;
      const files = from ? await names(from, ref) : null;
      const apart = await this.tryRun(cwd, ['rev-parse', '--verify', '-q', `${ref}^2`]);
      const staged = from && apart ? await names(from, apart) : [];
      const changed = files && staged ? [...files, ...staged] : null;
      if (!kept || !changed || changed.some((f) => !kept.has(f) && !open.includes(f))) lost.push(p);
    }
    return lost;
  }

  /** What savePoint kept for a chat, the newest first; with `turns`, what turnPoint kept too. */
  async savePoints(cwd: string, chatId: number, turns = false): Promise<SavePoint[]> {
    const all = await this.pointsIn(cwd, SAVES, chatId);
    if (turns) all.push(...(await this.pointsIn(cwd, TURNS, chatId)));
    return all.sort((a, b) => b.id - a.id);
  }

  private async pointsIn(cwd: string, where: string, chatId: number, sure = false): Promise<SavePoint[]> {
    const ask = ['for-each-ref', '--format=%(refname)%09%(subject)', `${where}/${chatId}/`];
    const out = sure ? await this.run(cwd, ask) : await this.tryRun(cwd, ask);
    return (out ?? '')
      .split('\n')
      .flatMap((l) => {
        const [ref, ...label] = l.split('\t');
        const id = Number(ref?.split('/').at(-1));
        return id ? [{ id, label: label.join('\t') }] : [];
      })
      .sort((a, b) => b.id - a.id);
  }

  async dropSavePoints(cwd: string, chatId: number): Promise<void> {
    for (const where of [SAVES, TURNS])
      for (const s of await this.pointsIn(cwd, where, chatId))
        await this.run(cwd, ['update-ref', '-d', `${where}/${chatId}/${s.id}`], { allowFail: true });
  }

  /** Makes a chat's copy what `base` is now: its commits and changes go, ignored files stay. */
  async resetCopy(cwd: string, base: string): Promise<void> {
    await this.refuseIgnored(cwd, base);
    await this.clearNewFiles(cwd);
    await this.run(cwd, ['reset', '-q', '--hard', base, '--'], { noHooks: true });
  }

  /** Whether something is staged, which the files themselves needn't show. */
  async anythingStaged(cwd: string): Promise<boolean> {
    return (await this.run(cwd, ['diff', '--cached', '--name-only', '-z', 'HEAD', '--'])) !== '';
  }

  /** Puts a kept state back: its commits on the branch, and what wasn't committed as not committed. */
  async restorePoint(cwd: string, chatId: number, id: number): Promise<void> {
    let ref: string | null = null;
    for (const where of [SAVES, TURNS])
      if (!ref && (await this.tryRun(cwd, ['rev-parse', '--verify', '-q', `${where}/${chatId}/${id}`])))
        ref = `${where}/${chatId}/${id}`;
    if (!ref) throw new UserError("That checkpoint isn't there any more.");
    await this.refuseIgnored(cwd, ref);
    const raw = await this.rawIn(cwd, ref);
    await this.clearNewFiles(cwd);
    if (raw.length) await this.putBack(cwd, ref, raw);
    else {
      await this.run(cwd, ['reset', '-q', '--hard', ref, '--'], { noHooks: true });
      await this.run(cwd, ['reset', '-q', '--mixed', `${ref}^`, '--'], { noHooks: true });
    }
    // What was staged is staged again, as it was then.
    if (await this.tryRun(cwd, ['rev-parse', '--verify', '-q', `${ref}^2`])) {
      await this.run(cwd, ['read-tree', `${ref}^2`], { noHooks: true });
      await this.run(cwd, ['update-index', '-q', '--refresh'], { noHooks: true, allowFail: true });
    }
  }

  /** Which files of a kept state are as they were in the folder (asTheyWere). */
  private async rawIn(cwd: string, ref: string): Promise<string[]> {
    const text = await this.run(cwd, ['log', '-1', '--format=%b', ref]);
    const line = text.split('\n').find((l) => l.startsWith(AS_THEY_WERE));
    return line ? (JSON.parse(line.slice(AS_THEY_WERE.length)) as string[]) : [];
  }

  /** Puts back a kept state with `raw` files in it: those as they are kept, the others through the project's filters. */
  private async putBack(cwd: string, ref: string, raw: string[]): Promise<void> {
    await this.run(cwd, ['reset', '-q', '--hard', `${ref}^`, '--'], { noHooks: true });
    const top = (await this.run(cwd, ['rev-parse', '--show-toplevel'])).trim();
    const changed = await this.run(cwd, ['diff-tree', '-r', '--no-renames', '--name-only', '-z', `${ref}^`, ref]);
    const kept = new Set(raw);
    const others = changed.split('\0').filter((f) => f && !kept.has(f));
    const from = ['restore', `--source=${ref}`, '--worktree'];
    if (others.length) await this.runOn(top, from, others, { noHooks: true });
    await this.runOn(top, from, raw, { look: true });
  }

  /**
   * No checkpoint has the files git ignores. Where `rev` has a file at the same place (it was tracked then), putting
   * it back would overwrite the ignored one for good: that is refused, and the files are named.
   */
  private async refuseIgnored(cwd: string, rev: string): Promise<void> {
    const fold = (f: string) => (process.platform === 'linux' ? f : f.toLowerCase());
    const list = async (...args: string[]) => (await this.run(cwd, args)).split('\0').filter(Boolean);
    const known = new Set(
      [
        ...(await list('ls-files', '-z')),
        // These are kept before anything is replaced.
        ...(await list('ls-files', '--others', '--exclude-standard', '-z')),
      ].map(fold),
    );
    // A tracked file can have become a folder with ignored files in it: those that changed are looked at too.
    const moved = new Set((await list('ls-files', '--modified', '--deleted', '-z')).map(fold));
    const there = new Map<string, Promise<'none' | 'folder' | 'file'>>();
    const what = (rel: string) => {
      const key = fold(rel);
      if (!there.has(key))
        there.set(
          key,
          lstat(this.inside(cwd, rel)).then(
            (s) => (s.isDirectory() ? 'folder' : 'file'),
            () => 'none',
          ),
        );
      return there.get(key)!;
    };
    const inTheWay = new Set<string>();
    for (const rel of await list('ls-tree', '-r', '-z', '--name-only', '--full-tree', rev)) {
      if (known.has(fold(rel)) && !moved.has(fold(rel))) continue;
      const parts = rel.split('/');
      for (let n = 1; n <= parts.length; n++) {
        const at = parts.slice(0, n).join('/');
        const is = await what(at);
        if (is === 'none') break;
        if (is === 'file') {
          if (!known.has(fold(at))) inTheWay.add(at);
          break;
        }
        // A folder where the file goes: only what is ignored in it would be lost.
        if (n === parts.length)
          for (const f of await list(
            BY_NAME,
            'ls-files',
            '--others',
            '--ignored',
            '--exclude-standard',
            '-z',
            '--',
            at,
          ))
            inTheWay.add(f);
      }
    }
    if (!inTheWay.size) return;
    const named = [...inTheWay].slice(0, 5).join(', ');
    throw new UserError(
      `Git ignores ${named}${inTheWay.size > 5 ? ` and ${inTheWay.size - 5} more` : ''} here, so no checkpoint has ${inTheWay.size === 1 ? 'it' : 'them'}, and this would replace ${inTheWay.size === 1 ? 'it' : 'them'}. Move ${inTheWay.size === 1 ? 'it' : 'them'} out of the copy first. Nothing was changed.`,
    );
  }

  /**
   * Deletes the files git doesn't know and doesn't ignore, one by one. Never `git clean`: a folder that is
   * a link (node_modules to the real one, say) is left alone with what is behind it.
   */
  private async clearNewFiles(cwd: string): Promise<void> {
    const out = await this.run(cwd, ['ls-files', '--others', '--exclude-standard', '-z']);
    for (const rel of out.split('\0').filter((f) => f && !f.endsWith('/'))) {
      const full = this.inside(cwd, rel);
      const folders: string[] = [];
      for (let d = path.dirname(full); d.length > path.resolve(cwd).length; d = path.dirname(d)) folders.push(d);
      const linked = await Promise.all(
        folders.map((d) =>
          lstat(d).then(
            (s) => s.isSymbolicLink(),
            () => false,
          ),
        ),
      );
      if (linked.includes(true)) continue;
      await rm(full, { force: true });
      // The folders it leaves empty go too.
      for (const d of folders)
        if (
          !(await rmdir(d).then(
            () => true,
            () => false,
          ))
        )
          break;
    }
  }

  /**
   * Fast-forwards the base branch in the main checkout to the worktree branch. Refuses, with the
   * reason, when the main checkout is elsewhere or dirty, or when the base has moved on.
   */
  async mergeBack(repo: string, branch: string, base: string): Promise<GitCommit[]> {
    const current = await this.currentBranch(repo);
    if (current !== base) {
      throw new UserError(`The main checkout is on ${current}, not ${base}. Switch it to ${base} first, then merge.`);
    }
    // Asked for by me, and the merge itself runs the project's filters: here they say what a commit would.
    const dirty = await this.run(repo, ['status', '--porcelain', '--untracked-files=no'], {
      look: false,
      noHooks: true,
    });
    if (dirty.trim())
      throw new UserError(`The main checkout has uncommitted changes. Commit or stash them, then merge.`);
    const commits = await this.log(repo, `${base}..${branch}`);
    if (commits.length === 0)
      throw new UserError('Nothing to merge: this branch has no commits that the base lacks. Commit first.');
    try {
      await this.run(repo, ['merge', '--ff-only', '-q', branch], { noHooks: true });
    } catch {
      throw new UserError(
        `Can't fast-forward ${base}: it has new commits since this chat branched off. ` +
          `Ask the chat to rebase its branch onto ${base} (or merge ${base} in), then merge again.`,
      );
    }
    return commits;
  }

  /**
   * Each changed file's lines added and removed against HEAD (staged and not), from what `git diff
   * --numstat -z` said; a new file counts all its lines. Binary files get null. A file changed since git
   * diff looked has no count until the next reading.
   */
  private async lineCounts(cwd: string, files: GitFile[], out: string): Promise<void> {
    const counts = new Map<string, [number | null, number | null]>();
    const parts = out.split('\0');
    for (let i = 0; i < parts.length; i++) {
      const m = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(parts[i]!);
      if (!m) continue;
      const add = m[1] === '-' ? null : Number(m[1]);
      const del = m[2] === '-' ? null : Number(m[2]);
      // A rename's record is "a<TAB>d<TAB>", then the old path, then the new one.
      const path = m[3] ? m[3] : (parts[(i += 2)] ?? '');
      counts.set(path, [add, del]);
    }
    for (const f of files) {
      const c = counts.get(f.path);
      if (c) {
        f.added = c[0];
        f.removed = c[1];
      } else if (f.untracked || f.index === 'A') {
        const n = await newFileLines(path.join(cwd, f.path));
        f.added = n;
        f.removed = n === null ? null : 0;
      }
    }
  }

  /**
   * How big a folder's change is against its base: committed and uncommitted, new files included. Asked for
   * after every turn of every chat, and each git started costs a moment on a busy PC: against HEAD (any chat
   * without a worktree) it takes two, side by side.
   */
  async diffStats(cwd: string, base: string): Promise<{ files: number; insertions: number; deletions: number }> {
    const from = base === 'HEAD' ? base : ((await this.tryRun(cwd, ['merge-base', base, 'HEAD'])) ?? 'HEAD');
    const [numstat, changed] = await this.besideStatus(
      cwd,
      // The -- ends the revisions: without it, git can't tell HEAD from a file or folder named head.
      this.run(cwd, ['diff', '--numstat', '--no-ext-diff', '--no-textconv', from, '--']),
    );
    let files = 0;
    let insertions = 0;
    let deletions = 0;
    for (const line of numstat.split('\n')) {
      const m = /^(\d+|-)\t(\d+|-)\t/.exec(line);
      if (!m) continue;
      files++;
      insertions += m[1] === '-' ? 0 : Number(m[1]);
      deletions += m[2] === '-' ? 0 : Number(m[2]);
    }
    // A new file counts all its lines (none for a picture, or one that can't be read).
    for (const f of changed.filter((x) => x.untracked)) {
      files++;
      insertions += (await newFileLines(path.join(cwd, f.path))) ?? 0;
    }
    return { files, insertions, deletions };
  }

  /** Where a push of the checked-out branch goes: git's own order, then origin, then the only remote there is. */
  private async pushRemote(cwd: string): Promise<string | null> {
    const branch = await this.tryRun(cwd, ['symbolic-ref', '--short', '-q', 'HEAD']);
    const keys = [
      ...(branch ? [`branch.${branch}.pushRemote`] : []),
      'remote.pushDefault',
      ...(branch ? [`branch.${branch}.remote`] : []),
    ];
    const remotes = ((await this.tryRun(cwd, ['remote'])) ?? '').split('\n').filter(Boolean);
    for (const k of keys) {
      const r = await this.tryRun(cwd, ['config', '--get', k]);
      if (r && remotes.includes(r)) return r;
    }
    return remotes.includes('origin') ? 'origin' : remotes.length === 1 ? remotes[0]! : null;
  }

  /** The address a push would really go to, or null with no remote, or with several addresses for one. */
  async pushUrl(cwd: string): Promise<string | null> {
    const remote = await this.pushRemote(cwd);
    if (!remote) return null;
    const urls = ((await this.tryRun(cwd, ['remote', 'get-url', '--push', '--all', remote])) ?? '')
      .split('\n')
      .filter(Boolean);
    return urls.length === 1 ? urls[0]! : null;
  }

  /** The branch checked out here, or null when on none. */
  branchName(cwd: string): Promise<string | null> {
    return this.tryRun(cwd, ['symbolic-ref', '--short', '-q', 'HEAD']);
  }

  headOf(cwd: string): Promise<string | null> {
    return this.tryRun(cwd, ['rev-parse', '--verify', '-q', 'HEAD']);
  }

  /** Whether the remote had this branch when git last looked. */
  async remoteBranch(cwd: string, branch: string): Promise<boolean> {
    const remote = await this.pushRemote(cwd);
    if (!remote) return false;
    return (await this.tryRun(cwd, ['rev-parse', '--verify', '-q', `refs/remotes/${remote}/${branch}`])) !== null;
  }

  /**
   * Pushes one branch under its own name: never forced, no tags, no submodules, no hooks. A chat can write a
   * repository's settings, and some of them name a program that a push would start: those are refused.
   * Files in Git LFS are sent first, which is otherwise done by a hook of LFS: without them the branch would have
   * only the notes that stand for them.
   */
  async push(cwd: string, branch: string): Promise<void> {
    const remote = await this.pushRemote(cwd);
    if (!remote) throw new UserError('This repository has no remote to push to.');
    const set = (await this.tryRun(cwd, ['config', '--show-scope', '--get-regexp', RUNS_ON_PUSH])) ?? '';
    const own = set.split('\n').find((l) => /^(local|worktree)\t/.test(l));
    if (own)
      throw new UserError(
        `This repository's own git settings name a program for pushing (${own.split(/[\t ]/)[1]}). Push it from a terminal instead.`,
      );
    const hooksOff = await withoutHooks(cwd);
    await this.pushLarge(cwd, remote, branch, hooksOff);
    const { error, stdout, stderr } = await runGit(
      [
        ...GitOps.SAFE,
        ...hooksOff,
        ...['push', '--porcelain', '--no-follow-tags', '--recurse-submodules=no'],
        ...[remote, `refs/heads/${branch}:refs/heads/${branch}`],
      ],
      { cwd, timeout: 5 * 60_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
    );
    if (!error) return;
    if (/non-fast-forward|fetch first|\[rejected\]/i.test(`${stdout}\n${stderr}`))
      throw new UserError(
        `GitHub has commits on ${branch} that this folder lacks. Ask the chat to pull them in, then push again.`,
      );
    const said =
      stderr.split('\n').find((l) => /^(fatal|error|remote: error):/i.test(l)) ?? stderr.trim().split('\n')[0];
    throw new UserError(
      `The push failed: ${said || (error.killed ? 'it took longer than five minutes.' : error.message)}`,
    );
  }

  /** Sends the files of a branch that are in Git LFS, as its own hook does before a push. Throws when they can't go. */
  private async pushLarge(cwd: string, remote: string, branch: string, hooksOff: string[]): Promise<void> {
    const ref = `refs/heads/${branch}`;
    const fresh = [ref, '--not', `--remotes=${remote}`];
    const inLfs = 'filter[[:space:]]*=[[:space:]]*lfs';
    const attributes = ['--', ':(top,glob)**/.gitattributes'];
    // In the files as they are, or only in a commit on the way there.
    const uses =
      (await this.tryRun(cwd, ['grep', '-l', '-E', inLfs, ref, ...attributes])) ||
      (await this.tryRun(cwd, ['log', '-1', '--format=%H', `-G${inLfs}`, ...PLAIN_DIFF, ...fresh, ...attributes]));
    if (!uses) return;
    // An alias of the project's would stand in for LFS where it isn't installed.
    const lfs = [...GitOps.SAFE, ...hooksOff, '-c', 'alias.lfs=', 'lfs'];
    const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
    if ((await runGit([...lfs, 'version'], { cwd, timeout: 60_000, env })).error) {
      // Without LFS here the new commits mostly have no such file, and then nothing is missing.
      const note = '^oid sha256:[0-9a-f]{64}';
      const left = await this.run(cwd, ['log', '-1', '--format=%H', '--text', `-G${note}`, ...PLAIN_DIFF, ...fresh]);
      if (!left.trim()) return;
      throw new UserError(
        "This project keeps large files with Git LFS, which isn't installed on this computer, so GitHub wouldn't get them. Nothing was pushed. Install Git LFS (git-lfs.com), then push again.",
      );
    }
    const url = (await this.run(cwd, ['remote', 'get-url', '--push', remote])).trim();
    const sha = (await this.run(cwd, ['rev-parse', '--verify', ref])).trim();
    const { error, stderr } = await runGit([...lfs, 'pre-push', remote, url], {
      cwd,
      // Large files take longer than a branch.
      timeout: 60 * 60_000,
      env,
      input: `${ref} ${sha} ${ref} ${'0'.repeat(sha.length)}\n`,
    });
    if (!error) return;
    const last = stderr.trim().split('\n').at(-1) || error.message;
    // An address can have a name and a key in it.
    const said = error.killed ? 'it took longer than an hour.' : last.replace(/\/\/[^/@\s]+@/g, '//');
    throw new UserError(`The large files of this project (Git LFS) couldn't be sent, so nothing was pushed: ${said}`);
  }

  /** Where the folder's branch left its base. */
  private async leftAt(cwd: string, base: string): Promise<string> {
    return (await this.tryRun(cwd, ['merge-base', base, 'HEAD'])) ?? 'HEAD';
  }

  /** Every file changed since the branch left its base, committed or not, new files included. */
  async filesSince(
    cwd: string,
    base: string,
  ): Promise<{ path: string; added: number | null; removed: number | null }[]> {
    const from = await this.leftAt(cwd, base);
    const [numstat, changed] = await this.besideStatus(
      cwd,
      this.run(cwd, ['diff', '--numstat', '-z', '--no-renames', '--no-ext-diff', '--no-textconv', from, '--']),
    );
    const n = (s: string) => (s === '-' ? null : Number(s));
    const files = numstat.split('\0').flatMap((l) => {
      const m = /^(\d+|-)\t(\d+|-)\t(.+)$/s.exec(l);
      return m ? [{ path: m[3]!, added: n(m[1]!), removed: n(m[2]!) }] : [];
    });
    for (const f of changed.filter((x) => x.untracked)) {
      const added = await newFileLines(path.join(cwd, f.path));
      files.push({ path: f.path, added, removed: added === null ? null : 0 });
    }
    return files.sort((a, b) => (a.path < b.path ? -1 : 1));
  }

  /** One file's change since the branch left its base. */
  async diffSince(cwd: string, base: string, rel: string): Promise<FileDiff> {
    this.inside(cwd, rel);
    if ((await this.tryRun(cwd, [BY_NAME, 'ls-files', '--error-unmatch', '--', rel])) === null) {
      // Not in git now: new, or taken out by a commit since.
      const fresh = await this.newFileDiff(cwd, rel);
      if (fresh.diff || fresh.binary || fresh.tooLarge) return fresh;
    }
    const from = await this.leftAt(cwd, base);
    const out = await this.run(cwd, [BY_NAME, 'diff', '--no-ext-diff', '--no-textconv', '--no-color', from, '--', rel]);
    if (out.length > MAX_DIFF) return { path: rel, diff: '', binary: false, tooLarge: true, untracked: false };
    return { path: rel, diff: out, binary: /^Binary files /m.test(out), tooLarge: false, untracked: false };
  }

  /** The branch's commits its base hasn't got, or null when git can't say (the base is gone, say). */
  async unmergedCommits(repo: string, branch: string, base: string): Promise<GitCommit[] | null> {
    return this.tryLog(repo, `${base}..${branch}`);
  }

  /** Each pair's commits as last read, with where the base and the branch were then. */
  private readonly unmerged = new Map<string, { range: string; commits: GitCommit[] }>();

  /**
   * unmergedCommits for several branches, in the order asked. Asked for every few seconds while a chat with
   * helpers is open: one git per repository says where the branches are, and only a pair that moved is read again.
   */
  async unmergedOf(pairs: { repo: string; branch: string | null; base: string | null }[]): Promise<GitCommit[][]> {
    const repos = [...new Set(pairs.map((p) => p.repo))];
    const tips = new Map(
      await Promise.all(
        repos.map(async (repo) => {
          const names = pairs.flatMap((p) => (p.repo === repo && p.branch && p.base ? [p.branch, p.base] : []));
          return [repo, await this.tips(repo, names)] as const;
        }),
      ),
    );
    return Promise.all(
      pairs.map(async ({ repo, branch, base }) => {
        const from = base && tips.get(repo)?.get(base);
        const to = branch && tips.get(repo)?.get(branch);
        // One of them is gone: nothing to show.
        if (!from || !to) return [];
        const key = `${repo}\n${base}\n${branch}`;
        const range = `${from}..${to}`;
        const known = this.unmerged.get(key);
        if (known?.range === range) return known.commits;
        const commits = await this.tryLog(repo, range);
        // A git that failed is asked again next time.
        if (commits) this.unmerged.set(key, { range, commits });
        return commits ?? [];
      }),
    );
  }

  /** The commit each branch is at, by the name asked; one that's gone is left out. */
  private async tips(repo: string, names: string[]): Promise<Map<string, string>> {
    // A chat started off no branch has a commit for its base, which never moves.
    const isCommit = (n: string) => /^[0-9a-f]{40,64}$/.test(n);
    const tips = new Map(names.filter(isCommit).map((n) => [n, n]));
    const branches = [...new Set(names)].filter((n) => !isCommit(n));
    if (!branches.length) return tips;
    // Where a tag has the same name, git's short name for the branch is heads/<name> (currentBranch).
    const refs = branches.flatMap((n) => [`refs/heads/${n}`, `refs/${n}`]);
    const out = (await this.tryRun(repo, ['for-each-ref', '--format=%(objectname) %(refname)', ...refs])) ?? '';
    const at = new Map(out.split('\n').map((l) => [l.slice(l.indexOf(' ') + 1), l.slice(0, l.indexOf(' '))]));
    for (const n of branches) {
      const sha =
        at.get(`refs/${n}`) ??
        at.get(`refs/heads/${n}`) ??
        // Windows and macOS let git check out main as Main: only git itself knows it by that name then.
        (await this.tryRun(repo, ['rev-parse', '--verify', '-q', `refs/heads/${n}`]));
      if (sha) tips.set(n, sha);
    }
    return tips;
  }

  async listFiles(cwd: string, limit = 50_000): Promise<string[]> {
    const out = await this.run(cwd, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
    return out.split('\0').filter(Boolean).slice(0, limit);
  }
}

/** Why there is nothing to compare with, in words, and the code the Changes page goes by. */
const NO_HISTORY: Record<Exclude<History, 'ready'>, [message: string, code?: string]> = {
  missing: [
    "Git isn't installed on this computer, or Nightport can't find it. Chats work without it. For this, install Git and start Nightport again.",
    'git_missing',
  ],
  none: [
    'This folder has no history of changes yet. To start one, open Changes in a chat here on your computer and press Turn on.',
    'git_none',
  ],
  empty: ['This repository has no commits yet. Make a first commit, then try again.', 'git_empty'],
  gone: ["This chat's folder isn't there any more."],
  owner: [TOP_LEVEL_MESSAGES['dubious-ownership']],
  unreadable: ["Git couldn't read the history of this folder. Ask the chat to run git status here to see why."],
};

/**
 * What `git status --porcelain=v2 --branch -z` says: the branch (the commit when on none, null before the first
 * commit), and the files in the order the older format has them.
 */
export function parseStatusV2(out: string): { branch: string | null; files: GitFile[] } {
  let commit = '';
  let head = '';
  let conflicts = false;
  const files: GitFile[] = [];
  const news: GitFile[] = [];
  const parts = out.split('\0');
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i]!;
    if (entry.startsWith('# branch.oid ')) commit = entry.slice(13);
    else if (entry.startsWith('# branch.head ')) head = entry.slice(14);
    else if (entry.startsWith('? '))
      news.push({ path: entry.slice(2), index: '?', worktree: '?', untracked: true, origPath: null });
    // The kind, the two letters, then 6 (changed), 7 (renamed) or 8 (in conflict) more fields before the path.
    const m = /^(?:1 (..) (?:\S+ ){6}|2 (..) (?:\S+ ){7}|u (..) (?:\S+ ){8})(.+)$/s.exec(entry);
    if (!m) continue;
    const [index, worktree] = (m[1] ?? m[2] ?? m[3])!.replaceAll('.', ' ');
    conflicts ||= m[3] !== undefined;
    const origPath = m[2] ? (parts[++i] ?? null) : null;
    files.push({ path: m[4]!, index: index!, worktree: worktree!, untracked: false, origPath });
  }
  // This format puts conflicts last, the older one in their place.
  if (conflicts) files.sort((a, b) => (a.path < b.path ? -1 : 1));
  const branch = !commit || commit === '(initial)' ? null : head === '(detached)' ? commit : head;
  return { branch, files: [...files, ...news] };
}

export function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 32) || 'chat'
  );
}

/** The line counts of new files read before, while they stay the same: asked for after every turn. */
const counted = new Map<string, { mtimeMs: number; size: number; lines: number | null }>();
const MAX_COUNTED = 20_000;

/**
 * A new file's line count; null for a binary file or one too big to read. Off the main thread, and
 * only the start of a binary file: a project can have hundreds of new pictures and models in it.
 */
async function newFileLines(file: string): Promise<number | null> {
  try {
    const st = await stat(file);
    if (!st.isFile() || st.size > 4 * 1024 * 1024) return null;
    if (!st.size) return 0;
    const known = counted.get(file);
    if (known && known.mtimeMs === st.mtimeMs && known.size === st.size) return known.lines;
    const lines = await countLines(file, st.size);
    if (counted.size >= MAX_COUNTED) counted.clear();
    counted.set(file, { mtimeMs: st.mtimeMs, size: st.size, lines });
    return lines;
  } catch {
    return null;
  }
}

async function countLines(file: string, size: number): Promise<number | null> {
  const h = await open(file, 'r');
  try {
    const head = Buffer.alloc(Math.min(size, 8000));
    const { bytesRead } = await h.read(head, 0, head.length, 0);
    if (head.subarray(0, bytesRead).includes(0)) return null;
    const buf = await h.readFile();
    // A read at a position leaves the file's own place at the start: this is all of it.
    let n = 0;
    for (let at = buf.indexOf(10); at >= 0; at = buf.indexOf(10, at + 1)) n++;
    return !buf.length || buf[buf.length - 1] === 10 ? n : n + 1;
  } finally {
    await h.close();
  }
}
