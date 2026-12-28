import { beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Compare, taskTitle, type CompareDeps } from '../../electron/chat/compare';
import { GitOps } from '../../electron/git-ops';
import { suggested, type CompareAttempt, type ComparePick, type TestRun } from '../../electron/shared/compare';
import type { Chat } from '../../electron/shared/types';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const ID = '6f1f3c1e-3d0b-4f62-9d3e-0a1b2c3d4e5f';
Object.assign(process.env, {
  GIT_AUTHOR_NAME: 'demo',
  GIT_AUTHOR_EMAIL: 'demo@example.invalid',
  GIT_COMMITTER_NAME: 'demo',
  GIT_COMMITTER_EMAIL: 'demo@example.invalid',
});
const sh = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim();
const pick = (name: string): ComparePick => ({ provider: 'claude', model: null, name });

let dir: string;
let repo: string;
let git: GitOps;
let chats: Map<number, Chat>;
let busy: Set<number>;
let saved: Parameters<CompareDeps['save']>[0];
let failAt: number;
let tested: Map<number, TestRun>;
let base: string;
let send: ReturnType<typeof vi.fn>;

function compare(): Compare {
  return new Compare({
    load: () => structuredClone(saved),
    save: (r) => (saved = structuredClone(r)),
    chat: (id) => chats.get(id) ?? null,
    create: async (_p, title, p) => {
      const id = chats.size + 1;
      if (id === failAt) throw new Error('no room');
      const wt = path.join(dir, `wt${id}`);
      await git.createWorktree(repo, wt, `try-${id}`, 'main');
      const chat = { id, title, provider: p.provider, worktreePath: wt, branch: `try-${id}`, baseBranch: base };
      chats.set(id, chat as Chat);
      return chat as Chat;
    },
    archive: async (id) => {
      const c = chats.get(id)!;
      await git.removeWorktree(repo, c.worktreePath!, c.branch);
      chats.delete(id);
    },
    send: send as unknown as CompareDeps['send'],
    busy: (id) => busy.has(id),
    waiting: () => false,
    reply: (id) => `words of ${id}`,
    tests: (id) => tested.get(id) ?? null,
    mergeBack: (c) => git.mergeBack(repo, c.branch!, c.baseBranch!),
    note: () => {},
    git,
  });
}
const end = (c: Compare, chatId: number, phase: 'done' | 'failed' = 'done', dispatchId = ID) =>
  c.heard({
    dispatchId,
    text: '',
    revision: 1,
    createdAt: 0,
    updatedAt: 0,
    rows: [{ chatId, projectId: 1, title: '', provider: 'claude', attempt: 1, phase, updatedAt: Date.now() + 5000 }],
  });
const input = { id: ID, projectId: 1, task: 'Fix the sum\nand test it', picks: [pick('One'), pick('Two')] };

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'np-cmp-'));
  repo = path.join(dir, 'repo');
  mkdirSync(repo);
  sh(repo, 'init', '-q', '-b', 'main');
  writeFileSync(path.join(repo, 'a.txt'), 'one\ntwo\n');
  writeFileSync(path.join(repo, 'gone.txt'), 'x\n');
  sh(repo, 'add', '-A');
  sh(repo, 'commit', '-q', '-m', 'initial');
  git = new GitOps(path.join(dir, 'empty-hooks'));
  chats = new Map();
  busy = new Set();
  saved = [];
  failAt = -1;
  tested = new Map();
  base = 'main';
  send = vi.fn();
});

describe('comparing attempts', () => {
  it('gives each its own copy, and sends all of them the same task', async () => {
    const c = compare();
    await c.start(input);
    expect(send).toHaveBeenCalledExactlyOnceWith(ID, [1, 2], input.task);
    expect(chats.get(1)!.title).toBe('One: Fix the sum');
    // Pressed twice: still one comparison.
    await c.start(input);
    expect(chats.size).toBe(2);
    expect((await c.get(ID)).attempts.map((a) => a.state)).toEqual(['working', 'working']);
  });

  it('leaves nothing behind when one copy fails', async () => {
    failAt = 2;
    await expect(compare().start(input)).rejects.toThrow('no room');
    expect(chats.size).toBe(0);
    expect(sh(repo, 'branch', '--list')).toBe('* main');
    expect(saved).toEqual([]);
  });

  it('shows what each changed, committed or not, new and deleted', async () => {
    const c = compare();
    await c.start(input);
    const wt = chats.get(1)!.worktreePath!;
    writeFileSync(path.join(wt, 'a.txt'), 'one\nTWO\n');
    sh(wt, 'commit', '-qam', 'first');
    writeFileSync(path.join(wt, 'new.txt'), 'n\n');
    rmSync(path.join(wt, 'gone.txt'));
    end(c, 1);
    end(c, 2, 'failed');
    const [one, two] = (await c.get(ID)).attempts;
    expect(one).toMatchObject({ state: 'done', reply: 'words of 1' });
    expect(one!.ms).toBeGreaterThan(4000);
    expect(one!.files).toEqual([
      { path: 'a.txt', added: 1, removed: 1 },
      { path: 'gone.txt', added: 0, removed: 1 },
      { path: 'new.txt', added: 1, removed: 0 },
    ]);
    expect(two).toMatchObject({ state: 'failed', reason: 'It failed.', files: [] });
    expect((await c.diff(ID, 1, 'a.txt')).diff).toContain('+TWO');
    expect((await c.diff(ID, 1, 'new.txt')).diff).toContain('+n');
    expect((await c.diff(ID, 1, 'gone.txt')).diff).toContain('-x');
    await expect(c.diff(ID, 1, '../repo/a.txt')).rejects.toThrow(/outside/);
    await expect(c.diff(ID, 99, 'a.txt')).rejects.toThrow(/not in this comparison/);
  });

  it('keeps one: committed, merged, and the others only go when asked', async () => {
    const c = compare();
    await c.start(input);
    writeFileSync(path.join(chats.get(2)!.worktreePath!, 'a.txt'), 'best\n');
    end(c, 1);
    end(c, 2);
    busy.add(2);
    await expect(c.keep(ID, 2)).rejects.toThrow(/finished/);
    busy.clear();
    expect(await c.keep(ID, 2)).toBe(1);
    expect(sh(repo, 'log', '-1', '--format=%s')).toBe('Fix the sum');
    expect(sh(repo, 'show', 'main:a.txt')).toBe('best');
    expect(chats.size).toBe(2);
    await expect(c.keep(ID, 1)).rejects.toThrow(/merged already/);
    busy.add(1);
    await expect(c.archiveRest(ID)).rejects.toThrow(/One is still working/);
    busy.clear();
    expect(await c.archiveRest(ID)).toBe(1);
    expect([...chats.keys()]).toEqual([2]);
    expect((await c.get(ID)).attempts[0]).toMatchObject({ state: 'gone', name: 'One' });
  });

  it('merges nothing where the project itself has uncommitted work, and stays open for another try', async () => {
    const c = compare();
    await c.start(input);
    writeFileSync(path.join(chats.get(1)!.worktreePath!, 'a.txt'), 'best\n');
    end(c, 1);
    writeFileSync(path.join(repo, 'a.txt'), 'mine\n');
    await expect(c.keep(ID, 1)).rejects.toThrow(/uncommitted changes/);
    sh(repo, 'checkout', '-q', '--', 'a.txt');
    expect(await c.keep(ID, 1)).toBe(1);
  });

  it('after a restart, says what was cut off', async () => {
    await compare().start(input);
    expect((await compare().get(ID)).attempts[0]).toMatchObject({
      state: 'failed',
      reason: 'Nightport closed before it finished.',
    });
  });

  it('asks for the tests only when told to, and shows what they said once an attempt has ended', async () => {
    const c = compare();
    await c.start({ ...input, tests: true });
    expect(send.mock.calls[0]![2]).toMatch(/^Fix the sum\nand test it\n\nWhen it is done, run the project's tests/);
    tested.set(1, { passed: true, command: 'npm test', changedSince: false });
    expect((await c.get(ID)).attempts[0]!.tests).toBeNull();
    end(c, 1);
    const run = await c.get(ID);
    expect(run.task).toBe(input.task);
    expect(run.attempts[0]!.tests?.passed).toBe(true);
  });

  it('takes one more attempt at the same task, up to four', async () => {
    const c = compare();
    await c.start({ ...input, tests: true });
    const more = '7f1f3c1e-3d0b-4f62-9d3e-0a1b2c3d4e5f';
    await c.add(ID, pick('Three'), more);
    expect(send).toHaveBeenLastCalledWith(more, [3], send.mock.calls[0]![2]);
    expect(c.has(more)).toBe(true);
    end(c, 3, 'done', more);
    expect((await c.get(ID)).attempts.map((a) => a.state)).toEqual(['working', 'working', 'done']);
    // Known after a restart too.
    expect(compare().has(more)).toBe(true);
    await c.add(ID, pick('Four'), '8f1f3c1e-3d0b-4f62-9d3e-0a1b2c3d4e5f');
    await expect(c.add(ID, pick('Five'), '9f1f3c1e-3d0b-4f62-9d3e-0a1b2c3d4e5f')).rejects.toThrow(/at most 4/);
    expect(chats.size).toBe(4);
  });

  it('adds none that starts from another branch, or after one was merged', async () => {
    const c = compare();
    await c.start(input);
    base = 'other';
    await expect(c.add(ID, pick('Three'), 'x')).rejects.toThrow(/started from main, and the project is on other/);
    expect(chats.size).toBe(2);
    expect((await c.get(ID)).attempts).toHaveLength(2);
    base = 'main';
    writeFileSync(path.join(chats.get(1)!.worktreePath!, 'a.txt'), 'best\n');
    end(c, 1);
    await c.keep(ID, 1);
    await expect(c.add(ID, pick('Three'), 'x')).rejects.toThrow(/merged already/);
  });

  it("makes a title of the task's first line", () => {
    expect(taskTitle('  Fix   it\nmore')).toBe('Fix it');
    expect(taskTitle('Make the whole settings page faster to open', 20)).toBe('Make the whole');
  });
});

describe('which attempt to look at first', () => {
  const ok: TestRun = { passed: true, command: 'npm test', changedSince: false };
  const made = (chatId: number, lines: number, tests: TestRun | null, state: CompareAttempt['state'] = 'done') =>
    ({
      chatId,
      name: `A${chatId}`,
      state,
      tests,
      files: lines ? [{ path: 'a', added: lines, removed: 0 }] : [],
    }) as unknown as CompareAttempt;

  it('is the one whose tests passed, and the smallest of several', () => {
    expect(suggested([made(1, 3, { ...ok, passed: false }), made(2, 90, ok)])).toEqual({
      chatId: 2,
      why: 'A2 is the only one that ended with its tests passing.',
    });
    expect(suggested([made(1, 30, ok), made(2, 9, ok), made(3, 2, null)])).toMatchObject({ chatId: 2 });
    // A tie is a tie.
    expect(suggested([made(1, 9, ok), made(2, 9, ok), made(3, 30, ok)])).toEqual({
      chatId: null,
      why: 'No suggestion: 3 ended with their tests passing, and 2 of those change the same number of lines, 9.',
    });
  });

  it('is none when nothing was tested, or the files changed after the tests', () => {
    expect(suggested([made(1, 3, null), made(2, 9, { ...ok, changedSince: true })])).toMatchObject({ chatId: null });
    expect(suggested([made(1, 3, { ...ok, passed: false }), made(2, 9, null)])!.why).toContain('tests passing');
  });

  it('says nothing while one works, or when there is nothing to choose between', () => {
    expect(suggested([made(1, 3, ok), made(2, 9, ok, 'working')])).toBeNull();
    expect(suggested([made(1, 3, ok), made(2, 0, ok)])).toBeNull();
  });
});
