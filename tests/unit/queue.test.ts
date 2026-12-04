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

  it('a message queued after the turn already ended goes at once', () => {
    manager.enqueue(chatId, 'nothing running');
    expect(mine()).toEqual(['nothing running']);
    expect(manager.snapshot(chatId).queue).toEqual([]);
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
