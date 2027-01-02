// What a phone may start, read, commit and add as a project, each asked as a phone of the app's own handlers
// (electron/ipc/handlers.ts), with the ordinary case beside what is refused. Made-up files in a temp folder only.
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Chat, ChatPermissionMode, HuddleState, ProviderId, Result } from '../../electron/shared/types';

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
import { changesHumanRules, HUMAN_RULES_DIR, opensStream } from '../../electron/chat/human-rules-guard';
import { touchesMemory } from '../../electron/chat/memory-guard';
import { Worktrees } from '../../electron/chat/worktrees';
import { GitOps } from '../../electron/git-ops';
import { registerIpc, type IpcDeps } from '../../electron/ipc/handlers';
import { phoneCommit, phoneCommitAll, phoneStage } from '../../electron/link/phone-commit';
import { phonePaths } from '../../electron/link/phone-paths';
import { LinkService } from '../../electron/link/service';
import { isPhoneSecretPath } from '../../electron/link/phone-safe';
import type { Logger } from '../../electron/log';
import { editGuard, holdsSecrets, readGuard } from '../../electron/providers/read-guard';
import { remoteAllowed } from '../../electron/remote/wire';
import { Attachments } from '../../electron/store/attachments';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { Store } from '../../electron/store/repo';
import { UndoStore } from '../../electron/undo/store';

const WIN = process.platform === 'win32';
/** Stands in for the parts of the app these calls don't reach: any call on it does nothing. */
const nothing = (): never => {
  const p: unknown = new Proxy(() => undefined, {
    get: (_t, k) => (k === 'then' || k === Symbol.iterator ? undefined : k === Symbol.toPrimitive ? () => '' : p),
    apply: () => undefined,
  });
  return p as never;
};
const partly = <T extends object>(known: Partial<T>): T =>
  new Proxy(known, { get: (t, k) => (k in t ? t[k as keyof T] : nothing()) }) as T;
const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };

let tmp: string;
let project: string;
let projectId: number;
let store: Store;
let folders: ChatFolders;
let gitOps: GitOps;
let ipc: ReturnType<typeof registerIpc>;
let db: ReturnType<typeof openDatabase>;
let crew: { onlyReads?(chatId: number): boolean };
/** Runs once, right before git is started with this word. */
let meanwhile: { word: string; does(): void } | null;
const phoneCalls = new Map<string, (raw: unknown) => Promise<Result<unknown>>>();

const open = <T>(r: Result<T>): T => {
  if (!r.ok) throw new Error(r.error);
  return r.data;
};
const pc = async <T>(channel: string, input: unknown) =>
  open((await desktop.get(channel)!({ senderFrame: { url: 'app://test' } }, input)) as Result<T>);
const phone = async <T>(channel: string, input: unknown) => {
  if (!remoteAllowed(channel)) throw new Error('That can only be done on your computer.');
  return open((await phoneCalls.get(channel)!(input)) as Result<T>);
};
const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'core.autocrlf=false', ...args], {
    cwd: project,
    stdio: 'pipe',
  }).toString();
const at = (rel: string) => path.join(project, rel);

beforeEach(() => {
  desktop.clear();
  phoneCalls.clear();
  meanwhile = null;
  tmp = mkdtempSync(path.join(os.tmpdir(), 'np-sec20b-phone-'));
  project = path.join(tmp, 'harbor');
  mkdirSync(project);
  mkdirSync(path.join(tmp, 'hooks'));
  git('init', '-q', '-b', 'main');
  git('config', 'core.autocrlf', 'false');
  for (const n of ['notes', 'mine', 'other']) writeFileSync(at(n), `${n} one\n`);
  git('add', '-A');
  git('commit', '-q', '-m', 'first');
  db = openDatabase(path.join(tmp, 'db.sqlite'));
  store = new Store(db);
  const history = new History(db);
  const root = path.join(tmp, 'vault');
  mkdirSync(root);
  folders = new ChatFolders({ root, store, history, attachments: new Attachments(db), log });
  gitOps = new GitOps(path.join(tmp, 'hooks'));
  const run = gitOps.run.bind(gitOps);
  gitOps.run = async (cwd, args, opts) => {
    if (meanwhile && args.includes(meanwhile.word)) {
      const { does } = meanwhile;
      meanwhile = null;
      does();
    }
    return run(cwd, args, opts);
  };
  projectId = store.addProject(project, 'Harbor').id;
  crew = {};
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
      undo: undefined,
      crew: crew as never,
      claudeAccounts: account as never,
      codexAccounts: account as never,
      router: partly({
        suggesting: false,
        decide: (from: Chat, text: string) => {
          const to = /^\/(gemini|codex) /.exec(text)?.[1];
          return to
            ? { kind: 'send', rule: 'route', provider: to, text, tier: 1, reason: '' }
            : { kind: 'send', rule: 'none', chat: from, text };
        },
      }) as never,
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
      }),
      tickMs: 3_600_000,
      watch: () => ({ opening: null, close: () => undefined }),
    }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  ipc.dispose();
  db.close();
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
});

/** Runs `check` as if on that system. Only what asks for the platform's name changes, not how paths are read. */
function on(platform: NodeJS.Platform, check: () => void) {
  const was = Object.getOwnPropertyDescriptor(process, 'platform')!;
  Object.defineProperty(process, 'platform', { ...was, value: platform });
  try {
    check();
  } finally {
    Object.defineProperty(process, 'platform', was);
  }
}

describe('a colon in a name', () => {
  it('is a stream on Windows: the file before it counts', () =>
    on('win32', () => {
      for (const name of [
        'auth.json::$DATA',
        '.env::$DATA',
        '.env:x',
        '.env.::$DATA',
        'id_rsa:x',
        'secret.key::$DATA',
        'config/private.pem:x:$DATA',
        'C:\\made-up\\server.pem::$DATA',
        '.ssh::$INDEX_ALLOCATION/config',
      ])
        expect.soft(isPhoneSecretPath(name), name).toBe(true);
      for (const name of ['.env::$DATA', 'a\\id_rsa:x', 'C:\\made-up\\server.pem::$DATA', 'C:id_rsa'])
        expect.soft(holdsSecrets(name), name).toBe(true);
      for (const name of ['notes.txt:x', 'C:\\made-up\\notes.txt', '.env.example::$DATA'])
        expect.soft(isPhoneSecretPath(name), name).toBe(false);
    }));

  it('is a letter like any other on Mac and Linux', () => {
    for (const system of ['darwin', 'linux'] as const)
      on(system, () => {
        for (const name of ['notes:monday.md', 'id_rsa:notes.md', 'auth.json:old'])
          expect.soft(isPhoneSecretPath(name), `${system} ${name}`).toBe(false);
        expect(holdsSecrets('notes:server.pem')).toBe(true);
        expect(holdsSecrets('server.pem')).toBe(true);
        expect(opensStream('Read', { file_path: 'notes:monday.md' }, project)).toBe(false);
      });
  });

  it.skipIf(WIN)('such a file in a chat is shown there', () => {
    const chat = store.createChat(projectId, 'Docks', 'claude').id;
    writeFileSync(path.join(folders.ensure(chat), 'notes:monday.md'), 'word');
    expect(folders.viewable(chat, 'notes:monday.md')).toContain('notes:monday.md');
  });

  it.runIf(WIN)('opens nothing on Windows: not for a phone, a model, nor past a rule', async () => {
    writeFileSync(at('.env'), 'word');
    writeFileSync(at('plain.txt'), 'word');
    // What it is about: Windows gives the file itself.
    expect(readFileSync(`${at('.env')}::$DATA`, 'utf8')).toBe('word');
    const chat = store.createChat(projectId, 'Docks', 'claude').id;
    for (const name of ['.env::$DATA', 'plain.txt::$DATA', 'plain.txt:x'])
      for (const anywhere of [true, false]) expect(() => folders.viewable(chat, at(name), anywhere), name).toThrow();
    writeFileSync(path.join(folders.ensure(chat), 'id_rsa'), 'word');
    expect(() => folders.resolve(chat, 'id_rsa:x')).toThrow();
    expect(() => folders.viewable(chat, 'id_rsa::$DATA')).toThrow();
    await expect(phone('chatFiles:preview', { chatId: chat, path: `${at('plain.txt')}::$DATA` })).rejects.toThrow();
    expect(folders.viewable(chat, at('plain.txt'), true)).toBe(at('plain.txt'));

    const closed = `//${project[0]!.toLowerCase()}${project.slice(2).replace(/\\/g, '/')}/closed/**`;
    const read = readGuard(['Read(**/.env)', `Read(${closed})`], tmp);
    const edit = editGuard(['Edit(**/.env)', `Edit(${closed})`], tmp);
    for (const guard of [read, edit]) {
      for (const file of ['.env::$DATA', '.env:x', 'closed::$INDEX_ALLOCATION/a.txt', 'closed/a.txt:x'])
        expect.soft(guard.denied(at(file)), file).toBe(true);
      expect(await guard.deniedLater(at('.env::$DATA'))).toBe(true);
      expect(guard.denied(at('plain.txt'))).toBe(false);
    }
    // Claude Code checks its own rules by the name as written, so its file tools get no stream at all.
    expect(opensStream('Read', { file_path: at('.env::$DATA') }, project)).toBe(true);
    expect(opensStream('Edit', { file_path: 'plain.txt:x' }, project)).toBe(true);
    expect(opensStream('Read', { file_path: at('.env.example') }, project)).toBe(false);
    const ruled = `${HUMAN_RULES_DIR}::$INDEX_ALLOCATION/a.md`;
    expect(changesHumanRules('Write', { file_path: ruled }, project)).toBe(true);
    expect(touchesMemory('Write', { file_path: at('rules.md::$DATA') }, [at('rules.md')], project)).toBe(true);
  });

  it.runIf(WIN)('undo keeps no copy of a private file named that way', () => {
    const undo = new UndoStore(path.join(tmp, 'undo'), { key: Buffer.alloc(32, 9) });
    try {
      writeFileSync(at('server.pem'), 'word');
      const { turn } = undo.turnStart(project, '1');
      const kept = undo.beforeStep(turn, [`${at('server.pem')}::$DATA`]).notKept;
      expect(kept.map((f) => f.why)).toContain('secret');
      undo.afterStep(turn, [`${at('server.pem')}::$DATA`]);
    } finally {
      undo.close();
    }
  });
});

describe('an AI started from a phone asks no less than one it could pick in a chat', () => {
  const newChats = (mode: 'default' | 'acceptEdits' | 'plan' | 'auto') => store.setNewChatMode(mode);
  const made = (provider: ProviderId, permissionMode: ChatPermissionMode) =>
    store.setChatOptions(store.createChat(projectId, 'Docks', provider).id, { permissionMode });
  const all = () => store.listChats(projectId).length;
  const CANT = /on your computer/;
  const cadence = { every: 'day', hour: 9, minute: 0 };

  it('chats:create: ChatGPT stays in the folder; where new chats ask it only looks, and Gemini waits for the PC', async () => {
    const create = (who: typeof pc, provider: ProviderId, more = {}) =>
      who<Chat>('chats:create', { projectId, provider, ...more });
    newChats('auto');
    expect((await create(phone, 'claude')).permissionMode).toBe('auto');
    expect((await create(phone, 'codex')).permissionMode).toBe('default');
    expect((await create(phone, 'gemini')).provider).toBe('gemini');
    expect((await create(pc, 'codex')).permissionMode).toBe('auto');
    newChats('default');
    expect((await create(phone, 'claude')).permissionMode).toBe('default');
    expect((await create(phone, 'codex')).permissionMode).toBe('plan');
    expect((await create(phone, 'codex', { worktree: true })).permissionMode).toBe('plan');
    expect((await create(phone, 'ollama')).permissionMode).toBe('default');
    const before = all();
    await expect(create(phone, 'gemini')).rejects.toThrow(CANT);
    await expect(create(phone, 'gemini', { worktree: true })).rejects.toThrow(CANT);
    expect(all()).toBe(before);
    expect((await create(pc, 'gemini')).provider).toBe('gemini');
  });

  it('chats:send: a chat made for the message on another AI is held the same way', async () => {
    newChats('default');
    const from = made('claude', 'default');
    const before = all();
    await expect(phone('chats:send', { chatId: from.id, text: '/gemini tidy up' })).rejects.toThrow(CANT);
    await expect(phone('chats:sendNow', { chatId: from.id, text: '/gemini tidy up' })).rejects.toThrow(CANT);
    expect(all()).toBe(before);
    const sent = await phone<{ chatId: number }>('chats:send', { chatId: from.id, text: '/codex tidy up' });
    expect(store.getChat(sent.chatId)).toMatchObject({ provider: 'codex', permissionMode: 'plan' });
  });

  it('chats:retarget: an empty chat on another AI, or in another project', async () => {
    newChats('auto');
    const to = (who: typeof pc, chat: Chat, more: object) => who<Chat>('chats:retarget', { chatId: chat.id, ...more });
    expect((await to(phone, made('claude', 'default'), { provider: 'codex' })).permissionMode).toBe('plan');
    expect((await to(phone, made('claude', 'auto'), { provider: 'codex' })).permissionMode).toBe('default');
    const asks = made('claude', 'default');
    await expect(to(phone, asks, { provider: 'gemini' })).rejects.toThrow(CANT);
    expect(store.getChat(asks.id)).toMatchObject({ provider: 'claude', permissionMode: 'default' });
    expect((await to(pc, asks, { provider: 'gemini' })).provider).toBe('gemini');

    mkdirSync(path.join(tmp, 'quay'));
    const quay = store.addProject(path.join(tmp, 'quay'), 'Quay').id;
    expect(await to(phone, made('claude', 'plan'), { projectId: quay })).toMatchObject({ permissionMode: 'plan' });
    // What I allowed for one project doesn't go along to another.
    expect((await to(phone, made('claude', 'fullAuto'), { projectId: quay })).permissionMode).toBe('auto');
    expect((await to(pc, made('claude', 'fullAuto'), { projectId: quay })).permissionMode).toBe('fullAuto');
  });

  const schedule = (who: typeof pc, provider: ProviderId, mode?: string) =>
    who<{ id: number; chatId: number }>('schedules:create', {
      name: 'Tidy',
      prompt: 'Tidy up.',
      provider,
      projectId,
      folderId: null,
      ...(mode ? { mode } : {}),
      cadence,
    });

  it('schedules:create: no more by itself than a new chat here does', async () => {
    const plan = async (...a: Parameters<typeof schedule>) =>
      store.getChat((await schedule(...a)).chatId).permissionMode;
    newChats('auto');
    expect(await plan(phone, 'claude', 'auto')).toBe('auto');
    expect(await plan(phone, 'claude', 'plan')).toBe('plan');
    expect(await plan(phone, 'codex', 'auto')).toBe('default');
    expect(await plan(pc, 'codex', 'auto')).toBe('auto');
    newChats('default');
    expect(await plan(phone, 'claude', 'default')).toBe('default');
    const before = all();
    await expect(plan(phone, 'claude', 'auto')).rejects.toThrow(CANT);
    await expect(plan(phone, 'codex', 'auto')).rejects.toThrow(CANT);
    await expect(plan(phone, 'codex', 'default')).rejects.toThrow(CANT);
    await expect(plan(phone, 'gemini', 'default')).rejects.toThrow(CANT);
    expect(all()).toBe(before);
    expect(await plan(phone, 'codex')).toBe('plan');
    expect(await plan(pc, 'claude', 'auto')).toBe('auto');
  });

  it('a schedule from the PC is changed and run from a phone with the mode it has', async () => {
    newChats('default');
    const s = await schedule(pc, 'claude', 'auto');
    await phone('schedules:update', { id: s.id, prompt: 'Tidy up the docks.' });
    await phone('schedules:runNow', { id: s.id });
    expect(store.getChat(s.chatId).permissionMode).toBe('auto');
  });

  it('a talk: who a phone asks in does no more than the chat it joins, and Gemini beside one that asks only reads', async () => {
    newChats('auto');
    const talk = (who: typeof pc, chat: Chat, ...providers: string[]) =>
      who<HuddleState>('huddle:startChat', {
        chatId: chat.id,
        topic: 'The pier',
        extras: providers.map((provider) => ({ provider, claudeAccount: null })),
      });
    const guest = (st: HuddleState, provider: string) => {
      const ids = [...st.members, ...Object.values(st.runIn)].filter((id) => id !== st.chatId);
      return ids.map((id) => store.getChat(id)).find((c) => c.provider === provider)!;
    };
    const askGemini = (id: number) =>
      phone<HuddleState>('huddle:add', { id, who: { provider: 'gemini', claudeAccount: null } });

    const asks = await talk(phone, made('claude', 'default'), 'codex', 'gemini');
    expect(guest(asks, 'codex').permissionMode).toBe('plan');
    expect(crew.onlyReads!(guest(asks, 'codex').id)).toBe(false);
    expect(crew.onlyReads!(guest(asks, 'gemini').id)).toBe(true);

    const works = await talk(phone, made('claude', 'auto'), 'codex');
    expect(guest(works, 'codex').permissionMode).toBe('default');
    expect(crew.onlyReads!(guest(await askGemini(works.id), 'gemini').id)).toBe(false);

    const looks = await talk(phone, made('claude', 'plan'), 'codex');
    expect(crew.onlyReads!(guest(await askGemini(looks.id), 'gemini').id)).toBe(true);

    const fromPc = await talk(pc, made('claude', 'default'), 'codex', 'gemini');
    expect(guest(fromPc, 'codex').permissionMode).toBe('auto');
    expect(crew.onlyReads!(guest(fromPc, 'gemini').id)).toBe(false);
  });

  it('huddle:leaveOut: not from a talk that plans work; from any other one, and on the PC, as before', async () => {
    newChats('auto');
    const talk = async (mode: 'plan' | 'talk') => {
      const st = await pc<HuddleState>('huddle:startChat', {
        chatId: made('claude', 'auto').id,
        topic: 'The pier',
        mode,
        extras: [{ provider: 'codex', claudeAccount: null }],
      });
      return { id: st.id, chatId: st.members.find((m) => m !== st.chatId)! };
    };
    const plans = await talk('plan');
    await expect(phone('huddle:leaveOut', plans)).rejects.toThrow('only leave someone out on the computer');
    expect((await pc<HuddleState>('huddle:get', { id: plans.id })).out?.[plans.chatId]).toBeUndefined();
    expect((await pc<HuddleState>('huddle:leaveOut', plans)).out?.[plans.chatId]).toBeTruthy();
    const talks = await talk('talk');
    expect((await phone<HuddleState>('huddle:leaveOut', talks)).out?.[talks.chatId]).toBeTruthy();
  });
});

describe('what a phone commits', () => {
  const chat = () => store.createChat(projectId, 'Docks', 'claude').id;
  const commit = (chatId: number, paths?: string[], everything = false) =>
    phone('git:commit', { chatId, message: 'Pier', all: everything, ...(paths ? { paths } : {}) });
  const staged = () => git('diff', '--cached', '--name-status').trim().split(/\r?\n/).filter(Boolean);
  const last = () => git('show', '--no-renames', '--name-only', '--format=%s', 'HEAD').trim().split(/\s+/);
  const swapIn = () => {
    rmSync(at('notes'));
    mkdirSync(at('notes'));
    writeFileSync(at('notes/.env'), 'word\n');
  };

  it('is the files it named, and what I had staged stays staged as it was', async () => {
    writeFileSync(at('mine'), 'staged\n');
    git('add', 'mine');
    writeFileSync(at('mine'), 'staged, and more since\n');
    writeFileSync(at('notes'), 'two\n');
    writeFileSync(at('new [1]'), 'new\n');
    rmSync(at('other'));
    const id = chat();
    await phone('git:stage', { chatId: id, paths: ['new [1]'], stage: true });
    expect(staged()).toEqual(['M\tmine', 'A\tnew [1]']);
    await commit(id, ['notes', 'other']);
    expect(last()).toEqual(['Pier', 'notes', 'other']);
    expect(staged()).toEqual(['M\tmine', 'A\tnew [1]']);
    expect(git('show', ':mine')).toBe('staged\n');
    expect(git('status', '--porcelain')).toBe('MM mine\nA  "new [1]"\n');
  });

  it.each(['update-index', 'diff-tree', '--cached'])(
    'a file that became a folder meanwhile takes nothing of it along (before %s)',
    async (word) => {
      writeFileSync(at('mine'), 'staged\n');
      git('add', 'mine');
      writeFileSync(at('notes'), 'two\n');
      const id = chat();
      meanwhile = { word, does: swapIn };
      if (word !== '--cached') await expect(commit(id, ['notes'])).rejects.toThrow();
      // Read before the swap: what it saw is committed, and nothing of the folder.
      else await commit(id, ['notes']);
      expect(meanwhile).toBeNull();
      expect(staged()).toEqual(['M\tmine']);
      expect(git('log', '--all', '--name-only', '--format=')).not.toContain('.env');
      if (word !== '--cached') expect(last()[0]).toBe('first');
      else expect(git('show', 'HEAD:notes')).toBe('two\n');
    },
  );

  it('staging: the same swap leaves the index alone', async () => {
    writeFileSync(at('notes'), 'two\n');
    const id = chat();
    meanwhile = { word: 'update-index', does: swapIn };
    await expect(phone('git:stage', { chatId: id, paths: ['notes'], stage: true })).rejects.toThrow();
    expect(staged()).toEqual([]);
  });

  it('a file where a folder was goes with the files of that folder, or not at all', async () => {
    mkdirSync(at('pier'));
    writeFileSync(at('pier/a'), 'a\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'second');
    rmSync(at('pier'), { recursive: true });
    writeFileSync(at('pier'), 'a file now\n');
    const id = chat();
    await expect(commit(id, ['pier'])).rejects.toThrow();
    expect(staged()).toEqual([]);
    await commit(id, ['pier', 'pier/a']);
    expect(last()).toEqual(['Pier', 'pier', 'pier/a']);
  });

  it('everything: a file that turned up since the list stops it, and nothing is staged by it', async () => {
    writeFileSync(at('mine'), 'staged\n');
    git('add', 'mine');
    writeFileSync(at('notes'), 'two\n');
    const id = chat();
    meanwhile = { word: 'add', does: () => writeFileSync(at('.env'), 'word\n') };
    await expect(commit(id, undefined, true)).rejects.toThrow(/Another file/);
    expect(staged()).toEqual(['M\tmine']);
    expect(last()[0]).toBe('first');
    rmSync(at('.env'));
    await commit(id, undefined, true);
    expect(last()).toEqual(['Pier', 'mine', 'notes']);
    expect(git('status', '--porcelain')).toBe('');
  });

  it('a commit git refuses leaves the index as it was', async () => {
    writeFileSync(at('mine'), 'staged\n');
    git('add', 'mine');
    writeFileSync(at('notes'), 'two\n');
    const id = chat();
    for (const ask of [() => commit(id, ['notes']), () => commit(id, undefined, true)]) {
      meanwhile = {
        word: 'commit',
        does: () => {
          throw new Error('no');
        },
      };
      await expect(ask()).rejects.toThrow();
      expect(meanwhile).toBeNull();
      expect(staged()).toEqual(['M\tmine']);
    }
  });

  describe.each(['sha1', 'sha256'])('the first commit of a project without any (%s)', (format) => {
    const none = () => expect(() => git('rev-parse', '--verify', '-q', 'HEAD')).toThrow();
    beforeEach(() => {
      rmSync(at('.git'), { recursive: true, force: true, maxRetries: 5 });
      git('init', '-q', '-b', 'main', `--object-format=${format}`);
      git('config', 'core.autocrlf', 'false');
    });

    const fine = async () => undefined;

    it('of named files: what I staged on the PC stays staged', async () => {
      git('add', 'mine');
      writeFileSync(at('mine'), 'mine, and more since\n');
      await phoneStage(gitOps, project, ['other'], fine);
      expect(staged()).toEqual(['A\tmine', 'A\tother']);
      none();
      await phoneCommit(gitOps, project, 'Pier', ['notes'], fine);
      expect(last()).toEqual(['Pier', 'notes']);
      expect(staged()).toEqual(['A\tmine', 'A\tother']);
      expect(git('show', ':mine')).toBe('mine one\n');
    });

    it('of everything, and nothing when a file turned up since the list', async () => {
      git('add', 'mine');
      writeFileSync(at('draft'), 'word\n');
      const listed = new Set(['mine', 'notes', 'other']);
      await expect(phoneCommitAll(gitOps, project, 'Pier', listed, fine)).rejects.toThrow(/Another file/);
      expect(staged()).toEqual(['A\tmine']);
      none();
      await phoneCommitAll(gitOps, project, 'Pier', listed.add('draft'), fine);
      expect(last()).toEqual(['Pier', 'draft', 'mine', 'notes', 'other']);
      expect(git('status', '--porcelain')).toBe('');
    });

    it('that git refuses leaves the index as it was', async () => {
      git('add', 'mine');
      // Git's own no: another git is at work on the branch.
      const lock = at('.git/refs/heads/main.lock');
      const all = new Set(['mine', 'notes', 'other']);
      for (const ask of [
        () => phoneCommit(gitOps, project, 'Pier', ['notes'], fine),
        () => phoneCommitAll(gitOps, project, 'Pier', all, fine),
      ]) {
        meanwhile = { word: 'commit', does: () => writeFileSync(lock, '') };
        await expect(ask()).rejects.toThrow(/lock/);
        rmSync(lock);
        expect(meanwhile).toBeNull();
        expect(staged()).toEqual(['A\tmine']);
        none();
      }
    });

    it('is made on the PC: there is no list of files on a phone before it', async () => {
      const id = chat();
      await expect(phone('git:stage', { chatId: id, paths: ['notes'], stage: true })).rejects.toThrow(/no commits yet/);
      await expect(commit(id, ['notes'])).rejects.toThrow(/no commits yet/);
      await expect(commit(id, undefined, true)).rejects.toThrow(/no commits yet/);
      expect(staged()).toEqual([]);
      await pc('git:commit', { chatId: id, message: 'Pier', all: true });
      writeFileSync(at('notes'), 'two\n');
      await commit(id, ['notes']);
      expect(last()).toEqual(['Pier', 'notes']);
    });
  });

  it('may be very many files with long names, more than one command line holds', async () => {
    const long = (n: number) => `pier/${'a-long-name-'.repeat(8)}${n}.txt`;
    const names = Array.from({ length: 1500 }, (_, n) => long(n));
    mkdirSync(at('pier'));
    for (const n of names) writeFileSync(at(n), 'one\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'second');
    for (const n of names) writeFileSync(at(n), 'two, longer\n');
    writeFileSync(at('mine'), 'staged\n');
    git('add', 'mine');
    const id = chat();
    const some = names.slice(0, 1000);
    await phone('git:stage', { chatId: id, paths: some, stage: true });
    expect(staged()).toHaveLength(1001);
    await phone('git:stage', { chatId: id, paths: some, stage: false });
    expect(staged()).toEqual(['M\tmine']);
    await commit(id, names);
    expect(last().slice(1).sort()).toEqual([...names].sort());
    expect(git('status', '--porcelain')).toBe('M  mine\n');
  }, 120_000);

  it('is never a link, a junction or what is behind one', async () => {
    const outside = path.join(tmp, 'outside');
    mkdirSync(outside);
    writeFileSync(path.join(outside, 'plan.txt'), 'word\n');
    symlinkSync(outside, at('pier'), 'junction');
    const row = (p: string) => ({ path: p, origPath: null, index: '?', worktree: '?', untracked: true });
    const of = { cwd: project, refused: async () => null };
    for (const rel of ['pier', 'pier/plan.txt', 'pier/gone.txt'])
      await expect(phonePaths(of, [row(rel)], [rel]), rel).rejects.toThrow();
    const id = chat();
    // However this git lists it.
    for (const { path: rel } of (await gitOps.status(project, null, false)).files) {
      await expect(phone('git:stage', { chatId: id, paths: [rel], stage: true }), rel).rejects.toThrow();
      await expect(commit(id, [rel]), rel).rejects.toThrow();
      await expect(phone('git:discard', { chatId: id, path: rel }), rel).rejects.toThrow();
    }
    await expect(commit(id, undefined, true)).rejects.toThrow();
    expect(staged()).toEqual([]);
    expect(existsSync(path.join(outside, 'plan.txt'))).toBe(true);
  });

  it('is never a file whose real place the app keeps closed', async () => {
    const rows = [{ path: 'notes', origPath: 'mine', index: 'R', worktree: ' ', untracked: false }];
    const closed = (name: string) => ({
      cwd: project,
      refused: async (abs: string) => (path.basename(abs) === name ? 'closed' : null),
    });
    await expect(phonePaths(closed('notes'), rows, ['notes'])).rejects.toThrow(/keeps it closed/);
    await expect(phonePaths(closed('mine'), rows, ['notes'])).rejects.toThrow(/keeps it closed/);
    expect(await phonePaths(closed('other'), rows, ['notes', 'mine'])).toEqual(['notes', 'mine']);
    // An ordinary name, reached through a folder that is really one of keys.
    mkdirSync(at('.ssh'));
    writeFileSync(at('.ssh/config'), 'word\n');
    symlinkSync(at('.ssh'), at('setup'), 'junction');
    const row = { path: 'setup/config', origPath: null, index: '?', worktree: '?', untracked: true };
    await expect(phonePaths(closed('x'), [row], ['setup/config'])).rejects.toThrow(/keeps it closed/);
  });

  it('a folder that came in place of a new file is not thrown away', async () => {
    writeFileSync(at('draft'), 'word\n');
    const id = chat();
    meanwhile = {
      word: 'ls-files',
      does: () => {
        renameSync(at('draft'), at('draft-2'));
        mkdirSync(at('draft'));
        writeFileSync(at('draft/work'), 'word\n');
      },
    };
    await expect(phone('git:discard', { chatId: id, path: 'draft' })).rejects.toThrow(/whole folder/);
    expect(existsSync(at('draft/work'))).toBe(true);
    await phone('git:discard', { chatId: id, path: 'draft-2' });
    expect(existsSync(at('draft-2'))).toBe(false);
  });
});

describe('projects:add', () => {
  it('a phone adds a folder of work, never my home, a drive or a folder of keys; the PC decides for itself', async () => {
    const home = path.join(tmp, 'home');
    for (const d of ['.ssh/sub', '.aws', '.gnupg', '.claude/skills', '.codex', '.gemini/made-up', 'code/pier'])
      mkdirSync(path.join(home, d), { recursive: true });
    vi.stubEnv('USERPROFILE', home);
    vi.stubEnv('HOME', home);
    expect(os.homedir()).toBe(home);
    symlinkSync(path.join(home, '.ssh'), path.join(home, 'code', 'tools'), 'junction');
    const add = (who: typeof pc, dir: string) => who<{ id: number }>('projects:add', { path: dir });
    const count = () => store.listProjects().length;
    const before = count();
    for (const dir of [
      '',
      '.ssh',
      '.ssh/sub',
      '.aws',
      '.gnupg',
      '.claude',
      '.claude/skills',
      '.codex',
      '.gemini/made-up',
      'code/tools',
    ])
      await expect(add(phone, path.join(home, dir)), dir).rejects.toThrow(/on your computer/);
    await expect(add(phone, tmp), 'what my home is in').rejects.toThrow(/on your computer/);
    await expect(add(phone, path.parse(home).root)).rejects.toThrow();
    expect(count()).toBe(before);
    await add(phone, path.join(home, 'code', 'pier'));
    await add(pc, path.join(home, '.claude', 'skills'));
    await add(pc, path.join(home, '.claude'));
    await add(pc, path.join(home, '.codex'));
    expect(count()).toBe(before + 4);
  });
});

describe('a chat that was put away', () => {
  /** The link as the app makes it: this store, and the handlers above. */
  const link = () => {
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
    const device = service.devices.pair('Test phone').device.id;
    service.devices.setApproveRemote(device, true);
    return async (method: string, route: string, body: unknown = {}) => {
      const r = await service.core.handle(device, {
        method,
        path: `/api/v1/${route}`.split('?')[0]!,
        query: Object.fromEntries(new URLSearchParams(route.split('?')[1] ?? '')),
        json: () => Promise.resolve(body),
      });
      return { status: r.status, ...(r.body as { code?: string; error?: string }) };
    };
  };
  const calls = (id: number): [string, string, unknown?][] => [
    ['GET', `chats/${id}/undo`],
    ['GET', `chats/${id}/undo/plan?turn=1`],
    ['POST', `chats/${id}/undo`, { how: 'undoTo', turn: 1, seen: 'x', also: [], clientId: 'c' }],
    ['GET', `chats/${id}/messages`],
    ['POST', `chats/${id}/send`, { text: 'go on', clientId: 'd' }],
    ['POST', `chats/${id}/permission`, { requestId: 'r', allow: true }],
    ['GET', `chats/${id}/files?scope=workspace`],
    ['GET', `chats/${id}/changes`],
    ['GET', `attachments/w${id}.${Buffer.from('notes').toString('base64url')}`],
  ];

  it('is closed to a phone in every call, itself or with its project, and says what to do', async () => {
    const ask = link();
    const own = path.join(tmp, 'own-copy');
    mkdirSync(own);
    writeFileSync(path.join(own, 'notes'), 'word');
    const plain = store.createChat(projectId, 'Docks', 'claude').id;
    const copy = store.createChat(projectId, 'Cranes', 'claude').id;
    // One with a folder of its own never asked for its project.
    db.prepare('UPDATE chats SET worktree_path = ? WHERE id = ?').run(own, copy);
    for (const id of [plain, copy])
      for (const [method, route, body] of calls(id))
        expect((await ask(method, route, body)).code, route).not.toBe('archived');
    expect((await ask('GET', `chats/${copy}/messages`)).status).toBe(200);

    store.archiveChat(plain);
    for (const [method, route, body] of calls(plain)) {
      const r = await ask(method, route, body);
      expect.soft(r, route).toMatchObject({ status: 409, code: 'archived' });
      expect.soft(r.error, route).toContain('Archived chats');
    }
    store.removeProject(projectId);
    for (const [method, route, body] of calls(copy)) {
      const r = await ask(method, route, body);
      expect.soft(r, route).toMatchObject({ status: 409, code: 'archived' });
      expect.soft(r.error, route).toContain('project was removed');
    }
    // Stopping its AI is always possible.
    expect((await ask('POST', `chats/${copy}/stop`)).status).toBe(200);
  });
});
