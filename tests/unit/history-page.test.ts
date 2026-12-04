import { describe, expect, it } from 'vitest';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { History } from '../../electron/store/history';

// A page of a chat's messages straight from the database, for the Desktop link: newest first by
// page, oldest first within one, tool events left out.
describe('a page of messages', () => {
  it('pages back from the newest, says when there are more, and refuses a message that is gone', () => {
    const db = openDatabase(':memory:');
    const store = new Store(db);
    const history = new History(db);
    const project = store.addProject('C:/demo', 'demo');
    const chat = store.createChat(project.id, 'Paged', 'claude');
    const ids: number[] = [];
    for (let i = 1; i <= 5; i++) {
      ids.push(
        history.addMessage({ chatId: chat.id, author: i % 2 ? 'affluent' : 'claude', kind: 'text', text: `m${i}` }).id,
      );
      if (i === 2)
        history.addToolEvent({ chatId: chat.id, provider: 'claude', toolUseId: 't1', tool: 'Read', input: { p: 'x' } });
    }
    const texts = (p: ReturnType<History['messagePage']>) => p!.messages.map((m) => m.text);
    const first = history.messagePage(chat.id, null, 2);
    expect(texts(first)).toEqual(['m4', 'm5']);
    expect(first!.more).toBe(true);
    const second = history.messagePage(chat.id, ids[3]!, 2);
    expect(texts(second)).toEqual(['m2', 'm3']);
    const last = history.messagePage(chat.id, ids[1]!, 2);
    expect(texts(last)).toEqual(['m1']);
    expect(last!.more).toBe(false);
    expect(history.messagePage(chat.id, 999_999, 2)).toBeNull();
    db.close();
  });
});
