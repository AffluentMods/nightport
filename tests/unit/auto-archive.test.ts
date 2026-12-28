import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  AutoArchiver,
  DEFAULT_AUTO_ARCHIVE_DAYS,
  MAX_AUTO_ARCHIVE_DAYS,
  MIN_AUTO_ARCHIVE_DAYS,
  clampDays,
  isRebuildableIgnoredPath,
  lastActivityMs,
  parseTimestampMs,
  type AutoArchiveCandidate,
} from '../../electron/chat/auto-archive';
import { GitOps } from '../../electron/git-ops';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { Store } from '../../electron/store/repo';
import type { ArchivedChat, Chat, GitStatus } from '../../electron/shared/types';

const NOW = Date.parse('2026-12-26T12:00:00Z');
const OLD_TIME = '2026-11-01 12:00:00'; // 55 days old
const RECENT_TIME = '2026-12-20 12:00:00'; // 6 days old

function cleanStatus(branch = 'nightport/work-1'): GitStatus {
  return {
    cwd: '/wt/1',
    branch,
    base: 'main',
    ahead: 0,
    behind: 0,
    files: [],
    commits: [],
    isWorktree: true,
    installHint: null,
  };
}

function makeChat(overrides: Partial<Chat> = {}): Chat {
  return {
    id: 1,
    projectId: 10,
    title: 'Quiet chat',
    provider: 'claude',
    worktreePath: null,
    branch: null,
    model: null,
    effort: null,
    ultra: false,
    permissionMode: 'auto',
    baseBranch: null,
    allowEdits: false,
    groupId: null,
    folder: null,
    role: null,
    pausedAt: null,
    starred: false,
    openedAt: null,
    createdAt: OLD_TIME,
    claudeAccount: null,
    codexAccount: null,
    helperOf: null,
    listFolderId: null,
    listOrd: null,
    profileId: null,
    teamRoleName: null,
    teamRolePrompt: null,
    named: false,
    activeAt: null,
    ...overrides,
  };
}

function makeHarness(
  initialCandidates: AutoArchiveCandidate[],
  opts: {
    blockReason?: (chat: Chat) => string | null;
    git?: Partial<ConstructorParameters<typeof AutoArchiver>[0]['git']>;
    realGit?: ConstructorParameters<typeof AutoArchiver>[0]['git'];
    dirExists?: (dir: string) => boolean;
    archive?: (chatId: number) => Promise<void>;
    candidate?: (chatId: number) => AutoArchiveCandidate | null;
    now?: () => number;
  } = {},
) {
  const settings = new Map<string, unknown>();
  const archivedMap = new Map<number, ArchivedChat>();
  const archivedIds: number[] = [];
  const onArchived = vi.fn();

  const git: ConstructorParameters<typeof AutoArchiver>[0]['git'] = opts.realGit ?? {
    currentBranch: vi.fn(async () => 'nightport/work-1'),
    status: vi.fn(async () => cleanStatus()),
    ignoredFiles: vi.fn(async () => []),
    unmergedCommits: vi.fn(async () => []),
    hasSavePoints: vi.fn(async () => false),
    lostWork: vi.fn(async () => []),
    ...opts.git,
  };

  const candidates = [...initialCandidates];
  const archiver = new AutoArchiver({
    getSetting: <T>(k: string, f: T) => (settings.has(k) ? (settings.get(k) as T) : f),
    setSetting: (k, v) => settings.set(k, structuredClone(v)),
    candidates: () => candidates.filter((c) => !archivedMap.has(c.chat.id)),
    candidate:
      opts.candidate ??
      ((chatId) => {
        if (archivedMap.has(chatId)) return null;
        return candidates.find((c) => c.chat.id === chatId) ?? null;
      }),
    archivedChats: () => [...archivedMap.values()],
    blockReason: opts.blockReason ?? (() => null),
    git,
    dirExists: opts.dirExists ?? (() => true),
    archive:
      opts.archive ??
      (async (chatId) => {
        const found = candidates.find((c) => c.chat.id === chatId);
        if (!found) throw new Error('missing');
        archivedIds.push(chatId);
        archivedMap.set(chatId, {
          ...found.chat,
          archivedAt: '2026-12-26 12:00:00',
          projectName: found.projectName,
        });
      }),
    onArchived,
    now: opts.now ?? (() => NOW),
  });

  return { archiver, archivedIds, archivedMap, candidates, git, onArchived, settings };
}

describe('auto-archive timestamps, ignored-path rules, and settings', () => {
  it('defaults to off with 30 days suggested and clamps bounds', () => {
    const { archiver } = makeHarness([]);
    expect(archiver.info()).toEqual({ enabled: false, days: DEFAULT_AUTO_ARCHIVE_DAYS, recent: [] });
    expect(clampDays(undefined)).toBe(30);
    expect(clampDays(Number.NaN)).toBe(30);
    expect(clampDays(0)).toBe(MIN_AUTO_ARCHIVE_DAYS);
    expect(clampDays(-5)).toBe(MIN_AUTO_ARCHIVE_DAYS);
    expect(clampDays(999)).toBe(MAX_AUTO_ARCHIVE_DAYS);
    expect(clampDays(14.4)).toBe(14);
  });

  it('parses valid UTC timestamps and fails closed on malformed or missing ones', () => {
    expect(parseTimestampMs('2026-11-01 12:00:00')).toBe(Date.parse('2026-11-01T12:00:00Z'));
    expect(parseTimestampMs('2026-11-01T12:00:00.500Z')).toBe(Date.parse('2026-11-01T12:00:00.500Z'));
    expect(parseTimestampMs('not-a-date')).toBeNull();
    expect(parseTimestampMs('')).toBeNull();

    expect(lastActivityMs([OLD_TIME, RECENT_TIME, null])).toBe(Date.parse('2026-12-20T12:00:00Z'));
    expect(lastActivityMs([OLD_TIME, 'corrupt'])).toBeNull();
    expect(lastActivityMs([null, undefined, ''])).toBeNull();
  });

  it('allows only rebuildable ignored folders and rejects ignored files like .env or local.db', () => {
    expect(isRebuildableIgnoredPath('node_modules/')).toBe(true);
    expect(isRebuildableIgnoredPath('packages/web/node_modules/')).toBe(true);
    expect(isRebuildableIgnoredPath('dist/bundle.js')).toBe(true);
    expect(isRebuildableIgnoredPath('app/.vite/deps/chunk.js')).toBe(true);
    expect(isRebuildableIgnoredPath('__pycache__/')).toBe(true);
    expect(isRebuildableIgnoredPath('.dart_tool/')).toBe(true);
    expect(isRebuildableIgnoredPath('.gradle/')).toBe(true);
    expect(isRebuildableIgnoredPath('coverage/')).toBe(true);

    expect(isRebuildableIgnoredPath('.env')).toBe(false);
    expect(isRebuildableIgnoredPath('.env.local')).toBe(false);
    expect(isRebuildableIgnoredPath('data/local.db')).toBe(false);
    expect(isRebuildableIgnoredPath('secrets/')).toBe(false);
    expect(isRebuildableIgnoredPath('out')).toBe(false); // Plain file at root, not a folder.
    expect(isRebuildableIgnoredPath('')).toBe(false);
  });
});

describe('AutoArchiver safety rules', () => {
  it('does nothing on scheduled runs while off, and archives quiet eligible chats when on', async () => {
    const quiet: AutoArchiveCandidate = {
      chat: makeChat({ id: 1, title: 'Old design discussion' }),
      projectName: 'Skylark',
      projectPath: '/projects/skylark',
      times: [OLD_TIME],
    };
    const recent: AutoArchiveCandidate = {
      chat: makeChat({ id: 2, title: 'Active yesterday', openedAt: RECENT_TIME }),
      projectName: 'Skylark',
      projectPath: '/projects/skylark',
      times: [OLD_TIME, RECENT_TIME],
    };

    const { archiver, archivedIds, archivedMap, onArchived } = makeHarness([quiet, recent]);
    expect((await archiver.runNow()).archived).toEqual([]);
    expect(archivedIds).toEqual([]);

    archiver.setSettings({ enabled: true, days: 30 });
    const res = await archiver.runNow();
    expect(res.archived.map((a) => a.chatId)).toEqual([1]);
    expect(res.skipped).toBe(1);
    expect(archivedIds).toEqual([1]);
    expect(onArchived).toHaveBeenCalledTimes(1);

    expect(archiver.info().recent).toHaveLength(1);
    expect(archiver.info().recent[0]).toMatchObject({
      chatId: 1,
      title: 'Old design discussion',
      projectName: 'Skylark',
    });

    archivedMap.delete(1);
    expect(archiver.info().recent).toEqual([]);
  });

  it('never archives starred, helper, paused, unknown-time, or blocked chats (fail-closed on errors)', async () => {
    const blockedReasons = new Map<number, string>([
      [4, 'working'],
      [5, 'waiting_permission'],
      [6, 'queued'],
      [7, 'schedule'],
      [8, 'reminder'],
      [9, 'waiting_handoff'],
      [10, 'waiting_deliverable'],
      [11, 'team'],
      [12, 'huddle'],
    ]);

    const list: AutoArchiveCandidate[] = [
      { chat: makeChat({ id: 1, starred: true }), projectName: 'P', projectPath: '/p', times: [OLD_TIME] },
      { chat: makeChat({ id: 2, helperOf: 99 }), projectName: 'P', projectPath: '/p', times: [OLD_TIME] },
      { chat: makeChat({ id: 3, pausedAt: OLD_TIME }), projectName: 'P', projectPath: '/p', times: [OLD_TIME] },
      ...[...blockedReasons.keys()].map((id) => ({
        chat: makeChat({ id }),
        projectName: 'P',
        projectPath: '/p',
        times: [OLD_TIME],
      })),
      { chat: makeChat({ id: 13 }), projectName: 'P', projectPath: '/p', times: [OLD_TIME] },
      { chat: makeChat({ id: 14 }), projectName: 'P', projectPath: '/p', times: ['bad-timestamp'] },
      { chat: makeChat({ id: 15, title: 'Clean old chat' }), projectName: 'P', projectPath: '/p', times: [OLD_TIME] },
    ];

    const { archiver, archivedIds } = makeHarness(list, {
      blockReason: (c) => {
        if (c.id === 13) throw new Error('db lock');
        return blockedReasons.get(c.id) ?? null;
      },
    });
    archiver.setSettings({ enabled: true, days: 30 });
    const res = await archiver.runNow();

    expect(archivedIds).toEqual([15]);
    const byId = new Map(res.decisions.map((d) => [d.chatId, d]));
    expect(byId.get(1)?.reason).toBe('starred');
    expect(byId.get(2)?.reason).toBe('helper');
    expect(byId.get(3)?.reason).toBe('paused');
    for (const [id, reason] of blockedReasons) expect(byId.get(id)?.reason).toBe(reason);
    expect(byId.get(13)?.reason).toBe('check_error');
    expect(byId.get(14)?.reason).toBe('unknown_time');
    expect(byId.get(15)?.archived).toBe(true);
  });

  it('leaves worktree chats alone whenever uncommitted, ignored, unmerged, checkpointed, or uncertain', async () => {
    const wt = (id: number, branch: string | null = `nightport/wt-${id}`, worktreePath: string | null = `/wt/${id}`) =>
      makeChat({ id, worktreePath, branch, baseBranch: 'main' });

    const cases: {
      name: string;
      chat: Chat;
      dirExists?: boolean;
      git?: Partial<ConstructorParameters<typeof AutoArchiver>[0]['git']>;
      wantArchived: boolean;
      wantReason?: string;
    }[] = [
      {
        name: 'clean merged worktree',
        chat: wt(1),
        git: { currentBranch: async () => 'nightport/wt-1' },
        wantArchived: true,
      },
      {
        name: 'uncommitted changes',
        chat: wt(2),
        git: {
          currentBranch: async () => 'nightport/wt-2',
          status: async () => ({
            ...cleanStatus('nightport/wt-2'),
            files: [{ path: 'src/a.ts', index: ' ', worktree: 'M', untracked: false, origPath: null }],
          }),
        },
        wantArchived: false,
        wantReason: 'uncommitted',
      },
      {
        name: 'ignored file outside rebuildable folders',
        chat: wt(3),
        git: {
          currentBranch: async () => 'nightport/wt-3',
          ignoredFiles: async () => ['node_modules/', '.env'],
        },
        wantArchived: false,
        wantReason: 'ignored_files',
      },
      {
        name: 'git cannot list ignored files (null)',
        chat: wt(4),
        git: {
          currentBranch: async () => 'nightport/wt-4',
          ignoredFiles: async () => null,
        },
        wantArchived: false,
        wantReason: 'ignored_unknown',
      },
      {
        name: 'unmerged commits',
        chat: wt(5),
        git: {
          currentBranch: async () => 'nightport/wt-5',
          unmergedCommits: async () => [{ sha: 'abc1234', subject: 'wip' }],
        },
        wantArchived: false,
        wantReason: 'unmerged',
      },
      {
        name: 'git cannot determine unmerged (null)',
        chat: wt(6),
        git: {
          currentBranch: async () => 'nightport/wt-6',
          unmergedCommits: async () => null,
        },
        wantArchived: false,
        wantReason: 'unmerged_unknown',
      },
      {
        name: 'wrong branch checked out',
        chat: wt(7),
        git: { currentBranch: async () => 'other-branch' },
        wantArchived: false,
        wantReason: 'branch_mismatch',
      },
      {
        name: 'has save point checkpoint',
        chat: wt(8),
        git: { currentBranch: async () => 'nightport/wt-8', hasSavePoints: async () => true },
        wantArchived: false,
        wantReason: 'checkpoint',
      },
      {
        name: 'has lost work recoverable from checkpoint',
        chat: wt(9),
        git: {
          currentBranch: async () => 'nightport/wt-9',
          lostWork: async () => [{ id: 1, label: 'Before message 2' }],
        },
        wantArchived: false,
        wantReason: 'checkpoint',
      },
      {
        name: 'git throws error',
        chat: wt(10),
        git: {
          currentBranch: async () => {
            throw new Error('git failed');
          },
        },
        wantArchived: false,
        wantReason: 'git_error',
      },
      {
        name: 'missing worktree folder',
        chat: wt(11),
        dirExists: false,
        wantArchived: false,
        wantReason: 'worktree_unknown',
      },
      {
        name: 'branch set without worktreePath',
        chat: wt(12, 'nightport/orphan', null),
        wantArchived: false,
        wantReason: 'worktree_unknown',
      },
    ];

    for (const tc of cases) {
      const { archiver, archivedIds } = makeHarness(
        [{ chat: tc.chat, projectName: 'Repo', projectPath: '/repo', times: [OLD_TIME] }],
        {
          git: tc.git,
          dirExists: () => tc.dirExists ?? true,
        },
      );
      archiver.setSettings({ enabled: true, days: 30 });
      const res = await archiver.runNow();
      expect(archivedIds, tc.name).toEqual(tc.wantArchived ? [tc.chat.id] : []);
      if (tc.wantReason) expect(res.decisions[0]?.reason, tc.name).toBe(tc.wantReason);
    }
  });

  it('re-reads the chat right before archiving when starred, opened, messaged, gone, or changed mid-Git-check', async () => {
    const scenarios: {
      name: string;
      mutate(current: Map<number, AutoArchiveCandidate>): void;
      wantReason: string;
    }[] = [
      {
        name: 'starred while git check was pending',
        mutate: (m) => {
          const cur = m.get(1)!;
          m.set(1, { ...cur, chat: { ...cur.chat, starred: true } });
        },
        wantReason: 'starred',
      },
      {
        name: 'opened or received a new message while git check was pending',
        mutate: (m) => {
          const cur = m.get(1)!;
          m.set(1, { ...cur, chat: { ...cur.chat, openedAt: RECENT_TIME }, times: [OLD_TIME, RECENT_TIME] });
        },
        wantReason: 'recent',
      },
      {
        name: 'paused while git check was pending',
        mutate: (m) => {
          const cur = m.get(1)!;
          m.set(1, { ...cur, chat: { ...cur.chat, pausedAt: RECENT_TIME } });
        },
        wantReason: 'paused',
      },
      {
        name: 'deleted or already archived while git check was pending',
        mutate: (m) => {
          m.delete(1);
        },
        wantReason: 'missing',
      },
      {
        name: 'worktree branch changed while git check was pending',
        mutate: (m) => {
          const cur = m.get(1)!;
          m.set(1, { ...cur, chat: { ...cur.chat, branch: 'nightport/other' } });
        },
        wantReason: 'worktree_changed',
      },
    ];

    for (const sc of scenarios) {
      const initial: AutoArchiveCandidate = {
        chat: makeChat({ id: 1, worktreePath: '/wt/1', branch: 'nightport/wt-1', baseBranch: 'main' }),
        projectName: 'Repo',
        projectPath: '/repo',
        times: [OLD_TIME],
      };
      const live = new Map<number, AutoArchiveCandidate>([[1, initial]]);
      let releaseGit!: () => void;
      const gitGate = new Promise<void>((r) => {
        releaseGit = r;
      });
      let gitStarted!: () => void;
      const started = new Promise<void>((r) => {
        gitStarted = r;
      });

      const { archiver, archivedIds } = makeHarness([initial], {
        candidate: (id) => live.get(id) ?? null,
        git: {
          currentBranch: async () => {
            gitStarted();
            await gitGate;
            return 'nightport/wt-1';
          },
        },
      });
      archiver.setSettings({ enabled: true, days: 30 });
      const runPromise = archiver.runNow();
      await started;
      sc.mutate(live);
      releaseGit();

      const res = await runPromise;
      expect(archivedIds, sc.name).toEqual([]);
      expect(res.decisions[0], sc.name).toEqual({ chatId: 1, archived: false, reason: sc.wantReason });
    }
  });

  it('stops a background run immediately if the setting is turned off while a Git check is pending', async () => {
    const first: AutoArchiveCandidate = {
      chat: makeChat({ id: 1, title: 'First', worktreePath: '/wt/1', branch: 'nightport/wt-1', baseBranch: 'main' }),
      projectName: 'Repo',
      projectPath: '/repo',
      times: [OLD_TIME],
    };
    const second: AutoArchiveCandidate = {
      chat: makeChat({ id: 2, title: 'Second' }),
      projectName: 'Repo',
      projectPath: '/repo',
      times: [OLD_TIME],
    };

    let releaseGit!: () => void;
    const gitGate = new Promise<void>((r) => {
      releaseGit = r;
    });
    let gitStarted!: () => void;
    const started = new Promise<void>((r) => {
      gitStarted = r;
    });

    const { archiver, archivedIds } = makeHarness([first, second], {
      git: {
        currentBranch: async () => {
          gitStarted();
          await gitGate;
          return 'nightport/wt-1';
        },
      },
    });
    archiver.setSettings({ enabled: true, days: 30 });
    const runPromise = archiver.runNow();
    await started;
    // User switches auto-archive off while chat 1 is mid-Git-check.
    archiver.setSettings({ enabled: false });
    releaseGit();

    const res = await runPromise;
    expect(archivedIds).toEqual([]);
    expect(res.archived).toEqual([]);
  });

  it('checks ignored files against a real Git repository (protects .env and local.db, allows rebuildable dirs)', async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), 'np-auto-archive-git-'));
    const repo = path.join(root, 'repo');
    const hooks = path.join(root, 'hooks');
    mkdirSync(repo, { recursive: true });
    const git = new GitOps(hooks);
    try {
      await git.run(repo, ['init', '-b', 'main']);
      await git.run(repo, ['config', 'user.name', 'Test User']);
      await git.run(repo, ['config', 'user.email', 'test@example.com']);
      writeFileSync(
        path.join(repo, '.gitignore'),
        ['node_modules/', 'dist/', '.vite/', '.env', '*.db', 'secrets/'].join('\n') + '\n',
      );
      writeFileSync(path.join(repo, 'README.md'), 'hello\n');
      await git.run(repo, ['add', '.gitignore', 'README.md']);
      await git.run(repo, ['commit', '-m', 'init'], { noHooks: true });

      const wtClean = path.join(root, 'wt-clean');
      const wtEnv = path.join(root, 'wt-env');
      const wtDb = path.join(root, 'wt-db');
      const wtSecretDir = path.join(root, 'wt-secrets');
      await git.createWorktree(repo, wtClean, 'nightport/wt-clean', 'main');
      await git.createWorktree(repo, wtEnv, 'nightport/wt-env', 'main');
      await git.createWorktree(repo, wtDb, 'nightport/wt-db', 'main');
      await git.createWorktree(repo, wtSecretDir, 'nightport/wt-secrets', 'main');

      // Worktree 1: only rebuildable ignored folders -> safe to archive.
      mkdirSync(path.join(wtClean, 'node_modules', 'pkg'), { recursive: true });
      writeFileSync(path.join(wtClean, 'node_modules', 'pkg', 'index.js'), 'module.exports = 1;');
      mkdirSync(path.join(wtClean, 'packages', 'app', 'dist'), { recursive: true });
      writeFileSync(path.join(wtClean, 'packages', 'app', 'dist', 'bundle.js'), '// built');

      // Worktree 2: ignored .env -> must stay.
      writeFileSync(path.join(wtEnv, '.env'), 'API_KEY=secret\n');

      // Worktree 3: ignored local.db -> must stay.
      mkdirSync(path.join(wtDb, 'data'), { recursive: true });
      writeFileSync(path.join(wtDb, 'data', 'local.db'), 'sqlite-bytes');

      // Worktree 4: ignored secrets/ folder -> must stay.
      mkdirSync(path.join(wtSecretDir, 'secrets'), { recursive: true });
      writeFileSync(path.join(wtSecretDir, 'secrets', 'token.txt'), 'tok');

      const candidates: AutoArchiveCandidate[] = [
        {
          chat: makeChat({
            id: 1,
            title: 'Clean copy',
            worktreePath: wtClean,
            branch: 'nightport/wt-clean',
            baseBranch: 'main',
          }),
          projectName: 'RealRepo',
          projectPath: repo,
          times: [OLD_TIME],
        },
        {
          chat: makeChat({
            id: 2,
            title: 'Has env',
            worktreePath: wtEnv,
            branch: 'nightport/wt-env',
            baseBranch: 'main',
          }),
          projectName: 'RealRepo',
          projectPath: repo,
          times: [OLD_TIME],
        },
        {
          chat: makeChat({ id: 3, title: 'Has db', worktreePath: wtDb, branch: 'nightport/wt-db', baseBranch: 'main' }),
          projectName: 'RealRepo',
          projectPath: repo,
          times: [OLD_TIME],
        },
        {
          chat: makeChat({
            id: 4,
            title: 'Has secrets dir',
            worktreePath: wtSecretDir,
            branch: 'nightport/wt-secrets',
            baseBranch: 'main',
          }),
          projectName: 'RealRepo',
          projectPath: repo,
          times: [OLD_TIME],
        },
      ];

      const { archiver, archivedIds } = makeHarness(candidates, { realGit: git });
      archiver.setSettings({ enabled: true, days: 30 });
      const res = await archiver.runNow();

      const byId = new Map(res.decisions.map((d) => [d.chatId, d]));
      expect(byId.get(1)).toEqual({ chatId: 1, archived: true });
      expect(byId.get(2)?.reason).toBe('ignored_files');
      expect(byId.get(3)?.reason).toBe('ignored_files');
      expect(byId.get(4)?.reason).toBe('ignored_files');
      expect(archivedIds).toEqual([1]);

      // If git cannot inspect a folder (not a git repo), ignoredFiles returns null and auto-archive fails closed.
      const notGit = path.join(root, 'not-a-repo');
      mkdirSync(notGit, { recursive: true });
      expect(await git.ignoredFiles(notGit)).toBeNull();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('works against real SQLite tables for queued messages, schedules, reminders, handoffs, and deliverables', async () => {
    const db = openDatabase(':memory:');
    try {
      const store = new Store(db);
      const history = new History(db);
      const project = store.addProject('/tmp/demo', 'Demo');
      const quiet = store.createChat(project.id, 'Quiet', 'claude');
      const queued = store.createChat(project.id, 'Queued', 'claude');
      const scheduled = store.createChat(project.id, 'Scheduled', 'claude');
      const reminded = store.createChat(project.id, 'Reminded', 'claude');
      const handoffChat = store.createChat(project.id, 'Handoff', 'claude');
      const deliverableChat = store.createChat(project.id, 'Deliverable', 'claude');
      const starred = store.createChat(project.id, 'Starred', 'claude');
      store.setStarred(starred.id, true);

      for (const c of [quiet, queued, scheduled, reminded, handoffChat, deliverableChat, starred]) {
        history.addMessage({ chatId: c.id, author: 'affluent', kind: 'text', text: 'Old note' });
        db.prepare('UPDATE chats SET created_at = ?, active_at = ?, opened_at = ? WHERE id = ?').run(
          OLD_TIME,
          OLD_TIME,
          OLD_TIME,
          c.id,
        );
        db.prepare('UPDATE messages SET created_at = ? WHERE chat_id = ?').run(OLD_TIME, c.id);
      }

      db.prepare('INSERT INTO queued_messages (chat_id, text, ord) VALUES (?, ?, 1)').run(queued.id, 'Next step');
      db.prepare(
        "INSERT INTO schedules (name, prompt, chat_id, cadence, next_run_at) VALUES ('Daily', 'Run checks', ?, '{}', '2026-12-27T09:00:00Z')",
      ).run(scheduled.id);
      db.prepare("INSERT INTO reminders (chat_id, text, due_at) VALUES (?, 'Check build', '2026-12-27T09:00:00Z')").run(
        reminded.id,
      );
      db.prepare(
        "INSERT INTO handoffs (chat_id, proposer, from_tier, target_tier, summary, draft, status) VALUES (?, 'codex', 2, 3, 'Summary', 'Draft text', 'draft')",
      ).run(handoffChat.id);
      db.prepare(
        "INSERT INTO deliverables (project_id, chat_id, kind, title, status) VALUES (?, ?, 'design_doc', 'Spec', 'pending')",
      ).run(project.id, deliverableChat.id);

      const archiver = new AutoArchiver({
        getSetting: (k, f) => store.getSetting(k, f),
        setSetting: (k, v) => store.setSetting(k, v),
        candidates: () =>
          store.listProjects().flatMap((p) =>
            store.listChats(p.id).map((chat) => ({
              chat,
              projectName: p.name,
              projectPath: p.path,
              times: [store.lastUsedAt(chat.id), chat.activeAt, chat.openedAt, chat.createdAt],
            })),
          ),
        candidate: (chatId) => {
          try {
            const chat = store.getChat(chatId);
            const p = store.getProject(chat.projectId);
            return {
              chat,
              projectName: p.name,
              projectPath: p.path,
              times: [store.lastUsedAt(chat.id), chat.activeAt, chat.openedAt, chat.createdAt],
            };
          } catch {
            return null;
          }
        },
        archivedChats: () => store.listArchivedChats(),
        blockReason: (c) => {
          if (db.prepare('SELECT 1 FROM queued_messages WHERE chat_id = ? LIMIT 1').get(c.id)) return 'queued';
          if (db.prepare('SELECT 1 FROM schedules WHERE chat_id = ? LIMIT 1').get(c.id)) return 'schedule';
          if (db.prepare('SELECT 1 FROM reminders WHERE chat_id = ? LIMIT 1').get(c.id)) return 'reminder';
          if (
            db
              .prepare("SELECT 1 FROM handoffs WHERE (chat_id = ? OR target_chat_id = ?) AND status = 'draft' LIMIT 1")
              .get(c.id, c.id)
          )
            return 'waiting_handoff';
          if (db.prepare("SELECT 1 FROM deliverables WHERE chat_id = ? AND status = 'pending' LIMIT 1").get(c.id))
            return 'waiting_deliverable';
          return null;
        },
        git: {
          currentBranch: async () => 'main',
          status: async () => cleanStatus('main'),
          ignoredFiles: async () => [],
          unmergedCommits: async () => [],
          hasSavePoints: async () => false,
          lostWork: async () => [],
        },
        archive: async (id) => {
          store.archiveChat(id);
        },
        now: () => NOW,
      });

      archiver.setSettings({ enabled: true, days: 30 });
      const res = await archiver.runNow();
      expect(res.archived.map((a) => a.chatId)).toEqual([quiet.id]);
      expect(store.listArchivedChats().map((c) => c.id)).toEqual([quiet.id]);
      expect(archiver.info().recent.map((r) => r.chatId)).toEqual([quiet.id]);

      store.restoreChat(quiet.id);
      archiver.forget(quiet.id);
      expect(store.listArchivedChats()).toEqual([]);
      expect(archiver.info().recent).toEqual([]);
    } finally {
      db.close();
    }
  });
});
