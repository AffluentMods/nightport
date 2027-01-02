// The browser's phone page and private files, through the app's real handlers (electron/ipc/handlers.ts): the same call
// from the window on the PC and from a phone. Lists, a huddle's files and a changed file's lines leave out for the
// phone what may hold a key or a sign-in, and a phone never starts a skill it couldn't finish. Every file here
// is made up and holds one plain word.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ArchiveCheck,
  Chat,
  ChatFiles,
  FileDiff,
  FileHit,
  FilePreview,
  GitStatus,
  GraphNodeDetail,
  HuddleFile,
  KnowledgeGraph,
  Result,
} from '../../electron/shared/types';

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

import { ChatFolders } from '../../electron/chat/folders';
import { Worktrees } from '../../electron/chat/worktrees';
import { GitOps } from '../../electron/git-ops';
import { LinkService } from '../../electron/link/service';
import { graphForPhone } from '../../electron/link/phone-graph';
import type { BuiltGraph } from '../../electron/graph/build';
import { registerIpc, type IpcDeps } from '../../electron/ipc/handlers';
import type { Logger } from '../../electron/log';
import { DESKTOP_ONLY, remoteAllowed } from '../../electron/remote/wire';
import { Attachments } from '../../electron/store/attachments';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { Store } from '../../electron/store/repo';

/** Stands in for the parts of the app these calls don't reach: any call on it does nothing. */
const nothing = (): never => {
  const target = () => undefined;
  const p: unknown = new Proxy(target, {
    get: (_t, k) => (k === 'then' || k === Symbol.iterator ? undefined : k === Symbol.toPrimitive ? () => '' : p),
    apply: () => undefined,
  });
  return p as never;
};

const partly = <T extends object>(known: Partial<T>): T =>
  new Proxy(known, { get: (t, k) => (k in t ? t[k as keyof T] : nothing()) }) as T;

const PRIVATE = ['.npmrc', 'server.pem', 'key.properties', 'google-services.json', 'service-account.json', 'app.jks'];
const ORDINARY = ['README.md', '.env.example', 'keyboard.ts'];
const KEPT = /may hold (a key|keys)|stay on your computer/;
const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };

let tmp: string;
let project: string;
let folders: ChatFolders;
let chatId: number;
let switched: unknown[];
let store: Store;
let ipc: ReturnType<typeof registerIpc>;
let closeDb: () => void;
let db: ReturnType<typeof openDatabase>;
const phoneCalls = new Map<string, (raw: unknown) => Promise<Result<unknown>>>();

const pc = async <T>(channel: string, input: unknown): Promise<T> => {
  const r = (await desktop.get(channel)!({ senderFrame: { url: 'app://test' } }, input)) as Result<T>;
  if (!r.ok) throw new Error(r.error);
  return r.data;
};
const phone = async <T>(channel: string, input: unknown): Promise<T> => {
  if (!remoteAllowed(channel)) throw new Error('That can only be done on your computer.');
  const r = (await phoneCalls.get(channel)!(input)) as Result<T>;
  if (!r.ok) throw new Error(r.error);
  return r.data;
};
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args], {
    cwd: project,
    stdio: 'pipe',
  });
const names = (list: { name: string }[]) => list.map((f) => f.name).sort();
const sorted = (list: string[]) => [...list].sort();

beforeEach(() => {
  desktop.clear();
  phoneCalls.clear();
  tmp = mkdtempSync(path.join(os.tmpdir(), 'np-browser-phone-'));
  project = path.join(tmp, 'harbor');
  mkdirSync(path.join(project, 'src'), { recursive: true });
  mkdirSync(path.join(tmp, 'hooks'));
  git('init', '-q', '-b', 'main');
  for (const dir of [project, path.join(project, 'src')])
    for (const n of [...PRIVATE, ...ORDINARY]) writeFileSync(path.join(dir, n), 'word\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'first');

  db = openDatabase(path.join(tmp, 'db.sqlite'));
  closeDb = () => db.close();
  store = new Store(db);
  const history = new History(db);
  const root = path.join(tmp, 'vault');
  mkdirSync(root);
  folders = new ChatFolders({ root, store, history, attachments: new Attachments(db), log });
  const gitOps = new GitOps(path.join(tmp, 'hooks'));
  chatId = store.createChat(store.addProject(project, 'Harbor').id, 'Docks', 'claude').id;
  let working = false;
  switched = [];
  const deps = partly<IpcDeps>({
    db,
    store,
    history,
    folders,
    git: gitOps,
    worktrees: new Worktrees(store, gitOps, path.join(tmp, 'worktrees'), log),
    log,
    vault: { root, writeHome: () => undefined, writeProjectIndex: () => undefined } as never,
    isTrustedSender: () => true,
    window: () => null,
    remoteCalls: phoneCalls,
    recordOpenForTests: () => undefined,
    saveDirForTests: null,
    info: { userData: path.join(tmp, 'data') } as never,
    skills: () => [],
    fixedDenyRules: [],
    locks: undefined,
    // A huddle's chats stay at work once asked, so it goes on for as long as a test needs it.
    chats: partly<IpcDeps['chats']>({
      send: () => ((working = true), { id: 1, ord: 1 }) as never,
      isBusy: () => working,
      answersTo: () => [],
      workingChats: () => [],
      interrupt: async () => undefined,
      closeChat: () => undefined,
      snapshot: () => ({ items: [] }) as never,
      note: () => undefined,
      onChatIdle: () => () => undefined,
      switchTo: (id, to) => (
        switched.push(to), store.retargetChat(id, { projectId: store.getChat(id).projectId, ...to })
      ),
    }),
    tickMs: 3_600_000,
    watch: () => ({ opening: null, close: () => undefined }),
  });
  ipc = registerIpc(deps);
});

afterEach(() => {
  ipc.dispose();
  closeDb();
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
});

describe('private files, asked from the PC and from the phone page', () => {
  it("files:list: the PC names a project's every file, the phone only the ordinary ones", async () => {
    const all = await pc<string[]>('files:list', { chatId });
    expect(all).toHaveLength((PRIVATE.length + ORDINARY.length) * 2);
    expect(sorted(await phone<string[]>('files:list', { chatId }))).toEqual(
      sorted(ORDINARY.flatMap((n) => [n, `src/${n}`])),
    );
  });

  it('chatFiles:list: the phone gets what it may open, in every part of the list', async () => {
    const folder = store.createFolder('Pier');
    const other = store.createChat(store.getChat(chatId).projectId, 'Cranes', 'claude').id;
    for (const id of [chatId, other]) await pc('chats:setListFolder', { chatId: id, folderId: folder.id });
    const shared = (await pc<ChatFiles>('chatFiles:list', { chatId })).inFolder!.sharedDir;
    mkdirSync(shared, { recursive: true });
    for (const dir of [
      path.join(folders.ensure(chatId), 'artifacts'),
      path.join(folders.ensure(chatId), 'files'),
      path.join(folders.ensure(other), 'artifacts'),
      shared,
    ])
      for (const n of [...PRIVATE, ...ORDINARY]) writeFileSync(path.join(dir, n), 'word');
    vi.spyOn(folders, 'written').mockImplementation((id) =>
      id === chatId ? [path.join(project, 'server.pem'), path.join(project, 'src', 'keyboard.ts')] : [],
    );

    const all = await pc<ChatFiles>('chatFiles:list', { chatId });
    const everything = sorted([...PRIVATE, ...ORDINARY]);
    expect([all.artifacts, all.files, all.inFolder!.shared, all.inFolder!.chats[0]!.entries].map(names)).toEqual(
      Array.from({ length: 4 }, () => everything),
    );
    expect(names(all.made)).toEqual(['keyboard.ts', 'server.pem']);

    const seen = await phone<ChatFiles>('chatFiles:list', { chatId });
    expect([seen.artifacts, seen.files, seen.inFolder!.shared, seen.inFolder!.chats[0]!.entries].map(names)).toEqual(
      Array.from({ length: 4 }, () => sorted(ORDINARY)),
    );
    expect(names(seen.made)).toEqual(['keyboard.ts']);
    // The list and the viewer agree, and the PC's own list is as it was.
    for (const f of [...seen.artifacts, ...seen.made, ...seen.inFolder!.shared])
      expect(await phone('chatFiles:preview', { chatId, path: f.path }), f.path).toMatchObject({
        size: expect.any(Number),
      });
    for (const f of [...all.artifacts, ...all.made].filter((x) => PRIVATE.includes(x.name))) {
      await expect(phone('chatFiles:preview', { chatId, path: f.path })).rejects.toThrow(KEPT);
      expect(await pc('chatFiles:preview', { chatId, path: f.path })).toBeTruthy();
    }
    expect(names((await pc<ChatFiles>('chatFiles:list', { chatId })).artifacts)).toEqual(everything);
  });

  it('git:diff: the PC shows every changed file, the phone the ordinary ones git lists as changed', async () => {
    writeFileSync(path.join(project, '.gitignore'), 'notes.local\n');
    writeFileSync(path.join(project, 'notes.local'), 'ignored\n');
    for (const n of ['server.pem', 'README.md', 'src/key.properties', 'src/keyboard.ts'])
      writeFileSync(path.join(project, n), 'other\n');
    writeFileSync(path.join(project, 'fresh.md'), 'new\n');
    git('mv', 'app.jks', 'plain.txt');
    const diff = (who: typeof pc, rel: string) => who<FileDiff>('git:diff', { chatId, path: rel });
    for (const n of ['server.pem', 'src/key.properties', 'README.md', 'src/keyboard.ts'])
      expect((await diff(pc, n)).diff, n).toContain('+other');
    for (const n of ['README.md', 'src/keyboard.ts']) expect(await diff(phone, n)).toEqual(await diff(pc, n));
    expect((await diff(phone, 'fresh.md')).diff).toContain('+new');
    for (const n of ['server.pem', 'src/key.properties', 'SERVER.PEM', 'src\\key.properties', '.git/config'])
      await expect(diff(phone, n), n).rejects.toThrow(KEPT);
    // A keystore under a new name is still one, and an ignored file is nobody's change.
    await expect(diff(phone, 'plain.txt')).rejects.toThrow(KEPT);
    expect((await diff(phone, 'notes.local')).diff).toBe('');
    // Nothing changed there: empty, as on the PC, and not an error.
    expect(await diff(phone, 'src/README.md')).toEqual(await diff(pc, 'src/README.md'));
  });

  it("huddle:files and huddle:filePreview: a huddle's ordinary files, and what a link leads to counts", async () => {
    const folder = store.createFolder('Pier');
    const other = store.createChat(store.getChat(chatId).projectId, 'Cranes', 'codex').id;
    for (const id of [chatId, other]) await pc('chats:setListFolder', { chatId: id, folderId: folder.id });
    const h = await pc<{ id: number }>('huddle:start', {
      folderId: folder.id,
      topic: 'The pier',
      memberIds: [chatId, other],
    });
    // What its chats wrote into the project.
    const wrote = vi.spyOn(folders, 'written');
    wrote.mockReturnValue([...PRIVATE, ...ORDINARY].map((n) => path.join(project, 'src', n)));
    const all = await pc<HuddleFile[]>('huddle:files', { id: h.id });
    expect(names(all)).toEqual(sorted([...PRIVATE, ...ORDINARY]));
    expect(names(await phone<HuddleFile[]>('huddle:files', { id: h.id }))).toEqual(sorted(ORDINARY));
    for (const f of all) {
      expect(await pc<FilePreview>('huddle:filePreview', { id: h.id, path: f.path })).toBeTruthy();
      const asked = phone<FilePreview>('huddle:filePreview', { id: h.id, path: f.path });
      if (PRIVATE.includes(f.name)) await expect(asked, f.name).rejects.toThrow(KEPT);
      else expect(await asked).toBeTruthy();
    }
    // A plain name in a folder that is really a key folder (a junction needs no rights on Windows).
    mkdirSync(path.join(project, '.aws'));
    writeFileSync(path.join(project, '.aws', 'plain.md'), 'word');
    symlinkSync(path.join(project, '.aws'), path.join(project, 'docs'), 'junction');
    const linked = path.join(project, 'docs', 'plain.md');
    wrote.mockReturnValue([linked]);
    expect(await pc<FilePreview>('huddle:filePreview', { id: h.id, path: linked })).toMatchObject({ text: 'word' });
    await expect(phone('huddle:filePreview', { id: h.id, path: linked })).rejects.toThrow(KEPT);
  });
});

describe('names of private files on the phone page', () => {
  /** A file a chat changed, as its history has it. */
  const edited = (id: number, rel: string) =>
    db
      .prepare(
        "INSERT INTO tool_events (chat_id, provider, tool_use_id, tool, input, decision, ok) VALUES (?, 'claude', ?, 'Edit', ?, 'auto', 1)",
      )
      .run(id, rel, JSON.stringify({ file_path: path.join(project, rel), old_string: 'word', new_string: 'other' }));

  it('git:status: the phone lists the ordinary changes, also not one that was a keystore before', async () => {
    for (const n of ['server.pem', 'README.md', 'src/key.properties', 'src/keyboard.ts'])
      writeFileSync(path.join(project, n), 'other\n');
    writeFileSync(path.join(project, '.env'), 'word\n');
    writeFileSync(path.join(project, 'fresh.md'), 'new\n');
    git('mv', 'app.jks', 'plain.txt');
    const files = (s: GitStatus) => sorted(s.files.map((f) => f.path));
    // Both at once: they share one reading, and it stays whole for the PC.
    const [all, seen] = await Promise.all([
      pc<GitStatus>('git:status', { chatId }),
      phone<GitStatus>('git:status', { chatId }),
    ]);
    expect(files(all)).toEqual(
      sorted(['.env', 'README.md', 'fresh.md', 'plain.txt', 'server.pem', 'src/key.properties', 'src/keyboard.ts']),
    );
    expect(files(seen)).toEqual(sorted(['README.md', 'fresh.md', 'src/keyboard.ts']));
    expect({ ...seen, files: [] }).toEqual({ ...all, files: [], hiddenChanges: true });
    expect(all).not.toHaveProperty('hiddenChanges');
    for (const f of seen.files) expect(all.files).toContainEqual(f);
    // The count on the Changes button is of the same files.
    const projectId = store.getChat(chatId).projectId;
    for (const [channel, input] of [
      ['git:diffStat', { chatId }],
      ['git:projectDiffStat', { projectId }],
    ] as const) {
      expect(await pc(channel, input), channel).toEqual({ files: 7, added: 6, removed: 4 });
      expect(await phone(channel, input), channel).toEqual({ files: 3, added: 3, removed: 2 });
    }
  });

  it('git:commit: a phone commits what it picked, never a private file it was not told of', async () => {
    writeFileSync(path.join(project, 'README.md'), 'other\n');
    writeFileSync(path.join(project, 'server.pem'), 'other\n');
    const commit = (who: typeof pc, all: boolean) => who('git:commit', { chatId, message: 'Pier', all });
    const last = () => git('show', '--name-only', '--format=', 'HEAD').toString().trim();
    await expect(commit(phone, true)).rejects.toThrow(/leaves out/);
    expect(git('diff', '--cached', '--name-only').toString()).toBe('');
    await phone('git:stage', { chatId, paths: ['README.md'], stage: true });
    await commit(phone, false);
    expect(last()).toBe('README.md');
    git('add', 'server.pem');
    await expect(commit(phone, false)).rejects.toThrow(/Commit on your computer/);
    await commit(pc, true);
    expect(last()).toBe('server.pem');
    // Nothing private changed: everything goes, as before.
    writeFileSync(path.join(project, 'src', 'keyboard.ts'), 'other\n');
    await commit(phone, true);
    expect(last()).toBe('src/keyboard.ts');
  });

  it('git:commit, stage and discard: a phone names changed files one by one, never a folder or what is in it', async () => {
    // Files that say the same could each be the other's old name to git.
    writeFileSync(path.join(project, 'app.jks'), 'store\n');
    writeFileSync(path.join(project, 'src', 'README.md'), 'read me\n');
    git('commit', '-q', '-a', '-m', 'second');
    mkdirSync(path.join(project, 'config'));
    for (const n of ['config/app.ts', 'config/.env', 'src/keyboard.ts', 'README.md'])
      writeFileSync(path.join(project, n), 'other\n');
    git('mv', 'app.jks', 'plain.txt');
    git('mv', 'src/README.md', 'server.key');
    const before = git('status', '--porcelain=v1', '-uall').toString();
    const commit = (rel: string) => phone('git:commit', { chatId, message: 'Pier', all: false, paths: [rel] });
    const others = (rel: string) => [
      () => phone('git:commit', { chatId, message: 'Pier', all: true, paths: ['README.md', rel] }),
      () => phone('git:stage', { chatId, paths: [rel], stage: true }),
      () => phone('git:discard', { chatId, path: rel }),
    ];
    for (const rel of ['config', 'config/', 'src', 'conf', './README.md', 'src/../config', '*', ':/'])
      await expect(commit(rel), rel).rejects.toThrow(/not one of the changed files/);
    // A key, one that got an ordinary name, by both its names, and one that became a key.
    for (const rel of ['config/.env', 'CONFIG\\.ENV', 'plain.txt', 'app.jks', 'server.key', 'src/README.md'])
      await expect(commit(rel), rel).rejects.toThrow(KEPT);
    for (const rel of ['config', '.', 'config/.env', 'plain.txt'])
      for (const ask of others(rel)) await expect(ask(), rel).rejects.toThrow();
    expect(git('status', '--porcelain=v1', '-uall').toString()).toBe(before);
    expect(git('log', '-1', '--format=%s').toString().trim()).toBe('second');

    // Each by its own name goes, and nothing else with it. The PC may still name a folder.
    await phone('git:commit', { chatId, message: 'Pier', all: false, paths: ['config/app.ts', 'src\\keyboard.ts'] });
    expect(sorted(git('show', '--name-only', '--format=', 'HEAD').toString().trim().split('\n'))).toEqual([
      'config/app.ts',
      'src/keyboard.ts',
    ]);
    await phone('git:discard', { chatId, path: 'README.md' });
    expect((await pc<GitStatus>('git:status', { chatId })).files.map((f) => f.path)).not.toContain('README.md');
    await pc('git:stage', { chatId, paths: ['config'], stage: true });
    expect(git('diff', '--cached', '--name-only').toString()).toContain('config/.env');
  });

  it('git:commit: a renamed file goes with either name, and a project inside this one only on the PC', async () => {
    git('mv', 'README.md', 'READ.md');
    await phone('git:commit', { chatId, message: 'Pier', all: false, paths: ['README.md', 'READ.md'] });
    expect(git('show', '--name-status', '--format=', 'HEAD').toString().trim()).toMatch(
      /^R100\s+README\.md\s+READ\.md$/,
    );
    const inner = path.join(project, 'inner');
    mkdirSync(inner);
    git('-C', inner, 'init', '-q');
    writeFileSync(path.join(inner, '.env'), 'word\n');
    for (const rel of ['inner', 'inner/'])
      await expect(phone('git:commit', { chatId, message: 'x', all: false, paths: [rel] }), rel).rejects.toThrow();
    // A folder where a file was is listed by the file's name.
    rmSync(path.join(project, 'READ.md'));
    mkdirSync(path.join(project, 'READ.md'));
    writeFileSync(path.join(project, 'READ.md', '.env'), 'word\n');
    await expect(phone('git:commit', { chatId, message: 'x', all: false, paths: ['READ.md'] })).rejects.toThrow(
      /whole folder/,
    );
    expect(git('log', '--format=%s').toString().trim()).toBe('Pier\nfirst');
  });

  it('chatFiles:moveToLibrary: a phone moves nothing there that it may not open here', async () => {
    const dir = path.join(folders.ensure(chatId), 'artifacts');
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'server.pem'), 'word');
    const at = (await pc<ChatFiles>('chatFiles:list', { chatId })).artifacts.find((f) => f.name === 'server.pem')!;
    await expect(phone('chatFiles:moveToLibrary', { chatId, path: at.path })).rejects.toThrow(KEPT);
  });

  it('chats:switchTo: asked from a phone it holds the chat to what it may now, from the window it does not', async () => {
    const asPhone = (input: unknown) => phoneCalls.get('chats:switchTo')!(input) as Promise<Result<Chat>>;
    const local = store.createChat(store.getChat(chatId).projectId, 'Local', 'ollama').id;
    expect(store.getSetting('chats.newChatMode', null)).toBeNull();
    expect(await asPhone({ chatId: local, provider: 'gemini' })).toMatchObject({
      ok: false,
      error: expect.stringContaining('on your computer'),
    });
    expect(switched).toEqual([]);
    expect(await asPhone({ chatId: local, provider: 'codex' })).toMatchObject({
      ok: true,
      data: { provider: 'codex', permissionMode: 'plan' },
    });
    // The PC decides there itself, as before.
    expect(await pc<Chat>('chats:switchTo', { chatId: local, provider: 'ollama' })).toBeTruthy();
    expect(await pc<Chat>('chats:switchTo', { chatId: local, provider: 'gemini' })).toMatchObject({
      permissionMode: 'auto',
    });
  });

  it("a chat's own copy: what would be lost is counted on the phone, and not named", async () => {
    const copy = path.join(tmp, 'copy');
    git('worktree', 'add', '-q', '-b', 'np/pier', copy);
    store.setChatWorktree(chatId, copy, 'np/pier', 'main');
    for (const n of ['server.pem', 'README.md']) writeFileSync(path.join(copy, n), 'other\n');
    const [check, files] = [
      await pc<ArchiveCheck>('chats:archiveCheck', { id: chatId }),
      await pc<{ path: string }[]>('git:copyFiles', { chatId }),
    ];
    expect(sorted(check.uncommitted)).toEqual(['README.md', 'server.pem']);
    expect(sorted(files.map((f) => f.path))).toEqual(['README.md', 'server.pem']);
    expect(await pc('git:diffStat', { chatId })).toEqual({ files: 2, added: 2, removed: 2 });
    expect(await phone('git:diffStat', { chatId })).toEqual({ files: 1, added: 1, removed: 1 });
    git('-C', copy, 'checkout', '-q', '--', 'server.pem');
    expect(await phone('git:diffStat', { chatId })).toEqual(await pc('git:diffStat', { chatId }));
    writeFileSync(path.join(copy, 'server.pem'), 'other\n');
    const there = [
      (await phone<ArchiveCheck>('chats:archiveCheck', { id: chatId })).uncommitted,
      (await phone<{ path: string }[]>('git:copyFiles', { chatId })).map((f) => f.path),
    ];
    for (const list of there) {
      expect(list).toHaveLength(2);
      expect(list).toContain('README.md');
      expect(list.join()).not.toContain('server');
      expect(list.join()).toMatch(KEPT);
    }
  });

  it('git:mergeBack: a phone merges only a copy with nothing left uncommitted, whatever its page last saw', async () => {
    const copy = path.join(tmp, 'copy');
    git('worktree', 'add', '-q', '-b', 'np/pier', copy);
    store.setChatWorktree(chatId, copy, 'np/pier', 'main');
    writeFileSync(path.join(copy, 'pier.md'), 'word\n');
    git('-C', copy, 'add', 'pier.md');
    git('-C', copy, 'commit', '-q', '-m', 'Pier');
    const put = (n: string, text: string) => writeFileSync(path.join(copy, n), text);
    const seen = async () => {
      const s = await phone<GitStatus>('git:status', { chatId });
      return { files: sorted(s.files.map((f) => f.path)), hiddenChanges: s.hiddenChanges };
    };
    const merge = (who: typeof pc) => who<{ subject: string }[]>('git:mergeBack', { chatId });
    const main = () => git('log', '-1', '--format=%s', 'main').toString().trim();
    const stopped = async (why: RegExp) => {
      const said = await merge(phone).then(
        () => 'merged',
        (e: Error) => e.message,
      );
      expect(said).toMatch(why);
      expect(said).not.toContain('server');
      expect(main()).toBe('first');
    };

    // Clean, as the page saw it; then only a private file changes, and the page isn't read again.
    expect(await seen()).toEqual({ files: [], hiddenChanges: false });
    put('server.pem', 'other\n');
    await stopped(/Review them on your computer/);
    expect(await seen()).toEqual({ files: [], hiddenChanges: true });
    // An ordinary one beside it.
    put('README.md', 'other\n');
    await stopped(/Review them on your computer/);
    expect(await seen()).toEqual({ files: ['README.md'], hiddenChanges: true });
    // The ordinary one alone.
    put('server.pem', 'word\n');
    await stopped(/Commit them first/);
    expect(await seen()).toEqual({ files: ['README.md'], hiddenChanges: false });
    // Nothing left: it merges.
    put('README.md', 'word\n');
    expect(await seen()).toEqual({ files: [], hiddenChanges: false });
    expect((await merge(phone)).map((c) => c.subject)).toEqual(['Pier']);
    expect(main()).toBe('Pier');

    // The PC merges what is committed, as before, also beside a changed private file.
    put('pier.md', 'other\n');
    git('-C', copy, 'commit', '-q', '-a', '-m', 'Crane');
    put('server.pem', 'other\n');
    expect((await merge(pc)).map((c) => c.subject)).toEqual(['Crane']);
    expect(main()).toBe('Crane');
  });

  it('search:files and the graph: private files are gone with their links and counts, the rest is as on the PC', async () => {
    for (const rel of ['src/keyboard.ts', 'server.pem', 'src/key.properties']) edited(chatId, rel);
    const find = (who: typeof pc, query: string) => who<FileHit[]>('search:files', { query });
    expect((await find(pc, 'server')).map((f) => f.path)).toEqual(['server.pem']);
    expect(await find(phone, 'server')).toEqual([]);
    expect(await find(phone, 'key')).toEqual((await find(pc, 'key')).filter((f) => f.path === 'src/keyboard.ts'));
    expect(await find(phone, 'keyboard')).toHaveLength(1);

    const all = await pc<KnowledgeGraph>('graph:snapshot', undefined);
    const seen = await phone<KnowledgeGraph>('graph:snapshot', undefined);
    const secret = all.nodes.filter((n) => PRIVATE.includes(n.label)).map((n) => n.id);
    expect(secret).toHaveLength(2);
    expect(seen.nodes.map((n) => n.id)).toEqual(all.nodes.map((n) => n.id).filter((n) => !secret.includes(n)));
    expect(JSON.stringify(seen)).not.toMatch(/server\.pem|key\.properties/);
    for (const n of seen.nodes)
      expect(n.degree, n.id).toBe(seen.edges.filter((e) => e.from === n.id || e.to === n.id).length);

    const chat = `c:${chatId}`;
    const labels = (d: GraphNodeDetail) => d.neighbors.map((x) => x.node.label);
    expect(labels(await pc('graph:node', { id: chat }))).toContain('server.pem');
    const node = await phone<GraphNodeDetail>('graph:node', { id: chat });
    expect(labels(node)).toContain('keyboard.ts');
    expect(JSON.stringify(node)).not.toMatch(/server\.pem|key\.properties/);
    const project = seen.nodes.find((n) => n.type === 'project')!.id;
    for (const id of [chat, project]) {
      expect(await pc<string>('graph:brief', { id }), id).toContain('server.pem');
      const brief = await phone<string>('graph:brief', { id });
      expect(brief, id).toContain('keyboard.ts');
      expect(brief, id).not.toMatch(/server\.pem|key\.properties/);
    }
    // Asked for by its id, its name or its path, it isn't there.
    for (const id of [...secret, 'server.pem']) {
      expect(await pc('graph:node', { id }), id).toBeTruthy();
      expect(await phone('graph:node', { id }), id).toBeNull();
      await expect(phone('graph:brief', { id }), id).rejects.toThrow(/isn't in the graph/);
    }
    // The PC's graph is still whole after a phone asked.
    expect(await pc('graph:snapshot', undefined)).toEqual(all);
  });

  it("the paired app's Brain, at home and through the relay: the same files are gone, the ordinary ones stay", async () => {
    for (const rel of ['src/keyboard.ts', 'server.pem', 'src/key.properties']) edited(chatId, rel);
    const saved = new Map<string, unknown>();
    const kept = new Map<string, string | null>();
    const link = new LinkService({
      settings: {
        getSetting: <T>(k: string, f: T) => (saved.has(k) ? (structuredClone(saved.get(k)) as T) : f),
        setSetting: (k, v) => void saved.set(k, structuredClone(v)),
      },
      secrets: { get: (n) => kept.get(n) ?? null, set: (n, v) => void kept.set(n, v) },
      // As in main.ts: the app's own calls, asked for by a phone. The assistant's key is not what this is about.
      call: (channel, input) =>
        channel === 'brain:info'
          ? Promise.resolve({ ok: true, data: { hasKey: false, spent: 0, cap: null } })
          : phoneCalls.get(channel)!(input),
      log: { info: () => undefined, warn: () => undefined },
      notify: () => undefined,
      appVersion: '0.0.0',
      edition: 'public',
      interfaces: () => ({}),
      port: 0,
    });
    const paired = link.core.pair('192.0.2.10', {
      token: link.core.newToken().value,
      deviceName: 'Demo phone',
      platform: 'android',
    });
    const device = (paired.body as { data: { deviceId: string } }).data.deviceId;
    for (const remote of [false, true])
      for (const [at, query] of [
        ['/api/v1/brain', {}],
        ['/api/v1/brain/node', { id: `c:${chatId}` }],
      ] as const) {
        const res = await link.core.handle(device, { method: 'GET', path: at, remote, query });
        expect(res.status, at).toBe(200);
        expect(JSON.stringify(res.body), at).toContain('keyboard.ts');
        expect(JSON.stringify(res.body), at).not.toMatch(/server\.pem|key\.properties/);
      }
  });

  it("a private note takes its own tags with it, and a shared tag's count goes down", () => {
    const note = (p: string) => ({
      id: `n:${p}`,
      type: 'note' as const,
      label: p,
      path: p,
      time: 1,
      size: 1,
      degree: 1,
    });
    const tag = (t: string, n: number) => ({
      id: `t:${t}`,
      type: 'tag' as const,
      label: `#${t}`,
      sub: `${n} notes`,
      time: 0,
      size: n,
      degree: n,
    });
    const nodes = [note('library/pier.md'), note('library/.ssh/crane.md'), tag('harbor', 2), tag('crane', 1)];
    const edges = [
      { from: nodes[0]!.id, to: 't:harbor', kind: 'tagged' as const, weight: 1 },
      { from: nodes[1]!.id, to: 't:harbor', kind: 'tagged' as const, weight: 1 },
      { from: nodes[1]!.id, to: 't:crane', kind: 'tagged' as const, weight: 1 },
    ];
    const adj = new Map(nodes.map((n) => [n.id, edges.filter((e) => e.from === n.id || e.to === n.id)]));
    const g: BuiltGraph = {
      nodes,
      edges,
      generatedAt: 1,
      body: new Map([[nodes[1]!.id, 'word']]),
      byId: new Map(nodes.map((n) => [n.id, n])),
      adj,
    };
    const seen = graphForPhone(g);
    expect(seen.nodes).toEqual([nodes[0], tag('harbor', 1)]);
    expect(seen.edges).toEqual([edges[0]]);
    expect(seen.body.size).toBe(0);
    expect(graphForPhone(g)).toBe(seen);
    expect(nodes[2]).toEqual(tag('harbor', 2));
  });
});

describe('skills and the phone page', () => {
  it('a phone can start or draft no skill, so none is left half made; the PC makes one', async () => {
    const skills = path.join(tmp, 'vault', 'skills');
    const there = () => {
      try {
        return readdirSync(skills);
      } catch {
        return [];
      }
    };
    const before = there();
    const skill = { name: 'weekly-report', description: 'Writes the Friday report.' };
    await expect(phone('skills:create', skill)).rejects.toThrow(/only be done on your computer/);
    expect(there()).toEqual(before);
    for (const c of ['skills:create', 'skills:draft', 'skills:draftStatus', 'skills:draftEnd', 'vault:save'])
      expect(DESKTOP_ONLY.has(c), c).toBe(true);
    // Reading them and choosing when one runs stay the phone's.
    for (const c of ['skills:list', 'skills:read', 'skills:setMode', 'vault:source'])
      expect(remoteAllowed(c), c).toBe(true);
    await pc('skills:create', skill);
    expect(there()).toContain('weekly-report');
  });
});

describe('"Chats" on a PC without Git', () => {
  const general = () => pc<{ id: number; path: string; name: string }>('projects:general', undefined);
  const before = process.env.PATH;
  afterEach(() => {
    process.env.PATH = before;
  });

  it('is there without a history, which the next chat starts once Git is found, and no file is touched', async () => {
    process.env.PATH = project;
    const first = await general();
    expect(first.name).toBe('Chats');
    expect(existsSync(path.join(first.path, '.git'))).toBe(false);
    const made = await pc<{ projectId: number }>('chats:create', { projectId: first.id });
    expect(made.projectId).toBe(first.id);
    writeFileSync(path.join(first.path, 'kept.txt'), 'word\n');
    // Left half made, as by a PC that went off between the two steps.
    mkdirSync(path.join(first.path, '.git'));

    process.env.PATH = before;
    expect(await Promise.all([general(), general()])).toMatchObject([{ id: first.id }, { id: first.id }]);
    const say = (...args: string[]) => execFileSync('git', args, { cwd: first.path, encoding: 'utf8' }).trim();
    expect(say('log', '--format=%s')).toBe('Chats outside any project');
    expect(say('status', '--porcelain')).toBe('?? kept.txt');
  });

  it('turns on a history only on the PC, and leaves private files out of it', async () => {
    rmSync(path.join(project, '.git'), { recursive: true, force: true, maxRetries: 5 });
    await expect(phone('git:startHistory', { chatId })).rejects.toThrow('only be done on your computer');
    await pc('git:startHistory', { chatId });
    const kept = git('ls-files').toString().trim().split('\n');
    expect(kept.sort()).toEqual([...ORDINARY, ...ORDINARY.map((f) => `src/${f}`)].sort());
  });
});
