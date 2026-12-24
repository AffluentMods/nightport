import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { GitOps, slug } from '../../electron/git-ops';
import { UserError } from '../../electron/store/repo';

// Each test runs dozens of real git commands, which take seconds on a busy PC.
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

let dir: string;
let repo: string;
let git: GitOps;

/** Reads a checked-out file with line endings normalized (core.autocrlf may turn them into CRLF). */
const read = (p: string) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n');
const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

beforeAll(() => {
  Object.assign(process.env, {
    GIT_AUTHOR_NAME: 'affluent',
    GIT_AUTHOR_EMAIL: 'me@example.invalid',
    GIT_COMMITTER_NAME: 'affluent',
    GIT_COMMITTER_EMAIL: 'me@example.invalid',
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

  it('leaves what a linked folder in the worktree points at: only the link goes', async () => {
    // As people do it by hand: the worktree borrows the real checkout's node_modules through a junction.
    const real = path.join(repo, 'node_modules');
    mkdirSync(path.join(real, 'left-pad'), { recursive: true });
    writeFileSync(path.join(real, 'left-pad', 'index.js'), 'x\n');
    await git.createWorktree(repo, wt('j'), 'switchboard/j-1', 'main');
    symlinkSync(real, path.join(wt('j'), 'node_modules'), 'junction');
    expect(existsSync(path.join(wt('j'), 'node_modules', 'left-pad', 'index.js'))).toBe(true);
    await git.removeWorktree(repo, wt('j'), 'switchboard/j-1');
    expect(existsSync(wt('j'))).toBe(false);
    expect(readdirSync(path.join(real, 'left-pad'))).toEqual(['index.js']);
    expect(sh(repo, 'worktree', 'list')).not.toContain('j-1');
  });

  it('removes a worktree and its branch', async () => {
    await git.createWorktree(repo, wt('2'), 'switchboard/y-2', 'main');
    await git.removeWorktree(repo, wt('2'), 'switchboard/y-2');
    expect(existsSync(wt('2'))).toBe(false);
    expect(sh(repo, 'worktree', 'list')).not.toContain('y-2');
    expect(sh(repo, 'branch', '--list', 'switchboard/y-2')).toBe('');
  });

  it('suggests the right install command when dependencies are missing', async () => {
    expect(await git.installHint(repo)).toBeNull();
    writeFileSync(path.join(repo, 'package.json'), '{}');
    expect(await git.installHint(repo)).toBe('npm install');
    writeFileSync(path.join(repo, 'pnpm-lock.yaml'), '');
    expect(await git.installHint(repo)).toBe('pnpm install');
    expect((await git.status(repo, null, false)).installHint).toBe('pnpm install');
    mkdirSync(path.join(repo, 'node_modules'));
    expect(await git.installHint(repo)).toBeNull();
  });

  it('names the branch, or the commit when on none, and counts how far the base has moved on', async () => {
    expect((await git.status(repo, null, false)).branch).toBe('main');
    await git.createWorktree(repo, wt('w'), 'nightport/w-1', 'main');
    for (const n of ['base 1', 'base 2']) sh(repo, 'commit', '-q', '--allow-empty', '-m', n);
    for (const n of ['mine\twith a tab', 'mine 2']) sh(wt('w'), 'commit', '-q', '--allow-empty', '-m', n);
    const s = await git.status(wt('w'), 'main', true);
    expect(s).toMatchObject({ branch: 'nightport/w-1', ahead: 2, behind: 2 });
    expect(s.commits).toEqual([
      { sha: sh(wt('w'), 'rev-parse', 'HEAD'), subject: 'mine 2' },
      { sha: sh(wt('w'), 'rev-parse', 'HEAD~1'), subject: 'mine\twith a tab' },
    ]);
    // The base is gone: nothing to compare with.
    expect(await git.status(wt('w'), 'gone', true)).toMatchObject({ ahead: 0, behind: 0, commits: [] });
    sh(wt('w'), 'checkout', '-q', '--detach');
    expect((await git.status(wt('w'), 'main', true)).branch).toBe(sh(wt('w'), 'rev-parse', 'HEAD'));
  });

  it('says there is no commit yet for a folder without git, too', async () => {
    const plain = path.join(dir, 'plain');
    mkdirSync(plain);
    await expect(git.status(plain, null, false)).rejects.toThrow(/no commits yet/);
  });

  it('reads the files as the older format has them: every kind, in the same order', async () => {
    for (const f of ['gone.txt', 'moved.txt', 'both.txt', 'z both.txt', 'edited.txt'])
      writeFileSync(path.join(repo, f), `${f}\n`.repeat(20));
    sh(repo, 'add', '-A');
    sh(repo, 'commit', '-q', '-m', 'all of them');
    sh(repo, 'checkout', '-q', '-b', 'other');
    for (const f of ['both.txt', 'z both.txt']) writeFileSync(path.join(repo, f), 'theirs\n');
    sh(repo, 'commit', '-q', '-am', 'theirs');
    sh(repo, 'checkout', '-q', 'main');
    for (const f of ['both.txt', 'z both.txt']) writeFileSync(path.join(repo, f), 'mine\n');
    sh(repo, 'commit', '-q', '-am', 'mine');
    expect(() => execFileSync('git', ['merge', 'other'], { cwd: repo, stdio: 'ignore' })).toThrow();
    sh(repo, 'mv', 'moved.txt', 'a new name.txt');
    sh(repo, 'rm', '-q', 'gone.txt');
    appendFileSync(path.join(repo, 'edited.txt'), 'more\n');
    writeFileSync(path.join(repo, 'staged and edited.txt'), 'x\n');
    sh(repo, 'add', 'staged and edited.txt');
    appendFileSync(path.join(repo, 'staged and edited.txt'), 'y\n');
    mkdirSync(path.join(repo, 'new folder'));
    writeFileSync(path.join(repo, 'new folder', 'a # b.txt'), 'x\n');
    const older = git.parseStatus(await git.run(repo, ['status', '--porcelain=v1', '-z', '--untracked-files=all']));
    const read = (await git.status(repo, null, false)).files.map(({ added: _a, removed: _r, ...f }) => f);
    expect(read).toEqual(older);
    expect(read.map((f) => `${f.index}${f.worktree}`).sort()).toEqual([' M', '??', 'AM', 'D ', 'R ', 'UU', 'UU']);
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

  it('diffs a file added before the first commit', async () => {
    const fresh = path.join(dir, 'fresh');
    mkdirSync(fresh);
    sh(fresh, 'init', '-q', '-b', 'main');
    writeFileSync(path.join(fresh, 'n.txt'), 'x\n');
    sh(fresh, 'add', 'n.txt');
    expect(await git.diff(fresh, 'n.txt')).toMatchObject({ untracked: false, diff: expect.stringContaining('+x') });
    // Gone since the list was read.
    expect(await git.diff(repo, 'gone.txt')).toMatchObject({ untracked: true, diff: '' });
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

  it('a file changed between the two looks has no count, not all its lines', async () => {
    writeFileSync(path.join(repo, 'staged.txt'), 'x\ny\n');
    sh(repo, 'add', 'staged.txt');
    const real = git.run.bind(git);
    const run = vi.spyOn(git, 'run').mockImplementation(async (cwd, args, opts) => {
      if (args[0] === 'diff') return ''; // git diff saw nothing yet
      if (args.includes('status')) writeFileSync(path.join(repo, 'a.txt'), 'one\nTWO\nthree\n');
      return real(cwd, args, opts);
    });
    const first = await git.status(repo, null, false);
    run.mockRestore();
    const by = Object.fromEntries(first.files.map((f) => [f.path, [f.added, f.removed]]));
    expect(by).toEqual({ 'a.txt': [undefined, undefined], 'staged.txt': [2, 0] });
    expect((await git.status(repo, null, false)).files[0]).toMatchObject({ path: 'a.txt', added: 1, removed: 1 });
  });
});

/** How many git programs `work` starts, and how many of them at once at most. */
async function programs(work: () => Promise<unknown>): Promise<{ all: number; atOnce: number }> {
  const real = git.run.bind(git);
  let going = 0;
  let atOnce = 0;
  const run = vi.spyOn(git, 'run').mockImplementation(async (...a) => {
    atOnce = Math.max(atOnce, ++going);
    try {
      return await real(...a);
    } finally {
      going--;
    }
  });
  await work();
  const all = run.mock.calls.length;
  run.mockRestore();
  return { all, atOnce };
}

describe('a folder named head in the repository', () => {
  it('is not taken for the last commit: every reading works beside it', async () => {
    mkdirSync(path.join(repo, 'head'));
    writeFileSync(path.join(repo, 'head', 'inside.txt'), 'x\n');
    sh(repo, 'add', '-A');
    sh(repo, 'commit', '-q', '-m', 'a folder named head');
    writeFileSync(path.join(repo, 'a.txt'), 'one\nTWO\nthree\nfour\n');
    expect(await git.diffStats(repo, 'HEAD')).toEqual({ files: 1, insertions: 2, deletions: 1 });
    expect((await git.status(repo, null, false)).files).toMatchObject([{ path: 'a.txt', added: 2, removed: 1 }]);
    expect(await git.reviewDiff(repo, null)).toContain('+TWO');
    expect(await git.stagedDiff(repo)).toContain('+TWO');
    sh(repo, 'add', '-A');
    expect(await git.stagedDiff(repo)).toContain('+TWO');
  });
});

describe('readings that run beside each other', () => {
  it('starts all of a status at once, and only what a picked file needs', async () => {
    await git.createWorktree(repo, wt('s'), 'switchboard/s-1', 'main');
    writeFileSync(path.join(wt('s'), 'a.txt'), 'changed\n');
    expect(await programs(() => git.status(wt('s'), 'main', true))).toEqual({ all: 3, atOnce: 3 });
    expect(await programs(() => git.status(repo, null, false))).toEqual({ all: 2, atOnce: 2 });
    expect(await programs(() => git.diff(wt('s'), 'a.txt'))).toEqual({ all: 2, atOnce: 2 });
  });

  it("says there's no commit yet, whatever failed before it, and starts no git over and over for nothing", async () => {
    const fresh = path.join(dir, 'fresh');
    mkdirSync(fresh);
    sh(fresh, 'init', '-q', '-b', 'main');
    writeFileSync(path.join(fresh, 'new.txt'), 'n\n');
    const run = vi.spyOn(git, 'run');
    await expect(git.status(fresh, null, false)).rejects.toThrow(/no commits yet/);
    await expect(git.diffStats(fresh, 'HEAD')).rejects.toThrow(/git diff failed/);
    await expect(git.status(fresh, null, false)).rejects.toThrow(/no commits yet/);
    const looks = run.mock.calls.filter(([, args]) => args.includes('status'));
    expect(looks).toHaveLength(1);
    // It takes no lock, so a git add beside it goes through.
    expect(looks[0]![1][0]).toBe('--no-optional-locks');
    const real = GitOps.prototype.run.bind(git);
    run.mockImplementation((cwd, args, opts) =>
      args.includes('status') ? Promise.reject(new Error('git status failed')) : real(cwd, args, opts),
    );
    await expect(git.status(fresh, null, false)).rejects.toThrow(/no commits yet/);
    await expect(git.status(repo, null, false)).rejects.toThrow(/git status failed/);
    // With a first commit it reads as anywhere, side by side again from the second look on.
    run.mockRestore();
    sh(fresh, 'add', '-A');
    sh(fresh, 'commit', '-q', '-m', 'first');
    writeFileSync(path.join(fresh, 'new.txt'), 'n\nm\n');
    expect(await git.diffStats(fresh, 'HEAD')).toEqual({ files: 1, insertions: 1, deletions: 0 });
    expect(await programs(() => git.diffStats(fresh, 'HEAD'))).toEqual({ all: 2, atOnce: 2 });
  });

  it('names the command that failed, not the switch before it', async () => {
    writeFileSync(path.join(repo, '.git', 'index'), 'damaged');
    await expect(git.status(repo, null, false)).rejects.toThrow(/^git status failed: /);
  });
});

describe('what a second opinion reads', () => {
  it('has the change and every new file, from the same few programs however many there are', async () => {
    await git.createWorktree(repo, wt('r'), 'switchboard/r-1', 'main');
    writeFileSync(path.join(wt('r'), 'a.txt'), 'one\nTWO\nthree\n');
    await git.commit(wt('r'), 'Change two', true);
    for (let i = 0; i < 12; i++) writeFileSync(path.join(wt('r'), `new-${i}.txt`), `new line ${i}\n`);
    writeFileSync(path.join(wt('r'), 'pic.bin'), Buffer.from([0, 1, 2]));
    let text = '';
    expect((await programs(async () => (text = await git.reviewDiff(wt('r'), 'main')))).all).toBe(4);
    expect(text).toContain('+TWO');
    for (let i = 0; i < 12; i++) expect(text).toContain(`+++ b/new-${i}.txt\n@@ -0,0 +1,1 @@\n+new line ${i}\n`);
    expect(text).not.toContain('pic.bin');
  });

  it('reads a repository with no commit yet too', async () => {
    const fresh = path.join(dir, 'fresh');
    mkdirSync(fresh);
    sh(fresh, 'init', '-q', '-b', 'main');
    writeFileSync(path.join(fresh, 'staged.txt'), 'in the index\n');
    sh(fresh, 'add', '-A');
    writeFileSync(path.join(fresh, 'new.txt'), 'not yet\n');
    const text = await git.reviewDiff(fresh, null);
    expect(text).toContain('+in the index');
    expect(text).toContain('+not yet');
  });
});

describe("the helpers' commits, asked for every few seconds", () => {
  const subjects = async (...pairs: [branch: string | null, base: string | null][]) =>
    (await git.unmergedOf(pairs.map(([branch, base]) => ({ repo, branch, base })))).map((l) => l.map((c) => c.subject));
  const commitOn = async (name: string, subject: string) => {
    writeFileSync(path.join(wt(name), `${subject}.txt`), 'x\n');
    await git.commit(wt(name), subject, true);
  };

  it('takes one program while nothing moves, and shows a new commit at the next look', async () => {
    await git.createWorktree(repo, wt('a'), 'nightport/a-1', 'main');
    await git.createWorktree(repo, wt('b'), 'nightport/b-2', 'main');
    await commitOn('a', 'A one');
    const both = () => subjects(['nightport/a-1', 'main'], ['nightport/b-2', 'main']);
    expect(await both()).toEqual([['A one'], []]);
    expect((await programs(both)).all).toBe(1);
    await commitOn('b', 'B one');
    let lists: string[][] = [];
    expect((await programs(async () => (lists = await both()))).all).toBe(2);
    expect(lists).toEqual([['A one'], ['B one']]);
    // Merged: the base moved, and there is nothing left to merge from it.
    await git.mergeBack(repo, 'nightport/a-1', 'main');
    expect(await both()).toEqual([[], ['B one']]);
    expect((await programs(() => git.unmergedOf([]))).all).toBe(0);
  });

  it('a branch that is gone, or a chat without one, takes nothing from the others', async () => {
    await git.createWorktree(repo, wt('a'), 'nightport/a-1', 'main');
    await commitOn('a', 'A one');
    expect(
      await subjects(['nightport/gone-9', 'main'], ['nightport/a-1', 'main'], ['nightport/a-1', 'gone'], [null, null]),
    ).toEqual([[], ['A one'], [], []]);
  });

  it('knows a base that is a commit, or a branch with the name of a tag', async () => {
    const start = sh(repo, 'rev-parse', 'HEAD');
    sh(repo, 'tag', 'main');
    const base = await git.currentBranch(repo);
    expect(base).toBe('heads/main');
    await git.createWorktree(repo, wt('a'), 'nightport/a-1', base);
    await commitOn('a', 'A one');
    expect(await subjects(['nightport/a-1', start], ['nightport/a-1', base])).toEqual([['A one'], ['A one']]);
  });

  it.runIf(process.platform === 'win32')('knows main checked out as Main', async () => {
    sh(repo, 'checkout', '-q', 'Main');
    const base = await git.currentBranch(repo);
    expect(base).toBe('Main');
    await git.createWorktree(repo, wt('a'), 'nightport/a-1', base);
    await commitOn('a', 'A one');
    expect(await subjects(['nightport/a-1', base])).toEqual([['A one']]);
  });

  it('asks again after a git that failed, instead of keeping an empty list', async () => {
    await git.createWorktree(repo, wt('a'), 'nightport/a-1', 'main');
    await commitOn('a', 'A one');
    const real = git.run.bind(git);
    const run = vi.spyOn(git, 'run').mockImplementation((cwd, args, opts) => {
      return args[0] === 'log' ? Promise.reject(new Error('timed out')) : real(cwd, args, opts);
    });
    expect(await subjects(['nightport/a-1', 'main'])).toEqual([[]]);
    run.mockRestore();
    expect(await subjects(['nightport/a-1', 'main'])).toEqual([['A one']]);
  });
});
