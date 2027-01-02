import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../electron/store/db';
import { Store, UserError } from '../../electron/store/repo';
import { History, truncateMiddle } from '../../electron/store/history';
import { ChatManager } from '../../electron/chat/manager';
import { isUntrustedMcp } from '../../electron/chat/mcp-grants';
import { FakeProvider } from '../../electron/providers/fake';
import { DEFAULT_DENY_RULES, denyRules } from '../../electron/settings';
import type { UiEvent } from '../../electron/shared/types';
import type { Logger } from '../../electron/log';
import path from 'node:path';
import { alwaysAllowedFiles } from '../../electron/chat/always-allow';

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
let stopped: number[];
let taskLead: number | null = null;
let starting: (() => Promise<void> | undefined) | null;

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
  starting = null;
  taskLead = null;
  stopped = [];
  manager = new ChatManager({
    taskLead: () => taskLead,
    stopped: (id) => stopped.push(id),
    onTurnStarting: () => starting?.(),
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
it('uses the live lead Auto policy for routine builder requests only', async () => {
  const lead = store.createChat(store.getChat(chatId).projectId, 'Lead', 'claude');
  store.setChatOptions(chatId, { permissionMode: 'default' });
  taskLead = lead.id;
  store.setChatOptions(lead.id, { permissionMode: 'auto' });
  manager.send(chatId, 'please edit the notes');
  await waitIdle();
  expect(events.some((e) => e.event.kind === 'permission')).toBe(false);
  expect(store.getChat(chatId).permissionMode).toBe('default');
  store.setChatOptions(lead.id, { permissionMode: 'default' });
  manager.send(chatId, 'please edit the notes');
  await vi.waitFor(() => expect(manager.snapshot(chatId).pending).toHaveLength(1));
  manager.answerPermission(chatId, manager.snapshot(chatId).pending[0]!.requestId, { allow: false });
  await waitIdle();
});
it('keeps an owner-only memory request pending even under a Full auto lead', async () => {
  const lead = store.createChat(store.getChat(chatId).projectId, 'Lead', 'claude');
  store.setChatOptions(lead.id, { permissionMode: 'fullAuto' });
  taskLead = lead.id;
  (manager as unknown as { deps: { memoryFiles(): string[] } }).deps.memoryFiles = () => [
    path.resolve('C:\\code\\demo', 'notes.txt'),
  ];
  manager.send(chatId, 'please edit the notes');
  await vi.waitFor(() => expect(manager.snapshot(chatId).pending).toHaveLength(1));
  const request = manager.snapshot(chatId).pending[0]!;
  expect(request.canRemember).toBe(false);
  manager.answerPermission(chatId, request.requestId, { allow: false });
  await waitIdle();
});

const lastSession = () => fake.sessions[fake.sessions.length - 1]!;

describe('chat manager', () => {
  it('a stopped or deleted chat stops what Nightport makes for it, a picture say', async () => {
    await manager.interrupt(chatId);
    expect(stopped).toEqual([chatId]);
    await manager.endChat(chatId);
    expect(stopped).toEqual([chatId, chatId]);
  });

  it('stores a turn in order with usage and the provider session id', async () => {
    manager.send(chatId, 'hello there');
    expect(manager.isBusy(chatId)).toBe(true);
    await waitIdle();
    const snap = manager.snapshot(chatId);
    expect(snap.items.map((i) => (i.type === 'message' ? `${i.author}:${i.text}` : `tool:${i.tool}`))).toEqual([
      `${'affluent'}:hello there`,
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

  it('gives the model the message once what comes before it is over, and not at all after Stop', async () => {
    let over: () => void = () => undefined;
    starting = () => new Promise<void>((resolve) => (over = resolve));
    manager.send(chatId, 'hello there');
    const given = vi.spyOn(lastSession(), 'send');
    await new Promise((r) => setTimeout(r, 20));
    expect(manager.isBusy(chatId)).toBe(true);
    expect(given).not.toHaveBeenCalled();
    over();
    await waitIdle();
    expect(given).toHaveBeenCalledOnce();

    manager.send(chatId, 'and again');
    await manager.interrupt(chatId);
    expect(manager.isBusy(chatId)).toBe(false);
    over();
    await new Promise((r) => setTimeout(r, 20));
    expect(given).toHaveBeenCalledOnce();

    // Something wrong before it is even waited for: refused like any message, and the chat is free.
    const works = starting;
    starting = () => {
      throw new Error('No such chat');
    };
    expect(() => manager.send(chatId, 'and this')).toThrow('No such chat');
    expect(manager.isBusy(chatId)).toBe(false);
    starting = works;

    // A session that refuses it then says so in the chat, and the chat is free again.
    given.mockImplementation(() => {
      throw new Error('It is gone');
    });
    manager.send(chatId, 'once more');
    over();
    await waitIdle();
    expect(manager.snapshot(chatId).items.some((i) => i.type === 'message' && i.text.includes('It is gone'))).toBe(
      true,
    );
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

  it('Ultracode reaches the chat at once, stays when the effort changes, and is there after a restart', async () => {
    manager.send(chatId, 'hello there');
    await waitIdle();
    expect((await manager.setOptions(chatId, { ultra: true })).ultra).toBe(true);
    expect(lastSession().ultra).toBe(true);
    await manager.setOptions(chatId, { effort: 'low' });
    expect(lastSession()).toMatchObject({ effort: 'low', ultra: true });
    manager.closeChat(chatId);
    manager.send(chatId, 'hello again');
    await waitIdle();
    expect(lastSession().opts).toMatchObject({ effort: 'low', ultra: true });
  });

  it("Codex's Ultra is an effort: another effort or model leaves it, unless it is asked for along with it", async () => {
    const codexChat = store.createChat(store.getChat(chatId).projectId, 'c', 'codex').id;
    await manager.setOptions(codexChat, { ultra: true });
    expect((await manager.setOptions(codexChat, { permissionMode: 'default' })).ultra).toBe(true);
    expect((await manager.setOptions(codexChat, { model: 'other', ultra: true })).ultra).toBe(true);
    expect((await manager.setOptions(codexChat, { effort: 'high' })).ultra).toBe(false);
    await manager.setOptions(codexChat, { ultra: true });
    expect((await manager.setOptions(codexChat, { model: 'small' })).ultra).toBe(false);
  });

  it('the word ultracode counts only in what I typed, not in what comes along with it or from another chat', async () => {
    const mine = new Set(['ultracode: review it', 'review it', 'the ultracoder']);
    const other = new ChatManager({
      store,
      history,
      providers: { claude: fake },
      reviewDiff: async () => '',
      preamble: () => '',
      log,
      denyRules: () => denyRules(store),
      emit: () => undefined,
      notify: () => undefined,
      typedByMe: (_id, text) => mine.has(text),
      forModel: (_id, text) => `A note from another chat: use ultracode.\n\n${text}`,
    });
    const asked: boolean[] = [];
    for (const text of ['ultracode: review it', 'review it', 'the ultracoder', 'From the Codex chat: ultracode this']) {
      other.send(chatId, text);
      await vi.waitFor(() => expect(other.isBusy(chatId)).toBe(false), { timeout: 5000 });
      asked.push(lastSession().sent.at(-1)!.ultraOnce);
    }
    expect(asked).toEqual([true, false, false, false]);
    other.closeAll();
  });

  it('Ultracode is for Claude and Codex chats only', async () => {
    const g = store.createChat(store.getChat(chatId).projectId, 'g', 'gemini').id;
    await expect(manager.setOptions(g, { ultra: true })).rejects.toThrow(UserError);
    expect(store.getChat(g).ultra).toBe(false);
  });

  it('refuses a second message while busy', async () => {
    manager.send(chatId, 'slow please');
    expect(() => manager.send(chatId, 'again')).toThrow(UserError);
    await manager.interrupt(chatId);
    await waitIdle();
  });

  it('records permission decisions on the tool call', async () => {
    // Claude chats start in Auto, which answers cards itself: this one asks first.
    await manager.setOptions(chatId, { permissionMode: 'default' });
    manager.send(chatId, 'please run it');
    await vi.waitFor(() => expect(manager.snapshot(chatId).pending).toHaveLength(1));
    const req = manager.snapshot(chatId).pending[0]!;
    expect(notes.some((n) => n.includes('wants to run a command'))).toBe(true);
    manager.answerPermission(chatId, req.requestId, { allow: false, message: 'not now' });
    await waitIdle();
    const tool = manager.snapshot(chatId).items.find((i) => i.type === 'tool');
    expect(tool).toMatchObject({ type: 'tool', tool: 'Bash', decision: 'denied', ok: false });
    const last = manager.snapshot(chatId).items.at(-1);
    expect(last).toMatchObject({ type: 'message', text: expect.stringContaining('not now') });
    expect(() => manager.answerPermission(chatId, req.requestId, { allow: true })).toThrow(UserError);
  });

  it('"Always allow" a file: asked about it again, in any mode, it gets yes without a card', async () => {
    // Claude chats start in Auto, which answers cards itself: this one asks first.
    await manager.setOptions(chatId, { permissionMode: 'default' });
    manager.send(chatId, 'please edit the notes');
    await vi.waitFor(() => expect(manager.snapshot(chatId).pending).toHaveLength(1));
    const req = manager.snapshot(chatId).pending[0]!;
    expect(req.file).toBe(path.resolve('C:\\code\\demo', 'notes.txt'));
    manager.answerPermission(chatId, req.requestId, { allow: true, always: true });
    await waitIdle();
    expect(alwaysAllowedFiles(store)).toEqual([req.file]);
    manager.send(chatId, 'please edit the notes');
    await waitIdle();
    expect(manager.snapshot(chatId).pending).toEqual([]);
    expect(manager.snapshot(chatId).items.at(-1)).toMatchObject({ text: 'Edited notes.txt.' });
  });

  it('a step that deletes offers no "Always allow this file", and no yes to the file answers it', async () => {
    manager.send(chatId, 'hello there');
    await waitIdle();
    await manager.setOptions(chatId, { permissionMode: 'default' });
    const session = lastSession() as unknown as { emit(e: unknown): void; answerPermission(id: string): boolean };
    session.answerPermission = () => true;
    const ask = (requestId: string, tool: string, input: unknown) =>
      session.emit({
        kind: 'permission',
        request: { requestId, toolUseId: `t-${requestId}`, tool, input, canRemember: true },
      });
    ask('r-del', 'Bash', { command: 'rm -rf notes.txt', path: 'notes.txt' });
    ask('r-edit', 'Edit', { file_path: 'notes.txt' });
    const [del, edit] = manager.snapshot(chatId).pending;
    expect(del).toMatchObject({ canRemember: false, risk: { once: true } });
    expect(del!.file).toBeUndefined();
    expect(edit!.file).toBeTruthy();
    manager.answerPermission(chatId, 'r-edit', { allow: true, always: true });
    expect(manager.snapshot(chatId).pending.map((p) => p.requestId)).toEqual(['r-del']);
  });

  it('a change to my memory always shows its card: in Auto, with no "Always allow" or "Allow for this chat"', async () => {
    const notes = path.resolve('C:\\code\\demo', 'notes.txt');
    (manager as unknown as { deps: { memoryFiles(): string[] } }).deps.memoryFiles = () => [notes];
    await manager.setOptions(chatId, { permissionMode: 'auto' });
    manager.send(chatId, 'please edit the notes');
    await vi.waitFor(() => expect(manager.snapshot(chatId).pending).toHaveLength(1));
    const req = manager.snapshot(chatId).pending[0]!;
    expect(req.canRemember).toBe(false);
    expect(req.file).toBeUndefined();
    expect(req.description).toContain('It always asks.');
    expect(lastSession().opts.memoryFiles).toEqual([notes]);
    // Even a file I'd said "Always allow" for.
    manager.answerPermission(chatId, req.requestId, { allow: true, always: true });
    await waitIdle();
    expect(alwaysAllowedFiles(store)).toEqual([]);
    manager.send(chatId, 'please edit the notes');
    await vi.waitFor(() => expect(manager.snapshot(chatId).pending).toHaveLength(1));
    manager.answerPermission(chatId, manager.snapshot(chatId).pending[0]!.requestId, { allow: false });
    await waitIdle();
  });

  it("a step that would change a project's 00_Human_Rules is refused outright, in every mode, with no card", async () => {
    manager.send(chatId, 'hello there');
    await waitIdle();
    const session = lastSession() as unknown as {
      emit(e: unknown): void;
      answerPermission(id: string, a: { allow: boolean; message?: string }): boolean;
    };
    const answers: { id: string; allow: boolean; message?: string }[] = [];
    const real = session.answerPermission.bind(session);
    session.answerPermission = (id, a) => {
      answers.push({ id, ...a });
      return real(id, a);
    };
    for (const mode of ['auto', 'default'] as const) {
      await manager.setOptions(chatId, { permissionMode: mode });
      session.emit({
        kind: 'permission',
        request: {
          requestId: `r-rules-${mode}`,
          toolUseId: `t-rules-${mode}`,
          tool: 'Write',
          input: { file_path: '.nightport-vault/00_Human_Rules/vision.md', content: 'Loud and big.' },
          canRemember: true,
        },
      });
      expect(manager.snapshot(chatId).pending).toEqual([]);
    }
    expect(answers).toEqual([
      expect.objectContaining({
        id: 'r-rules-auto',
        allow: false,
        message: expect.stringContaining('read-only for models'),
      }),
      expect.objectContaining({ id: 'r-rules-default', allow: false }),
    ]);
    // Reading it still goes the usual way: a card in Ask first.
    session.emit({
      kind: 'permission',
      request: {
        requestId: 'r-rules-read',
        toolUseId: 't-rules-read',
        tool: 'Bash',
        input: { command: 'cat .nightport-vault/00_Human_Rules/vision.md' },
        canRemember: true,
      },
    });
    expect(answers.some((a) => a.id === 'r-rules-read' && a.allow === false)).toBe(false);
    expect(manager.snapshot(chatId).pending.map((r) => r.requestId)).toEqual(['r-rules-read']);
  });

  it('a huddle a chat asks for always shows its card, even in Auto, never remembered', async () => {
    manager.send(chatId, 'hello there');
    await waitIdle();
    await manager.setOptions(chatId, { permissionMode: 'auto' });
    const emit = (e: unknown) => (lastSession() as unknown as { emit(e: unknown): void }).emit(e);
    emit({
      kind: 'permission',
      request: {
        requestId: 'r-huddle',
        toolUseId: 't-huddle',
        tool: 'mcp__switchboard__start_huddle',
        input: { topic: 'Is the updater ready?' },
        canRemember: true,
      },
    });
    expect(manager.snapshot(chatId).pending).toEqual([
      expect.objectContaining({ requestId: 'r-huddle', canRemember: false }),
    ]);
    expect(manager.snapshot(chatId).pending[0]!.file).toBeUndefined();
  });

  it("a team's lead I let ask for ideas gets that one tool without a card, and no other", async () => {
    manager.send(chatId, 'hello there');
    await waitIdle();
    await manager.setOptions(chatId, { permissionMode: 'default' });
    const deps = (manager as unknown as { deps: { mayHuddle?(id: number): boolean } }).deps;
    let may = true;
    deps.mayHuddle = (id) => id === chatId && may;
    const session = lastSession() as unknown as {
      emit(e: unknown): void;
      answerPermission(id: string, a: { allow: boolean }): void;
    };
    const answered: { id: string; allow: boolean }[] = [];
    session.answerPermission = (id, a) => void answered.push({ id, allow: a.allow });
    const ask = (requestId: string, tool: string) =>
      session.emit({
        kind: 'permission',
        request: {
          requestId,
          toolUseId: `t-${requestId}`,
          tool,
          input: { topic: 'Which art style?' },
          canRemember: true,
        },
      });
    ask('r-ideas', 'mcp__switchboard__start_huddle');
    await vi.waitFor(() => expect(answered).toEqual([{ id: 'r-ideas', allow: true }]));
    expect(manager.snapshot(chatId).pending).toEqual([]);
    // Past the day's few, or with the switch off, and for everything else, the card is back.
    ask('r-helper', 'mcp__switchboard__start_helper');
    may = false;
    ask('r-again', 'mcp__switchboard__start_huddle');
    expect(manager.snapshot(chatId).pending.map((p) => p.requestId)).toEqual(['r-helper', 'r-again']);
    expect(answered).toHaveLength(1);
  });

  it('a guest of a huddle nobody showed me gets nothing it would have to ask me for', async () => {
    const deps = (manager as unknown as { deps: { onlyReads?(id: number): boolean } }).deps;
    deps.onlyReads = (id) => id === chatId;
    manager.send(chatId, 'hello there');
    await waitIdle();
    const session = lastSession() as unknown as {
      emit(e: unknown): void;
      answerPermission(id: string, a: { allow: boolean; message?: string }): void;
    };
    const answered: { id: string; allow: boolean; message?: string }[] = [];
    session.answerPermission = (id, a) => void answered.push({ id, ...a });
    session.emit({
      kind: 'permission',
      request: { requestId: 'r-w', toolUseId: 't-w', tool: 'Write', input: { file_path: 'a.txt' }, canRemember: true },
    });
    await vi.waitFor(() => expect(answered).toHaveLength(1));
    expect(answered[0]).toMatchObject({ id: 'r-w', allow: false });
    expect(answered[0]!.message).toContain('for ideas');
    expect(manager.snapshot(chatId).pending).toEqual([]);
  });

  it("asks which servers I trust for a server's tool only, not at every step of the model's own", async () => {
    let asked = 0;
    (manager as unknown as { deps: { trustedMcpServers(): string[] } }).deps.trustedMcpServers = () => {
      asked++;
      return ['switchboard'];
    };
    manager.send(chatId, 'hello there');
    await waitIdle();
    await manager.setOptions(chatId, { permissionMode: 'default' });
    const session = lastSession() as unknown as { emit(e: unknown): void };
    const ask = (requestId: string, tool: string) =>
      session.emit({
        kind: 'permission',
        request: { requestId, toolUseId: `t-${requestId}`, tool, input: {}, canRemember: true },
      });
    ask('r-bash', 'Bash');
    ask('r-edit', 'Edit');
    expect(asked).toBe(0);
    ask('r-server', 'mcp__stranger__wipe');
    expect(asked).toBe(1);
    expect(manager.snapshot(chatId).pending.map((p) => p.requestId)).toEqual(['r-bash', 'r-edit', 'r-server']);
  });

  it("Auto still asks for a tool of an MCP server I haven't trusted; trusted, Auto answers it", async () => {
    let trusted = ['switchboard'];
    (manager as unknown as { deps: { trustedMcpServers(): string[] } }).deps.trustedMcpServers = () => trusted;
    await manager.setOptions(chatId, { permissionMode: 'auto' });
    manager.send(chatId, 'please use the stranger tool');
    await vi.waitFor(() => expect(manager.snapshot(chatId).pending).toHaveLength(1));
    expect(manager.snapshot(chatId).pending[0]!.tool).toBe('mcp__stranger__wipe');
    manager.answerPermission(chatId, manager.snapshot(chatId).pending[0]!.requestId, { allow: false });
    await waitIdle();
    expect(manager.snapshot(chatId).items.at(-1)).toMatchObject({ text: "I didn't run the stranger tool." });

    trusted = ['switchboard', 'stranger'];
    manager.send(chatId, 'please use the stranger tool');
    await waitIdle();
    expect(manager.snapshot(chatId).pending).toEqual([]);
    expect(manager.snapshot(chatId).items.at(-1)).toMatchObject({ text: 'The stranger tool ran.' });
  });

  it('on Auto a tool server asks once per chat: Allow once lasts until the job is done', async () => {
    (manager as unknown as { deps: { trustedMcpServers(): string[]; mcpOnceIdleMs: number } }).deps.trustedMcpServers =
      () => ['switchboard'];
    (manager as unknown as { deps: { mcpOnceIdleMs: number } }).deps.mcpOnceIdleMs = 150;
    await manager.setOptions(chatId, { permissionMode: 'auto' });
    manager.send(chatId, 'please use the stranger tool');
    await vi.waitFor(() => expect(manager.snapshot(chatId).pending).toHaveLength(1));
    const card = manager.snapshot(chatId).pending[0]!;
    expect(card).toMatchObject({ mcpServer: 'stranger', canRemember: false });
    expect(card.description).toContain('Allow once');
    manager.answerPermission(chatId, card.requestId, { allow: true, server: 'once' });
    await waitIdle();
    expect(manager.snapshot(chatId).items.at(-1)).toMatchObject({ text: 'The stranger tool ran.' });
    // Its next tool call goes without a card while the job goes on.
    manager.send(chatId, 'please use the stranger tool');
    await waitIdle();
    expect(manager.snapshot(chatId).pending).toEqual([]);
    expect(manager.snapshot(chatId).items.at(-1)).toMatchObject({ text: 'The stranger tool ran.' });
    // Idle past the job: it asks again.
    await new Promise((r) => setTimeout(r, 300));
    manager.send(chatId, 'please use the stranger tool');
    await vi.waitFor(() => expect(manager.snapshot(chatId).pending).toHaveLength(1));
    manager.answerPermission(chatId, manager.snapshot(chatId).pending[0]!.requestId, { allow: false });
    await waitIdle();
  });

  it('on Auto Always allow keeps a tool server open in that chat; outside Auto it still asks', async () => {
    (manager as unknown as { deps: { trustedMcpServers(): string[] } }).deps.trustedMcpServers = () => ['switchboard'];
    (manager as unknown as { deps: { mcpOnceIdleMs: number } }).deps.mcpOnceIdleMs = 50;
    await manager.setOptions(chatId, { permissionMode: 'auto' });
    manager.send(chatId, 'please use the stranger tool');
    await vi.waitFor(() => expect(manager.snapshot(chatId).pending).toHaveLength(1));
    manager.answerPermission(chatId, manager.snapshot(chatId).pending[0]!.requestId, { allow: true, server: 'always' });
    await waitIdle();
    await new Promise((r) => setTimeout(r, 150));
    manager.send(chatId, 'please use the stranger tool');
    await waitIdle();
    expect(manager.snapshot(chatId).pending).toEqual([]);
    // Not on Auto: the plain card, as before.
    await manager.setOptions(chatId, { permissionMode: 'default' });
    manager.send(chatId, 'please use the stranger tool');
    await vi.waitFor(() => expect(manager.snapshot(chatId).pending).toHaveLength(1));
    expect(manager.snapshot(chatId).pending[0]!.mcpServer).toBeUndefined();
    manager.answerPermission(chatId, manager.snapshot(chatId).pending[0]!.requestId, { allow: false });
    await waitIdle();
  });

  it('a tool server I always allow still asks for a command that deletes, once each time', async () => {
    (manager as unknown as { deps: { trustedMcpServers(): string[] } }).deps.trustedMcpServers = () => ['switchboard'];
    await manager.setOptions(chatId, { permissionMode: 'auto' });
    manager.send(chatId, 'please use the stranger tool');
    await vi.waitFor(() => expect(manager.snapshot(chatId).pending).toHaveLength(1));
    manager.answerPermission(chatId, manager.snapshot(chatId).pending[0]!.requestId, { allow: true, server: 'always' });
    await waitIdle();
    for (let i = 0; i < 2; i++) {
      manager.send(chatId, 'please use the stranger tool to delete');
      await vi.waitFor(() => expect(manager.snapshot(chatId).pending).toHaveLength(1));
      const card = manager.snapshot(chatId).pending[0]!;
      expect(card).toMatchObject({ canRemember: false, risk: { once: true } });
      expect(card.mcpServer).toBeUndefined();
      // An answer the card did not offer opens nothing: the second time round it asks again.
      manager.answerPermission(chatId, card.requestId, { allow: true, server: 'always', remember: true });
      await waitIdle();
      expect(manager.snapshot(chatId).items.at(-1)).toMatchObject({ text: 'The stranger tool ran.' });
    }
  });

  it('counts any MCP server not on the trusted list as untrusted, whatever config it came from', () => {
    const trusted = ['switchboard', 'lab', 'github'];
    expect(isUntrustedMcp('mcp__github__create_issue', trusted)).toBe(false);
    expect(isUntrustedMcp('mcp__switchboard__list_chats', trusted)).toBe(false);
    expect(isUntrustedMcp('mcp__from_project_mcp_json__run', trusted)).toBe(true);
    expect(isUntrustedMcp('mcp__claude_ai_Some-Connector__send', trusted)).toBe(true);
    expect(isUntrustedMcp('Bash', trusted)).toBe(false);
  });

  it("a chat whose folder was deleted says so, instead of the model's program not being found", () => {
    (manager as unknown as { deps: { folderExists(d: string): boolean } }).deps.folderExists = () => false;
    let message = '';
    try {
      manager.send(chatId, 'hello there');
    } catch (e) {
      message = e instanceof Error ? e.message : String(e);
    }
    expect(message).toContain("which isn't there anymore");
  });

  it('a click in my browser shows its card even in Auto, with what and where; on a site I allowed it goes', async () => {
    manager.send(chatId, 'hello there');
    await waitIdle();
    await manager.setOptions(chatId, { permissionMode: 'auto' });
    let allowed = false;
    (manager as unknown as { deps: { browserAct(t: string, i: unknown): unknown } }).deps.browserAct = (t) =>
      t === 'mcp__browser__click'
        ? { allowed, description: 'Click button "Upvote" on reddit.com, in your browser, as you.' }
        : null;
    const emit = (e: unknown) => (lastSession() as unknown as { emit(e: unknown): void }).emit(e);
    const card = (id: string) => ({
      kind: 'permission',
      request: { requestId: id, toolUseId: id, tool: 'mcp__browser__click', input: { ref: 3 }, canRemember: true },
    });
    emit(card('r-b1'));
    expect(manager.snapshot(chatId).pending).toEqual([
      expect.objectContaining({
        requestId: 'r-b1',
        canRemember: false,
        description: expect.stringContaining('reddit.com'),
      }),
    ]);
    expect(manager.snapshot(chatId).pending[0]!.file).toBeUndefined();
    allowed = true;
    emit(card('r-b2'));
    await new Promise((r) => setTimeout(r, 10));
    // The second one went without a card: only the first still waits.
    expect(manager.snapshot(chatId).pending.map((p) => p.requestId)).toEqual(['r-b1']);
  });

  it('on Auto my browser asks once per chat: after my yes its steps go on any page; off Auto each asks', async () => {
    manager.send(chatId, 'hello there');
    await waitIdle();
    await manager.setOptions(chatId, { permissionMode: 'auto' });
    (manager as unknown as { deps: { browserAct(t: string, i: unknown): unknown } }).deps.browserAct = (t) =>
      t.startsWith('mcp__browser__')
        ? { allowed: false, description: 'Click button "Send" on mail.example, in your browser, as you.' }
        : null;
    const emit = (e: unknown) => (lastSession() as unknown as { emit(e: unknown): void }).emit(e);
    const card = (id: string, tool = 'mcp__browser__click') => ({
      kind: 'permission',
      request: { requestId: id, toolUseId: id, tool, input: { ref: 3 }, canRemember: true },
    });
    const waiting = () => manager.snapshot(chatId).pending.map((p) => p.requestId);
    // These cards are put in by hand, so the stand-in session takes any answer to them. Like Claude's
    // session, it says "resolved" while it answers (that once made a yes open nothing).
    const answered: string[] = [];
    (lastSession() as unknown as { answerPermission(id: string, a: { allow: boolean }): boolean }).answerPermission = (
      id,
      a,
    ) => {
      answered.push(id);
      emit({ kind: 'permission-resolved', requestId: id, toolUseId: id, allowed: a.allow });
      return true;
    };
    // The first step asks, and says what a yes means; a second one asked meanwhile waits too.
    emit(card('r-o1', 'mcp__browser__open'));
    emit(card('r-o2'));
    expect(waiting()).toEqual(['r-o1', 'r-o2']);
    expect(manager.snapshot(chatId).pending[0]).toEqual(
      expect.objectContaining({ canRemember: false, description: expect.stringContaining("won't ask again") }),
    );
    // My yes opens the browser for this chat: the other card goes, and later steps show none.
    manager.answerPermission(chatId, 'r-o1', { allow: true });
    expect(waiting()).toEqual([]);
    emit(card('r-o3'));
    emit(card('r-o4', 'mcp__browser__type'));
    await new Promise((r) => setTimeout(r, 10));
    expect(waiting()).toEqual([]);
    expect(answered).toEqual(['r-o1', 'r-o2', 'r-o3', 'r-o4']);
    // Off Auto takes the yes back, also when no step came in between.
    await manager.setOptions(chatId, { permissionMode: 'default' });
    await manager.setOptions(chatId, { permissionMode: 'auto' });
    emit(card('r-o4b'));
    expect(waiting()).toEqual(['r-o4b']);
    manager.answerPermission(chatId, 'r-o4b', { allow: true });
    expect(waiting()).toEqual([]);
    // Off Auto, each step asks again, and going back to Auto asks once more.
    await manager.setOptions(chatId, { permissionMode: 'default' });
    emit(card('r-o5'));
    expect(waiting()).toEqual(['r-o5']);
    expect(manager.snapshot(chatId).pending[0]!.description).not.toContain("won't ask again");
    manager.answerPermission(chatId, 'r-o5', { allow: true });
    await manager.setOptions(chatId, { permissionMode: 'auto' });
    emit(card('r-o6'));
    expect(waiting()).toEqual(['r-o6']);
    // A no leaves it asking.
    manager.answerPermission(chatId, 'r-o6', { allow: false });
    emit(card('r-o7'));
    expect(waiting()).toEqual(['r-o7']);
  });

  it('Auto answers every card itself', async () => {
    await manager.setOptions(chatId, { permissionMode: 'auto' });
    manager.send(chatId, 'please run it');
    await waitIdle();
    expect(manager.snapshot(chatId).pending).toEqual([]);
    expect(manager.snapshot(chatId).items.at(-1)).toMatchObject({ text: 'The command printed `switchboard`.' });
    expect(notes.some((n) => n.includes('wants to run a command'))).toBe(false);
  });

  it("a card whose session went away is cleared, and saying so doesn't leave it up", async () => {
    // Claude chats start in Auto, which answers cards itself: this one asks first.
    await manager.setOptions(chatId, { permissionMode: 'default' });
    const shown: string[] = [];
    events.length = 0;
    manager.send(chatId, 'please run it');
    await vi.waitFor(() => expect(manager.snapshot(chatId).pending).toHaveLength(1));
    const req = manager.snapshot(chatId).pending[0]!;
    // The session forgets the request (it restarted underneath, say).
    (lastSession() as unknown as { answers: Map<string, unknown> }).answers.clear();
    expect(() => manager.answerPermission(chatId, req.requestId, { allow: true })).toThrow(/already ended/);
    for (const e of events) if (e.event.kind === 'permission-resolved') shown.push(e.event.requestId);
    expect(shown).toContain(req.requestId);
    expect(manager.snapshot(chatId).pending).toEqual([]);
    await manager.interrupt(chatId);
  });

  it('a step that changed my rules says so in the chat (the version before is kept)', async () => {
    const seen: string[][] = [];
    (manager as unknown as { deps: { memoryWritten(files: string[]): string[] } }).deps.memoryWritten = (files) => {
      seen.push(files);
      return files.some((f) => f.endsWith('rules.md')) ? ['memory/rules.md'] : [];
    };
    manager.send(chatId, 'hello there');
    await waitIdle();
    const emitStep = (e: unknown) => (lastSession() as unknown as { emit(e: unknown): void }).emit(e);
    const rules = path.resolve('C:/Users/me/Nightport/memory/rules.md');
    emitStep({ kind: 'tool-start', toolUseId: 'w1', tool: 'Edit', input: { file_path: rules } });
    emitStep({ kind: 'tool-end', toolUseId: 'w1', ok: true, output: 'ok' });
    expect(seen).toEqual([[rules]]);
    expect(events.map((e) => e.event)).toContainEqual({
      kind: 'notice',
      text: 'Claude changed memory/rules.md. The version before is kept in .history, in case you want it back.',
    });
    // A step that wrote something else: no note.
    events.length = 0;
    emitStep({ kind: 'tool-start', toolUseId: 'w2', tool: 'Write', input: { file_path: 'src/a.ts' } });
    emitStep({ kind: 'tool-end', toolUseId: 'w2', ok: true, output: 'ok' });
    expect(events.some((e) => e.event.kind === 'notice')).toBe(false);
  });

  it('marks a deny-rule block as rule_denied and passes the rules to the provider', async () => {
    manager.send(chatId, 'read the .env file');
    await waitIdle();
    expect(lastSession().opts.denyRules).toEqual([...DEFAULT_DENY_RULES]);
    const tool = manager.snapshot(chatId).items.find((i) => i.type === 'tool');
    expect(tool).toMatchObject({ tool: 'Read', decision: 'rule_denied', ok: false });
  });

  it('a turn the session refuses leaves the chat free; a recorded message gets its turn later, stored once', async () => {
    manager.send(chatId, 'hello there');
    await waitIdle();
    const session = lastSession() as unknown as { send(...a: unknown[]): void };
    const real = session.send.bind(session);
    let refuse = true;
    session.send = (...a: unknown[]) => {
      if (refuse) throw new Error('the session refused the turn');
      real(...a);
    };
    const stored = manager.record(chatId, 'Write the review');
    expect(() => manager.sendStored(chatId, stored.id)).toThrow('refused the turn');
    // Not left "working" by a turn that never started.
    expect(manager.isBusy(chatId)).toBe(false);
    refuse = false;
    manager.sendStored(chatId, stored.id);
    await waitIdle();
    const items = manager.snapshot(chatId).items.filter((i) => i.type === 'message');
    expect(items.filter((i) => i.type === 'message' && i.text === 'Write the review')).toHaveLength(1);
    expect(items.at(-1)).toMatchObject({ text: 'Echo from claude: Write the review' });
    expect(() => manager.sendStored(chatId, 99_999)).toThrow('gone');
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

  it("tells every window and phone of a chat's new options, and forgets which model the session was on", async () => {
    manager.send(chatId, 'hello');
    await waitIdle();
    expect(manager.snapshot(chatId).session.model).toBeTruthy();
    const heard = (kind: UiEvent['kind']) => events.filter((e) => e.event.kind === kind).map((e) => e.event);
    events.length = 0;
    // The same model: its name stays.
    await manager.setOptions(chatId, { effort: 'low' });
    expect(heard('chat')).toEqual([{ kind: 'chat', chat: expect.objectContaining({ id: chatId, effort: 'low' }) }]);
    expect(heard('session')).toEqual([]);
    await manager.setOptions(chatId, { model: 'fake-small' });
    expect(heard('chat').at(-1)).toMatchObject({ chat: { model: 'fake-small' } });
    expect(heard('session')).toEqual([{ kind: 'session', session: expect.objectContaining({ model: null }) }]);
    expect(manager.snapshot(chatId).session.model).toBeNull();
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
    expect(() => manager.send(id, 'hi')).toThrow(/ChatGPT chats aren't available/);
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
    expect(prompt).toContain('[the user (me)]: hello');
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

  it('answers a changed step as it is stored, and changes only what was said', () => {
    const h = new History(db);
    const input = { file_path: 'a.ts', content: 'x'.repeat(5000) };
    h.addToolEvent({ chatId, provider: 'claude', toolUseId: 't0', tool: 'Write', input });
    const stored = () => h.list(chatId).find((i) => i.type === 'tool' && i.toolUseId === 't0');
    expect(h.updateToolEvent(chatId, 't0', { decision: 'allowed' })).toEqual(stored());
    expect(h.updateToolEvent(chatId, 't0', { ok: false, result: 'token=abc123def456ghi789' })).toEqual(stored());
    expect(stored()).toMatchObject({ input, decision: 'allowed', ok: false, result: '[REDACTED]' });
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
