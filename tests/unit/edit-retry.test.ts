import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { ChatManager, recapOf } from '../../electron/chat/manager';
import { LeadNews } from '../../electron/chat/project-lead';
import type { Logger } from '../../electron/log';
import { FakeProvider } from '../../electron/providers/fake';
import type { UiEvent } from '../../electron/shared/types';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { Store, UserError } from '../../electron/store/repo';

// Editing a message I sent, and retrying a reply: the chat goes back to before that message, the
// model's memory goes back with it (Claude by forking at its last reply, others by a recap), and the
// message goes again.

const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };
let db: DatabaseSync;
let store: Store;
let history: History;
let claude: FakeProvider;
let codex: FakeProvider;
let manager: ChatManager;
let events: UiEvent[];
let projectId: number;
let chatId: number;

beforeEach(() => {
  db = openDatabase(':memory:');
  store = new Store(db);
  history = new History(db);
  claude = new FakeProvider('claude');
  codex = new FakeProvider('codex');
  events = [];
  manager = new ChatManager({
    store,
    history,
    providers: { claude, codex },
    reviewDiff: async () => '',
    preamble: () => '',
    log,
    denyRules: () => [],
    emit: (_id, e) => events.push(e),
    notify: () => undefined,
  });
  projectId = store.addProject('C:\\code\\demo', 'demo').id;
  chatId = store.createChat(projectId, 'Test chat', 'claude').id;
});

afterEach(() => {
  manager.closeAll();
  db.close();
});

const idle = (id = chatId) => vi.waitFor(() => expect(manager.isBusy(id)).toBe(false), { timeout: 5000 });
const texts = (id = chatId) =>
  manager.snapshot(id).items.map((i) => (i.type === 'message' ? `${i.author}: ${i.text}` : `tool: ${i.tool}`));
async function turn(text: string, id = chatId) {
  manager.send(id, text);
  await idle(id);
}

describe('edit and resend', () => {
  it('replaces my message and everything after it, and Claude forks at its reply before it', async () => {
    await turn('one');
    await turn('two');
    await turn('three');
    const two = manager.snapshot(chatId).items.find((i) => i.type === 'message' && i.text === 'two')!;
    const replyToOne = manager
      .snapshot(chatId)
      .items.find((i) => i.type === 'message' && i.author === 'claude' && i.text.endsWith('one'))!;
    const sessionBefore = history.getProviderSession(chatId, 'claude');
    manager.editAndResend(chatId, two.id, 'two, better');
    await idle();
    expect(texts()).toEqual([
      `${'affluent'}: one`,
      'claude: Echo from claude: one',
      `${'affluent'}: two, better`,
      'claude: Echo from claude: two, better',
    ]);
    const fresh = claude.sessions.at(-1)!;
    expect(fresh.opts.resume).toBe(sessionBefore);
    expect(fresh.opts.resumeAt).toBe(replyToOne.type === 'message' && replyToOne.providerMessageId);
    expect(fresh.opts.recap).toBeUndefined();
    expect(events.some((e) => e.kind === 'cut')).toBe(true);
  });

  it('starts Claude afresh for my first message, and recaps a reply from before its current session', async () => {
    await turn('one');
    await turn('two');
    const one = manager.snapshot(chatId).items.find((i) => i.type === 'message' && i.text === 'one')!;
    manager.editAndResend(chatId, one.id, 'one again');
    await idle();
    expect(claude.sessions.at(-1)!.opts).toMatchObject({ resume: null, resumeAt: null });

    await turn('two again');
    await turn('three');
    // Its reply to "two again" came from this session: it forks there.
    const three = manager.snapshot(chatId).items.find((i) => i.type === 'message' && i.text === 'three')!;
    manager.editAndResend(chatId, three.id, 'three again');
    await idle();
    expect(claude.sessions.at(-1)!.opts.resumeAt).toBeTruthy();

    // Its reply to "one again" is from before that fork: a new session with the chat so far instead.
    const twoAgain = manager.snapshot(chatId).items.find((i) => i.type === 'message' && i.text === 'two again')!;
    manager.editAndResend(chatId, twoAgain.id, 'two, third try');
    await idle();
    const fresh = claude.sessions.at(-1)!.opts;
    expect(fresh).toMatchObject({ resume: null, resumeAt: null });
    expect(fresh.recap).toContain('the user: one again');
    expect(fresh.recap).not.toContain('two again');
  });

  it('gives Codex a new session with the chat so far', async () => {
    const c = store.createChat(projectId, 'Plan', 'codex').id;
    await turn('first idea', c);
    await turn('second idea', c);
    const second = manager.snapshot(c).items.find((i) => i.type === 'message' && i.text === 'second idea')!;
    manager.editAndResend(c, second.id, 'a better second idea');
    await idle(c);
    const fresh = codex.sessions.at(-1)!;
    expect(fresh.opts.resume).toBeNull();
    expect(fresh.opts.recap).toContain('the user: first idea');
    expect(fresh.opts.recap).toContain('You: Echo from codex: first idea');
    expect(fresh.opts.recap).not.toContain('second idea');
  });

  it("refuses while the model works, and for a message that isn't mine", async () => {
    await turn('one');
    const reply = manager.snapshot(chatId).items.find((i) => i.type === 'message' && i.author === 'claude')!;
    expect(() => manager.editAndResend(chatId, reply.id, 'x')).toThrow('Only a message you sent');
    manager.send(chatId, 'slow please');
    const mine = manager.snapshot(chatId).items.find((i) => i.type === 'message' && i.text === 'one')!;
    expect(() => manager.editAndResend(chatId, mine.id, 'x')).toThrow(UserError);
    await manager.interrupt(chatId);
    await idle();
  });
});

describe('retry', () => {
  it('sends my last message again in place of the answer it got', async () => {
    await turn('one');
    await turn('two');
    manager.retry(chatId);
    await idle();
    expect(texts()).toEqual([
      `${'affluent'}: one`,
      'claude: Echo from claude: one',
      `${'affluent'}: two`,
      'claude: Echo from claude: two',
    ]);
    expect(claude.sessions.at(-1)!.sent.map((s) => s.text)).toEqual(['two']);
  });

  it("a lead that is asked again hears again what the others finished, and never a local model's words", async () => {
    const boat = store.createChat(projectId, 'Boat', 'codex').id;
    const local = new Set<number>();
    const news = new LeadNews({
      db,
      store,
      others: (id) => (id === chatId ? store.listChats(projectId).filter((c) => c.id !== id) : []),
      busy: (id) => manager.isBusy(id),
      isLocal: (id) => local.has(id),
    });
    manager.closeAll();
    manager = new ChatManager({
      store,
      history,
      providers: { claude, codex },
      reviewDiff: async () => '',
      preamble: () => '',
      log,
      denyRules: () => [],
      emit: () => undefined,
      notify: () => undefined,
      forModel: (id, text, itemId) => [news.take(id, itemId), text].filter(Boolean).join('\n\n'),
      onCut: (id, messageId) => news.cut(id, messageId),
      onModelChanges: (id) => news.modelChanges(id),
    });
    await turn('paint it', boat);
    await turn('how far?');
    const heard = () => claude.sessions.at(-1)!.sent.at(-1)!.text;
    expect(heard()).toContain('"Boat" (ChatGPT): Echo from codex: paint it');
    manager.retry(chatId);
    await idle();
    expect(heard()).toContain('"Boat" (ChatGPT): Echo from codex: paint it');
    await turn('and now?');
    expect(heard()).toBe('and now?');
    // An answer from a model of mine, in a chat I then move to a company's.
    local.add(boat);
    await turn('read my diary', boat);
    manager.switchTo(boat, { provider: 'claude', claudeAccount: null, codexAccount: null, profileId: null });
    local.delete(boat);
    await turn('what else?');
    expect(heard()).toContain('It came from a local model');
    expect(heard()).not.toContain('diary');
  });

  it('says so when there is nothing to retry', () => {
    expect(() => manager.retry(chatId)).toThrow('nothing to retry');
  });
});

describe('the recap', () => {
  it('labels who said what, and keeps the end of a long chat', () => {
    expect(recapOf([])).toBeUndefined();
    const r = recapOf([
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: 'hello' },
    ])!;
    expect(r).toContain('the user: hi\n\nYou: hello');
    const long = recapOf([{ role: 'user', content: 'x'.repeat(70_000) }])!;
    expect(long).toContain('[earlier messages left out]');
    expect(long.length).toBeLessThan(61_000);
  });
});

describe('moving a chat to another AI', () => {
  it('keeps the chat, and the new one gets it as a recap with my next message, once', async () => {
    await turn('one');
    const cost = manager.switchCost(chatId, 'codex');
    expect(cost).toMatchObject({ whole: true, everyMessage: false });
    expect(cost.tokens).toBeGreaterThan(10);
    const c = manager.switchTo(chatId, { provider: 'codex', claudeAccount: null, codexAccount: null, profileId: null });
    expect(c).toMatchObject({ id: chatId, provider: 'codex', model: null, effort: null });
    expect(history.getProviderSession(chatId, 'claude')).toBeNull();
    // Nothing was sent to it yet.
    expect(codex.sessions).toHaveLength(0);
    await turn('two');
    const s = codex.sessions.at(-1)!;
    expect(s.sent.map((x) => x.text)).toEqual(['two']);
    expect(s.opts.resume).toBeNull();
    expect(s.opts.recap).toContain('one');
    expect(s.opts.recap).toContain('Claude (another model): Echo from claude: one');
    expect(s.opts.recap).not.toContain('Switched from');
    expect(texts()).toContain('app: Switched from Claude to ChatGPT, which reads this chat with your next message.');
    await turn('three');
    expect(codex.sessions).toHaveLength(1);
  });

  it('may be held to the loosest way it may work then, whatever new chats start in', () => {
    const to = { claudeAccount: null, codexAccount: null, profileId: null };
    expect(manager.switchTo(chatId, { provider: 'codex', ...to, atMost: 'plan' }).permissionMode).toBe('plan');
    expect(manager.switchTo(chatId, { provider: 'claude', ...to, atMost: 'default' }).permissionMode).toBe('default');
  });

  it("how full the chat was with the last one isn't said of the new one", async () => {
    await turn('one');
    expect(manager.snapshot(chatId).usage.contextUsed).toBeGreaterThan(0);
    events.length = 0;
    const to = { claudeAccount: null, codexAccount: null, profileId: null };
    manager.switchTo(chatId, { provider: 'codex', ...to });
    const { usage } = manager.snapshot(chatId);
    expect(usage).toMatchObject({ contextUsed: null, contextMax: null });
    expect(usage.inputTokens).toBeGreaterThan(0);
    expect(events).toContainEqual({ kind: 'usage', usage });
    // Nor when the chat comes back: that session starts from a recap.
    manager.switchTo(chatId, { provider: 'claude', ...to });
    expect(manager.snapshot(chatId).usage.contextUsed).toBeNull();
    // A chat moved by an earlier version still has the old numbers: they are another AI's.
    await turn('two');
    expect(manager.snapshot(chatId).usage.contextUsed).toBeGreaterThan(0);
    store.retargetChat(chatId, { projectId, provider: 'codex', ...to });
    expect(history.usage(chatId).contextUsed).toBeNull();
  });

  it('the recap still comes when Nightport was closed between the switch and my message', async () => {
    await turn('one');
    manager.switchTo(chatId, { provider: 'codex', claudeAccount: null, codexAccount: null, profileId: null });
    const again = new ChatManager({
      store,
      history,
      providers: { claude, codex },
      reviewDiff: async () => '',
      preamble: () => '',
      log,
      denyRules: () => [],
      emit: () => undefined,
      notify: () => undefined,
    });
    again.send(chatId, 'two');
    expect(codex.sessions.at(-1)!.opts.recap).toContain('Echo from claude: one');
    again.closeAll();
  });

  it("is refused while it works, and changes nothing when the new one can't be used", async () => {
    manager.send(chatId, 'slow one');
    const to = { provider: 'codex' as const, claudeAccount: null, codexAccount: null, profileId: null };
    expect(() => manager.switchTo(chatId, to)).toThrow('Wait for the answer');
    await manager.interrupt(chatId);
    await idle();
    expect(() => manager.switchTo(chatId, { ...to, provider: 'gemini' })).toThrow();
    expect(store.getChat(chatId).provider).toBe('claude');
  });

  it('a new chat gets no recap', async () => {
    await turn('one');
    expect(claude.sessions.at(-1)!.opts.recap).toBeUndefined();
  });
});
