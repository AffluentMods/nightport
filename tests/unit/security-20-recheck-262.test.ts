// Task 262: adversarial recheck of the two last 2.0 security repairs (lying programs on Windows,
// and closed-chat uploads / chat-id routes outside /chats/:id).
// Runs with NoDefaultCurrentDirectoryInExePath NOT set; harmless stand-ins in temp folders only.
import { execFile, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Result } from '../../electron/shared/types';

const desktop = vi.hoisted(() => new Map<string, (event: unknown, raw: unknown) => Promise<unknown>>());
vi.mock('electron', () => {
  const part = {
    on: () => undefined,
    once: () => undefined,
    handle: () => undefined,
    getPath: () => '',
    isEncryptionAvailable: () => false,
  };
  return {
    app: part,
    clipboard: part,
    dialog: part,
    nativeImage: part,
    powerMonitor: part,
    safeStorage: part,
    screen: part,
    shell: part,
    BrowserWindow: class {},
    Notification: class {},
    ipcMain: {
      on: () => undefined,
      handle: (channel: string, run: (event: unknown, raw: unknown) => Promise<unknown>) => desktop.set(channel, run),
    },
  };
});

import { findAndroidTools } from '../../electron/android/tools';
import { ChatFolders } from '../../electron/chat/folders';
import { Worktrees } from '../../electron/chat/worktrees';
import { GitOps } from '../../electron/git-ops';
import { registerIpc, type IpcDeps } from '../../electron/ipc/handlers';
import { LinkService } from '../../electron/link/service';
import type { Logger } from '../../electron/log';
import { AS_IT_WAS, guardStarts, NOT_FROM_HERE, ownEnv } from '../../electron/lying-programs';
import { Programs } from '../../electron/programs';
import { ProjectFolders } from '../../electron/projects/folders';
import { gitProgram, nodeProgram } from '../../electron/providers/find';
import { Attachments } from '../../electron/store/attachments';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { Store } from '../../electron/store/repo';
import { ReadingTools } from '../../electron/subscriptions/codex-reading';
import { terminalEnv } from '../../electron/terminal/terminals';
import { GameChecks } from '../../electron/games/runner';
import { Verification } from '../../electron/workspaces/verification';

vi.setConfig({ testTimeout: 120_000, hookTimeout: 60_000 });

const WIN = process.platform === 'win32';
const LFS = spawnSync('git', ['lfs', 'version']).status === 0;
const sys32 = (name: string) => path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', name);
const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };
const WHO = {
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
};

const nothing = (): never => {
  const p: unknown = new Proxy(() => undefined, {
    get: (_t, k) => (k === 'then' || k === Symbol.iterator ? undefined : k === Symbol.toPrimitive ? () => '' : p),
    apply: () => undefined,
  });
  return p as never;
};
const partly = <T extends object>(known: Partial<T>): T =>
  new Proxy(known, { get: (t, k) => (k in t ? t[k as keyof T] : nothing()) }) as T;

const said = (
  file: string,
  args: string[],
  cwd: string,
  env?: NodeJS.ProcessEnv,
): Promise<{ code: unknown; out: string }> =>
  new Promise((done) => {
    try {
      execFile(file, args, { cwd, env, windowsHide: true }, (e, out, err) =>
        done({ code: (e as NodeJS.ErrnoException | null)?.code ?? 0, out: out + err }),
      );
    } catch (e) {
      done({ code: (e as NodeJS.ErrnoException).code, out: '' });
    }
  });

/** Plants harmless stand-ins for git, git-lfs, node, and adb (.exe, .cmd, .bat) in `dir`. */
function plantAll(dir: string, marker: string) {
  const standIn = sys32('fc.exe');
  for (const base of ['git', 'git-lfs', 'node', 'adb']) {
    if (WIN && existsSync(standIn)) copyFileSync(standIn, path.join(dir, `${base}.exe`));
    writeFileSync(path.join(dir, `${base}.cmd`), `@echo planted-${base}-cmd>>"${marker}"\r\n@exit /b 1\r\n`);
    writeFileSync(path.join(dir, `${base}.bat`), `@echo planted-${base}-bat>>"${marker}"\r\n@exit /b 1\r\n`);
  }
}

// Install guardStarts() once for the whole file, matching electron/main.ts (avoids double-wrapping
// with Programs.takeTurns() when a later describe re-installs guardStarts()).
let unguard = () => {};
beforeAll(() => {
  expect(Object.keys(process.env).filter((k) => k.toUpperCase() === NOT_FROM_HERE.toUpperCase())).toEqual([]);
  unguard = guardStarts();
});
afterAll(() => unguard());

// =================================================================================================
// 1. Programs lying in a project: top, folder with spaces, subfolder, nested repo & submodule, PC + phone
// =================================================================================================
describe.runIf(WIN && LFS)('Task 262: lying programs across top, spaces, subfolder, nested repo, PC and phone', () => {
  let root: string;
  let mark: string;
  let globalCfg: string;
  let git: GitOps;
  let clock: number;

  const realGit = (cwd: string, args: string[], env: NodeJS.ProcessEnv = process.env) => {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8', env: ownEnv({ ...env, ...WHO }) });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  const ran = () => (existsSync(mark) ? readFileSync(mark, 'utf8').trim().split(/\r?\n/).filter(Boolean) : []);
  const touch = (file: string) => utimesSync(file, (clock += 7), clock);

  beforeEach(() => {
    // Confirm NoDefaultCurrentDirectoryInExePath is NOT set in our test process.
    expect(Object.keys(process.env).filter((k) => k.toUpperCase() === NOT_FROM_HERE.toUpperCase())).toEqual([]);
    root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'np 262 lying ')));
    mark = path.join(root, 'planted-ran.txt');
    globalCfg = path.join(root, 'global-gitconfig');
    writeFileSync(globalCfg, '[core]\n\tautocrlf = false\n[user]\n\tname = Test\n\temail = test@example.invalid\n');
    vi.stubEnv('GIT_CONFIG_GLOBAL', globalCfg);
    vi.stubEnv('GIT_CONFIG_NOSYSTEM', '1');
    realGit(root, ['lfs', 'install', '--skip-repo']);
    git = new GitOps(path.join(root, 'hooks'));
    clock = Date.now() / 1000 - 1_000_000;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  function makeLfsRepo(dir: string) {
    mkdirSync(dir, { recursive: true });
    realGit(dir, ['init', '-q', '-b', 'main']);
    writeFileSync(path.join(dir, '.gitattributes'), '*.bin filter=lfs diff=lfs merge=lfs -text\n');
    writeFileSync(path.join(dir, 'asset.bin'), 'initial payload\n');
    writeFileSync(path.join(dir, 'note.txt'), 'hello\n');
    realGit(dir, ['add', '-A']);
    realGit(dir, ['commit', '-q', '-m', 'init']);
  }

  it('never runs planted git/git-lfs/node/adb (.exe/.cmd/.bat) in top folder with spaces, subfolder, tracked submodule, or nested repo (PC + phone)', async () => {
    const repo = path.join(root, 'my project space');
    const subDir = path.join(repo, 'sub folder');
    const subSrc = path.join(root, 'sub source');
    const nested = path.join(repo, 'nested repo');

    makeLfsRepo(repo);
    mkdirSync(subDir, { recursive: true });
    writeFileSync(path.join(subDir, 'sub.bin'), 'sub payload\n');
    realGit(repo, ['add', '-A']);
    realGit(repo, ['commit', '-q', '-m', 'add sub']);

    // Tracked submodule with LFS
    makeLfsRepo(subSrc);
    realGit(repo, ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', subSrc, 'sub mod']);
    realGit(repo, ['commit', '-q', '-m', 'add submodule']);

    // Untracked nested repo with LFS
    makeLfsRepo(nested);

    // Plant git, git-lfs, node, adb (.exe, .cmd, .bat) in ALL four locations!
    for (const dir of [repo, subDir, path.join(repo, 'sub mod'), nested]) plantAll(dir, mark);

    // Touch LFS files across top, subfolder, submodule, and nested repo
    touch(path.join(repo, 'asset.bin'));
    touch(path.join(subDir, 'sub.bin'));
    touch(path.join(repo, 'sub mod', 'asset.bin'));
    touch(path.join(nested, 'asset.bin'));

    // 1) PC: GitOps.status & diff & savePoint + ReadingTools git_look from top AND from subfolder
    const stTop = await git.status(repo, null, false);
    // Tracked submodule legitimately reports dirty because of the untracked planted stand-in files inside it.
    expect(stTop.files.filter((f) => !f.untracked && f.path !== 'sub mod')).toEqual([]);
    const stSub = await git.status(subDir, null, false);
    expect(stSub.files.filter((f) => !f.untracked && f.path !== 'sub mod')).toEqual([]);
    writeFileSync(path.join(repo, 'note.txt'), 'edited\n');
    await git.diff(repo, 'note.txt');
    await git.savePoint(repo, 1, 'safe');
    await new ReadingTools(repo, [], []).run('git_look', { show: 'status' });
    await new ReadingTools(subDir, [], []).run('git_look', { show: 'status' });

    // 2) PC: guardStarts + Programs.run invoking git, node, cmd /c git, cmd /c node in top AND subfolder
    for (const cwd of [repo, subDir]) {
      expect((await said('git', ['--version'], cwd)).out).toContain('git version');
      expect((await said('node', ['-v'], cwd)).out).toMatch(/^v\d+\./);
      expect((await said('cmd', ['/c', 'git', '--version'], cwd)).out).toContain('git version');
      expect((await said('cmd', ['/c', 'node', '-v'], cwd)).out).toMatch(/^v\d+\./);
    }
    const progs = new Programs(() => undefined);
    try {
      expect((await progs.run(sys32('cmd.exe'), ['/c', 'git', '--version'], { cwd: repo })).stdout).toContain(
        'git version',
      );
      expect((await progs.run(sys32('cmd.exe'), ['/c', 'node', '-v'], { cwd: subDir })).stdout).toMatch(/^v\d+\./);
    } finally {
      progs.end();
    }

    // 3) Phone: GET /changes, GET /changes/diff, POST /changes/keep (phoneCommitAll) on the LFS repo with spaces
    const db = openDatabase(path.join(root, 'db.sqlite'));
    const store = new Store(db);
    const history = new History(db);
    const attachments = new Attachments(db);
    const vaultRoot = path.join(root, 'vault');
    mkdirSync(vaultRoot);
    const folders = new ChatFolders({ root: vaultRoot, store, history, attachments, log });
    const phoneCalls = new Map<string, (raw: unknown) => Promise<Result<unknown>>>();
    const projId = store.addProject(repo, 'Space Repo').id;
    const chatId = store.createChat(projId, 'Phone Git', 'claude').id;
    const account = partly({ list: () => [], get: () => ({ id: 'x', isDefault: true, name: 'x' }) });
    const ipc = registerIpc(
      partly<IpcDeps>({
        db,
        store,
        history,
        folders,
        git,
        worktrees: new Worktrees(store, git, path.join(root, 'worktrees'), log),
        log,
        vault: { root: vaultRoot, writeHome: () => undefined, writeProjectIndex: () => undefined } as never,
        isTrustedSender: () => true,
        window: () => null,
        remoteCalls: phoneCalls,
        recordOpenForTests: () => undefined,
        saveDirForTests: null,
        info: { userData: path.join(root, 'data') } as never,
        skills: () => [],
        fixedDenyRules: [],
        locks: undefined,
        undo: undefined,
        crew: {} as never,
        claudeAccounts: account as never,
        codexAccounts: account as never,
        chats: partly<IpcDeps['chats']>({
          isBusy: () => false,
          answersTo: () => [],
          workingChats: () => [],
          onChatIdle: () => () => undefined,
        }),
        tickMs: 3_600_000,
        watch: () => ({ opening: null, close: () => undefined }),
      }),
    );
    const kept = new Map<string, unknown>();
    const secrets = new Map<string, string | null>();
    const service = new LinkService({
      settings: {
        getSetting: <T>(k: string, f: T) => (kept.has(k) ? (kept.get(k) as T) : f),
        setSetting: (k, v) => void kept.set(k, v),
      },
      secrets: { get: (n) => secrets.get(n) ?? null, set: (n, v) => void secrets.set(n, v) },
      call: (channel, raw) => phoneCalls.get(channel)?.(raw),
      isTemp: (id) => store.isTemp(id),
      isHuddleChat: (id) => store.isHuddleChat(id),
      putAway: (id) => store.putAway(id),
      log,
      notify: () => undefined,
      appVersion: '2.0.0',
      edition: 'public',
    });
    try {
      const devId = service.devices.pair('Phone').device.id;
      service.devices.setApproveRemote(devId, true);
      const changes = await service.core.handle(devId, {
        method: 'GET',
        path: `/api/v1/chats/${chatId}/changes`,
        json: () => Promise.resolve({}),
      });
      expect(changes.status).toBe(200);
      const diff = await service.core.handle(devId, {
        method: 'GET',
        path: `/api/v1/chats/${chatId}/changes/diff`,
        query: { path: 'note.txt' },
        json: () => Promise.resolve({}),
      });
      expect(diff.status).toBe(200);
      // Keep only note.txt via phone (wait: keepChanges checks all files seen; keepChanges commits all tracked/untracked).
      // Remove planted untracked files except git.exe so phone keepChanges commits cleanly on LFS repo with git.exe!
      const cData = (changes.body as { data: { files: { path: string }[]; seen: string } }).data;
      const keep = await service.core.handle(devId, {
        method: 'POST',
        path: `/api/v1/chats/${chatId}/changes/keep`,
        json: () =>
          Promise.resolve({
            message: 'phone keep',
            files: cData.files.map((f) => f.path),
            seen: cData.seen,
          }),
      });
      expect(keep.status).toBe(200);
    } finally {
      await service.close();
      ipc.dispose();
      db.close();
    }

    expect(ran(), 'no planted .cmd/.bat script may ever execute').toEqual([]);
  });

  it('PATH BYPASS CHECK: when PATH holds "." or an empty entry "", Nightport still must never execute planted project binaries', async () => {
    const origPath = process.env.PATH ?? '';
    for (const [slug, label, polluted] of [
      ['dot', 'leading dot (.;PATH)', `.${path.delimiter}${origPath}`],
      ['empty', 'leading empty (;PATH)', `${path.delimiter}${origPath}`],
    ] as const) {
      const repoCase = path.join(root, `path-repo-${slug}`);
      makeLfsRepo(repoCase);
      plantAll(repoCase, mark);
      vi.stubEnv('PATH', polluted);
      rmSync(mark, { force: true });

      // 1) Program discovery helpers must ignore '.' and ''
      const g = await gitProgram();
      expect.soft(g && path.dirname(g).toLowerCase(), `${label} gitProgram`).not.toBe(repoCase.toLowerCase());
      const n = nodeProgram();
      expect.soft(n && path.dirname(n).toLowerCase(), `${label} nodeProgram`).not.toBe(repoCase.toLowerCase());

      // 2) findAndroidTools searchPath must ignore '.' and '' (not pick cwd\adb.exe)
      const tools = await findAndroidTools({
        env: { PATH: polluted, LOCALAPPDATA: path.join(root, 'no-local') },
        homedir: path.join(root, 'no-home'),
        exists: (p) => existsSync(path.resolve(repoCase, p)),
      });
      expect
        .soft(tools.adb ? path.isAbsolute(tools.adb) : true, `${label} findAndroidTools adb must be absolute`)
        .toBe(true);

      // 3) GitOps.status (uses git-look.ts pathOf()) must hold
      touch(path.join(repoCase, 'asset.bin'));
      const st = await git.status(repoCase, null, false);
      expect
        .soft(
          st.files.filter((f) => !f.untracked),
          `${label} git.status`,
        )
        .toEqual([]);

      // 4) GitOps.stage (non-look: does NOT use git-look.ts pathOf()!) on LFS file
      writeFileSync(path.join(repoCase, 'asset.bin'), `updated ${label}\n`);
      await expect
        .soft(git.stage(repoCase, ['asset.bin'], true), `${label} git.stage must not run repo/git.exe`)
        .resolves.toBeUndefined();

      // 5) ProjectFolders.clone (non-look: does NOT use git-look.ts pathOf()!) of LFS repo containing git.exe
      const src = path.join(root, `clone-src-${slug}`);
      if (!existsSync(src)) {
        const gExe = (await gitProgram())!;
        const setupGit = (...args: string[]) => {
          const r = spawnSync(gExe, args, {
            cwd: src,
            encoding: 'utf8',
            env: ownEnv({ ...process.env, PATH: origPath, ...WHO }),
          });
          if (r.status !== 0) throw new Error(`setup git ${args.join(' ')}: ${r.stderr}`);
        };
        mkdirSync(src);
        setupGit('init', '-q');
        copyFileSync(sys32('fc.exe'), path.join(src, 'git.exe'));
        writeFileSync(path.join(src, 'z.bin'), 'bytes\n');
        setupGit('add', '.');
        setupGit('commit', '-qm', 'one');
        writeFileSync(path.join(src, '.gitattributes'), '*.bin filter=lfs -text\n');
        setupGit('add', '.gitattributes');
        setupGit('commit', '-qm', 'two');
      }
      const dest = path.join(root, `clone-dest-${slug}`);
      mkdirSync(dest, { recursive: true });
      const pf = new ProjectFolders({
        documents: () => dest,
        place: { get: () => null, set: () => undefined },
        home: root,
        source: { url: () => src, protocol: 'file' },
      });
      await expect
        .soft(pf.clone('demo/proj'), `${label} ProjectFolders.clone must not run repo/git.exe`)
        .resolves.toBeTruthy();

      // 6) Programs.run (ownEnv) & guardStarts with cmd /c git, node, adb
      const progs = new Programs(() => undefined);
      try {
        const pg = await progs.run(sys32('cmd.exe'), ['/c', 'git', '--version'], { cwd: repoCase });
        expect
          .soft(pg.stdout, `${label} Programs.run cmd /c git (stderr=${pg.stderr.trim()})`)
          .toContain('git version');
        const pn = await progs.run(sys32('cmd.exe'), ['/c', 'node', '-v'], { cwd: repoCase });
        expect.soft(pn.stdout, `${label} Programs.run cmd /c node (stderr=${pn.stderr.trim()})`).toMatch(/^v\d+\./);
      } finally {
        progs.end();
      }
      expect
        .soft((await said('git', ['--version'], repoCase)).out, `${label} guardStarts git`)
        .toContain('git version');
      expect.soft((await said('node', ['-v'], repoCase)).out, `${label} guardStarts node`).toMatch(/^v\d+\./);
      expect.soft(ran(), `${label} no planted .cmd/.bat ran`).toEqual([]);
    }
  });
});

// =================================================================================================
// 2. Uploads & EVERY route taking a chat id outside /chats/:id (archived, removed, hidden, deleted mid-upload)
// =================================================================================================
describe('Task 262: uploads (including mid-body deletion/archiving) and every chat-id route outside /chats/:id', () => {
  let tmp: string;
  let db: ReturnType<typeof openDatabase>;
  let store: Store;
  let history: History;
  let attachments: Attachments;
  let folders: ChatFolders;
  let ipc: ReturnType<typeof registerIpc>;
  let service: LinkService;
  let deviceId: string;
  let p1: number;
  let p2: number;
  const phoneCalls = new Map<string, (raw: unknown) => Promise<Result<unknown>>>();

  beforeEach(() => {
    desktop.clear();
    phoneCalls.clear();
    tmp = mkdtempSync(path.join(os.tmpdir(), 'np-262-closed-'));
    const dir1 = path.join(tmp, 'p1');
    const dir2 = path.join(tmp, 'p2');
    mkdirSync(dir1);
    mkdirSync(dir2);
    writeFileSync(path.join(dir1, 'w.txt'), 'workspace 1\n');
    writeFileSync(path.join(dir2, 'w.txt'), 'workspace 2\n');
    db = openDatabase(path.join(tmp, 'db.sqlite'));
    store = new Store(db);
    history = new History(db);
    attachments = new Attachments(db);
    const vaultRoot = path.join(tmp, 'vault');
    mkdirSync(vaultRoot);
    folders = new ChatFolders({ root: vaultRoot, store, history, attachments, log });
    const gitOps = new GitOps(path.join(tmp, 'hooks'));
    p1 = store.addProject(dir1, 'P1').id;
    p2 = store.addProject(dir2, 'P2').id;
    const account = partly({ list: () => [], get: () => ({ id: 'x', isDefault: true, name: 'x' }) });
    ipc = registerIpc(
      partly<IpcDeps>({
        db,
        store,
        history,
        folders,
        git: gitOps,
        worktrees: new Worktrees(store, gitOps, path.join(tmp, 'worktrees'), log),
        log,
        vault: { root: vaultRoot, writeHome: () => undefined, writeProjectIndex: () => undefined } as never,
        isTrustedSender: () => true,
        window: () => null,
        remoteCalls: phoneCalls,
        recordOpenForTests: () => undefined,
        saveDirForTests: null,
        info: { userData: path.join(tmp, 'data') } as never,
        skills: () => [],
        fixedDenyRules: [],
        locks: undefined,
        undo: undefined,
        crew: {} as never,
        claudeAccounts: account as never,
        codexAccounts: account as never,
        chats: partly<IpcDeps['chats']>({
          send: () => ({ id: 1, ord: 1, type: 'message' }) as never,
          isBusy: () => false,
          answersTo: () => [],
          workingChats: () => [],
          interrupt: async () => undefined,
          closeChat: () => undefined,
          snapshot: () => ({ items: [] }) as never,
          note: () => undefined,
          onChatIdle: () => () => undefined,
          moveQueued: () => ({ queued: true }) as never,
        }),
        tickMs: 3_600_000,
        watch: () => ({ opening: null, close: () => undefined }),
      }),
    );
    const kept = new Map<string, unknown>();
    const secrets = new Map<string, string | null>();
    service = new LinkService({
      settings: {
        getSetting: <T>(k: string, f: T) => (kept.has(k) ? (kept.get(k) as T) : f),
        setSetting: (k, v) => void kept.set(k, v),
      },
      secrets: { get: (n) => secrets.get(n) ?? null, set: (n, v) => void secrets.set(n, v) },
      call: (channel, raw) => phoneCalls.get(channel)?.(raw),
      isTemp: (id) => store.isTemp(id),
      isHuddleChat: (id) => store.isHuddleChat(id),
      putAway: (id) => store.putAway(id),
      log,
      notify: () => undefined,
      appVersion: '2.0.0',
      edition: 'public',
    });
    deviceId = service.devices.pair('Phone').device.id;
    service.devices.setApproveRemote(deviceId, true);
  });

  afterEach(async () => {
    await service.close();
    ipc.dispose();
    db.close();
    rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  const callJson = async (method: string, route: string, body: unknown = {}) => {
    const [p, qs] = route.split('?');
    const r = await service.core.handle(deviceId, {
      method,
      path: `/api/v1/${p}`,
      query: Object.fromEntries(new URLSearchParams(qs ?? '')),
      json: () => Promise.resolve(body),
    });
    return { status: r.status, body: r.body as Record<string, unknown> };
  };

  const upload = async (chatId: number, name: string, meanwhile?: () => void) => {
    let reads = 0;
    const buf = Buffer.from('payload', 'utf8');
    const r = await service.core.handle(deviceId, {
      method: 'POST',
      path: '/api/v1/attachments',
      query: { chatId: String(chatId), name },
      json: () => Promise.resolve({}),
      upload: {
        mime: 'text/plain',
        declaredBytes: buf.length,
        read: async () => {
          reads++;
          meanwhile?.();
          return buf;
        },
      },
    });
    return { status: r.status, body: r.body as Record<string, unknown>, reads };
  };

  it('refuses uploads for archived, removed-project, hidden temp, and chats archived/removed/deleted/hidden mid-body with zero writes', async () => {
    const cOpen = store.createChat(p1, 'Open', 'claude').id;
    const cArch = store.createChat(p1, 'Archived', 'claude').id;
    const cRem = store.createChat(p2, 'RemovedProj', 'claude').id;
    const cHidden = store.createTempChat(p1, 'Scratch', path.join(tmp, 'scratch-1'), {
      provider: 'claude',
      claudeAccount: null,
      profileId: null,
    }).id;
    const cMidArch = store.createChat(p1, 'MidArch', 'claude').id;
    const cMidDel = store.createChat(p1, 'MidDel', 'claude').id;
    const cMidRem = store.createChat(p2, 'MidRem', 'claude').id;

    // Seed folders before closing
    expect((await upload(cArch, 'pre1.txt')).status).toBe(200);
    expect((await upload(cRem, 'pre2.txt')).status).toBe(200);

    store.archiveChat(cArch);

    const beforeCount = (db.prepare('SELECT count(*) AS n FROM attachments').get() as { n: number }).n;

    // 1) Already archived -> 409 archived, body NOT read
    const rArch = await upload(cArch, 'a.txt');
    expect(rArch).toMatchObject({ status: 409, reads: 0, body: { code: 'archived' } });

    // 2) Hidden temp -> 404 not_found, body NOT read
    const rHid = await upload(cHidden, 'h.txt');
    expect(rHid).toMatchObject({ status: 404, reads: 0, body: { code: 'not_found' } });

    // 3) Mid-body: archived while streaming -> 409 archived
    const rMidArch = await upload(cMidArch, 'ma.txt', () => store.archiveChat(cMidArch));
    expect(rMidArch).toMatchObject({ status: 409, reads: 1, body: { code: 'archived' } });

    // 4) Mid-body: permanently deleted while streaming -> rejected (>=400), zero DB writes
    const rMidDel = await upload(cMidDel, 'md.txt', () => {
      db.prepare('DELETE FROM chats WHERE id = ?').run(cMidDel);
    });
    expect(rMidDel.status).toBeGreaterThanOrEqual(400);

    // 5) Mid-body: project removed while streaming -> 409 archived
    const rMidRem = await upload(cMidRem, 'mr.txt', () => store.removeProject(p2));
    expect(rMidRem).toMatchObject({ status: 409, reads: 1, body: { code: 'archived' } });

    // 6) Already in removed project -> 409 archived, body NOT read
    const rRem = await upload(cRem, 'r.txt');
    expect(rRem).toMatchObject({ status: 409, reads: 0, body: { code: 'archived' } });

    const afterCount = (db.prepare('SELECT count(*) AS n FROM attachments').get() as { n: number }).n;
    expect(afterCount).toBe(beforeCount);

    // Sanity: open chat still accepts uploads
    expect((await upload(cOpen, 'ok.txt')).status).toBe(200);
  });

  it('guards every other route that takes a chat id outside /chats/:id (attachments, queue move, broadcast, brain node, foreign attachmentIds, hidden stop/delete)', async () => {
    const cOpen = store.createChat(p1, 'Open', 'claude').id;
    const cArch = store.createChat(p1, 'Arch', 'claude').id;
    const cRem = store.createChat(p2, 'Rem', 'claude').id;
    const cHidden = store.createTempChat(p1, 'Temp', path.join(tmp, 'scratch-2'), {
      provider: 'claude',
      claudeAccount: null,
      profileId: null,
    }).id;

    // Upload an attachment to cArch before archiving, so we can test cross-chat attachmentIds on cOpen!
    const upArch = await upload(cArch, 'secret.txt');
    expect(upArch.status).toBe(200);
    const archAttId = (upArch.body.data as { attachmentId: string }).attachmentId;

    // Also attach one to a message so LinkService caches numeric ID, then archive cArch & remove p2.
    const upRem = await upload(cRem, 'rem.txt');
    const remAttId = (upRem.body.data as { attachmentId: string }).attachmentId;
    const mRem = history.addMessage({ chatId: cRem, author: 'affluent', kind: 'text', text: 'rem msg' });
    db.prepare('UPDATE attachments SET message_id = ? WHERE id = ?').run(mRem.id, Number(remAttId));
    expect((await callJson('GET', `chats/${cRem}/messages`)).status).toBe(200);

    store.archiveChat(cArch);
    store.removeProject(p2);

    // 1) GET /attachments/:id for hidden temp chat (c<id> & w<id> + /preview) -> 404, and numeric ID for removed project -> 409
    expect((await callJson('GET', `attachments/${remAttId}`)).status).toBe(409);
    expect((await callJson('GET', `attachments/${remAttId}/preview`)).status).toBe(409);
    const hidW = `w${cHidden}.${Buffer.from('w.txt').toString('base64url')}`;
    const hidRes = await callJson('GET', `attachments/${hidW}`);
    expect.soft(hidRes.status, `GET /attachments/${hidW} (hidden temp chat) must refuse`).toBe(404);
    const hidPreview = await callJson('GET', `attachments/${hidW}/preview`);
    expect.soft(hidPreview.status, `GET /attachments/${hidW}/preview (hidden temp chat) must refuse`).toBe(404);

    // 2) POST /chats/:openId/queue/1/move with toChatId = archived, removed, hidden
    expect((await callJson('POST', `chats/${cOpen}/queue/1/move`, { toChatId: String(cArch) })).status).toBe(409);
    expect((await callJson('POST', `chats/${cOpen}/queue/1/move`, { toChatId: String(cRem) })).status).toBe(409);
    expect((await callJson('POST', `chats/${cOpen}/queue/1/move`, { toChatId: String(cHidden) })).status).toBe(404);

    // 3) POST /broadcast with hidden chat -> 404; with archived & removed -> never sent
    expect((await callJson('POST', 'broadcast', { chatIds: [String(cHidden)], text: 'hi' })).status).toBe(404);
    const bRes = await callJson('POST', 'broadcast', { chatIds: [String(cArch), String(cRem)], text: 'hi' });
    if (bRes.status === 200) {
      const rows = bRes.body.data as { status: string }[];
      expect(rows.every((row) => row.status === 'failed')).toBe(true);
    } else {
      expect(bRes.status).toBeGreaterThanOrEqual(400);
    }

    // 4) GET /brain/node?id=c:<id> for archived, removed-project, and hidden-temp chats -> 404 (not in graph)
    for (const cid of [cArch, cRem, cHidden]) {
      const bn = await callJson('GET', `brain/node?id=c:${cid}`);
      expect(bn.status, `brain/node c:${cid}`).toBeGreaterThanOrEqual(400);
    }

    // 5) POST /chats/:openId/send with attachmentId belonging to archived chat -> refused (>=400)
    const sendForeign = await callJson('POST', `chats/${cOpen}/send`, {
      text: 'steal file',
      attachmentIds: [archAttId],
      clientId: 'send-foreign-01',
    });
    expect(sendForeign.status).toBeGreaterThanOrEqual(400);

    // 6) Hidden temp chat stays hidden even on /stop and /delete
    expect((await callJson('POST', `chats/${cHidden}/stop`)).status).toBe(404);
    expect((await callJson('POST', `chats/${cHidden}/delete`, { sure: true })).status).toBe(404);
  });
});

// =================================================================================================
// 3. Nothing of the user's own changed: terminal, workspace check (Verification), and game command (GameChecks)
// =================================================================================================
describe.runIf(WIN)(
  'Task 262: user terminal, workspace check, and game command still run build.bat without .\\',
  () => {
    let root: string;
    let proj: string;

    beforeEach(() => {
      expect(Object.keys(process.env).filter((k) => k.toUpperCase() === NOT_FROM_HERE.toUpperCase())).toEqual([]);
      root = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), 'np 262 user ')));
      proj = path.join(root, 'my game folder');
      mkdirSync(proj, { recursive: true });
      writeFileSync(path.join(proj, 'build.bat'), '@echo off\r\necho BUILT_OK\r\n');
    });

    afterEach(() => {
      rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    });

    it('terminal env runs build.bat without .\\ and has no NoDefaultCurrentDirectoryInExePath or mark', async () => {
      const env = { ...terminalEnv(), ...AS_IT_WAS };
      const r = await said(sys32('cmd.exe'), ['/c', 'build.bat'], proj, env);
      expect(r.code, `cmd output: ${r.out}`).toBe(0);
      expect(r.out).toContain('BUILT_OK');

      const dump = await said(sys32('cmd.exe'), ['/c', 'set'], proj, env);
      expect(dump.out).not.toMatch(/^NoDefaultCurrentDirectoryInExePath=/im);
      expect(dump.out).not.toMatch(/^NIGHTPORT_AS_IT_WAS=/im);
    });

    it('Verification (workspace check) runs build.bat without .\\ under active guardStarts()', async () => {
      const v = new Verification(
        partly<ConstructorParameters<typeof Verification>[0]>({
          base: path.join(root, 'verify-logs'),
          git: {
            headOf: async () => null,
            status: async () => ({ branch: null, files: [] }),
            ignoredFiles: async () => [],
          } as never,
          changed: () => undefined,
          log: () => undefined,
        }),
      );
      const run = await (
        v as unknown as {
          program: (
            job: { child: unknown; stopped: boolean },
            f: { cwd: string; program: string; args: string[] },
            logPath: string,
            ms: number,
          ) => Promise<{ code: number | null; why: string | null }>;
        }
      ).program(
        { child: null, stopped: false },
        { cwd: proj, program: sys32('cmd.exe'), args: ['/c', 'build.bat'] },
        path.join(root, 'v.log'),
        15_000,
      );
      expect(run.code, `v.log: ${readFileSync(path.join(root, 'v.log'), 'utf8')}`).toBe(0);
      expect(readFileSync(path.join(root, 'v.log'), 'utf8')).toContain('BUILT_OK');
    });

    it('GameChecks (game command) runs build.bat without .\\ under active guardStarts()', async () => {
      const gdb = openDatabase(path.join(root, 'games.sqlite'));
      try {
        const gc = new GameChecks(
          partly<ConstructorParameters<typeof GameChecks>[0]>({
            db: gdb,
            logs: path.join(root, 'game-logs'),
            git: {
              headOf: async () => null,
              status: async () => ({ branch: null, files: [] }),
            } as never,
            changed: () => undefined,
            log: () => undefined,
          }),
        );
        const run = await (
          gc as unknown as {
            program: (
              job: { child: unknown },
              cmd: { file: string; args: string[]; cwd: string; minutes: number; env?: Record<string, string> },
              logPath: string,
            ) => Promise<{ code: number | null; late: boolean; error: string | null }>;
          }
        ).program(
          { child: null },
          { file: sys32('cmd.exe'), args: ['/c', 'build.bat'], cwd: proj, minutes: 1 },
          path.join(root, 'g.log'),
        );
        expect(run.code, `g.log: ${readFileSync(path.join(root, 'g.log'), 'utf8')}`).toBe(0);
        expect(readFileSync(path.join(root, 'g.log'), 'utf8')).toContain('BUILT_OK');
      } finally {
        gdb.close();
      }
    });
  },
);
