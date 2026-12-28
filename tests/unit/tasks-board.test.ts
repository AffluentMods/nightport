import { expect, it, vi } from 'vitest';
import { ChatManager } from '../../electron/chat/manager';
import { TaskBoard } from '../../electron/chat/tasks';
import type { Logger } from '../../electron/log';
import { FakeProvider } from '../../electron/providers/fake';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { MessageQueue } from '../../electron/store/queue';
import { Store } from '../../electron/store/repo';

// What Tasks is told: how many tools a turn used, why one failed, and the messages that wait anywhere.

it('counts the tools of a turn, and keeps why it failed', () => {
  const board = new TaskBoard(() => undefined);
  board.toolUsed(1);
  board.turnStarted(1, 'claude');
  board.toolUsed(1);
  board.toolUsed(1);
  expect(board.snapshot().turns[0]!.toolUses).toBe(2);
  board.turnEnded(1, 'error', `Usage limit. ${'x'.repeat(500)}`);
  const [f] = board.snapshot().finished;
  expect(f).toMatchObject({ outcome: 'error', toolUses: 2 });
  expect(f!.reason).toHaveLength(300);
  board.turnStarted(1, 'claude');
  board.turnEnded(1, 'done', 'not an error');
  expect(board.snapshot().finished[0]!.reason).toBeUndefined();
});

it("lists every chat's waiting messages, cut short, and counts real tool calls", async () => {
  const log: Logger = { file: '', info: () => undefined, warn: () => undefined, error: () => undefined };
  const db = openDatabase(':memory:');
  const store = new Store(db);
  const queue = new MessageQueue(db);
  const manager = new ChatManager({
    store,
    history: new History(db),
    queue,
    providers: { claude: new FakeProvider('claude') },
    reviewDiff: async () => '',
    preamble: () => '',
    log,
    denyRules: () => [],
    emit: () => undefined,
    notify: () => undefined,
  } as unknown as ConstructorParameters<typeof ChatManager>[0]);
  const project = store.addProject('C:\\code\\demo', 'demo');
  const a = store.createChat(project.id, 'One', 'claude');
  const b = store.createChat(project.id, 'Two', 'claude');
  queue.add(a.id, 'first');
  queue.add(b.id, 'y'.repeat(5000));
  const { waiting } = manager.tasks();
  expect(waiting.map((q) => q.chatId)).toEqual([a.id, b.id]);
  expect(waiting[1]!.text.length).toBeLessThan(500);

  await manager.setOptions(a.id, { permissionMode: 'default' });
  manager.send(a.id, 'please run it');
  await vi.waitFor(() => expect(manager.tasks().turns[0]?.activity.kind).toBe('waiting'));
  manager.answerPermission(a.id, manager.snapshot(a.id).pending[0]!.requestId, { allow: true });
  await vi.waitFor(() => expect(manager.tasks().turns).toEqual([]));
  expect(manager.tasks().finished.find((f) => f.chatId === a.id && f.toolUses)).toMatchObject({ toolUses: 1 });
  manager.closeAll();
  db.close();
});
