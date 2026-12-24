import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { History } from '../../electron/store/history';
import { ChatManager } from '../../electron/chat/manager';
import { flushDraft, appendToDraft, chatDraftKey } from '../../src/components/useDraft';

describe('Performance optimizations: tailed chat snapshots and debounced drafts', () => {
  let db: ReturnType<typeof openDatabase>;

  beforeEach(() => {
    db = openDatabase(':memory:');
  });

  afterEach(() => {
    db.close();
  });

  it('History.listTail returns the newest N messages and tool events in ascending order with hasEarlier', () => {
    const store = new Store(db);
    const history = new History(db);
    const proj = store.addProject('/tmp/perf-proj', 'Perf');
    const chat = store.createChat(proj.id, 'Long chat', 'claude');

    for (let i = 1; i <= 25; i++) {
      history.addMessage({ chatId: chat.id, author: 'affluent', kind: 'text', text: `User ${i}` });
      history.addToolEvent({ chatId: chat.id, provider: 'claude', toolUseId: `t-${i}`, tool: 'Read', input: { i } });
      history.addMessage({ chatId: chat.id, author: 'claude', kind: 'text', text: `Reply ${i}` });
    }

    const full = history.list(chat.id);
    expect(full).toHaveLength(75);

    const tail = history.listTail(chat.id, 10);
    expect(tail.hasEarlier).toBe(true);
    expect(tail.items).toHaveLength(10);
    expect(tail.items.map((x) => `${x.type}:${x.id}`)).toEqual(full.slice(-10).map((x) => `${x.type}:${x.id}`));

    const allViaTail = history.listTail(chat.id, 100);
    expect(allViaTail.hasEarlier).toBe(false);
    expect(allViaTail.items).toHaveLength(75);
  });

  it('ChatManager.snapshot supports optional tail without changing default full snapshot', () => {
    const store = new Store(db);
    const history = new History(db);
    const proj = store.addProject('/tmp/perf-proj-2', 'Perf2');
    const chat = store.createChat(proj.id, 'Long chat 2', 'claude');
    for (let i = 1; i <= 12; i++) {
      history.addMessage({ chatId: chat.id, author: 'affluent', kind: 'text', text: `Msg ${i}` });
    }

    const manager = new ChatManager({
      store,
      history,
      providers: {} as never,
      emit: () => undefined,
      log: { info: () => undefined, warn: () => undefined, error: () => undefined } as never,
      denyRules: () => [],
      notify: () => undefined,
      preamble: () => '',
      reviewDiff: async () => '',
    });

    const full = manager.snapshot(chat.id);
    expect(full.items).toHaveLength(12);
    expect(full.hasEarlier).toBeUndefined();

    const tailed = manager.snapshot(chat.id, 5);
    expect(tailed.items).toHaveLength(5);
    expect(tailed.hasEarlier).toBe(true);
    expect(tailed.items.map((i) => i.id)).toEqual(full.items.slice(-5).map((i) => i.id));
  });

  it('appendToDraft and flushDraft keep secrets out of localStorage', () => {
    const map = new Map<string, string>();
    const storage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    };
    (globalThis as unknown as { localStorage: typeof storage }).localStorage = storage;

    const k1 = chatDraftKey(9001);
    appendToDraft(k1, 'hello world');
    expect(map.get(k1)).toBe('hello world');

    const k2 = chatDraftKey(9002);
    appendToDraft(k2, 'sk-ant-123456789012345678901234567890');
    flushDraft(k2);
    expect(map.has(k2)).toBe(false);
  });
});
