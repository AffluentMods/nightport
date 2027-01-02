// Where Nightport runs git without hooks there are none: not in a folder Git LFS could fill, and not those a project's
// settings name. What LFS did in its own hook before a push still happens. With the real git and a folder as GitHub.
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { verbOf } from '../../electron/git-look';
import { GitOps } from '../../electron/git-ops';
import * as programs from '../../electron/programs';
import { ProjectFolders } from '../../electron/projects/folders';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const LFS_SETTINGS =
  '[filter "lfs"]\n\tclean = git-lfs clean -- %f\n\tsmudge = git-lfs smudge -- %f\n\tprocess = git-lfs filter-process\n\trequired = true\n';
const POINTER = /^version https:\/\/git-lfs/;

let scratch: string;
let data: string;
let repo: string;
let hub: string;
let mark: string;
let git: GitOps;

const tryGit = (cwd: string, ...args: string[]) => spawnSync('git', args, { cwd, encoding: 'utf8' });
const run = (cwd: string, ...args: string[]) => {
  const r = tryGit(cwd, ...args);
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout.trim();
};
const put = (name: string, text: string) => writeFileSync(path.join(repo, name), text);
const text = (name: string) => readFileSync(path.join(repo, name), 'utf8');
const ran = () => (existsSync(mark) ? [...new Set(readFileSync(mark, 'utf8').split(/\s+/).filter(Boolean))] : []);
/** The large files the other side has. */
const sent = () => {
  const at = path.join(hub, 'lfs', 'objects');
  return existsSync(at)
    ? readdirSync(at, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).length
    : 0;
};
const there = (branch: string) => tryGit(hub, 'rev-parse', '-q', '--verify', `refs/heads/${branch}`).status === 0;

beforeEach(() => {
  scratch = realpathSync.native(mkdtempSync(path.join(tmpdir(), 'np git hooks ')));
  data = path.join(scratch, 'data');
  repo = path.join(scratch, 'sky lark');
  hub = path.join(scratch, 'hub.git');
  mark = path.join(scratch, 'marker').replaceAll('\\', '/');
  const global = path.join(scratch, 'global');
  writeFileSync(global, '[core]\n\tautocrlf = false\n[user]\n\tname = Test\n\temail = test@example.invalid\n');
  appendFileSync(global, LFS_SETTINGS);
  vi.stubEnv('GIT_CONFIG_GLOBAL', global);
  vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
  git = new GitOps(data);
  mkdirSync(repo);
  run(scratch, 'init', '-q', '--bare', '-b', 'main', hub);
  run(repo, 'init', '-q', '-b', 'main');
  run(repo, 'remote', 'add', 'origin', hub);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

describe.skipIf(spawnSync('git', ['lfs', 'version']).status !== 0)('with Git LFS', () => {
  beforeEach(() => {
    put('.gitattributes', '*.bin filter=lfs diff=lfs merge=lfs -text\n');
    put('a.bin', 'one\n');
    run(repo, 'add', '.');
    run(repo, 'commit', '-q', '-m', 'one');
  });

  it('commits, goes back, discards and merges, and no hook is put anywhere of Nightport', async () => {
    put('a.bin', 'two\n');
    await git.commit(repo, 'two', true);
    put('a.bin', 'three\n');
    await git.commit(repo, 'three', false, ['a.bin']);
    expect(run(repo, 'show', 'HEAD:a.bin')).toMatch(POINTER);
    put('a.bin', 'kept\n');
    const { id } = await git.savePoint(repo, 1, 'Kept');
    await git.discard(repo, 'a.bin');
    expect(text('a.bin')).toBe('three\n');
    await git.restorePoint(repo, 1, id);
    expect(text('a.bin')).toBe('kept\n');
    await git.resetCopy(repo, 'HEAD~1');
    expect(text('a.bin')).toBe('two\n');
    run(repo, 'switch', '-q', '-c', 'work');
    put('a.bin', 'four\n');
    await git.commit(repo, 'four', true);
    run(repo, 'switch', '-q', 'main');
    await git.mergeBack(repo, 'work', 'main');
    expect(text('a.bin')).toBe('four\n');
    expect(readdirSync(data)).toEqual([]);
    expect(run(repo, 'status', '--porcelain')).toBe('');
  });

  it('a push sends the large files too', async () => {
    await git.push(repo, 'main');
    expect(there('main')).toBe(true);
    expect(sent()).toBe(1);
    put('a.bin', 'two\n');
    await git.commit(repo, 'two', true);
    await git.push(repo, 'main');
    expect(sent()).toBe(2);
    expect(readdirSync(data)).toEqual([]);
    const other = path.join(scratch, 'other');
    run(scratch, 'clone', '-q', hub, other);
    expect(readFileSync(path.join(other, 'a.bin'), 'utf8')).toBe('two\n');
  });

  it('also one that only a commit on the way has', async () => {
    run(repo, 'rm', '-q', 'a.bin', '.gitattributes');
    run(repo, 'commit', '-q', '-m', 'none any more');
    await git.push(repo, 'main');
    expect(sent()).toBe(1);
  });

  it('pushes nothing, and says why, when the large files cannot go', async () => {
    rmSync(path.join(repo, '.git', 'lfs'), { recursive: true, force: true });
    await expect(git.push(repo, 'main')).rejects.toThrow(/large files .* couldn't be sent, so nothing was pushed: /);
    expect(there('main')).toBe(false);
  });

  it('never says the key that an address holds', async () => {
    run(repo, 'remote', 'set-url', 'origin', 'http://me:harbor-lamp@127.0.0.1:9/skylark.git');
    const said = await git.push(repo, 'main').catch((e: Error) => e.message);
    expect(said).toMatch(/couldn't be sent, so nothing was pushed: /);
    expect(said).not.toContain('harbor-lamp');
  });

  it('refuses a program for sending them that the project names', async () => {
    run(repo, 'config', 'lfs.customtransfer.x.path', 'touch');
    await expect(git.push(repo, 'main')).rejects.toThrow(/name a program for pushing \(lfs\.customtransfer\.x\.path\)/);
  });

  it('where LFS is not installed: refuses new large files, and pushes other work', async () => {
    const real = programs.runProgram;
    const calls = vi
      .spyOn(programs, 'runProgram')
      .mockImplementation((file, args, options) =>
        verbOf(args) === 'lfs'
          ? Promise.resolve({ error: Object.assign(new Error('no lfs'), { code: 1 }), stdout: '', stderr: '' })
          : real(file, args, options),
      );
    await expect(git.push(repo, 'main')).rejects.toThrow(/Git LFS, which isn't installed .* Nothing was pushed/);
    expect(there('main')).toBe(false);
    calls.mockRestore();
    await git.push(repo, 'main');
    vi.spyOn(programs, 'runProgram').mockImplementation((file, args, options) =>
      verbOf(args) === 'lfs'
        ? Promise.resolve({ error: Object.assign(new Error('no lfs'), { code: 1 }), stdout: '', stderr: '' })
        : real(file, args, options),
    );
    put('notes.md', 'notes\n');
    run(repo, 'add', 'notes.md');
    run(repo, 'commit', '-q', '-m', 'notes');
    await git.push(repo, 'main');
    expect(run(hub, 'rev-parse', 'main')).toBe(run(repo, 'rev-parse', 'main'));
  });

  it.skipIf(process.platform === 'win32')("an alias of the project's never stands in for LFS", async () => {
    const bin = path.join(scratch, 'bin');
    mkdirSync(bin);
    const where = spawnSync('sh', ['-c', 'command -v git; command -v sh'], { encoding: 'utf8' }).stdout.trim();
    for (const p of where.split('\n')) symlinkSync(p, path.join(bin, path.basename(p)));
    run(repo, 'config', 'alias.lfs', `!echo alias >> '${mark}'`);
    run(repo, 'config', 'alias.lfs.command', `!echo alias >> '${mark}'`);
    vi.stubEnv('PATH', bin);
    await expect(git.push(repo, 'main')).rejects.toThrow(/Git LFS, which isn't installed/);
    expect(ran()).toEqual([]);
  });

  it('a project got from GitHub has no folder that LFS made for its hooks', async () => {
    await git.push(repo, 'main');
    const place = path.join(scratch, 'place');
    mkdirSync(place);
    const dir = await new ProjectFolders({
      documents: () => place,
      place: { get: () => place, set: () => undefined },
      home: scratch,
      source: { url: () => hub, protocol: 'file' },
    }).clone('octo/hello');
    expect(readFileSync(path.join(dir, 'a.bin'), 'utf8')).toBe('one\n');
    expect(run(dir, 'status', '--porcelain')).toBe('');
  });
});

describe('without Git LFS in the project', () => {
  beforeEach(() => {
    put('a.txt', 'one\n');
    run(repo, 'add', '.');
    run(repo, 'commit', '-q', '-m', 'one');
    run(repo, 'switch', '-q', '-c', 'work');
    run(repo, 'commit', '-q', '--allow-empty', '-m', 'of the chat');
    run(repo, 'switch', '-q', 'main');
  });

  it('a push does not ask LFS for anything', async () => {
    const calls = vi.spyOn(programs, 'runProgram');
    await git.push(repo, 'main');
    expect(there('main')).toBe(true);
    expect(calls.mock.calls.filter((c) => verbOf(c[1]) === 'lfs')).toEqual([]);
  });

  /** Everything that says "no hooks". */
  async function work() {
    await git.mergeBack(repo, 'work', 'main');
    put('a.txt', 'two\n');
    await git.commit(repo, 'two', true);
    put('a.txt', 'three\n');
    await git.commit(repo, 'three', false, ['a.txt']);
    put('a.txt', 'kept\n');
    const { id } = await git.savePoint(repo, 1, 'Kept');
    await git.resetCopy(repo, 'HEAD~1');
    await git.restorePoint(repo, 1, id);
    await git.resetCopy(repo, 'HEAD');
    await git.push(repo, 'main');
  }
  const EVENTS = [
    'pre-commit',
    'commit-msg',
    'post-commit',
    'post-merge',
    'post-index-change',
    'reference-transaction',
    'pre-push',
  ];

  it('hooks that lie in the folder of an earlier version are left there and do not run', async () => {
    const old = path.join(data, 'empty-hooks');
    for (const dir of [old, path.join(repo, '.git', 'hooks')]) {
      mkdirSync(dir, { recursive: true });
      for (const name of EVENTS) {
        writeFileSync(path.join(dir, name), `#!/bin/sh\necho ${name} >> '${mark}'\n`);
        chmodSync(path.join(dir, name), 0o755);
      }
    }
    await work();
    expect(ran()).toEqual([]);
    expect(readdirSync(old).sort()).toEqual([...EVENTS].sort());
  });

  const named = () => {
    run(repo, 'config', 'hook.x.command', `echo named >> '${mark}' #`);
    for (const e of EVENTS) run(repo, 'config', '--add', 'hook.x.event', e);
  };

  it("hooks the project's settings name do not run, those of this PC do", async (t) => {
    named();
    run(repo, 'tag', 'by-hand');
    // Git before 2.54 doesn't know them.
    if (!ran().length) return t.skip();
    rmSync(mark);
    await work();
    expect(ran()).toEqual([]);
    run(repo, 'config', '--global', 'hook.mine.command', `echo mine >> '${mark}' #`);
    run(repo, 'config', '--global', 'hook.mine.event', 'post-commit');
    put('a.txt', 'again\n');
    await git.commit(repo, 'again', true);
    expect(ran()).toEqual(['mine']);
  });

  it('does nothing where one has a name that cannot be switched off', async () => {
    run(repo, 'config', 'hook.a=b.command', 'true');
    put('a.txt', 'two\n');
    await expect(git.commit(repo, 'two', true)).rejects.toThrow(/can't switch off \(a=b\)/);
    await expect(git.push(repo, 'main')).rejects.toThrow(/name a hook .* \(a=b\), so nothing was done/);
    expect(there('main')).toBe(false);
    expect(run(repo, 'log', '--format=%s')).toBe('one');
  });
});
