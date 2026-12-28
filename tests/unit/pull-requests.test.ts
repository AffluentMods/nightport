import { beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { GitOps } from '../../electron/git-ops';
import { githubRepo, pickPr, PullRequests, tidyLog, type Gh } from '../../electron/pull-requests';
import { checksInWords, pickedAtFirst } from '../../src/components/PullRequestBox';
import { FAILED_LOG, rawPr, rawRepo } from '../fixtures/github/state';

vi.mock('../../src/api', () => ({ api: {}, unwrap: vi.fn() }));
vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const ID = ['-c', 'user.name=demo', '-c', 'user.email=demo@example.invalid'];
const sh = (cwd: string, ...a: string[]) => execFileSync('git', [...ID, ...a], { cwd, encoding: 'utf8' }).trim();

let bare: string;
let repo: string;
let git: GitOps;

beforeEach(() => {
  const dir = mkdtempSync(path.join(tmpdir(), 'np-pr-'));
  bare = path.join(dir, 'skylark.git');
  repo = path.join(dir, 'repo');
  mkdirSync(repo);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare]);
  sh(repo, 'init', '-q', '-b', 'main');
  writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  sh(repo, 'add', '-A');
  sh(repo, 'commit', '-q', '-m', 'initial');
  sh(repo, 'remote', 'add', 'origin', bare);
  sh(repo, 'push', '-q', 'origin', 'main');
  sh(repo, 'switch', '-q', '-c', 'work');
  sh(repo, 'commit', '-q', '--allow-empty', '-m', 'more');
  git = new GitOps(path.join(dir, 'empty-hooks'));
});

const ok = (stdout: string) => ({ error: null, stdout, stderr: '' });
const bad = (stderr: string) => ({ error: Object.assign(new Error('x'), { code: 1 }), stdout: '', stderr });

/** GitHub with this repository in it, and what it was asked. */
function github(over: Record<string, unknown> = {}) {
  const asked: string[][] = [];
  const gh: Gh = (args) => {
    asked.push(args);
    if (args[0] === 'api')
      return Promise.resolve(ok(JSON.stringify({ data: { repository: { ...rawRepo, ref: null, ...over } } })));
    if (args[0] === 'run') return Promise.resolve(ok(FAILED_LOG));
    return Promise.resolve(ok('https://github.com/demo/skylark/pull/12\n'));
  };
  const push = vi.fn(async () => {});
  const local = {
    pushUrl: () => Promise.resolve('git@github.com:demo/skylark.git' as string | null),
    push,
    headOf: () => Promise.resolve('b'.repeat(40)),
    log: () => Promise.resolve([]),
    remoteBranch: () => Promise.resolve(false),
  };
  return { asked, push, local, gh, prs: new PullRequests(gh, local) };
}
const at = { cwd: '.', branch: 'work', base: 'main' };

describe('which repository an address names', () => {
  it('knows the ways GitHub is written', () => {
    for (const u of [
      'https://github.com/demo/skylark.git',
      'https://github.com/demo/skylark',
      'https://me@github.com/demo/skylark.git',
      'git@github.com:demo/skylark.git',
      'ssh://git@github.com/demo/skylark.git',
      'ssh://git@ssh.github.com:443/demo/skylark.git',
    ])
      expect(githubRepo(u), u).toEqual({ owner: 'demo', name: 'skylark' });
  });

  it('and no other place, however it is dressed up', () => {
    for (const u of [
      'https://gitlab.com/demo/skylark.git',
      'https://github.com.example.com/demo/skylark',
      'https://example.com/github.com/demo/skylark',
      'https://evil.example/@github.com/demo/skylark',
      'C:/repos/github.com/demo',
      'ext::sh -c x github.com/demo/skylark',
    ])
      expect(githubRepo(u), u).toBeNull();
  });
});

describe('pushing with git', () => {
  it('pushes the one branch under its own name, without tags', async () => {
    sh(repo, 'tag', '-a', 'v1', '-m', 'v1');
    sh(repo, 'config', 'push.followTags', 'true');
    await git.push(repo, 'work');
    expect(sh(bare, 'rev-parse', 'work')).toBe(sh(repo, 'rev-parse', 'HEAD'));
    expect(sh(bare, 'tag')).toBe('');
    expect(await git.remoteBranch(repo, 'main')).toBe(true);
    expect(await git.remoteBranch(repo, 'nowhere')).toBe(false);
  });

  it('never forces: commits on GitHub that are missing here stop it', async () => {
    await git.push(repo, 'work');
    sh(repo, 'commit', '-q', '--amend', '--allow-empty', '-m', 'another');
    const before = sh(bare, 'rev-parse', 'work');
    await expect(git.push(repo, 'work')).rejects.toThrow(/commits on work that this folder lacks/);
    expect(sh(bare, 'rev-parse', 'work')).toBe(before);
  });

  it("refuses a repository whose own settings name a program, and doesn't run its hooks", async () => {
    writeFileSync(path.join(repo, '.git', 'hooks', 'pre-push'), '#!/bin/sh\nexit 1\n', { mode: 0o755 });
    await git.push(repo, 'work');
    for (const [k, v] of [
      ['core.sshCommand', 'touch x'],
      ['credential.helper', '!touch x'],
      ['remote.origin.receivepack', 'touch x'],
    ] as const) {
      sh(repo, 'config', k, v);
      await expect(git.push(repo, 'work'), k).rejects.toThrow(/name a program for pushing/);
      sh(repo, 'config', '--unset', k);
    }
  });

  it('says the address a push really goes to, and nothing where there are two', async () => {
    sh(repo, 'config', 'remote.origin.pushurl', 'git@github.com:demo/other.git');
    expect(await git.pushUrl(repo)).toBe('git@github.com:demo/other.git');
    sh(repo, 'config', '--add', 'remote.origin.pushurl', 'git@github.com:demo/third.git');
    expect(await git.pushUrl(repo)).toBeNull();
    sh(repo, 'remote', 'remove', 'origin');
    expect(await git.pushUrl(repo)).toBeNull();
  });
});

describe('the pull request of a branch', () => {
  it('a branch without one, and the main branch itself', async () => {
    const v = await github().prs.view(at);
    expect(v).toMatchObject({
      kind: 'ready',
      repo: 'demo/skylark',
      base: 'main',
      pr: null,
      isMain: false,
      pushed: false,
    });
    expect(await github().prs.view({ ...at, branch: 'main' })).toMatchObject({ isMain: true });
  });

  it('its checks and what is still open in its reviews', async () => {
    const v = await github({ pullRequests: { nodes: [rawPr] } }).prs.view(at);
    if (v.kind !== 'ready' || !v.pr) throw new Error('no pull request');
    expect(v.pr.checks.map((c) => [c.name, c.state, c.url])).toEqual([
      ['CI: test', 'failed', 'https://github.com/demo/skylark/actions/runs/1/job/501'],
      ['CI: lint', 'passed', 'https://github.com/demo/skylark/actions/runs/1/job/502'],
      // An address that isn't https is not offered as a link.
      ['preview', 'running', null],
    ]);
    expect(v.pr.comments.map((c) => c.id)).toEqual(['R1', 'T1', 'C1']);
    expect(checksInWords(v.pr.checks)).toBe('Checks: 1 failed, 1 running, 1 passed');
    // A stranger's comment is shown, and only goes to the chat when I tick it.
    expect(pickedAtFirst(v.pr, new Set())).toEqual(['job:501', 'R1', 'T1']);
    expect(pickedAtFirst(v.pr, new Set(['job:501', 'R1']))).toEqual(['T1']);
  });

  it("isn't another fork's branch of the same name, and an open one comes before a merged one", () => {
    const theirs = { ...rawPr, number: 1, headRepository: { nameWithOwner: 'stranger/skylark' } };
    const merged = { ...rawPr, number: 2, state: 'MERGED' };
    const pick = (...n: unknown[]) => pickPr(n as Parameters<typeof pickPr>[0], 'demo/skylark')?.number;
    expect(pick(theirs)).toBeUndefined();
    expect(pick(theirs, merged, rawPr)).toBe(12);
    expect(pick(theirs, merged)).toBe(2);
  });

  it('says when gh is missing, signed out, or the remote is elsewhere', async () => {
    const g = github();
    const view = (gh: Gh) => new PullRequests(gh, g.local).view(at);
    expect(await view(() => Promise.resolve(null))).toEqual({ kind: 'missing' });
    expect(await view(() => Promise.resolve(bad('please run:  gh auth login')))).toEqual({ kind: 'signed-out' });
    await expect(view(() => Promise.resolve(bad('GraphQL: Something broke')))).rejects.toThrow(
      'GitHub said: Something broke',
    );
    g.local.pushUrl = () => Promise.resolve('https://gitlab.com/a/b');
    expect(await g.prs.view(at)).toEqual({ kind: 'no-github' });
  });
});

describe('opening one', () => {
  const input = { repo: 'demo/skylark', title: '-x is a title', body: 'Why', draft: true };

  it('pushes first, then asks GitHub for it', async () => {
    const g = github();
    expect(await g.prs.open(at, input)).toEqual({ url: 'https://github.com/demo/skylark/pull/12', number: 12 });
    expect(g.push).toHaveBeenCalledWith('.', 'work');
    const made = g.asked.find((a) => a[1] === 'create')!;
    expect(made).toEqual([
      ...['pr', 'create', '--repo', 'demo/skylark', '--head', 'work', '--base', 'main'],
      ...['--title=-x is a title', '--body=Why', '--draft'],
    ]);
  });

  it('from a fork it goes to the repository the fork came from', async () => {
    const parent = { ...rawRepo, nameWithOwner: 'upstream/skylark' };
    const g = github({ parent });
    await g.prs.open(at, { ...input, repo: 'upstream/skylark' });
    const made = g.asked.find((a) => a[1] === 'create')!;
    expect(made.slice(2, 6)).toEqual(['--repo', 'upstream/skylark', '--head', 'demo:work']);
  });

  it('publishes nothing when the remote is not the one I said yes to, on main, or with one open', async () => {
    const g = github();
    await expect(g.prs.open(at, { ...input, repo: 'demo/other' })).rejects.toThrow(/would go to demo\/skylark now/);
    await expect(g.prs.push(at, 'demo/other')).rejects.toThrow(/would go to demo\/skylark now/);
    await expect(g.prs.open({ ...at, branch: 'main' }, input)).rejects.toThrow(/main branch/);
    const had = github({ pullRequests: { nodes: [rawPr] } });
    await expect(had.prs.open(at, input)).rejects.toThrow(/#12 is already open/);
    expect(g.push).not.toHaveBeenCalled();
    expect(had.push).not.toHaveBeenCalled();
  });
});

describe('sending it back to the chat', () => {
  it('has the log of the failed check and the comment, as data nobody can break out of', async () => {
    const g = github({ pullRequests: { nodes: [rawPr] } });
    const text = await g.prs.feedback(at, ['job:501', 'job:502'], ['T1', 'C1', 'T2']);
    expect(text).toContain('Failed check: CI: test\nchecking the sum\nexpected 4, got 5');
    expect(text).toContain('Comment by mira on sum.js:3:\nStart at zero here.');
    // Passed checks and settled threads stay out, whatever is asked for.
    expect(text).not.toContain('CI: lint');
    expect(text).not.toContain('Already settled');
    expect(text.match(/<\/pull_request_feedback>/g)).toHaveLength(1);
    expect(text.trimEnd().endsWith('</pull_request_feedback>')).toBe(true);
    await expect(g.prs.feedback(at, ['job:9'], [])).rejects.toThrow(/no longer there/);
  });

  it('keeps the end of a long log, where the error is', () => {
    const log = tidyLog(`${'x'.repeat(100)}\nthe error`, 20);
    expect(log.endsWith('the error')).toBe(true);
    expect(log.startsWith('[the start is cut]')).toBe(true);
  });
});
