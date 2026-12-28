import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { ChatManager } from '../../electron/chat/manager';
import { cleanTitle } from '../../electron/local-ai/service';
import type { Logger } from '../../electron/log';
import { FakeProvider } from '../../electron/providers/fake';
import { titleFrom } from '../../electron/router/send';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { MessageQueue, QUEUE_MAX } from '../../electron/store/queue';
import { Store, UserError } from '../../electron/store/repo';

// Messages I send while a model works wait in a queue, editable, and go one at a time as turns end.
// A turn I stopped leaves the queue waiting; "send now" stops the turn and sends at once.

const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };
let db: DatabaseSync;
let store: Store;
let history: History;
let queue: MessageQueue;
let fake: FakeProvider;
let manager: ChatManager;
let chatId: number;

beforeEach(() => {
  db = openDatabase(':memory:');
  store = new Store(db);
  history = new History(db);
  queue = new MessageQueue(db);
  fake = new FakeProvider('claude');
  manager = new ChatManager({
    store,
    history,
    queue,
    providers: { claude: fake },
    reviewDiff: async () => '',
    preamble: () => '',
    log,
    denyRules: () => [],
    emit: () => undefined,
    notify: () => undefined,
  });
  chatId = store.createChat(store.addProject('C:\\code\\demo', 'demo').id, 'Test chat', 'claude').id;
});

afterEach(() => {
  manager.closeAll();
  db.close();
});

const mine = () =>
  manager
    .snapshot(chatId)
    .items.filter((i) => i.type === 'message' && i.author === 'affluent')
    .map((i) => (i.type === 'message' ? i.text : ''));
const idle = () => vi.waitFor(() => expect(manager.isBusy(chatId)).toBe(false), { timeout: 8000 });

describe('the queue store', () => {
  it('keeps order, edits, takes, and stops at the limit', () => {
    const a = queue.add(chatId, ' first ');
    queue.add(chatId, 'second', [4, 5]);
    expect(queue.list(chatId).map((q) => q.text)).toEqual(['first', 'second']);
    expect(queue.list(chatId)[1]!.attachmentIds).toEqual([4, 5]);
    expect(queue.edit(a.id, 'first, edited').text).toBe('first, edited');
    expect(() => queue.edit(a.id, '   ')).toThrow(UserError);
    expect(queue.next(chatId)!.text).toBe('first, edited');
    expect(queue.list(chatId).map((q) => q.text)).toEqual(['second']);
    for (let i = queue.list(chatId).length; i < QUEUE_MAX; i++) queue.add(chatId, `m${i}`);
    expect(() => queue.add(chatId, 'one too many')).toThrow(`${QUEUE_MAX} messages are already waiting`);
  });
});

describe('the queue in a chat', () => {
  it('sends queued messages one at a time, each as its own turn, after the turn ends', async () => {
    manager.send(chatId, 'first');
    expect(manager.isBusy(chatId)).toBe(true);
    manager.enqueue(chatId, 'second');
    manager.enqueue(chatId, 'third');
    expect(manager.snapshot(chatId).queue.map((q) => q.text)).toEqual(['second', 'third']);
    await vi.waitFor(() => expect(mine()).toEqual(['first', 'second', 'third']), { timeout: 8000 });
    await idle();
    expect(manager.snapshot(chatId).queue).toEqual([]);
    expect(fake.sessions.at(-1)!.sent.map((s) => s.text)).toEqual(['first', 'second', 'third']);
  });

  it("a queued message that can't go keeps its place, and says why when I press Send next", async () => {
    manager.enqueue(chatId, 'sent at once');
    manager.enqueue(chatId, 'first');
    manager.enqueue(chatId, 'second');
    const send = vi.spyOn(manager, 'send').mockImplementation(() => {
      throw new UserError('This chat works in a folder that is gone.');
    });
    await idle();
    await new Promise((r) => setTimeout(r, 50));
    expect(manager.snapshot(chatId).queue.map((q) => q.text)).toEqual(['first', 'second']);
    expect(() => manager.sendNext(chatId, true)).toThrow('folder that is gone');
    await expect(manager.sendQueuedNow(manager.snapshot(chatId).queue[0]!.id)).rejects.toThrow('gone');
    expect(manager.snapshot(chatId).queue.map((q) => q.text)).toEqual(['first', 'second']);
    send.mockRestore();
    manager.sendNext(chatId);
    await vi.waitFor(() => expect(mine()).toEqual(['sent at once', 'first', 'second']), { timeout: 8000 });
  });

  it('Stop holds the queue even when the turn ends by itself at that moment', async () => {
    manager.send(chatId, 'slow one');
    manager.enqueue(chatId, 'after it');
    const session = fake.sessions.at(-1)!;
    vi.spyOn(session, 'interrupt').mockResolvedValue(undefined);
    await manager.interrupt(chatId);
    session.opts.onEvent({ kind: 'done', reason: 'completed', isError: false });
    await new Promise((r) => setTimeout(r, 50));
    expect(mine()).toEqual(['slow one']);
    expect(manager.snapshot(chatId).queue.map((q) => q.text)).toEqual(['after it']);
  });

  it("a model program that dies with work of its own open doesn't leave the chat working", async () => {
    manager.send(chatId, 'slow one');
    const { onEvent } = fake.sessions.at(-1)!.opts;
    onEvent({
      kind: 'task',
      taskId: 't1',
      status: 'running',
      description: 'npm run dev',
      taskType: 'local_bash',
      background: true,
    });
    onEvent({ kind: 'session-ended' });
    expect(manager.isWorking(chatId)).toBe(false);
    const last = manager
      .snapshot(chatId)
      .items.filter((i) => i.type === 'message')
      .at(-1)!;
    expect(last.type === 'message' && last.text).toContain('closed before it finished');
  });

  it('a dev server left running is not an answer still coming, but a subagent is', () => {
    manager.enqueue(chatId, 'slow one');
    const { onEvent } = fake.sessions.at(-1)!.opts;
    onEvent({
      kind: 'task',
      taskId: 't1',
      status: 'running',
      description: 'npm run dev',
      taskType: 'local_bash',
      background: true,
    });
    onEvent({ kind: 'done', reason: 'completed', isError: false });
    expect([manager.isWorking(chatId), manager.isAnswering(chatId)]).toEqual([true, false]);
    onEvent({
      kind: 'task',
      taskId: 't2',
      status: 'running',
      description: 'research',
      taskType: 'local_agent',
      background: true,
    });
    expect(manager.isAnswering(chatId)).toBe(true);
  });

  it('waits after a turn I stopped, until I send the next one', async () => {
    manager.send(chatId, 'slow one');
    manager.enqueue(chatId, 'after it');
    await manager.interrupt(chatId);
    await idle();
    await new Promise((r) => setTimeout(r, 50));
    expect(mine()).toEqual(['slow one']);
    expect(manager.snapshot(chatId).queue.map((q) => q.text)).toEqual(['after it']);
    manager.sendNext(chatId);
    expect(mine()).toEqual(['slow one', 'after it']);
  });

  it('send now stops the turn and sends that message first, keeping the rest queued', async () => {
    manager.send(chatId, 'slow one');
    manager.enqueue(chatId, 'later');
    const urgent = manager.enqueue(chatId, 'urgent');
    await manager.sendQueuedNow(urgent.id);
    expect(mine()).toEqual(['slow one', 'urgent']);
    await vi.waitFor(() => expect(mine()).toEqual(['slow one', 'urgent', 'later']), { timeout: 8000 });
  });

  it('says which message a queued one became, and nothing of one that waits or was removed', async () => {
    manager.send(chatId, 'slow one');
    const next = manager.enqueue(chatId, 'next');
    const now = manager.enqueue(chatId, 'now');
    const never = manager.enqueue(chatId, 'never');
    expect(manager.sentFromQueue(next.id)).toBeNull();
    manager.removeQueued(never.id);
    const sent = await manager.sendQueuedNow(now.id);
    expect(manager.sentFromQueue(now.id)).toBe(sent.id);
    await vi.waitFor(() => expect(mine()).toEqual(['slow one', 'now', 'next']), { timeout: 8000 });
    const item = manager.snapshot(chatId).items.find((i) => i.type === 'message' && i.text === 'next');
    expect(manager.sentFromQueue(next.id)).toBe(item!.id);
    expect(manager.sentFromQueue(never.id)).toBeNull();
  });

  it('a message queued after the turn already ended goes at once', () => {
    manager.enqueue(chatId, 'nothing running');
    expect(mine()).toEqual(['nothing running']);
    expect(manager.snapshot(chatId).queue).toEqual([]);
  });

  it("a message I'm editing isn't sent when the turn ends; it goes once I'm done", async () => {
    manager.send(chatId, 'first');
    const q = manager.enqueue(chatId, 'second');
    manager.holdQueued(q.id, true);
    expect(manager.snapshot(chatId).queue[0]!.held).toBe(true);
    await idle();
    await new Promise((r) => setTimeout(r, 50));
    // The turn ended normally, but the next one is open for editing: it waits.
    expect(mine()).toEqual(['first']);
    manager.editQueued(q.id, 'second, edited');
    manager.holdQueued(q.id, false);
    await vi.waitFor(() => expect(mine()).toEqual(['first', 'second, edited']), { timeout: 8000 });
    expect(manager.snapshot(chatId).queue).toEqual([]);
  });

  it("a page that crashed lets go of what it held, but nothing goes out by itself; a phone's hold stays", async () => {
    manager.send(chatId, 'first');
    const edited = manager.enqueue(chatId, 'half edited');
    const phones = manager.enqueue(chatId, 'open on the phone');
    manager.holdQueued(edited.id, true);
    manager.holdQueued(phones.id, true, chatId);
    await idle();
    manager.dropHolds();
    await new Promise((r) => setTimeout(r, 50));
    expect(mine()).toEqual(['first']);
    expect(manager.snapshot(chatId).queue.map((q) => Boolean(q.held))).toEqual([false, true]);
    // Free again: it can be sent.
    manager.sendQueuedNow(edited.id);
    await vi.waitFor(() => expect(mine()).toEqual(['first', 'half edited']), { timeout: 8000 });
  });

  it('a page that crashes the moment a turn ends still sends nothing by itself', async () => {
    manager.send(chatId, 'first');
    const edited = manager.enqueue(chatId, 'half edited');
    manager.holdQueued(edited.id, true);
    // Between the turn's end and the next message going out there is one tick: crash in it.
    await new Promise<void>((resolve) => {
      const look = () => {
        if (manager.isBusy(chatId)) return void queueMicrotask(() => setImmediate(look));
        manager.dropHolds();
        resolve();
      };
      const setBusy = vi.spyOn(store, 'setRunning').mockImplementation((id, running) => {
        if (id === chatId && !running) queueMicrotask(look);
      });
      expect(setBusy).toBeDefined();
    });
    await new Promise((r) => setTimeout(r, 50));
    expect(mine()).toEqual(['first']);
    expect(manager.snapshot(chatId).queue.map((q) => q.text)).toEqual(['half edited']);
    manager.sendQueuedNow(edited.id);
    await vi.waitFor(() => expect(mine()).toEqual(['first', 'half edited']), { timeout: 8000 });
  });

  it("letting go of a held message after a stop doesn't send it: the queue still waits for me", async () => {
    manager.send(chatId, 'slow one');
    const q = manager.enqueue(chatId, 'after it');
    manager.holdQueued(q.id, true);
    await manager.interrupt(chatId);
    await idle();
    manager.holdQueued(q.id, false);
    await new Promise((r) => setTimeout(r, 50));
    expect(mine()).toEqual(['slow one']);
    expect(manager.snapshot(chatId).queue.map((x) => x.text)).toEqual(['after it']);
  });

  it('a queued message can go to another chat instead: sent there, or queued there if that one is busy', async () => {
    const other = store.createChat(store.getChat(chatId).projectId, 'Other chat', 'claude').id;
    const theirs = () =>
      manager
        .snapshot(other)
        .items.filter((i) => i.type === 'message' && i.author === 'affluent')
        .map((i) => (i.type === 'message' ? i.text : ''));
    manager.send(chatId, 'slow one');
    const a = manager.enqueue(chatId, 'for the other chat');
    expect(manager.moveQueued(a.id, other)).toEqual({ queued: false });
    expect(manager.snapshot(chatId).queue).toEqual([]);
    expect(theirs()).toEqual(['for the other chat']);
    // The other chat is busy with it now: the next one waits in its queue.
    const b = manager.enqueue(chatId, 'second for it');
    expect(manager.moveQueued(b.id, other)).toEqual({ queued: true });
    expect(manager.snapshot(other).queue.map((x) => x.text)).toEqual(['second for it']);
    expect(() => manager.moveQueued(manager.enqueue(chatId, 'stay').id, chatId)).toThrow(UserError);
    await manager.interrupt(chatId);
    await manager.interrupt(other);
  });
});

describe('naming a new chat', () => {
  it("takes the first line of my first message, cut at a word, as the chat's first title", () => {
    expect(titleFrom('Fix the login bug\nIt fails on Windows')).toBe('Fix the login bug');
    expect(titleFrom('   ')).toBe('New chat');
    const long = titleFrom(
      'Please look through the uploader module and tell me why retries never happen after a timeout',
    );
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long).toBe('Please look through the uploader module and tell me why...');
  });

  it("tidies the local model's title, and refuses one that isn't a title", () => {
    expect(cleanTitle('"Uploader retry plan."')).toBe('Uploader retry plan');
    expect(cleanTitle('## Title: Fix login on Windows\nmore')).toBe('Fix login on Windows');
    expect(cleanTitle('x')).toBeNull();
    expect(cleanTitle('This is a whole sentence that goes on far too long to be a chat title at all')).toBeNull();
  });
});
