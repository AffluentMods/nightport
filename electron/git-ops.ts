// Git for the changes pane and worktree chats. Every call runs git directly (no shell) with settings
// that stop a repository from making the app run code: no fsmonitor, no external diff or textconv
// drivers, and no hooks on commits and merges the app makes. The app never pushes.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { UserError } from './store/repo';
import type { FileDiff, GitCommit, GitFile, GitStatus } from './shared/types';

export type { FileDiff, GitCommit, GitFile, GitStatus };

const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
const MAX_DIFF = 2 * 1024 * 1024;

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

export class GitOps {
  /** `hooksDir` is an empty folder used as core.hooksPath for commits and merges. */
  constructor(private readonly hooksDir: string) {
    mkdirSync(hooksDir, { recursive: true });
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

  run(cwd: string, args: string[], opts: { noHooks?: boolean; allowFail?: boolean } = {}): Promise<string> {
    const full = [...GitOps.SAFE, ...(opts.noHooks ? ['-c', `core.hooksPath=${this.hooksDir}`] : []), ...args];
    return new Promise((resolve, reject) => {
      execFile(
        'git',
        full,
        { cwd, windowsHide: true, timeout: 60_000, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' },
        (err, stdout, stderr) => {
          if (err && !opts.allowFail) {
            const code = typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : null;
            const first = String(stderr).trim().split('\n').find(Boolean) ?? err.message;
            reject(new GitError(`git ${args[0]} failed: ${first}`, String(stderr), code));
          } else resolve(String(stdout));
        },
      );
    });
  }

  private async tryRun(cwd: string, args: string[]): Promise<string | null> {
    try {
      return (await this.run(cwd, args)).trim();
    } catch {
      return null;
    }
  }

  async currentBranch(cwd: string): Promise<string> {
    const b = await this.tryRun(cwd, ['rev-parse', '--abbrev-ref', 'HEAD']);
    if (b && b !== 'HEAD') return b;
    const sha = await this.tryRun(cwd, ['rev-parse', 'HEAD']);
    if (!sha) throw new UserError('This repository has no commits yet. Make a first commit, then try again.');
    return sha;
  }

  async hasHead(cwd: string): Promise<boolean> {
    return (await this.tryRun(cwd, ['rev-parse', '--verify', '-q', 'HEAD'])) !== null;
  }

  async createWorktree(repo: string, dir: string, branch: string, base: string): Promise<void> {
    mkdirSync(path.dirname(dir), { recursive: true });
    await this.run(repo, ['worktree', 'add', '-b', branch, dir, base]);
  }

  async removeWorktree(repo: string, dir: string, branch: string | null): Promise<void> {
    if (existsSync(dir)) await this.run(repo, ['worktree', 'remove', '--force', dir], { allowFail: true });
    await this.run(repo, ['worktree', 'prune'], { allowFail: true });
    if (existsSync(dir)) rmSync(dir, { recursive: true, force: true });
    if (branch) await this.run(repo, ['branch', '-D', branch], { allowFail: true });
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
    const out = await this.tryRun(cwd, ['log', '--format=%H%x09%s', range]);
    if (!out) return [];
    return out
      .split('\n')
      .filter(Boolean)
      .map((l) => {
        const [sha, ...rest] = l.split('\t');
        return { sha: sha ?? '', subject: rest.join('\t') };
      });
  }

  installHint(cwd: string): string | null {
    const has = (f: string) => existsSync(path.join(cwd, f));
    if (!has('package.json') || has('node_modules')) return null;
    if (has('pnpm-lock.yaml')) return 'pnpm install';
    if (has('yarn.lock')) return 'yarn install';
    if (has('bun.lockb') || has('bun.lock')) return 'bun install';
    if (has('package-lock.json')) return 'npm ci';
    return 'npm install';
  }

  async status(cwd: string, base: string | null, isWorktree: boolean): Promise<GitStatus> {
    const branch = await this.currentBranch(cwd);
    const files = this.parseStatus(await this.run(cwd, ['status', '--porcelain=v1', '-z', '--untracked-files=all']));
    await this.lineCounts(cwd, files);
    let ahead = 0;
    let behind = 0;
    let commits: GitCommit[] = [];
    if (base) {
      const counts = await this.tryRun(cwd, ['rev-list', '--left-right', '--count', `${base}...HEAD`]);
      if (counts) {
        const [b, a] = counts.split(/\s+/).map(Number);
        behind = b ?? 0;
        ahead = a ?? 0;
      }
      commits = await this.log(cwd, `${base}..HEAD`);
    }
    return { cwd, branch, base, ahead, behind, files, commits, isWorktree, installHint: this.installHint(cwd) };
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
    const full = this.inside(cwd, rel);
    const tracked = (await this.tryRun(cwd, ['ls-files', '--error-unmatch', '--', rel])) !== null;
    if (!tracked) {
      if (!existsSync(full) || !statSync(full).isFile())
        return { path: rel, diff: '', binary: false, tooLarge: false, untracked: true };
      const size = statSync(full).size;
      if (size > MAX_DIFF) return { path: rel, diff: '', binary: false, tooLarge: true, untracked: true };
      const buf = readFileSync(full);
      if (buf.includes(0)) return { path: rel, diff: '', binary: true, tooLarge: false, untracked: true };
      const lines = buf.toString('utf8').replace(/\n$/, '').split('\n');
      const body = lines.map((l) => `+${l}`).join('\n');
      return {
        path: rel,
        diff: `@@ -0,0 +1,${lines.length} @@\n${body}`,
        binary: false,
        tooLarge: false,
        untracked: true,
      };
    }
    const against = (await this.hasHead(cwd)) ? 'HEAD' : EMPTY_TREE;
    const out = await this.run(cwd, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', against, '--', rel]);
    if (out.length > MAX_DIFF) return { path: rel, diff: '', binary: false, tooLarge: true, untracked: false };
    return { path: rel, diff: out, binary: /^Binary files /m.test(out), tooLarge: false, untracked: false };
  }

  async stage(cwd: string, paths: string[], stage: boolean): Promise<void> {
    for (const p of paths) this.inside(cwd, p);
    if (stage) await this.run(cwd, ['add', '--', ...paths]);
    else if (await this.hasHead(cwd)) await this.run(cwd, ['restore', '--staged', '--', ...paths]);
    else await this.run(cwd, ['rm', '--cached', '-q', '--', ...paths]);
  }

  async discard(cwd: string, rel: string): Promise<void> {
    const full = this.inside(cwd, rel);
    const tracked = (await this.tryRun(cwd, ['ls-files', '--error-unmatch', '--', rel])) !== null;
    if (!tracked) {
      rmSync(full, { recursive: true, force: true });
      return;
    }
    if (!(await this.hasHead(cwd)))
      throw new UserError("This file isn't in any commit yet, so there's nothing to restore it to.");
    await this.run(cwd, ['restore', '--source=HEAD', '--staged', '--worktree', '--', rel]);
  }

  async commit(cwd: string, message: string, all: boolean): Promise<GitCommit> {
    if (all) await this.run(cwd, ['add', '-A']);
    const staged = await this.run(cwd, ['diff', '--cached', '--name-only'], { allowFail: true });
    if (!staged.trim()) throw new UserError('Nothing is staged to commit.');
    try {
      await this.run(cwd, ['commit', '-q', '--no-verify', '-m', message], { noHooks: true });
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
    let against = (await this.hasHead(cwd)) ? 'HEAD' : EMPTY_TREE;
    if (base) {
      const mb = await this.tryRun(cwd, ['merge-base', base, 'HEAD']);
      if (mb) against = mb;
    }
    let out = await this.run(cwd, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', against]);
    const untracked = (await this.status(cwd, null, false)).files.filter((f) => f.untracked).map((f) => f.path);
    for (const f of untracked.slice(0, 50)) {
      const d = await this.diff(cwd, f);
      if (!d.binary && !d.tooLarge) out += `\n--- /dev/null\n+++ b/${f}\n${d.diff}\n`;
    }
    return out.length > max ? `${out.slice(0, max)}\n[diff cut at ${max} characters]` : out;
  }

  async stagedDiff(cwd: string, max = 40_000): Promise<string> {
    const against = (await this.hasHead(cwd)) ? 'HEAD' : EMPTY_TREE;
    let out = await this.run(cwd, ['diff', '--cached', '--no-ext-diff', '--no-textconv', '--no-color', against]);
    if (!out.trim()) out = await this.run(cwd, ['diff', '--no-ext-diff', '--no-textconv', '--no-color', against]);
    return out.length > max ? `${out.slice(0, max)}\n[diff cut at ${max} characters]` : out;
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
    const dirty = await this.run(repo, ['status', '--porcelain', '--untracked-files=no']);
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
   * Each changed file's lines added and removed against HEAD (staged and not), from `git diff
   * --numstat`; a new file counts all its lines. Binary files get null. A repo with no commit yet
   * counts every file as new.
   */
  private async lineCounts(cwd: string, files: GitFile[]): Promise<void> {
    const out = (await this.tryRun(cwd, ['diff', '--numstat', '-z', '--no-ext-diff', '--no-textconv', 'HEAD'])) ?? '';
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
      } else if (f.untracked || !counts.size) {
        const n = newFileLines(path.join(cwd, f.path));
        f.added = n;
        f.removed = n === null ? null : 0;
      }
    }
  }

  /** How big a worktree's change is against its base: committed and uncommitted, new files included. */
  async diffStats(
    cwd: string,
    base: string,
  ): Promise<{ files: number; insertions: number; deletions: number; commits: number }> {
    const mb = (await this.tryRun(cwd, ['merge-base', base, 'HEAD'])) ?? 'HEAD';
    const numstat = await this.run(cwd, ['diff', '--numstat', '--no-ext-diff', '--no-textconv', mb]);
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
    for (const f of (await this.status(cwd, null, false)).files.filter((x) => x.untracked)) {
      files++;
      try {
        const d = await this.diff(cwd, f.path);
        insertions += d.diff.split('\n').filter((l) => l.startsWith('+')).length;
      } catch {
        // Unreadable new file: count it, skip its lines.
      }
    }
    const commits = (await this.log(cwd, `${base}..HEAD`)).length;
    return { files, insertions, deletions, commits };
  }

  async unmergedCommits(repo: string, branch: string, base: string): Promise<GitCommit[]> {
    return this.log(repo, `${base}..${branch}`);
  }

  async listFiles(cwd: string, limit = 50_000): Promise<string[]> {
    const out = await this.run(cwd, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
    return out.split('\0').filter(Boolean).slice(0, limit);
  }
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

/** A new file's line count; null for a binary file or one too big to read. */
function newFileLines(file: string): number | null {
  try {
    if (statSync(file).size > 4 * 1024 * 1024) return null;
    const buf = readFileSync(file);
    if (buf.subarray(0, 8000).includes(0)) return null;
    if (!buf.length) return 0;
    let n = 0;
    for (const b of buf) if (b === 10) n++;
    return buf[buf.length - 1] === 10 ? n : n + 1;
  } catch {
    return null;
  }
}
