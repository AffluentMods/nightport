// What Nightport does in the background after every step of every chat, on the thread that also
// answers my typing. Each of these once read far more than it needed: every step ever taken, a whole project, one git process per new file.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import type { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { CardIndex } from '../../electron/cards/index';
import { GitOps } from '../../electron/git-ops';
import { listDir, listDirSlowly } from '../../electron/list-dir';
import type { Logger } from '../../electron/log';
import { writtenHere } from '../../electron/small-files';
import { openDatabase } from '../../electron/store/db';
import { STATUS_FILE, StatusWriter, vaultStatus, type StatusDeps } from '../../electron/vault/status';
import type { Tiers } from '../../electron/store/tiers';

const log = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
} as unknown as Logger;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

let dir: string;
let db: DatabaseSync;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'np-cost-'));
  db = openDatabase(path.join(dir, 'test.db'));
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const deps = (over: Partial<StatusDeps> = {}): StatusDeps => ({
  db,
  tiers: { list: () => [] } as unknown as Tiers,
  ready: () => true,
  busy: () => new Set(),
  waitingPermissions: () => 0,
  tier2: { spent: () => 0, cap: () => null },
  ...over,
});

describe('the status file', () => {
  it('reads no large table whole: every query has an index', () => {
    const asked: string[] = [];
    const real = db.prepare.bind(db);
    const spy = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
      asked.push(sql);
      return real(sql);
    });
    vaultStatus(deps());
    spy.mockRestore();
    expect(asked.some((q) => q.includes('tool_events'))).toBe(true);
    for (const q of asked)
      for (const step of db.prepare(`EXPLAIN QUERY PLAN ${q}`).all() as { detail: string }[])
        // "SCAN x USING ... INDEX" reads a small index of its own; a bare SCAN reads every row.
        expect(step.detail, q).not.toMatch(/^SCAN (tool_events|messages|notes|usage_events)(?!.* USING )/);
  });

  it('is written again only when it says something new, or on its slow timer', async () => {
    let waiting = 0;
    let at = Date.now();
    const w = new StatusWriter(dir, deps({ waitingPermissions: () => waiting, now: () => new Date(at++) }), 5);
    const file = path.join(dir, STATUS_FILE);
    w.flush();
    const first = readFileSync(file, 'utf8');
    w.schedule();
    await wait(60);
    expect(readFileSync(file, 'utf8')).toBe(first);
    waiting = 1;
    w.schedule();
    await vi.waitFor(() => expect(JSON.parse(readFileSync(file, 'utf8')).waiting.permissions).toBe(1));
    const second = readFileSync(file, 'utf8');
    w.flush();
    expect(readFileSync(file, 'utf8')).not.toBe(second);
    w.stop();
  });

  it('is written again after it could not be, though nothing new is to be said', async () => {
    const said: unknown[] = [];
    const failed: ((error: string) => void)[] = [];
    const files = { ...writtenHere, replace: (_f: string, _t: string, no: (e: string) => void) => failed.push(no) };
    const w = new StatusWriter(dir, deps(), 5, (e) => said.push(e), files);
    w.flush();
    w.schedule();
    await wait(60);
    expect(failed).toHaveLength(1);
    failed[0]!('somebody has it open');
    w.schedule();
    await vi.waitFor(() => expect(failed).toHaveLength(2));
    expect(said).toEqual(['somebody has it open']);
    w.stop();
  });
});

describe('the notes index of a project another program works in', () => {
  it('reads only what changed: other files cost nothing, a note, a moved folder and a deleted one are followed', async () => {
    const root = path.join(dir, 'game');
    mkdirSync(path.join(root, 'Content', 'Materials'), { recursive: true });
    mkdirSync(path.join(root, 'docs'));
    writeFileSync(path.join(root, 'docs', 'plan.md'), '# Plan\n\nBuild the yard.\n');
    let runs = 0;
    const index = new CardIndex({
      db,
      log,
      roots: () => [{ scope: 'game', name: 'Game', projectId: null, dir: root }],
      denied: () => false,
      op: () => {
        runs++;
        return () => undefined;
      },
    });
    const paths = () =>
      (db.prepare('SELECT path FROM brain_cards ORDER BY path').all() as { path: string }[]).map((r) => r.path);
    index.scan();
    expect(paths()).toEqual(['docs/plan.md']);
    index.watch();
    await wait(300);
    runs = 0;
    // An engine saving its assets: new files in a folder of the project, over and over.
    for (let i = 0; i < 12; i++) {
      writeFileSync(path.join(root, 'Content', 'Materials', `M_${i}.uasset`), Buffer.alloc(2000));
      await wait(20);
    }
    await wait(900);
    expect(runs).toBe(0);
    writeFileSync(path.join(root, 'docs', 'art.md'), '# Art\n\nRust and oil.\n');
    await vi.waitFor(() => expect(paths()).toEqual(['docs/art.md', 'docs/plan.md']), 8000);
    renameSync(path.join(root, 'docs'), path.join(root, 'notes'));
    await vi.waitFor(() => expect(paths()).toEqual(['notes/art.md', 'notes/plan.md']), 8000);
    rmSync(path.join(root, 'notes'), { recursive: true });
    await vi.waitFor(() => expect(paths()).toEqual([]), 8000);
    index.close();
  });
});

describe("a folder's change size", () => {
  it('takes two git processes however many new files there are, and counts their lines', async () => {
    const repo = path.join(dir, 'repo');
    mkdirSync(repo);
    const sh = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
    sh('init', '-q', '-b', 'main');
    sh('config', 'user.name', 'Test');
    sh('config', 'user.email', 'test@example.com');
    writeFileSync(path.join(repo, 'a.txt'), 'one\n');
    sh('add', '-A');
    sh('commit', '-q', '-m', 'first');
    writeFileSync(path.join(repo, 'a.txt'), 'one\ntwo\n');
    for (let i = 0; i < 80; i++) writeFileSync(path.join(repo, `asset-${i}.bin`), Buffer.alloc(64));
    writeFileSync(path.join(repo, 'new.txt'), 'x\ny');
    writeFileSync(path.join(repo, 'empty.txt'), '');
    const git = new GitOps(path.join(dir, 'hooks'));
    const run = vi.spyOn(git, 'run');
    expect(await git.diffStats(repo, 'HEAD')).toMatchObject({ files: 83, insertions: 3, deletions: 0 });
    expect(run).toHaveBeenCalledTimes(2);
    // A new file that changes is counted again, not remembered.
    writeFileSync(path.join(repo, 'new.txt'), 'x\ny\nz\n');
    utimesSync(path.join(repo, 'new.txt'), new Date(), new Date(Date.now() + 5000));
    expect(await git.diffStats(repo, 'HEAD')).toMatchObject({ insertions: 4 });
  }, 20_000);

  it("counts a branch's commits and what isn't committed yet, from where it left its base", async () => {
    const repo = path.join(dir, 'branch');
    mkdirSync(repo);
    const sh = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'ignore' });
    const git = new GitOps(path.join(dir, 'hooks'));
    sh('init', '-q', '-b', 'main');
    sh('config', 'user.name', 'Test');
    sh('config', 'user.email', 'test@example.com');
    writeFileSync(path.join(repo, 'a.txt'), 'one\ntwo\n');
    // Nothing to compare with yet: the caller says so.
    await expect(git.diffStats(repo, 'HEAD')).rejects.toThrow();
    sh('add', '-A');
    sh('commit', '-q', '-m', 'first');
    sh('checkout', '-q', '-b', 'work');
    writeFileSync(path.join(repo, 'b.txt'), 'x\ny\nz\n');
    sh('add', '-A');
    sh('commit', '-q', '-m', 'second');
    sh('checkout', '-q', 'main');
    writeFileSync(path.join(repo, 'base.txt'), 'the base went on\n');
    sh('add', '-A');
    sh('commit', '-q', '-m', 'third');
    sh('checkout', '-q', 'work');
    writeFileSync(path.join(repo, 'a.txt'), 'one\n');
    writeFileSync(path.join(repo, 'new.txt'), 'n\n');
    expect(await git.diffStats(repo, 'main')).toEqual({ files: 3, insertions: 4, deletions: 1 });
    expect(await git.diffStats(repo, 'HEAD')).toEqual({ files: 2, insertions: 1, deletions: 1 });
  }, 20_000);
});

describe("a folder's entries", () => {
  it('says what each one is without a look at every file, and nothing for a folder that is gone', async () => {
    mkdirSync(path.join(dir, 'sub'));
    writeFileSync(path.join(dir, 'note.md'), 'x');
    symlinkSync(path.join(dir, 'sub'), path.join(dir, 'lead'), 'junction');
    const got = Object.fromEntries(listDir(dir).map((e) => [e.name, e.kind]));
    expect(got).toMatchObject({ sub: 'dir', 'note.md': 'file', lead: 'link' });
    expect(listDir(path.join(dir, 'nowhere'))).toEqual([]);
    // The same off this thread, in the same order.
    expect(await listDirSlowly(dir)).toEqual(listDir(dir));
    expect(await listDirSlowly(path.join(dir, 'nowhere'))).toEqual([]);
    expect(existsSync(dir) && statSync(dir).isDirectory()).toBe(true);
  });
});
