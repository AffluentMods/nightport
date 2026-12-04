import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { GitOps, slug } from '../../electron/git-ops';
import { UserError } from '../../electron/store/repo';

let dir: string;
let repo: string;
let git: GitOps;

/** Reads a checked-out file with line endings normalized (core.autocrlf may turn them into CRLF). */
const read = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

beforeAll(() => {
  Object.assign(process.env, {
    GIT_AUTHOR_NAME: 'affluent',
    GIT_AUTHOR_EMAIL: 'affluent@example.invalid',
    GIT_COMMITTER_NAME: 'affluent',
    GIT_COMMITTER_EMAIL: 'affluent@example.invalid',
  });
});

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'sb-gitops-'));
  repo = path.join(dir, 'repo');
  mkdirSync(repo);
  sh(repo, 'init', '-q', '-b', 'main');
  writeFileSync(path.join(repo, 'a.txt'), 'one\ntwo\nthree\n');
  sh(repo, 'add', '-A');
  sh(repo, 'commit', '-q', '-m', 'initial');
  git = new GitOps(path.join(dir, 'empty-hooks'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const wt = (name: string) => path.join(dir, 'worktrees', name);

describe('worktrees and status', () => {
  it('creates a worktree on a new branch and reports what it has over the base', async () => {
    await git.createWorktree(repo, wt('1'), 'switchboard/x-1', 'main');
    writeFileSync(path.join(wt('1'), 'a.txt'), 'one\nTWO\nthree\n');
    writeFileSync(path.join(wt('1'), 'new.txt'), 'hello\n');
    let s = await git.status(wt('1'), 'main', true);
    expect(s.branch).toBe('switchboard/x-1');
    expect(s.files.map((f) => `${f.path}:${f.untracked ? 'new' : f.worktree}`).sort()).toEqual([
      'a.txt:M',
      'new.txt:new',
    ]);
    await git.commit(wt('1'), 'Change two', true);
    s = await git.status(wt('1'), 'main', true);
    expect(s).toMatchObject({ ahead: 1, behind: 0, files: [] });
    expect(s.commits.map((c) => c.subject)).toEqual(['Change two']);
    // The main checkout is untouched.
    expect(read(path.join(repo, 'a.txt'))).toBe('one\ntwo\nthree\n');
  });

  it('parses renames and untracked files from porcelain output', () => {
    const files = git.parseStatus('R  new name.txt\0old.txt\0?? untracked.md\0 M changed.ts\0');
    expect(files).toEqual([
      { path: 'new name.txt', index: 'R', worktree: ' ', untracked: false, origPath: 'old.txt' },
      { path: 'untracked.md', index: '?', worktree: '?', untracked: true, origPath: null },
      { path: 'changed.ts', index: ' ', worktree: 'M', untracked: false, origPath: null },
    ]);
  });

  // Windows only: the 260-character limit and the extended-length prefix are Windows things.
  it.skipIf(process.platform !== 'win32')('handles paths longer than 260 characters', async () => {
    await git.createWorktree(repo, wt('long'), 'switchboard/long-1', 'main');
    let p = wt('long');
    while (p.length < 300) p = path.join(p, 'a-fairly-long-folder-name-for-testing');
    mkdirSync(`\\\\?\\${p}`, { recursive: true });
    writeFileSync(`\\\\?\\${path.join(p, 'deep.txt')}`, 'deep\n');
    const s = await git.status(wt('long'), 'main', true);
    expect(s.files.some((f) => f.path.endsWith('deep.txt'))).toBe(true);
    await git.removeWorktree(repo, wt('long'), 'switchboard/long-1');
    expect(existsSync(wt('long'))).toBe(false);
  });

  it('removes a worktree and its branch', async () => {
    await git.createWorktree(repo, wt('2'), 'switchboard/y-2', 'main');
    await git.removeWorktree(repo, wt('2'), 'switchboard/y-2');
    expect(existsSync(wt('2'))).toBe(false);
    expect(sh(repo, 'worktree', 'list')).not.toContain('y-2');
    expect(sh(repo, 'branch', '--list', 'switchboard/y-2')).toBe('');
  });

  it('suggests the right install command when dependencies are missing', () => {
    expect(git.installHint(repo)).toBeNull();
    writeFileSync(path.join(repo, 'package.json'), '{}');
    expect(git.installHint(repo)).toBe('npm install');
    writeFileSync(path.join(repo, 'pnpm-lock.yaml'), '');
    expect(git.installHint(repo)).toBe('pnpm install');
    mkdirSync(path.join(repo, 'node_modules'));
    expect(git.installHint(repo)).toBeNull();
  });
});

describe('diff, stage, discard', () => {
  it('diffs tracked, new and binary files', async () => {
    writeFileSync(path.join(repo, 'a.txt'), 'one\n2\nthree\n');
    writeFileSync(path.join(repo, 'n.txt'), 'x\ny\n');
    writeFileSync(path.join(repo, 'b.bin'), Buffer.from([0, 1, 2, 3]));
    const tracked = await git.diff(repo, 'a.txt');
    expect(tracked.diff).toContain('-two');
    expect(tracked.diff).toContain('+2');
    expect(await git.diff(repo, 'n.txt')).toMatchObject({ untracked: true, diff: '@@ -0,0 +1,2 @@\n+x\n+y' });
    expect(await git.diff(repo, 'b.bin')).toMatchObject({ untracked: true, binary: true });
  });

  it('stages, unstages and discards', async () => {
    writeFileSync(path.join(repo, 'a.txt'), 'changed\n');
    writeFileSync(path.join(repo, 'n.txt'), 'new\n');
    await git.stage(repo, ['a.txt'], true);
    expect((await git.status(repo, null, false)).files.find((f) => f.path === 'a.txt')?.index).toBe('M');
    await git.stage(repo, ['a.txt'], false);
    expect((await git.status(repo, null, false)).files.find((f) => f.path === 'a.txt')?.index).toBe(' ');
    await git.discard(repo, 'a.txt');
    await git.discard(repo, 'n.txt');
    expect(read(path.join(repo, 'a.txt'))).toBe('one\ntwo\nthree\n');
    expect(existsSync(path.join(repo, 'n.txt'))).toBe(false);
  });

  it('refuses paths outside the folder or inside .git', async () => {
    for (const bad of ['../outside.txt', '..\\outside.txt', '.git/config', 'C:\\Windows\\win.ini']) {
      await expect(git.discard(repo, bad), bad).rejects.toThrow(UserError);
    }
    await expect(git.diff(repo, '../x')).rejects.toThrow(UserError);
    await expect(git.stage(repo, ['.git/HEAD'], true)).rejects.toThrow(UserError);
  });
});

describe('commits and merge-back', () => {
  it('commits without running the repository hooks', async () => {
    const hooks = path.join(repo, '.git', 'hooks');
    for (const h of ['pre-commit', 'commit-msg', 'post-commit']) {
      writeFileSync(
        path.join(hooks, h),
        `#!/bin/sh\necho ran > "${path.join(dir, `hook-${h}`).replace(/\\/g, '/')}"\n`,
        { mode: 0o755 },
      );
    }
    writeFileSync(path.join(repo, 'a.txt'), 'hooked?\n');
    const c = await git.commit(repo, 'No hooks please', true);
    expect(c.subject).toBe('No hooks please');
    expect(readdirSync(dir).filter((f) => f.startsWith('hook-'))).toEqual([]);
  });

  it('refuses an empty commit', async () => {
    await expect(git.commit(repo, 'nothing', true)).rejects.toThrow(/Nothing is staged/);
  });

  it('fast-forwards the base, and refuses once the base has moved on', async () => {
    await git.createWorktree(repo, wt('a'), 'switchboard/a-1', 'main');
    await git.createWorktree(repo, wt('b'), 'switchboard/b-2', 'main');
    writeFileSync(path.join(wt('a'), 'a.txt'), 'from a\n');
    writeFileSync(path.join(wt('b'), 'a.txt'), 'from b\n');
    await git.commit(wt('a'), 'A edits', true);
    await git.commit(wt('b'), 'B edits', true);

    const merged = await git.mergeBack(repo, 'switchboard/a-1', 'main');
    expect(merged.map((c) => c.subject)).toEqual(['A edits']);
    expect(read(path.join(repo, 'a.txt'))).toBe('from a\n');

    await expect(git.mergeBack(repo, 'switchboard/b-2', 'main')).rejects.toThrow(
      /Can't fast-forward main: it has new commits/,
    );
    expect(read(path.join(repo, 'a.txt'))).toBe('from a\n');
    expect(await git.unmergedCommits(repo, 'switchboard/b-2', 'main')).toHaveLength(1);
  });

  it('refuses when the main checkout is on another branch or has uncommitted changes', async () => {
    await git.createWorktree(repo, wt('c'), 'switchboard/c-3', 'main');
    writeFileSync(path.join(wt('c'), 'a.txt'), 'c\n');
    await git.commit(wt('c'), 'C', true);
    writeFileSync(path.join(repo, 'a.txt'), 'dirty\n');
    await expect(git.mergeBack(repo, 'switchboard/c-3', 'main')).rejects.toThrow(/uncommitted changes/);
    sh(repo, 'checkout', '-q', '--', 'a.txt');
    sh(repo, 'checkout', '-q', '-b', 'other');
    await expect(git.mergeBack(repo, 'switchboard/c-3', 'main')).rejects.toThrow(/on other, not main/);
  });
});

describe('files and safety', () => {
  it('lists tracked and new files but not ignored ones', async () => {
    writeFileSync(path.join(repo, '.gitignore'), 'secret.log\n');
    writeFileSync(path.join(repo, 'secret.log'), 'x');
    writeFileSync(path.join(repo, 'fresh.ts'), 'x');
    expect((await git.listFiles(repo)).sort()).toEqual(['.gitignore', 'a.txt', 'fresh.ts']);
  });

  it('never pushes: no git push anywhere in the app', () => {
    const roots = [path.join(__dirname, '..', '..', 'electron'), path.join(__dirname, '..', '..', 'src')];
    const files: string[] = [];
    const walk = (d: string) => {
      for (const f of readdirSync(d)) {
        const p = path.join(d, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.tsx?$/.test(f)) files.push(p);
      }
    };
    roots.forEach(walk);
    for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(/['"]push['"]/);
  });

  it('makes branch-safe slugs', () => {
    expect(slug('Fix the flaky test!')).toBe('fix-the-flaky-test');
    expect(slug('   ')).toBe('chat');
    expect(slug('a'.repeat(50))).toHaveLength(32);
  });
});

describe('lines added and removed, per changed file', () => {
  it('counts an edit (staged or not), a new file, a renamed one, and leaves a binary file uncounted', async () => {
    writeFileSync(path.join(repo, 'a.txt'), 'one\nTWO\nthree\nfour\n');
    writeFileSync(path.join(repo, 'new.txt'), 'x\ny\nz');
    writeFileSync(path.join(repo, 'pic.bin'), Buffer.from([0, 1, 2, 3]));
    writeFileSync(path.join(repo, 'b.txt'), 'keep\n');
    sh(repo, 'add', 'b.txt');
    const s = await git.status(repo, null, false);
    const by = Object.fromEntries(s.files.map((f) => [f.path, [f.added, f.removed]]));
    expect(by['a.txt']).toEqual([2, 1]);
    expect(by['new.txt']).toEqual([3, 0]);
    expect(by['b.txt']).toEqual([1, 0]);
    expect(by['pic.bin']).toEqual([null, null]);
  });
});
