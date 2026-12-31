// A chat whose plan ran out moves to another account: the old limit, and the wait for it to be back, stay behind.
// Through the app's real handlers, chat manager and database; the models and their plans are stand-ins.
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Chat, ChatTrouble, PlanUsage, Result, Team } from '../../electron/shared/types';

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
import { ChatManager } from '../../electron/chat/manager';
import type { CrewLink } from '../../electron/chat/crew';
import { Reminders } from '../../electron/chat/reminders';
import { registerIpc, type IpcDeps } from '../../electron/ipc/handlers';
import type { Logger } from '../../electron/log';
import { FakeProvider } from '../../electron/providers/fake';
import { PLAN_EMPTY_KEY } from '../../electron/settings';
import { goOnText } from '../../electron/shared/trouble';
import { Attachments } from '../../electron/store/attachments';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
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

const HOUR = 3_600_000;
const plan = (usedPercent: number, hours: number): PlanUsage => ({
  available: true,
  plan: 'max',
  windows: [
    {
      id: 'five_hour',
      label: '5-hour window',
      usedPercent,
      resetsAt: new Date(Date.now() + hours * HOUR).toISOString(),
    },
  ],
  note: null,
  checkedAt: Date.now(),
});

let tmp: string;
let db: DatabaseSync;
let store: Store;
let history: History;
let claude: FakeProvider;
let manager: ChatManager;
let reminders: Reminders;
let crew: CrewLink;
let ipc: ReturnType<typeof registerIpc>;
let projectId: number;
let chatId: number;
/** Every account's plan as it reads now: the first account's is used up, Work's isn't. */
let read: (configDir: string | null) => Promise<PlanUsage>;

const pc = async <T>(channel: string, input: unknown): Promise<T> => {
  const r = (await desktop.get(channel)!({ senderFrame: { url: 'app://test' } }, input)) as Result<T>;
  if (!r.ok) throw new Error(r.error);
  return r.data;
};
const usedUp = (on: boolean) => {
  process.env.SWITCHBOARD_FAKE_FULL_PLAN = on ? 'claude' : '';
};
const trouble = (id = chatId) => pc<ChatTrouble | null>('chats:trouble', { chatId: id });
const toWork = (id = chatId) => pc<Chat>('chats:switchTo', { chatId: id, provider: 'claude', claudeAccount: 'work' });
const waits = (id = chatId) => reminders.pending(id).map((r) => r.text);
const texts = (id = chatId) => history.messages(id).map((m) => `${m.author}/${m.kind}: ${m.text}`);
const list = (id = chatId) => crew.tools!.list(id);
const idle = (id = chatId) => vi.waitFor(() => expect(manager.isBusy(id)).toBe(false), { timeout: 5000 });
/** Lets what runs after a turn's end finish. */
const settle = () => new Promise((r) => setTimeout(r, 30));
async function runOut(id = chatId) {
  usedUp(true);
  manager.send(id, 'simulate usage limit');
  await idle(id);
  await settle();
  expect(texts(id).at(-1)).toContain('app/error: You');
}
const LIMIT = 'its last turn stopped on a usage limit';

beforeEach(() => {
  desktop.clear();
  tmp = mkdtempSync(path.join(os.tmpdir(), 'np-limit-switch-'));
  for (const d of ['harbor', 'vault']) mkdirSync(path.join(tmp, d));
  db = openDatabase(path.join(tmp, 'db.sqlite'));
  store = new Store(db);
  history = new History(db);
  reminders = new Reminders(db);
  claude = new FakeProvider('claude');
  read = async (dir) => (dir ? plan(20, 1) : plan(100, 3));
  claude.planUsage = (_age, dir = null) => read(dir);
  crew = partly<CrewLink>({ assistantChatId: null, tools: undefined, turnEnded: undefined });
  const accounts = new ClaudeAccounts(store, path.join(tmp, 'accounts'));
  accounts.add('Work');
  const codexAccounts = new CodexAccounts(store, path.join(tmp, 'codex'));
  manager = new ChatManager({
    store,
    history,
    providers: { claude, codex: new FakeProvider('codex') },
    reviewDiff: async () => '',
    preamble: () => '',
    log,
    denyRules: () => [],
    emit: () => undefined,
    notify: () => undefined,
    // As electron/main.ts does.
    onTurnEnded: (id, stopped) => crew.turnEnded?.(id, stopped),
    claudeConfigDir: (c) => accounts.configDir(c.claudeAccount),
  });
  projectId = store.addProject(path.join(tmp, 'harbor'), 'Harbor').id;
  chatId = store.createChat(projectId, 'Docks', 'claude').id;
  ipc = registerIpc(
    partly<IpcDeps>({
      db,
      store,
      history,
      folders: new ChatFolders({
        root: path.join(tmp, 'vault'),
        store,
        history,
        attachments: new Attachments(db),
        log,
      }),
      log,
      chats: manager,
      crew,
      claudeAccounts: accounts,
      codexAccounts,
      vault: { root: path.join(tmp, 'vault'), writeHome: () => undefined } as never,
      isTrustedSender: () => true,
      window: () => null,
      remoteCalls: undefined,
      recordOpenForTests: () => undefined,
      saveDirForTests: null,
      info: { userData: path.join(tmp, 'data') } as never,
      skills: () => [],
      fixedDenyRules: [],
      locks: undefined,
      crewPlanWaitMs: 2000,
      tickMs: HOUR,
    }),
  );
});

afterEach(async () => {
  delete process.env.SWITCHBOARD_FAKE_FULL_PLAN;
  manager.closeAll();
  await settle();
  ipc?.dispose();
  db.close();
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
});

describe('a chat moved to another account after its plan ran out', () => {
  it('has no old limit and no old wait, keeps what was said, and sends nothing by itself', async () => {
    await runOut();
    expect(await trouble()).toMatchObject({ kind: 'plan', goesOn: null });
    expect((await pc<ChatTrouble>('chats:waitForPlan', { chatId })).goesOn).not.toBeNull();
    expect(await list()).toContain(LIMIT);
    reminders.add(chatId, 'Check the build', 30, new Date(), true);
    reminders.add(chatId, goOnText('Set by the chat'), 30);
    const before = texts();
    const sessions = claude.sessions.length;

    await toWork();
    await settle();
    expect(await trouble()).toBeNull();
    expect(await list()).not.toContain(LIMIT);
    // Mine and the chat's own others stay.
    expect(waits()).toEqual(['Check the build', goOnText('Set by the chat')]);
    expect(texts().slice(0, before.length)).toEqual(before);
    expect(texts().slice(before.length)).toEqual([
      'app/note: Switched to another Claude account, which reads this chat with your next message.',
      'app/note: It no longer waits for the old plan to come back. Send a message or try again to go on.',
    ]);
    expect(claude.sessions).toHaveLength(sessions);
  });

  it('stays clear after a restart: it is in the chat, not only in memory', async () => {
    await runOut();
    await toWork();
    const again = new History(db).latest(chatId, 1)[0]!;
    expect(again).toMatchObject({ author: 'app', kind: 'note' });
  });

  it('says a limit of the new account, which then waits for that one', async () => {
    await runOut();
    await pc('chats:waitForPlan', { chatId });
    const [old] = reminders.pending(chatId);
    await toWork();
    read = async (dir) => (dir ? plan(100, 5) : plan(100, 3));
    await pc('chats:retry', { chatId });
    await idle();
    const t = await trouble();
    expect(t).toMatchObject({ kind: 'plan', goesOn: null });
    expect(t!.backAt! - Date.now()).toBeGreaterThan(4.9 * HOUR);
    expect(await list()).toContain(LIMIT);
    const set = await pc<ChatTrouble>('chats:waitForPlan', { chatId });
    expect(set.goesOn!.at).toBeGreaterThan(old!.dueAt + HOUR);
    expect(waits()).toHaveLength(1);
  });

  it('switched and tried again, the new account answers my message once', async () => {
    await runOut();
    await pc('chats:waitForPlan', { chatId });
    await toWork();
    usedUp(false);
    await pc('chats:retry', { chatId });
    await idle();
    await settle();
    expect(texts()).toEqual([
      'the user/text: simulate usage limit',
      'claude/text: Echo from claude: simulate usage limit',
    ]);
    expect(claude.sessions.at(-1)!.opts.configDir).toBe(path.join(tmp, 'accounts', 'work'));
    expect(waits()).toEqual([]);
    expect(await trouble()).toBeNull();
  });

  it('works the same for a move to another AI', async () => {
    await runOut();
    await pc('chats:waitForPlan', { chatId });
    await pc('chats:switchTo', { chatId, provider: 'codex' });
    expect(waits()).toEqual([]);
    expect(await trouble()).toBeNull();
  });

  it('works for a lead and for a builder, and leaves the other alone', async () => {
    const builder = store.createChat(projectId, 'Cranes', 'claude').id;
    await pc('teams:create', {
      projectId,
      lead: { chatId },
      builders: [{ chatId: builder }],
      ideas: false,
    });
    await runOut();
    await runOut(builder);
    for (const id of [chatId, builder]) await pc('chats:waitForPlan', { chatId: id });
    await toWork(builder);
    expect([waits(builder), await trouble(builder)]).toEqual([[], null]);
    expect(waits()).toHaveLength(1);
    expect((await list()).split(LIMIT)).toHaveLength(2);
    await toWork();
    expect([waits(), await trouble()]).toEqual([[], null]);
    expect(await list()).not.toContain(LIMIT);
    const [now] = await pc<Team[]>('teams:list', undefined);
    expect(now).toMatchObject({ leadChatId: chatId, builders: [builder] });
  });
});

describe('what leaves the limit and the wait as they are', () => {
  it('a switch that is refused, and one to the account it is on', async () => {
    await runOut();
    await pc('chats:waitForPlan', { chatId });
    const before = [texts(), waits()];
    await expect(pc('chats:switchTo', { chatId, provider: 'claude', claudeAccount: 'gone' })).rejects.toThrow(
      "isn't in Settings",
    );
    await expect(pc('chats:switchTo', { chatId, provider: 'gemini' })).rejects.toThrow();
    await pc('chats:switchTo', { chatId, provider: 'claude', claudeAccount: null });
    await settle();
    expect([texts(), waits()]).toEqual(before);
    expect(await trouble()).toMatchObject({ kind: 'plan', goesOn: expect.anything() });
    expect(await list()).toContain(LIMIT);
  });

  it('a session that is only closed: after an hour of rest the chat still goes on when the plan is back', async () => {
    await runOut();
    await pc('chats:waitForPlan', { chatId });
    manager.applySettings();
    await settle();
    expect(waits()).toHaveLength(1);
  });
});

describe('a plan that is still being read when the chat is switched', () => {
  /** Holds the first account's reading back until it is let go. */
  const slow = () => {
    let go!: () => void;
    let asked!: () => void;
    const held = new Promise<void>((r) => (go = r));
    const reading = new Promise<void>((r) => (asked = r));
    read = async (dir) => {
      if (dir) return plan(20, 1);
      asked();
      await held;
      return plan(100, 3);
    };
    return { go, reading };
  };

  it('is not shown as the new one, and sets no wait', async () => {
    await runOut();
    const s = slow();
    const shown = trouble();
    const waiting = pc('chats:waitForPlan', { chatId });
    await s.reading;
    await toWork();
    s.go();
    expect(await shown).toBeNull();
    expect(await waiting).toBeNull();
    expect(waits()).toEqual([]);
  });

  it('sets no wait after the turn that ran out either, with "Go on by itself" picked', async () => {
    store.setSetting(PLAN_EMPTY_KEY, 'wait');
    const s = slow();
    usedUp(true);
    manager.send(chatId, 'simulate usage limit');
    await s.reading;
    await idle();
    await toWork();
    s.go();
    await settle();
    expect(waits()).toEqual([]);
  });

  it('list_chats says who answers now', async () => {
    await runOut();
    const s = slow();
    const said = list();
    await s.reading;
    await toWork();
    s.go();
    expect(await said).toContain('Claude (Work)');
    expect(await said).not.toContain(LIMIT);
  });

  it('asked twice at once, the chat waits once', async () => {
    await runOut();
    await Promise.all([1, 2].map(() => pc('chats:waitForPlan', { chatId })));
    expect(waits()).toHaveLength(1);
  });

  it('what the old session still sends is not heard', async () => {
    await runOut();
    const old = claude.sessions.at(-1)!;
    await toWork();
    old.opts.onEvent({ kind: 'error', message: "You've hit your usage limit." });
    old.opts.onEvent({ kind: 'session', providerSessionId: 'old-session' });
    expect(await trouble()).toBeNull();
    expect(history.getProviderSession(chatId, 'claude')).toBeNull();
  });
});
