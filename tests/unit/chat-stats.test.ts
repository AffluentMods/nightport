import { beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../electron/store/db';
import { Store } from '../../electron/store/repo';
import { chatMessageStats } from '../../electron/store/chat-stats';
import { History } from '../../electron/store/history';
import { cityWork } from '../../electron/city-work';
import { buildGraph } from '../../electron/graph/build';

// Each chat's size for the Brain and the City: the same numbers the old whole-table query gave, but
// a chat whose messages didn't change isn't read again (that read blocked the main process for a few
// hundred ms on a profile with long chats, every time the Brain or Home opened).

describe('chat message stats', () => {
  let db: DatabaseSync;
  let p: number;
  const chat = (title: string) =>
    Number(
      db
        .prepare("INSERT INTO chats (project_id, title, provider, created_at) VALUES (?, ?, 'claude', ?)")
        .run(p, title, '2026-11-01 10:00:00').lastInsertRowid,
    );
  const say = (chatId: number, author: string, text: string, kind = 'text', at = '2026-11-02 10:00:00') =>
    Number(
      db
        .prepare('INSERT INTO messages (chat_id, author, kind, text, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(chatId, author, kind, text, at).lastInsertRowid,
    );
  /** What buildGraph and cityWork asked the database before. */
  const wholeTable = () =>
    db
      .prepare(
        `SELECT chat_id, MAX(created_at) AS last_at, COUNT(*) AS messages,
                SUM(CASE WHEN length(trim(text)) = 0 THEN 0
                         ELSE length(trim(text)) - length(replace(trim(text), ' ', '')) + 1 END) AS words
           FROM messages WHERE kind IN ('text', 'review') GROUP BY chat_id`,
      )
      .all() as unknown as { chat_id: number; last_at: string; messages: number; words: number }[];

  beforeEach(() => {
    db = openDatabase(':memory:');
    p = new Store(db).addProject('C:\\code\\alpha', 'Alpha').id;
  });

  it('gives what the whole-table query gave, and my first ask', () => {
    const a = chat('A');
    const b = chat('B');
    say(a, 'affluent', '  fix the   parser please ', 'text', '2026-11-02 10:00:00');
    say(a, 'claude', 'done, it parses now', 'text', '2026-11-02 10:05:00');
    say(a, 'claude', 'a note that is not counted', 'note', '2026-11-03 10:00:00');
    say(b, 'claude', 'review: looks good', 'review');
    say(b, 'affluent', '', 'text');
    const stats = chatMessageStats(db);
    for (const r of wholeTable()) {
      expect(stats.get(r.chat_id)).toMatchObject({ lastAt: r.last_at, messages: r.messages, words: r.words });
    }
    expect(stats.get(a)!.firstAsk).toBe('  fix the   parser please ');
    expect(stats.get(b)!.firstAsk).toBe('');
  });

  it('reads again only the chats whose messages changed, and sees a cut', () => {
    const a = chat('A');
    const b = chat('B');
    say(a, 'affluent', 'one two');
    const last = say(b, 'affluent', 'three');
    const first = chatMessageStats(db);
    const again = chatMessageStats(db);
    expect(again.get(a)).toBe(first.get(a));
    expect(again.get(b)).toBe(first.get(b));
    say(a, 'claude', 'four five six');
    const next = chatMessageStats(db);
    expect(next.get(b)).toBe(first.get(b));
    expect(next.get(a)).toMatchObject({ messages: 2, words: 5 });
    // A rewind cuts messages: the count changes, so the chat is read again.
    say(b, 'claude', 'seven');
    db.prepare('DELETE FROM messages WHERE id > ? AND chat_id = ?').run(last - 1, b);
    expect(chatMessageStats(db).has(b)).toBe(false);
  });

  it('adds only new messages to a chat that grew, and counts it all again after a rewind and a new reply', () => {
    const a = chat('A');
    say(a, 'affluent', 'first ask here', 'text', '2026-11-02 10:00:00');
    const mid = say(a, 'claude', 'one two three', 'text', '2026-11-02 10:01:00');
    chatMessageStats(db);
    say(a, 'claude', 'four five', 'text', '2026-11-03 09:00:00');
    say(a, 'claude', 'not counted', 'note', '2026-11-04 09:00:00');
    const same = () => {
      const r = wholeTable().find((x) => x.chat_id === a)!;
      expect(chatMessageStats(db).get(a)).toEqual({
        lastAt: r.last_at,
        messages: r.messages,
        words: r.words,
        firstAsk: 'first ask here',
      });
    };
    same();
    // Rewind: cut the reply and what came after, then a new reply, so the count is the same again.
    db.prepare('DELETE FROM messages WHERE chat_id = ? AND id >= ?').run(a, mid);
    say(a, 'claude', 'a b', 'text', '2026-11-02 10:02:00');
    say(a, 'claude', 'c', 'text', '2026-11-02 10:03:00');
    say(a, 'claude', 'd', 'text', '2026-11-02 10:04:00');
    same();
  });

  it('forgets a chat whose messages were cut, even when the new ones take the same ids and time', () => {
    const a = chat('A');
    const at = '2026-11-02 10:00:00';
    const put = (ord: number, text: string) =>
      db
        .prepare(
          "INSERT INTO messages (chat_id, ord, author, kind, text, created_at) VALUES (?, ?, 'claude', 'text', ?, ?)",
        )
        .run(a, ord, text, at);
    put(1, 'one');
    put(2, 'two three four');
    expect(chatMessageStats(db).get(a)!.words).toBe(4);
    new History(db).cutFrom(a, 2);
    put(2, 'five');
    expect(chatMessageStats(db).get(a)!.words).toBe(2);
  });

  it('feeds the City and the graph the same sizes', () => {
    const a = chat('A');
    say(a, 'affluent', 'make the build faster');
    say(a, 'claude', 'it is faster now', 'text', '2026-11-04 10:00:00');
    const work = cityWork(db).chats.find((c) => c.id === a)!;
    expect(work).toMatchObject({ words: 8, messages: 2 });
    const node = buildGraph(db).nodes.find((n) => n.id === `c:${a}`)!;
    expect(node.size).toBe(8);
    expect(node.gist).toBe('make the build faster');
  });
});
