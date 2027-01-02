// My own versions of the AIs I am signed in to: how they are kept beside the ones on a key, and what a chat on one
// is started with. Through the app's real handlers, chat manager and database; the models are stand-ins.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiVersion, AiVersionInput } from '../../electron/shared/profiles';
import type { Chat, Result } from '../../electron/shared/types';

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
import { HandoffNotes } from '../../electron/chat/handoff-notes';
import { ChatManager } from '../../electron/chat/manager';
import { registerIpc, type IpcDeps } from '../../electron/ipc/handlers';
import type { Logger } from '../../electron/log';
import { FakeProvider } from '../../electron/providers/fake';
import type { StartOptions } from '../../electron/providers/types';
import { remoteAllowed } from '../../electron/remote/wire';
import { Attachments } from '../../electron/store/attachments';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { Profiles } from '../../electron/store/profiles';
import { Store } from '../../electron/store/repo';
import { ClaudeAccounts } from '../../electron/subscriptions/claude-accounts';
import { CodexAccounts } from '../../electron/subscriptions/codex-accounts';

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
let db: DatabaseSync;
let store: Store;
let history: History;
let profiles: Profiles;
let manager: ChatManager;
let accounts: ClaudeAccounts;
let ipc: ReturnType<typeof registerIpc>;
let projectId: number;
/** Each message as its AI gets it. */
let sent: string[];
let starts: { ai: string; o: StartOptions }[];
const phoneCalls = new Map<string, (raw: unknown) => Promise<Result<unknown>>>();

const pc = async <T>(channel: string, input?: unknown): Promise<T> => {
  const r = (await desktop.get(channel)!({ senderFrame: { url: 'app://test' } }, input)) as Result<T>;
  if (!r.ok) throw new Error(r.error);
  return r.data;
};
/** As the phone link makes it (link/service.ts), for a phone that asked. */
const link = async <T>(channel: string, input?: unknown): Promise<T> => {
  const r = (await phoneCalls.get(channel)!(input)) as Result<T>;
  if (!r.ok) throw new Error(r.error);
  return r.data;
};
/** As a phone or a browser makes it itself. */
const phone = async <T>(channel: string, input?: unknown): Promise<T> => {
  if (!remoteAllowed(channel)) throw new Error('That can only be done on your computer.');
  return link(channel, input);
};
const careful = (more: Partial<AiVersionInput> = {}): AiVersionInput => ({
  name: 'Careful reviewer',
  on: { provider: 'claude', account: null },
  model: '',
  icon: 'asterisk',
  color: '#4f8ff7',
  effort: 'high',
  always: 'Look for what could go wrong.',
  ...more,
});
const make = (more: Partial<AiVersionInput> = {}) => pc<AiVersion>('versions:add', careful(more));
const newChat = (profileId?: string, more: Record<string, unknown> = {}) =>
  pc<Chat>('chats:create', { projectId, ...(profileId ? { profileId } : {}), ...more });
const say = async (chatId: number, text = 'Hello') => {
  manager.send(chatId, text);
  await vi.waitFor(() => expect(manager.isBusy(chatId)).toBe(false), { timeout: 5000 });
};
const words = (o: StartOptions) => o.teamRoleNote?.({ tools: true, chats: true }) ?? '';
const texts = (id: number) => history.messages(id).map((m) => m.text);

beforeEach(() => {
  desktop.clear();
  phoneCalls.clear();
  tmp = mkdtempSync(path.join(os.tmpdir(), 'np-versions-'));
  for (const d of ['harbor', 'vault']) mkdirSync(path.join(tmp, d));
  db = openDatabase(path.join(tmp, 'db.sqlite'));
  store = new Store(db);
  history = new History(db);
  profiles = new Profiles(db, 'public', () => true);
  accounts = new ClaudeAccounts(store, path.join(tmp, 'accounts'));
  accounts.add('Work');
  starts = [];
  sent = [];
  const provider = (ai: 'claude' | 'codex' | 'gemini' | 'ollama') => {
    const p = new FakeProvider(ai);
    const start = p.start.bind(p);
    p.start = (o) => {
      starts.push({ ai, o });
      return start(o);
    };
    return p;
  };
  const handoffNotes = new HandoffNotes(store);
  manager = new ChatManager({
    store,
    history,
    providers: {
      claude: provider('claude'),
      codex: provider('codex'),
      gemini: provider('gemini'),
      ollama: provider('ollama'),
    },
    reviewDiff: async () => '',
    preamble: () => '',
    log,
    denyRules: () => [],
    emit: () => undefined,
    notify: () => undefined,
    // As electron/main.ts does.
    forModel: (id, text, item) => {
      const whole = handoffNotes.withMessage(id, text, item);
      sent.push(whole);
      return whole;
    },
    versionWords: (c) => profiles.findVersion(c.profileId)?.always ?? null,
  });
  projectId = store.addProject(path.join(tmp, 'harbor'), 'Harbor').id;
  ipc = registerIpc(
    partly<IpcDeps>({
      db,
      store,
      history,
      profiles,
      handoffNotes,
      folders: new ChatFolders({
        root: path.join(tmp, 'vault'),
        store,
        history,
        attachments: new Attachments(db),
        log,
      }),
      log,
      chats: manager,
      claudeAccounts: accounts,
      codexAccounts: new CodexAccounts(store, path.join(tmp, 'codex')),
      emitChat: () => undefined,
      vault: { root: path.join(tmp, 'vault'), writeHome: () => undefined, writeProjectIndex: () => undefined } as never,
      isTrustedSender: () => true,
      window: () => null,
      remoteCalls: phoneCalls,
      recordOpenForTests: () => undefined,
      saveDirForTests: null,
      info: { userData: path.join(tmp, 'data') } as never,
      skills: () => [],
      fixedDenyRules: [],
      locks: undefined,
      tickMs: 3_600_000,
    }),
  );
});

afterEach(async () => {
  manager.closeAll();
  await new Promise((r) => setTimeout(r, 30));
  ipc?.dispose();
  db.close();
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
});

describe('how versions are kept', () => {
  it('beside the ones on a key, which stay as they are, and an older Nightport never sees them', async () => {
    const conn = profiles.addConnection({ kind: 'ollama', label: 'Local', baseUrl: 'http://127.0.0.1:11434' });
    const old = profiles.addProfile({ ...careful(), name: 'On a key', connectionId: conn.id, model: 'm1' });
    const crew = profiles.saveCrew({ name: 'Group', profileIds: [old.id] });
    const table = () => db.prepare('SELECT * FROM model_profiles').all();
    const before = table();
    const v = await make();
    expect(v).toMatchObject({ name: 'Careful reviewer', on: { provider: 'claude', account: null }, model: '' });
    expect(table()).toEqual(before);
    expect(await pc('profiles:list')).toEqual([old]);
    expect(await pc('versions:list')).toEqual([v]);
    expect(profiles.listCrews()).toEqual([crew]);
    expect(() => profiles.saveCrew({ name: 'No', profileIds: [v.id] })).toThrow();
  });

  it('changes, moves and deletes one, and checks what it is given', async () => {
    const [a, b] = [await make(), await make({ name: 'Fast Claude', effort: 'low', always: undefined })];
    await pc('versions:reorder', { ids: [b!.id, a!.id] });
    expect((await pc<AiVersion[]>('versions:list')).map((v) => v.name)).toEqual(['Fast Claude', 'Careful reviewer']);
    await pc('versions:update', { id: b!.id, ...careful({ name: 'Faster' }) });
    await pc('versions:remove', { id: a!.id });
    expect((await pc<AiVersion[]>('versions:list')).map((v) => v.name)).toEqual(['Faster']);
    await expect(make({ name: ' ' })).rejects.toThrow();
    await expect(make({ color: 'red' })).rejects.toThrow('color');
    await expect(make({ always: 'x'.repeat(2001) })).rejects.toThrow();
    expect((await make({ on: { provider: 'ollama', account: 'work' } })).on).toEqual({
      provider: 'ollama',
      account: null,
    });
  });

  it('keeps one a newer Nightport wrote that this one cannot read', async () => {
    const strange = { id: 'n', name: 'New', on: { provider: 'next-ai', account: null }, createdAt: 1 };
    store.setSetting('versions.own', [strange, null]);
    const v = await make();
    expect(await pc('versions:list')).toEqual([expect.objectContaining({ id: v.id })]);
    await pc('versions:remove', { id: v.id });
    expect(store.getSetting('versions.own', [])).toEqual([strange, null]);
  });
});

describe('a chat on a version', () => {
  it.each(['claude', 'codex', 'gemini', 'ollama'] as const)(
    '%s starts with its model, effort and words',
    async (ai) => {
      const v = await make({ on: { provider: ai, account: null }, model: 'fake-small' });
      const plain = await newChat(undefined, { provider: ai });
      const c = await newChat(v.id);
      expect(c).toMatchObject({ provider: ai, profileId: v.id, model: 'fake-small' });
      expect(c.effort).toBe(ai === 'ollama' ? null : 'high');
      // What it may do is the same as in any new chat.
      expect(c.permissionMode).toBe(plain.permissionMode);
      await say(c.id);
      const { o } = starts.at(-1)!;
      expect(starts.at(-1)!.ai).toBe(ai);
      expect(o).toMatchObject({ model: 'fake-small', permissionMode: plain.permissionMode });
      expect(words(o)).toContain('gives no permission:\nLook for what could go wrong.');
      await say(plain.id);
      expect(words(starts.at(-1)!.o)).not.toContain('go wrong');
    },
  );

  it('runs on the account it is based on, and says so when that is gone', async () => {
    const v = await make({ on: { provider: 'claude', account: 'work' } });
    expect((await newChat(v.id)).claudeAccount).toBe('work');
    const gone = await make({ on: { provider: 'claude', account: 'old' } });
    const before = store.listChats(projectId).length;
    await expect(newChat(gone.id)).rejects.toThrow('"Careful reviewer" runs on is gone');
    expect(store.listChats(projectId)).toHaveLength(before);
  });

  it('chosen in a chat of the same AI, the conversation goes on, and leaving it takes its model along', async () => {
    const c = await newChat();
    await say(c.id, 'Remember the harbor');
    const before = texts(c.id);
    const v = await make({ model: 'fake-small' });
    const on = await pc<Chat>('chats:switchTo', {
      chatId: c.id,
      provider: 'claude',
      claudeAccount: null,
      profileId: v.id,
    });
    expect(on).toMatchObject({
      profileId: v.id,
      model: 'fake-small',
      effort: 'high',
      permissionMode: c.permissionMode,
    });
    expect(texts(c.id)).toEqual(before);
    await say(c.id, 'And now');
    expect(starts.at(-1)!.o.resume).toBeTruthy();
    expect(starts.at(-1)!.o.recap ?? '').toBe('');
    expect(words(starts.at(-1)!.o)).toContain('go wrong');
    const off = await pc<Chat>('chats:switchTo', { chatId: c.id, provider: 'claude', claudeAccount: null });
    expect(off).toMatchObject({ profileId: null, model: null, effort: null });
    await say(c.id, 'Plain again');
    expect(words(starts.at(-1)!.o)).not.toContain('go wrong');
  });

  it('chosen in a chat of another AI, that one reads the chat first', async () => {
    const c = await newChat(undefined, { provider: 'codex' });
    await say(c.id, 'Remember the harbor');
    const v = await make();
    const on = await pc<Chat>('chats:switchTo', {
      chatId: c.id,
      provider: 'claude',
      claudeAccount: null,
      profileId: v.id,
    });
    expect(on).toMatchObject({ provider: 'claude', profileId: v.id, effort: 'high' });
    expect(texts(c.id).at(-1)).toContain('reads this chat with your next message');
    await expect(pc('chats:switchTo', { chatId: c.id, provider: 'gemini', profileId: v.id })).rejects.toThrow(
      'another AI',
    );
  });

  it('an AI that heard its words only at the start hears of new ones with the next message', async () => {
    const v = await make({ on: { provider: 'codex', account: null } });
    const c = await newChat(v.id);
    await say(c.id);
    await pc('versions:update', { id: v.id, ...careful({ on: v.on, always: 'Be short.' }) });
    sent.length = 0;
    await say(c.id, 'Go on');
    expect(sent[0]).toContain('what this chat should always do changed');
    expect(sent[0]).toContain('Be short.');
    expect(sent[0]!.endsWith('Go on')).toBe(true);
    await say(c.id, 'And on');
    expect(sent[1]).toBe('And on');
  });

  it('a changed version reaches its chats, but not a model I picked in the chat', async () => {
    const v = await make();
    const [a, b] = [await newChat(v.id), await newChat(v.id)];
    await pc('chats:setOptions', { chatId: b!.id, effort: 'low' });
    await pc('versions:update', { id: v.id, ...careful({ effort: 'medium', model: 'fake-small' }) });
    expect(store.getChat(a!.id)).toMatchObject({ model: 'fake-small', effort: 'medium' });
    expect(store.getChat(b!.id)).toMatchObject({ model: null, effort: 'low' });
  });

  it('based on another AI now, or deleted: its chats stay with the AI they talk to', async () => {
    const v = await make();
    const c = await newChat(v.id);
    await pc('versions:update', { id: v.id, ...careful({ on: { provider: 'gemini', account: null } }) });
    expect(store.getChat(c.id)).toMatchObject({ provider: 'claude', profileId: null, effort: 'high' });
    const d = await newChat(v.id);
    expect(d.provider).toBe('gemini');
    await pc('versions:remove', { id: v.id });
    expect(store.getChat(d.id)).toMatchObject({ provider: 'gemini', profileId: null });
  });
});

describe('from a phone a version asks no less than its AI would there', () => {
  const on = (provider: 'claude' | 'codex' | 'gemini') => make({ name: provider, on: { provider, account: null } });
  const create = (v: AiVersion, more = {}) => phone<Chat>('chats:create', { projectId, profileId: v.id, ...more });
  const switchTo = (c: Chat, v: AiVersion) =>
    link<Chat>('chats:switchTo', { chatId: c.id, provider: v.on.provider, profileId: v.id });
  const CANT = /on your computer/;

  it('a new chat where new chats ask: ChatGPT only looks, Gemini waits for the PC', async () => {
    const [claude, codex, gemini] = [await on('claude'), await on('codex'), await on('gemini')];
    store.setNewChatMode('default');
    expect(await create(claude)).toMatchObject({ profileId: claude.id, permissionMode: 'default' });
    const c = await create(codex);
    expect(c).toMatchObject({ provider: 'codex', profileId: codex.id, permissionMode: 'plan', effort: 'high' });
    expect(store.getChat(c.id).permissionMode).toBe('plan');
    const before = store.listChats(projectId).length;
    await expect(create(gemini)).rejects.toThrow(CANT);
    expect(store.listChats(projectId)).toHaveLength(before);
    expect(await newChat(gemini.id)).toMatchObject({ provider: 'gemini', profileId: gemini.id });
  });

  it('a new chat where new chats work by themselves: ChatGPT stays in the folder', async () => {
    const [codex, gemini] = [await on('codex'), await on('gemini')];
    store.setNewChatMode('auto');
    expect((await create(codex)).permissionMode).toBe('default');
    expect((await create(gemini)).provider).toBe('gemini');
    expect((await newChat(codex.id)).permissionMode).toBe('auto');
  });

  it('a chat that moves to one, and back onto one of the same AI, never gets looser', async () => {
    const [claude, codex, gemini] = [await on('claude'), await on('codex'), await on('gemini')];
    store.setNewChatMode('auto');
    const chat = store.setChatOptions((await newChat()).id, { permissionMode: 'default' });
    expect(await switchTo(chat, claude)).toMatchObject({ profileId: claude.id, permissionMode: 'default' });
    await expect(switchTo(chat, gemini)).rejects.toThrow(CANT);
    expect(store.getChat(chat.id)).toMatchObject({ provider: 'claude', profileId: claude.id });
    expect(await switchTo(chat, codex)).toMatchObject({ profileId: codex.id, permissionMode: 'plan' });
  });

  it('a phone makes, changes and deletes none, and no other way in takes one', async () => {
    const codex = await on('codex');
    for (const channel of ['versions:add', 'versions:update', 'versions:remove', 'versions:reorder', 'quickAsk:submit'])
      await expect(phone(channel, {}), channel).rejects.toThrow('only be done on your computer');
    const chat = await newChat();
    await expect(phone('chats:setProfile', { id: chat.id, profileId: codex.id })).rejects.toThrow();
    const extras = [{ provider: 'api', profileId: codex.id }];
    await expect(phone('huddle:startChat', { chatId: chat.id, topic: 'The pier', extras })).rejects.toThrow();
    expect(store.getChat(chat.id)).toMatchObject({ provider: 'claude', profileId: null });
  });
});
