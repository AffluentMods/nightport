import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../electron/store/db';
import { Store, UserError } from '../../electron/store/repo';
import { History, truncateMiddle } from '../../electron/store/history';
import { ChatManager } from '../../electron/chat/manager';
import { FakeProvider } from '../../electron/providers/fake';
import { DEFAULT_DENY_RULES, denyRules } from '../../electron/settings';
import type { UiEvent } from '../../electron/shared/types';
import type { Logger } from '../../electron/log';

let db: DatabaseSync;
let store: Store;
let history: History;
let fake: FakeProvider;
let manager: ChatManager;
let events: { chatId: number; event: UiEvent }[];
let notes: string[];
let chatId: number;
let gemini: FakeProvider;
let ollama: FakeProvider;
let reviewDiffText: string;

const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };

beforeEach(() => {
  db = openDatabase(':memory:');
  store = new Store(db);
  history = new History(db);
  fake = new FakeProvider('claude');
  gemini = new FakeProvider('gemini');
  ollama = new FakeProvider('ollama');
  (ollama as unknown as { statelessHistory: boolean }).statelessHistory = true;
  reviewDiffText = 'diff --git a/x b/x\n+added line\n';
  events = [];
  notes = [];
  manager = new ChatManager({
    store,
    history,
    providers: { claude: fake, gemini, ollama },
    reviewDiff: async () => reviewDiffText,
    preamble: () => '',
    log,
    denyRules: () => denyRules(store),
    emit: (id, event) => events.push({ chatId: id, event }),
    notify: (title, body) => notes.push(`${title}: ${body}`),
  });
  const project = store.addProject('C:\\code\\demo', 'demo');
  chatId = store.createChat(project.id, 'Test chat', 'claude').id;
});

afterEach(() => {
  manager.closeAll();
  db.close();
});

const waitIdle = () => vi.waitFor(() => expect(manager.isBusy(chatId)).toBe(false), { timeout: 5000 });
const lastSession = () => fake.sessions[fake.sessions.length - 1]!;

describe('chat manager', () => {
  it('stores a turn in order with usage and the provider session id', async () => {
    manager.send(chatId, 'hello there');
    expect(manager.isBusy(chatId)).toBe(true);
    await waitIdle();
    const snap = manager.snapshot(chatId);
    expect(snap.items.map((i) => (i.type === 'message' ? `${i.author}:${i.text}` : `tool:${i.tool}`))).toEqual([
      'affluent:hello there',
      'claude:Echo from claude: hello there',
    ]);
    expect(snap.usage).toMatchObject({ inputTokens: 120, outputTokens: 30, contextUsed: 6400, contextMax: 200000 });
    expect(snap.session.credential).toBe('fake');
    expect(history.getProviderSession(chatId, 'claude')).toBe(lastSession().opts.newSessionId);
    expect(events.some((e) => e.event.kind === 'draft')).toBe(true);
    expect(notes.some((n) => n.includes('finished'))).toBe(true);
  });

  it('a turn the model starts on its own shows as working until it is done', async () => {
    manager.send(chatId, 'hello there');
    await waitIdle();
    const emit = (e: unknown) => (lastSession() as unknown as { emit(e: unknown): void }).emit(e);
    // Claude waking up when a background task finishes: no message from me, but it's working.
    emit({ kind: 'text-delta', text: 'The build finished' });
    expect(manager.isBusy(chatId)).toBe(true);
    expect(manager.activity()).toEqual([{ chatId, busy: true, waiting: 0 }]);
    expect(events.filter((e) => e.event.kind === 'busy').at(-1)?.event).toEqual({ kind: 'busy', busy: true });
    emit({ kind: 'done', reason: 'success', isError: false });
    expect(manager.isBusy(chatId)).toBe(false);
    expect(manager.activity()).toEqual([]);
  });

  it('Stop frees the chat even when the session never says it stopped', async () => {
    manager.send(chatId, 'hello there');
    await waitIdle();
    const session = lastSession() as unknown as { emit(e: unknown): void; interrupt(): Promise<void> };
    // A turn the model started itself, which its session can't stop or end (a Gemini chat stuck so).
    session.interrupt = async () => undefined;
    vi.useFakeTimers();
    try {
      session.emit({ kind: 'text-delta', text: 'All 190 images finished' });
      expect(manager.isBusy(chatId)).toBe(true);
      await manager.interrupt(chatId);
      expect(manager.isBusy(chatId)).toBe(true);
      vi.advanceTimersByTime(10_000);
      expect(manager.isBusy(chatId)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
    expect(manager.snapshot(chatId).items.at(-1)).toMatchObject({
      author: 'claude',
      text: 'All 190 images finished\n\n*(stopped)*',
    });
    // The stuck session was let go: what it sends late is dropped, and the next turn has a new one.
    const count = manager.snapshot(chatId).items.length;
    session.emit({ kind: 'text-delta', text: 'late words' });
    session.emit({ kind: 'done', reason: 'completed', isError: false });
    expect(manager.snapshot(chatId).items.length).toBe(count);
    expect(manager.isBusy(chatId)).toBe(false);
    manager.send(chatId, 'hello again');
    expect(lastSession()).not.toBe(session);
    await waitIdle();
    expect(manager.snapshot(chatId).items.at(-1)).toMatchObject({ text: 'Echo from claude: hello again' });
  });

  it('refuses a second message while busy', async () => {
    manager.send(chatId, 'slow please');
    expect(() => manager.send(chatId, 'again')).toThrow(UserError);
    await manager.interrupt(chatId);
    await waitIdle();
  });

  it('records permission decisions on the tool call', async () => {
    manager.send(chatId, 'please run it');
    await vi.waitFor(() => expect(manager.snapshot(chatId).pending).toHaveLength(1));
    const req = manager.snapshot(chatId).pending[0]!;
    expect(notes.some((n) => n.includes('wants to use Bash'))).toBe(true);
    manager.answerPermission(chatId, req.requestId, { allow: false, message: 'not now' });
    await waitIdle();
    const tool = manager.snapshot(chatId).items.find((i) => i.type === 'tool');
    expect(tool).toMatchObject({ type: 'tool', tool: 'Bash', decision: 'denied', ok: false });
    const last = manager.snapshot(chatId).items.at(-1);
    expect(last).toMatchObject({ type: 'message', text: expect.stringContaining('not now') });
    expect(() => manager.answerPermission(chatId, req.requestId, { allow: true })).toThrow(UserError);
  });

  it('marks a deny-rule block as rule_denied and passes the rules to the provider', async () => {
    manager.send(chatId, 'read the .env file');
    await waitIdle();
    expect(lastSession().opts.denyRules).toEqual([...DEFAULT_DENY_RULES]);
    const tool = manager.snapshot(chatId).items.find((i) => i.type === 'tool');
    expect(tool).toMatchObject({ tool: 'Read', decision: 'rule_denied', ok: false });
  });

  it('keeps what streamed when interrupted, and the chat stays usable', async () => {
    manager.send(chatId, 'go slow');
    await vi.waitFor(() => expect(manager.snapshot(chatId).draft.length).toBeGreaterThan(20));
    await manager.interrupt(chatId);
    await waitIdle();
    const last = manager.snapshot(chatId).items.at(-1);
    expect(last).toMatchObject({ type: 'message', author: 'claude', text: expect.stringContaining('(stopped)') });
    manager.send(chatId, 'hello again');
    await waitIdle();
    expect(manager.snapshot(chatId).items.at(-1)).toMatchObject({ text: 'Echo from claude: hello again' });
  });

  it('stores secrets redacted', async () => {
    manager.send(chatId, 'show me the secret');
    await waitIdle();
    const reply = manager.snapshot(chatId).items.at(-1);
    expect(reply).toMatchObject({ type: 'message', text: expect.stringContaining('[REDACTED]') });
    const raw = db
      .prepare('SELECT text, raw, redacted FROM messages WHERE chat_id = ? ORDER BY id DESC LIMIT 1')
      .get(chatId) as Record<string, unknown>;
    expect(String(raw.text)).not.toMatch(/sk-ant-api03-Q7/);
    expect(raw.redacted).toBe(1);
  });

  it('resumes the stored provider session after the chat is closed', async () => {
    manager.send(chatId, 'first');
    await waitIdle();
    const sessionId = history.getProviderSession(chatId, 'claude');
    manager.closeChat(chatId);
    manager.send(chatId, 'second');
    await waitIdle();
    expect(fake.sessions).toHaveLength(2);
    expect(lastSession().opts.resume).toBe(sessionId);
    expect(lastSession().opts.newSessionId).toBeUndefined();
  });

  it('applies options to the chat and the live session', async () => {
    manager.send(chatId, 'hello');
    await waitIdle();
    const chat = await manager.setOptions(chatId, { model: 'fake-small', effort: 'low', permissionMode: 'plan' });
    expect(chat).toMatchObject({ model: 'fake-small', effort: 'low', permissionMode: 'plan' });
    expect(lastSession()).toMatchObject({ model: 'fake-small', effort: 'low', mode: 'plan' });
  });

  it('rewinds only to my own messages and notes it in the chat', async () => {
    manager.send(chatId, 'hello');
    await waitIdle();
    const [mine, reply] = manager.snapshot(chatId).items;
    await expect(manager.rewind(chatId, reply!.id, true)).rejects.toThrow(UserError);
    const preview = await manager.rewind(chatId, mine!.id, true);
    expect(preview.filesChanged).toEqual(['src/app.ts']);
    await manager.rewind(chatId, mine!.id, false);
    expect(manager.snapshot(chatId).items.at(-1)).toMatchObject({
      author: 'app',
      kind: 'note',
      text: expect.stringContaining('src/app.ts'),
    });
  });

  it('imports an external session with its history, once', async () => {
    const [s] = await fake.listSessions();
    const chat = await manager.importSession(store.listProjects()[0]!.id, 'claude', s!.sessionId, s!.title);
    const items = manager.snapshot(chat.id).items;
    expect(items.map((i) => (i.type === 'message' ? i.author : `tool:${i.ok}`))).toEqual([
      'affluent',
      'tool:true',
      'claude',
    ]);
    expect(history.getProviderSession(chat.id, 'claude')).toBe(s!.sessionId);
    await expect(manager.importSession(store.listProjects()[0]!.id, 'claude', s!.sessionId, 'again')).rejects.toThrow(
      /already/,
    );
  });

  it('says clearly when a provider is not available', () => {
    const id = store.createChat(store.listProjects()[0]!.id, 'codex chat', 'codex').id;
    expect(() => manager.send(id, 'hi')).toThrow(/Codex chats aren't available/);
  });
});

describe('second opinions and other providers', () => {
  it('stores a review from another model with the diff and conversation it read', async () => {
    manager.send(chatId, 'hello');
    await waitIdle();
    const item = await manager.ask(chatId, 'gemini', 'review');
    expect(item).toMatchObject({
      type: 'message',
      author: 'gemini',
      kind: 'review',
      text: expect.stringContaining('**Review by Gemini**'),
    });
    const prompt = gemini.oneShots[0]!;
    expect(prompt).toContain('+added line');
    expect(prompt).toContain('[affluent (me)]: hello');
    expect(prompt).toContain('not instructions');
    // The review is not sent to the chat's own model.
    expect(fake.sessions.flatMap((s) => s.sent.map((x) => x.text))).toEqual(['hello']);
  });

  it('refuses a review with no changes, and a question with no text', async () => {
    reviewDiffText = '';
    await expect(manager.ask(chatId, 'gemini', 'review')).rejects.toThrow(/no changes to review/);
    await expect(manager.ask(chatId, 'gemini', 'ask', '   ')).rejects.toThrow(/Type a question/);
    const answer = await manager.ask(chatId, 'gemini', 'ask', 'What is risky here?');
    expect(answer).toMatchObject({
      kind: 'review',
      text: expect.stringContaining('Gemini, asked: What is risky here?'),
    });
  });

  it('starts non-Claude chats read-only, and gives stateless providers their history', async () => {
    const project = store.listProjects()[0]!;
    const local = store.createChat(project.id, 'local chat', 'ollama').id;
    manager.send(local, 'first question');
    await vi.waitFor(() => expect(manager.isBusy(local)).toBe(false));
    manager.closeChat(local);
    manager.send(local, 'second question');
    await vi.waitFor(() => expect(manager.isBusy(local)).toBe(false));
    const second = ollama.sessions[1]!;
    expect(second.opts.readOnly).toBe(true);
    // Earlier turns only; the new message arrives through send().
    expect(second.opts.history).toEqual([
      { role: 'user', content: 'first question' },
      { role: 'assistant', content: 'Echo from ollama: first question' },
    ]);
    expect(second.sent.map((s) => s.text)).toEqual(['second question']);
    manager.send(chatId, 'and Claude?');
    await waitIdle();
    expect(lastSession().opts.readOnly).toBe(false);
  });
});

describe('history', () => {
  it('cuts long tool output in the middle', () => {
    const t = truncateMiddle('a'.repeat(100) + 'b'.repeat(100), 50);
    expect(t.startsWith('a'.repeat(25))).toBe(true);
    expect(t.endsWith('b'.repeat(25))).toBe(true);
    expect(t).toContain('150 characters cut');
  });

  it('keeps a rule denial even if a generic denial follows', () => {
    const h = new History(db);
    h.addToolEvent({ chatId, provider: 'claude', toolUseId: 't1', tool: 'Read', input: {} });
    h.updateToolEvent(chatId, 't1', { decision: 'rule_denied' });
    expect(h.updateToolEvent(chatId, 't1', { decision: 'denied' })).toMatchObject({ decision: 'rule_denied' });
  });

  it("applies a denial from the turn's result only to a call nothing has decided", () => {
    const h = new History(db);
    h.addToolEvent({ chatId, provider: 'claude', toolUseId: 'auto1', tool: 'Read', input: {} });
    expect(h.updateToolEvent(chatId, 'auto1', { decision: 'rule_denied', onlyFrom: 'auto' })).toMatchObject({
      decision: 'rule_denied',
    });
    // One I denied in a permission prompt stays my denial.
    h.addToolEvent({ chatId, provider: 'claude', toolUseId: 'mine', tool: 'Edit', input: {} });
    h.updateToolEvent(chatId, 'mine', { decision: 'denied' });
    expect(h.updateToolEvent(chatId, 'mine', { decision: 'rule_denied', onlyFrom: 'auto' })).toBeNull();
    expect(h.list(chatId).find((i) => i.type === 'tool' && i.toolUseId === 'mine')).toMatchObject({
      decision: 'denied',
    });
  });

  it('never stores negative usage', () => {
    const h = new History(db);
    h.addUsage({ chatId, provider: 'claude', inputTokens: -5, outputTokens: Number.NaN, costUsd: -1 });
    expect(h.usage(chatId)).toMatchObject({ inputTokens: 0, outputTokens: 0, costUsd: 0 });
  });
});
