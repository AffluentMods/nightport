import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GitOps } from '../../electron/git-ops';
import type { Chat } from '../../electron/shared/types';
import { Storage, folderBytes } from '../../electron/storage';

// Only a copy whose work is safe elsewhere may be offered for cleaning, and never one git can't answer for.
let dir: string;
let repo: string;
let git: GitOps;
let archived: number[];
let busy: Set<number>;
let list: { chat: Chat; projectName: string; projectPath: string; lastAt: string }[];

const sh = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=the user', '-c', 'user.email=me@example.invalid', ...args], {
    cwd,
    encoding: 'utf8',
  });
const daysAgo = (n: number) => new Date(Date.now() - n * 24 * 3_600_000).toISOString();

async function copy(id: number, lastAt = daysAgo(3)): Promise<string> {
  const at = path.join(dir, 'copies', String(id));
  const branch = `nightport/c-${id}`;
  await git.createWorktree(repo, at, branch, 'main');
  const chat = { id, title: `Chat ${id}`, worktreePath: at, branch, baseBranch: 'main' } as Chat;
  list.push({ chat, projectName: 'Demo', projectPath: repo, lastAt });
  return at;
}

const storage = () =>
  new Storage({
    git,
    chats: () => list,
    inUse: (id) => busy.has(id),
    archive: (id) => {
      archived.push(id);
      return Promise.resolve();
    },
    database: path.join(dir, 'data', 'nightport.db'),
  });
const stateOf = async (id: number) => (await storage().look()).copies.find((c) => c.chatId === id)?.state;

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'sb-storage-'));
  repo = path.join(dir, 'repo');
  mkdirSync(repo);
  sh(repo, 'init', '-q', '-b', 'main');
  writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  sh(repo, 'add', '-A');
  sh(repo, 'commit', '-q', '-m', 'initial');
  git = new GitOps(path.join(dir, 'empty-hooks'));
  list = [];
  archived = [];
  busy = new Set();
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('which copies can go', () => {
  it('a quiet one with everything merged can, and cleaning archives its chat', async () => {
    const at = await copy(1);
    writeFileSync(path.join(at, 'b.txt'), 'two\n');
    sh(at, 'add', '-A');
    sh(at, 'commit', '-q', '-m', 'work');
    sh(repo, 'merge', '-q', '--ff-only', 'nightport/c-1');
    expect(await stateOf(1)).toBe('finished');
    await storage().clean(1);
    expect(archived).toEqual([1]);
  });

  it('one with uncommitted, new or unmerged work stays', async () => {
    writeFileSync(path.join(await copy(1), 'a.txt'), 'changed\n');
    writeFileSync(path.join(await copy(2), 'new.txt'), 'new\n');
    const at = await copy(3);
    writeFileSync(path.join(at, 'a.txt'), 'three\n');
    sh(at, 'commit', '-q', '-am', 'not merged');
    expect([await stateOf(1), await stateOf(2), await stateOf(3)]).toEqual(['unsaved', 'unsaved', 'unmerged']);
    for (const id of [1, 2, 3]) await expect(storage().clean(id)).rejects.toThrow('has changed since');
    expect(archived).toEqual([]);
  });

  it('one in use, used today, or with a time that makes no sense stays', async () => {
    await copy(1);
    busy.add(1);
    await copy(2, daysAgo(0.5));
    await copy(3, '');
    expect([await stateOf(1), await stateOf(2), await stateOf(3)]).toEqual(['working', 'recent', 'recent']);
  });

  it('one git cannot answer for stays: gone, on another branch, or not a copy anymore', async () => {
    rmSync(await copy(1), { recursive: true, force: true });
    sh(await copy(2), 'checkout', '-q', '-b', 'mine');
    rmSync(path.join(await copy(3), '.git'), { force: true });
    expect([await stateOf(1), await stateOf(2), await stateOf(3)]).toEqual(['unknown', 'unknown', 'unknown']);
  });

  it('one whose base branch is gone stays: nobody can say its commits are merged', async () => {
    const at = await copy(1);
    writeFileSync(path.join(at, 'a.txt'), 'only here\n');
    sh(at, 'commit', '-q', '-am', 'only here');
    sh(repo, 'branch', '-m', 'main', 'trunk');
    expect(await stateOf(1)).toBe('unknown');
    await expect(storage().clean(1)).rejects.toThrow('has changed since');
  });

  it('one with discarded work that can still be brought back stays', async () => {
    const at = await copy(1);
    writeFileSync(path.join(at, 'a.txt'), 'discarded\n');
    await git.savePoint(at, 1, 'Before discarding 1 file');
    await git.resetCopy(at, 'main');
    expect(await stateOf(1)).toBe('checkpoint');
    await expect(storage().clean(1)).rejects.toThrow('has changed since');
  });

  it('looks again before cleaning: work since the page was read keeps the copy', async () => {
    const at = await copy(1);
    const s = storage();
    expect((await s.look()).copies[0]!.state).toBe('finished');
    writeFileSync(path.join(at, 'late.txt'), 'late\n');
    await expect(s.clean(1)).rejects.toThrow('has changed since');
    expect(existsSync(path.join(at, 'late.txt'))).toBe(true);
  });
});

describe('sizes', () => {
  it('counts files in every folder and never what a link points at', async () => {
    const at = path.join(dir, 'size');
    mkdirSync(path.join(at, 'in'), { recursive: true });
    writeFileSync(path.join(at, 'one'), Buffer.alloc(1000));
    writeFileSync(path.join(at, 'in', 'two'), Buffer.alloc(500));
    const big = path.join(dir, 'big');
    mkdirSync(big);
    writeFileSync(path.join(big, 'three'), Buffer.alloc(90_000));
    symlinkSync(big, path.join(at, 'link'), 'junction');
    expect(await folderBytes(at)).toEqual({ bytes: 1500, whole: true });
    expect(await folderBytes(path.join(dir, 'nothing'))).toEqual({ bytes: 0, whole: true });
    expect((await folderBytes(at, -1)).whole).toBe(false);
  });

  it('adds up the database and the copies made before updates', async () => {
    mkdirSync(path.join(dir, 'data', 'backups'), { recursive: true });
    writeFileSync(path.join(dir, 'data', 'nightport.db'), Buffer.alloc(300));
    writeFileSync(path.join(dir, 'data', 'nightport.db-wal'), Buffer.alloc(20));
    writeFileSync(path.join(dir, 'data', 'backups', 'before-update-001-20261201-000000.db'), Buffer.alloc(100));
    expect(await storage().look()).toEqual({
      copies: [],
      databaseBytes: 320,
      updateCopies: { count: 1, bytes: 100 },
    });
  });
});
