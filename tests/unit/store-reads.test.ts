// What is read again and again on the thread that answers my typing: it must take the way an index gives, or
// what was read before, and say the same as the plain question asked of the whole table.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { statusSnapshot } from '../../electron/brain/assistant';
import { cityWork } from '../../electron/city-work';
import { getChatTool, searchVaultTool } from '../../electron/memory/tools';
import { Router } from '../../electron/router/router';
import { orderOf } from '../../electron/store/chat-order';
import { chatMessageStats, chatTokens, countAhead } from '../../electron/store/chat-stats';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { Store } from '../../electron/store/repo';
import { atOnce } from '../../electron/slices';
import { usageReport, usageToday } from '../../electron/usage';
import { plainSnippet, searchVault } from '../../electron/vault/search';
import type { ProviderId } from '../../electron/shared/types';

let db: DatabaseSync;
let store: Store;
let history: History;
let project: number;
beforeEach(() => {
  db = openDatabase(':memory:');
  store = new Store(db);
  history = new History(db);
  project = store.addProject('C:\\code\\demo', 'Demo').id;
});
afterEach(() => db.close());

const newChat = (title = 'Work', provider: ProviderId = 'claude') => store.createChat(project, title, provider).id;
const say = (chatId: number, text: string, author: 'affluent' | 'claude' = 'claude') =>
  history.addMessage({ chatId, author, kind: 'text', text });
/** What is asked of the database while something runs. */
function asked(work: () => unknown): string[] {
  const said: string[] = [];
  const real = db.prepare.bind(db);
  const spy = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
    said.push(sql);
    return real(sql);
  });
  try {
    work();
  } finally {
    spy.mockRestore();
  }
  return said;
}
const planOf = (sql: string) =>
  (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((s) => s.detail).join(' | ');

describe('a chat read by another one (get_chat)', () => {
  const texts = (out: string) => [...out.matchAll(/index="(\d+)"[^>]*>\n([^\n]*)\n/g)].map((m) => `${m[1]} ${m[2]}`);
  const whole = (chat: number, from: number, to: number) =>
    (
      db
        .prepare("SELECT text FROM messages WHERE chat_id = ? AND kind = 'text' ORDER BY COALESCE(ord, id), id")
        .all(chat) as { text: string }[]
    )
      .map((m, i) => `${i} ${m.text}`)
      .slice(from, to);

  it('gives the same messages from either end, whether or not each has its place', () => {
    const chat = newChat();
    for (let i = 0; i < 60; i++) say(chat, `Message ${i}`);
    // A message put between two others later on: its number is higher, its place is not.
    db.prepare('UPDATE messages SET ord = 5 WHERE chat_id = ? AND ord = 50').run(chat);
    const old = newChat('Old');
    for (let i = 0; i < 60; i++) say(old, `Old ${i}`);
    db.prepare('UPDATE messages SET ord = NULL WHERE chat_id = ? AND id % 2 = 0').run(old);
    for (const id of [chat, old])
      for (const [from, to] of [
        [0, 5],
        [3, 9],
        [40, 60],
        [55, 58],
        [20, 60],
        [0, 60],
      ] as const)
        expect(
          texts(getChatTool(db, { projectId: project }, { chat_id: id, from, to })),
          `${id} ${from}-${to}`,
        ).toEqual(whole(id, from, to));
    expect(texts(getChatTool(db, { projectId: project }, { chat_id: chat }))).toEqual(whole(chat, 50, 60));
    expect(orderOf(db, chat)).toBe('ord');
    expect(orderOf(db, old)).toBe('COALESCE(ord, id)');
  });

  it('sorts no texts: the index has them in order', () => {
    const chat = newChat();
    for (let i = 0; i < 20; i++) say(chat, `Message ${i}`);
    const read = asked(() => getChatTool(db, { projectId: project }, { chat_id: chat })).filter((q) =>
      q.includes('text, created_at FROM messages'),
    );
    expect(read).toHaveLength(1);
    expect(planOf(read[0]!)).not.toContain('TEMP B-TREE');
  });
});

describe('the overview for the assistant', () => {
  it("has each recent chat's last reply, and sorts no chat's texts for it", () => {
    const [a, b] = [newChat('Alpha'), newChat('Beta')];
    say(a, 'Do it', 'affluent');
    say(a, 'First answer');
    say(a, 'Second answer');
    say(a, 'Thanks', 'affluent');
    say(b, 'Only a question', 'affluent');
    const live = { isBusy: () => false, waiting: () => [], huddles: () => [], graphMap: () => '' };
    let out = '';
    const read = asked(() => (out = statusSnapshot(db, live)));
    expect(out).toMatch(/"Alpha".*: "Second answer"/);
    expect(out).toMatch(/"Beta" .*ago|"Beta".*just now/);
    expect(out).not.toMatch(/"Beta".*: "/);
    for (const q of read.filter((x) => /SELECT text FROM messages/.test(x))) expect(planOf(q)).not.toContain('TEMP');
  });
});

describe("a model's most recent chat", () => {
  it('is the one with the newest message, else the newest one, found without the messages of the others', () => {
    const router = new Router({ db, store } as unknown as ConstructorParameters<typeof Router>[0]);
    expect(router.chatFor(project, 'claude')).toBeNull();
    const [a, b, c] = [newChat('A'), newChat('B'), newChat('C')];
    newChat('Codex', 'codex');
    expect(router.chatFor(project, 'claude')?.id).toBe(c);
    say(b, 'one');
    say(a, 'two');
    expect(router.chatFor(project, 'claude')?.id).toBe(a);
    say(b, 'three');
    expect(router.chatFor(project, 'claude')?.id).toBe(b);
    store.archiveChat(b);
    const [q] = asked(() => expect(router.chatFor(project, 'claude')?.id).toBe(a));
    expect(planOf(q!)).toMatch(/SEARCH messages USING COVERING INDEX/);
    expect(q).not.toMatch(/JOIN messages/);
  });
});

describe('the vault search for models', () => {
  const note = (rel: string, kind: string, text: string) =>
    db
      .prepare(
        'INSERT INTO vault_files (path, kind, title, chat_id, url, mtime_ms, size, text) VALUES (?, ?, ?, NULL, NULL, ?, ?, ?)',
      )
      .run(rel, kind, rel, Date.UTC(2026, 10, 20), text.length, text);

  it('cuts the words out of the right notes, and only out of the ones it shows', () => {
    for (let i = 0; i < 40; i++)
      note(`library/n${i}.md`, i % 4 ? 'library' : 'attachment', `${'word '.repeat(i)} number${i} quokka here.`);
    let runs = 0;
    let cut = 0;
    const real = db.prepare.bind(db);
    const spy = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
      const s = real(sql);
      if (!sql.includes('snippet(')) return s;
      const all = s.all.bind(s) as (...a: unknown[]) => unknown[];
      s.all = ((...a: unknown[]) => {
        const rows = all(...a);
        cut += rows.length;
        runs++;
        return rows;
      }) as typeof s.all;
      return s;
    });
    const out = searchVaultTool(db, { query: 'quokka' });
    spy.mockRestore();
    // Only those it shows, and in one question: each one goes through every word that starts like this.
    expect([runs, cut]).toEqual([1, 15]);
    const shown = [...out.matchAll(/path="library\/n(\d+)\.md"[^>]*>\n([^\n]*)/g)];
    expect(shown).toHaveLength(15);
    for (const [, i, words] of shown) {
      expect(Number(i) % 4).not.toBe(0);
      expect(words).toContain(`number${i} quokka`);
    }
    // The same notes with the same words, in the same order, as one question for all of it gives.
    const whole = db
      .prepare(
        `SELECT v.path, snippet(vault_fts, -1, char(2), char(3), '...', 14) AS s FROM vault_fts
           JOIN vault_files v ON v.id = vault_fts.rowid WHERE vault_fts MATCH '"quokka"*' ORDER BY rank LIMIT 50`,
      )
      .all() as { path: string; s: string }[];
    expect(searchVault(db, { query: 'quokka' }).map((h) => [h.path, h.snippet])).toEqual(
      whole.map((w) => [w.path, plainSnippet(w.s)]),
    );
  });
});

describe('the finished steps of a chat', () => {
  let n = 0;
  const step = (chatId: number, tool: string, ok?: boolean) => {
    const toolUseId = `t${++n}`;
    const { id, ord } = history.addToolEvent({
      chatId,
      provider: 'claude',
      toolUseId,
      tool,
      input: { file_path: 'a' },
    });
    if (ok !== undefined) history.updateToolEvent(chatId, toolUseId, { ok, result: 'done' });
    return { id, ord, toolUseId };
  };
  const TOOLS = ['Write', 'Edit'];
  const ids = (chat: number, since?: string) => history.finishedSteps(chat, TOOLS, since).map((s) => s.id);
  const whole = (chat: number) =>
    (
      db
        .prepare(
          "SELECT id FROM tool_events WHERE chat_id = ? AND tool IN ('Write', 'Edit') AND ok = 1 ORDER BY COALESCE(ord, id), id",
        )
        .all(chat) as { id: number }[]
    ).map((r) => r.id);
  const reads = (work: () => unknown) => asked(work).filter((q) => /created_at AS createdAt FROM|createdAt, /.test(q));

  it('are read once, and are right however they end afterwards', () => {
    const chat = newChat();
    step(chat, 'Write', true);
    step(chat, 'Read', true);
    const open = step(chat, 'Edit');
    const failed = step(chat, 'Edit', false);
    expect(ids(chat)).toEqual(whole(chat));
    expect(reads(() => ids(chat))).toEqual([]);
    // One that was open ends well, one that failed is said to have gone well, and one the other way round.
    history.updateToolEvent(chat, open.toolUseId, { ok: true, result: 'done' });
    expect(ids(chat)).toEqual(whole(chat));
    history.updateToolEvent(chat, failed.toolUseId, { ok: true });
    history.updateToolEvent(chat, open.toolUseId, { ok: false });
    expect(ids(chat)).toEqual(whole(chat));
    expect(ids(chat)).toContain(failed.id);
    expect(ids(chat)).not.toContain(open.id);
    const late = step(chat, 'Write', true);
    expect(ids(chat).at(-1)).toBe(late.id);
    expect(ids(chat)).toEqual(whole(chat));
    expect(ids(chat, '9999')).toEqual([]);
    expect(history.finishedSteps(chat, ['Read'])).toHaveLength(1);
    expect(ids(chat)).toEqual(whole(chat));
  });

  it('forget what was taken back out, though its number comes again', () => {
    const chat = newChat();
    step(chat, 'Write', true);
    const gone = step(chat, 'Write', true);
    expect(ids(chat)).toHaveLength(2);
    history.cutFrom(chat, gone.ord);
    const again = step(chat, 'Write');
    expect(again.id).toBe(gone.id);
    expect(ids(chat)).toEqual(whole(chat));
    expect(ids(chat)).toHaveLength(1);
    const other = newChat('Other');
    step(other, 'Edit', true);
    expect(ids(other)).toHaveLength(1);
    store.archiveChat(other);
    store.deleteChatForever(other);
    expect(ids(other)).toEqual([]);
    // Many chats asked in turn: each is right, though not all are kept.
    const many = Array.from({ length: 25 }, (_, i) => newChat(`Chat ${i}`));
    for (const c of many) step(c, 'Write', true);
    for (let round = 0; round < 2; round++) for (const c of many) expect(ids(c)).toEqual(whole(c));
  });

  it('are stored once an outcome: nothing new to say writes nothing', () => {
    const chat = newChat();
    const { toolUseId } = step(chat, 'Write');
    const writes = (work: () => unknown) => asked(work).filter((q) => /^\s*UPDATE/.test(q)).length;
    let item: unknown;
    expect(
      writes(
        () => (item = history.updateToolEvent(chat, toolUseId, { ok: true, result: 'done', decision: 'allowed' })),
      ),
    ).toBe(1);
    expect(item).toEqual(history.list(chat)[0]);
    expect(item).toMatchObject({ ok: true, result: 'done', decision: 'allowed', input: { file_path: 'a' } });
    expect(writes(() => (item = history.updateToolEvent(chat, toolUseId, { decision: 'allowed' })))).toBe(0);
    expect(item).toEqual(history.list(chat)[0]);
  });
});

describe('the numbers on Home', () => {
  const used = (chatId: number, tokens: number) =>
    history.addUsage({ chatId, provider: 'claude', inputTokens: tokens, outputTokens: 1, costUsd: 0.5 });
  const wholeTokens = () =>
    new Map(
      (
        db
          .prepare('SELECT chat_id AS c, SUM(input_tokens + output_tokens) AS n FROM usage_events GROUP BY chat_id')
          .all() as { c: number; n: number }[]
      ).map((r) => [r.c, r.n]),
    );

  it('add up only the usage that is new, and lose what went with its chat', () => {
    const [a, b] = [newChat('A'), newChat('B')];
    used(a, 100);
    used(b, 200);
    expect(chatTokens(db)).toEqual(wholeTokens());
    used(a, 50);
    const [sum] = asked(() => chatTokens(db)).filter((q) => q.includes('SUM('));
    expect(planOf(sum!)).toContain('INTEGER PRIMARY KEY (rowid>?)');
    expect(cityWork(db).chats.find((c) => c.id === a)?.tokens).toBe(152);
    used(b, 7);
    chatTokens(db);
    store.archiveChat(b);
    store.deleteChatForever(b);
    // The new row gets the number of the one that is gone.
    used(a, 9);
    expect(chatTokens(db)).toEqual(wholeTokens());
    expect(cityWork(db).chats.map((c) => c.tokens)).toEqual([162]);
    // One whose usage is older than that of a chat that stays.
    const c = newChat('C');
    used(c, 5);
    used(a, 1);
    expect(chatTokens(db)).toEqual(wholeTokens());
    store.archiveChat(c);
    store.deleteChatForever(c);
    expect(chatTokens(db)).toEqual(wholeTokens());
  });

  it('are counted ahead a chat at a time, with the same outcome while messages come and go', () => {
    const chats = [newChat('A'), newChat('B'), newChat('C')];
    for (const c of chats) for (let i = 0; i < 5; i++) say(c, `words number ${i}`, i ? 'claude' : 'affluent');
    const ahead = countAhead(db);
    ahead.next();
    say(chats[0]!, 'one more');
    ahead.next();
    history.cutFrom(chats[1]!, 3);
    say(chats[1]!, 'another one instead');
    atOnce(ahead);
    const stats = chatMessageStats(db);
    const other = new Map(
      chats.map((c) => {
        const rows = db.prepare('SELECT text FROM messages WHERE chat_id = ?').all(c) as { text: string }[];
        return [c, { messages: rows.length, words: rows.reduce((n, r) => n + r.text.split(' ').length, 0) }];
      }),
    );
    for (const c of chats) expect(stats.get(c)).toMatchObject(other.get(c)!);
    // Counted once: there is nothing to do ahead any more.
    expect(asked(() => atOnce(countAhead(db)))).toEqual([]);
  });

  it("count today's usage alone for the title bar", () => {
    const chat = newChat();
    used(chat, 100);
    used(chat, 20);
    db.prepare("UPDATE usage_events SET created_at = '2020-01-01 00:00:00' WHERE input_tokens = 100").run();
    expect(usageToday(db)).toMatchObject({ messages: 1, inputTokens: 20 });
    // The report also counts what was read again from the cache, which the title bar doesn't show.
    const { cachedTokens, ...total } = usageReport(db).periods.find((p) => p.key === 'today')!.total;
    expect(cachedTokens).toBe(0);
    expect(usageToday(db)).toEqual(total);
    expect(asked(() => usageToday(db))).toHaveLength(1);
  });
});

it('keeps 64 MB of the database in memory, not 2', () => {
  expect(db.prepare('PRAGMA cache_size').get()).toEqual({ cache_size: -65536 });
});
