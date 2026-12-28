import { beforeEach, describe, expect, it } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { openDatabase } from '../../electron/store/db';
import { findInChat } from '../../electron/store/find';
import { History } from '../../electron/store/history';
import { Store } from '../../electron/store/repo';
import { Redactor } from '../../electron/shared/recording';

let db: DatabaseSync;
let history: History;
let chat: number;
let other: number;
const say = (text: string, chatId = chat, author: 'affluent' | 'claude' = 'claude') =>
  history.addMessage({ chatId, author, kind: 'text', text }).id;
const step = (tool: string, input: unknown, result: string | null = null, chatId = chat) => {
  const item = history.addToolEvent({ chatId, provider: 'claude', toolUseId: `tu-${Math.random()}`, tool, input });
  if (result !== null)
    history.updateToolEvent(chatId, item.type === 'tool' ? (item.toolUseId ?? '') : '', { result, ok: true });
  return item.id;
};

beforeEach(() => {
  db = openDatabase(':memory:');
  const store = new Store(db);
  history = new History(db);
  const p = store.addProject('C:\\code\\keep', 'keep').id;
  chat = store.createChat(p, 'Lantern Keep', 'claude').id;
  other = store.createChat(p, 'Other', 'claude').id;
});

describe('Ctrl+F in the database', () => {
  it('says which messages of this chat have the words, oldest first, and how often', () => {
    const a = say('The fog gate. FOG!', chat, 'affluent');
    say('Nothing here');
    const c = say('unfoggy');
    say('fog elsewhere', other);
    const hits = findInChat(db, chat, 'fog');
    expect(hits.map((h) => [h.messageId, h.n])).toEqual([
      [a, 2],
      [c, 1],
    ]);
    expect(hits[0]!.ord).toBeLessThan(hits[1]!.ord);
  });

  it('counts what reads on the page: words with marks between them, not the marks or an address', () => {
    const a = say('The **fog** gate');
    say('See [here](https://example.com/fog)');
    expect(findInChat(db, chat, 'the fog gate').map((h) => h.messageId)).toEqual([a]);
    expect(findInChat(db, chat, 'fog').map((h) => h.messageId)).toEqual([a]);
  });

  it('finds a word whose mark stands between it and the next sign', () => {
    const texts = ['**Fix**: the gate', 'See `src/App.tsx`:42', 'Look in the **lantern**.', 'Run (`npm test`) first'];
    const ids = texts.map((t) => say(t));
    const asked = ['fix:', 'src/app.tsx:42', 'the lantern.', 'npm test)'];
    expect(asked.map((q) => findInChat(db, chat, q).map((h) => h.messageId))).toEqual(ids.map((id) => [id]));
  });

  it('counts what I typed as it shows: letter by letter, unless it is drawn as Markdown', () => {
    const plain = say('is `fog` in [here](https://example.com/fog) or _fog_', chat, 'affluent');
    const drawn = say('- is `fog` in [here](https://example.com/fog)', chat, 'affluent');
    const n = (q: string) => findInChat(db, chat, q).map((h) => [h.messageId, h.n]);
    expect(n('fog')).toEqual([
      [plain, 3],
      [drawn, 1],
    ]);
    expect(n('_fog_')).toEqual([[plain, 1]]);
    expect(n('is fog in here')).toEqual([[drawn, 1]]);
  });

  it('takes signs that mean something to SQL as they stand', () => {
    const a = say('100% of a_b');
    say('100 of axb');
    expect(findInChat(db, chat, '100%').map((h) => h.messageId)).toEqual([a]);
    expect(findInChat(db, chat, 'a_b').map((h) => h.messageId)).toEqual([a]);
    expect(findInChat(db, chat, "'; DROP TABLE messages; --")).toEqual([]);
    expect(findInChat(db, chat, '\\')).toEqual([]);
  });

  it('finds letters outside ASCII and either kind of quote', () => {
    const a = say('Der \u00dcberblick');
    const b = say('It\u2019s ready');
    expect(findInChat(db, chat, '\u00fcberblick').map((h) => h.messageId)).toEqual([a]);
    expect(findInChat(db, chat, "it's").map((h) => h.messageId)).toEqual([b]);
  });

  it('finds nothing for nothing', () => {
    say('words');
    expect(findInChat(db, chat, '   ')).toEqual([]);
  });

  it('finds commands, output, diffs and file names inside tool steps alongside messages in order', () => {
    const m1 = say('Starting the check');
    const bashId = step('Bash', { command: 'npm run build-orion' }, 'Compiled orion-core\nDone orion');
    const readId = step('Read', { file_path: 'C:\\repo\\src\\orion-gate.ts' }, 'export const x = 1;');
    const editId = step(
      'Edit',
      { file_path: 'C:\\repo\\src\\orion-panel.ts', old_string: 'oldVal', new_string: 'orionVal' },
      'Updated',
    );
    const m2 = say('Orion finished cleanly');

    const hits = findInChat(db, chat, 'orion');
    expect(hits.map((h) => [h.kind ?? 'message', h.messageId, h.n])).toEqual([
      ['tool', bashId, 3],
      ['tool', readId, 1],
      ['tool', editId, 2],
      ['message', m2, 1],
    ]);
    // Ordered strictly by ord, oldest first.
    for (let i = 1; i < hits.length; i++) {
      expect(hits[i]!.ord).toBeGreaterThan(hits[i - 1]!.ord);
    }

    // Windows single-backslash path search works on Read and Edit steps.
    expect(findInChat(db, chat, 'src\\orion-gate.ts').map((h) => [h.kind, h.messageId])).toEqual([['tool', readId]]);
    expect(findInChat(db, chat, 'src\\orion-panel.ts').map((h) => [h.kind, h.messageId])).toEqual([['tool', editId]]);
    // Never matches across the BLOCK boundary between command and output.
    expect(findInChat(db, chat, 'build-orion compiled')).toEqual([]);
    // Message 1 didn't match.
    expect(hits.some((h) => h.messageId === m1 && h.kind !== 'tool')).toBe(false);
  });

  it('keeps real names and paths hidden in tool steps while Recording mode is on', () => {
    const rec = new Redactor({ on: true, level: 'strict', salt: 'test-salt-0123456789abcdef' });
    rec.register(['SecretProject', 'Lantern Keep']);

    const readId = step('Read', { file_path: 'C:\\Users\\alice\\SecretProject\\auth-token.ts' }, 'ok');
    const bashId = step(
      'Bash',
      { command: 'node C:\\Users\\alice\\SecretProject\\check.mjs' },
      'SecretProject passed smoke-check-42',
    );

    // Real path segments and project names must NOT match when Recording mode is on.
    expect(findInChat(db, chat, 'SecretProject', rec)).toEqual([]);
    expect(findInChat(db, chat, 'alice', rec)).toEqual([]);
    expect(findInChat(db, chat, 'auth-token', rec)).toEqual([]);

    // Non-identifying command/output text still matches.
    expect(findInChat(db, chat, 'smoke-check-42', rec).map((h) => [h.kind, h.messageId, h.n])).toEqual([
      ['tool', bashId, 1],
    ]);

    // The visible redacted path stand-in matches what the screen renders.
    const maskedPath = rec.path('C:\\Users\\alice\\SecretProject\\auth-token.ts');
    const maskedStem = maskedPath.split('\\').pop()!;
    expect(findInChat(db, chat, maskedStem, rec).map((h) => [h.kind, h.messageId])).toEqual([['tool', readId]]);
  });

  it('reaches old tool steps far back in history via reachOfTool and stays fast on thousands of items', () => {
    const firstTool = step('Bash', { command: 'echo ancient-signal-99' }, 'ancient-signal-99');
    const addMsg = db.prepare(
      "INSERT INTO messages (chat_id, ord, author, kind, text) VALUES (?, ?, 'claude', 'text', ?)",
    );
    const addTool = db.prepare(
      "INSERT INTO tool_events (chat_id, ord, provider, tool_use_id, tool, input, result, decision, ok) VALUES (?, ?, 'claude', ?, 'Bash', ?, ?, 'auto', 1)",
    );
    db.exec('BEGIN');
    for (let i = 2; i <= 2500; i++) {
      if (i % 5 === 0) addTool.run(chat, i, `tu-${i}`, JSON.stringify({ command: `run step ${i}` }), `output ${i}`);
      else addMsg.run(chat, i, `Message number ${i} about the lantern room.`);
    }
    db.exec('COMMIT');

    const reach = history.reachOfTool(chat, firstTool);
    expect(reach).toBeGreaterThanOrEqual(2500);
    const tail = history.listTail(chat, reach!);
    expect(tail.items.some((i) => i.type === 'tool' && i.id === firstTool)).toBe(true);

    const t0 = performance.now();
    const hits = findInChat(db, chat, 'ancient-signal-99');
    const elapsed = performance.now() - t0;
    expect(hits).toEqual([{ kind: 'tool', messageId: firstTool, ord: 1, n: 2 }]);
    expect(elapsed).toBeLessThan(200);
  });
});
