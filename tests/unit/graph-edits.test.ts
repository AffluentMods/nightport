// Which files each chat changed, read once a step: the graph asked every step ever taken for the whole text it
// wrote, again after every turn, on the thread that answers my typing.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { buildGraph } from '../../electron/graph/build';
import { chatEdits, placedFiles, readEdits } from '../../electron/graph/edits';
import { openDatabase } from '../../electron/store/db';
import { History } from '../../electron/store/history';
import { Store } from '../../electron/store/repo';

let dir: string;
let file: string;
let db: DatabaseSync;
let store: Store;
let history: History;
let project: number;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'np-edits-'));
  file = path.join(dir, 'test.db');
  db = openDatabase(file);
  store = new Store(db);
  history = new History(db);
  project = store.addProject(path.join(dir, 'repo'), 'Demo').id;
});
afterEach(() => {
  if (db.isOpen) db.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const newChat = (title = 'Work') => store.createChat(project, title, 'claude').id;
let n = 0;
const step = (chatId: number, tool: string, input: unknown) =>
  history.addToolEvent({ chatId, provider: 'claude', toolUseId: `t${++n}`, tool, input }) as {
    id: number;
    ord: number;
  };

type Edits = ReturnType<typeof chatEdits>;
const plain = (edits: Edits) =>
  [...edits].map(([chat, { files }]) => ({ chat, files: [...files.values()] })).sort((x, y) => x.chat - y.chat);
/** The same history read from nothing, by a connection that knows nothing yet. */
const fresh = () => {
  const other = new DatabaseSync(file, { readOnly: true });
  try {
    return plain(chatEdits(other));
  } finally {
    other.close();
  }
};
/** How many steps are read while something runs, on this thread. `afterFirst` runs once the first one was. */
async function readsOf(work: () => unknown, afterFirst?: () => void): Promise<number> {
  let reads = 0;
  const real = db.prepare.bind(db);
  const spy = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
    const s = real(sql);
    if (!sql.startsWith('SELECT tool, input')) return s;
    const get = s.get.bind(s) as (...a: unknown[]) => unknown;
    s.get = ((...a: unknown[]) => {
      const row = get(...a);
      if (++reads === 1) afterFirst?.();
      return row;
    }) as typeof s.get;
    return s;
  });
  await work();
  spy.mockRestore();
  return reads;
}

const SHAPES: [string, unknown][] = [
  ['Edit', { file_path: 'src/a.ts', old_string: 'a', new_string: 'b' }],
  ['Write', { file_path: 'src/A.ts', content: 'x'.repeat(9000) }],
  ['MultiEdit', { file_path: 'src/a.ts', edits: [] }],
  ['NotebookEdit', { notebook_path: 'n.ipynb' }],
  ['apply_patch', { changes: [{ path: 'x.ts' }, { path: 'y.ts' }, { nothing: 1 }, null] }],
  ['file_change', { files: [{ path: 'x.ts' }, { path: 'x.ts' }] }],
  ['edit_file', { path: 'z.ts' }],
  ['write_file', { absolute_path: 'C:\\elsewhere\\w.ts', path: 'w.ts' }],
  ['replace', { file_path: 5 }],
  ['Edit', 'not an object'],
  ['Edit', null],
  ['Bash', { command: 'ls', file_path: 'no.ts' }],
  ['Read', { file_path: 'no.ts' }],
];

describe('the files chats changed', () => {
  it('are read by a thread of its own when there are many, with the same outcome', async () => {
    const chats = [newChat('One'), newChat('Two'), newChat('Three')];
    db.exec('BEGIN');
    for (let i = 0; i < 2100; i++) {
      const [tool, input] = SHAPES[i % SHAPES.length]!;
      step(chats[i % 3]!, tool, input);
    }
    // Two of the same second, and one whose clock went back: the newest is the later one, and not that.
    db.prepare("UPDATE tool_events SET created_at = '2026-11-02 10:00:00' WHERE id % 7 = 0").run();
    db.prepare("UPDATE tool_events SET created_at = '2030-01-01 00:00:00' WHERE id = 100").run();
    db.prepare("UPDATE tool_events SET input = 'not json {' WHERE id = 200").run();
    db.exec('COMMIT');
    expect(await readsOf(() => readEdits(db))).toBe(0);
    const reads = await readsOf(() => expect(plain(chatEdits(db))).toEqual(fresh()));
    expect(reads).toBe(0);
    expect(plain(chatEdits(db)).map((c) => c.chat)).toEqual(chats);
  });

  it('are read once: after that only the steps that came since', async () => {
    const chat = newChat();
    for (const [tool, input] of SHAPES) step(chat, tool, input);
    const edits = SHAPES.filter(([tool]) => tool !== 'Bash' && tool !== 'Read').length;
    expect(await readsOf(() => readEdits(db))).toBeGreaterThanOrEqual(edits);
    expect(await readsOf(() => buildGraph(db, { docs: false }))).toBe(0);
    step(chat, 'Edit', { file_path: 'late.ts' });
    expect(await readsOf(() => buildGraph(db, { docs: false }))).toBe(1);
    expect(await readsOf(() => buildGraph(db, { docs: false }))).toBe(0);
    expect(plain(chatEdits(db))).toEqual(fresh());
  });

  it('stay right when steps are taken back and SQLite gives their numbers out again', () => {
    const [a, b] = [newChat('A'), newChat('B')];
    step(a, 'Write', { file_path: 'kept.ts' });
    step(b, 'Write', { file_path: 'theirs.ts' });
    const from = history.addMessage({ chatId: a, author: 'affluent', kind: 'text', text: 'Now this' });
    const gone = step(a, 'Write', { file_path: 'gone.ts' });
    chatEdits(db);
    history.cutFrom(a, from.ord);
    const again = step(b, 'Write', { file_path: 'next.ts' });
    expect(again.id).toBe(gone.id);
    expect(plain(chatEdits(db))).toEqual(fresh());
    expect(plain(chatEdits(db)).flatMap((c) => c.files.map((f) => f.file))).toEqual([
      'kept.ts',
      'theirs.ts',
      'next.ts',
    ]);
    // As many steps as before, and the same newest number, but another step.
    const two = step(a, 'Write', { file_path: 'one.ts' });
    chatEdits(db);
    history.cutFrom(a, two.ord);
    expect(step(a, 'Write', { file_path: 'other.ts' }).id).toBe(two.id);
    expect(plain(chatEdits(db))).toEqual(fresh());
    // Taken back from the middle: the chat's next step has a higher number than any it had.
    const middle = step(a, 'Write', { file_path: 'middle.ts' });
    step(b, 'Write', { file_path: 'top.ts' });
    chatEdits(db);
    history.cutFrom(a, middle.ord);
    step(a, 'Write', { file_path: 'after.ts' });
    expect(plain(chatEdits(db))).toEqual(fresh());
  });

  it('are read again when steps are taken back while they are being read', async () => {
    const [a, b] = [newChat('A'), newChat('B')];
    const from = step(a, 'Write', { file_path: 'one.ts' });
    step(a, 'Write', { file_path: 'two.ts' });
    await readsOf(
      () => readEdits(db),
      () => {
        history.cutFrom(a, from.ord);
        for (const f of ['three.ts', 'four.ts']) step(a, 'Write', { file_path: f });
        chatEdits(db);
      },
    );
    expect(plain(chatEdits(db))).toEqual(fresh());

    // The other chat's, those read long ago too, before its turn came.
    store.archiveChat(a);
    const old = step(b, 'Write', { file_path: 'old.ts' });
    chatEdits(db);
    const newest = step(b, 'Write', { file_path: 'newer.ts' });
    db.prepare('UPDATE chats SET archived_at = NULL WHERE id = ?').run(a);
    await readsOf(
      () => readEdits(db),
      () => {
        history.cutFrom(b, old.ord);
        step(b, 'Write', { file_path: 'five.ts' });
        expect(step(b, 'Write', { file_path: 'six.ts' }).id).toBe(newest.id);
      },
    );
    expect(plain(chatEdits(db))).toEqual(fresh());
  });

  it('leave a chat out while it is put away, and have it whole when it is back', () => {
    const [a, b] = [newChat('A'), newChat('B')];
    step(a, 'Write', { file_path: 'a.ts' });
    step(b, 'Write', { file_path: 'b.ts' });
    chatEdits(db);
    store.archiveChat(a);
    const files = () => buildGraph(db, { docs: false }).nodes.flatMap((x) => (x.type === 'file' ? [x.path] : []));
    expect(files()).toEqual(['b.ts']);
    step(b, 'Write', { file_path: 'c.ts' });
    expect(files().sort()).toEqual(['b.ts', 'c.ts']);
    db.prepare('UPDATE chats SET archived_at = NULL WHERE id = ?').run(a);
    expect(files().sort()).toEqual(['a.ts', 'b.ts', 'c.ts']);
    expect(plain(chatEdits(db))).toEqual(fresh());
  });

  it('count a file named in two ways once, by its first name', () => {
    const root = path.join(dir, 'repo');
    const chat = newChat();
    step(chat, 'Write', { file_path: path.join(root, 'src', 'Main.ts') });
    step(chat, 'Edit', { file_path: 'src/main.ts' });
    step(chat, 'Edit', { file_path: 'pnpm-lock.yaml' });
    step(chat, 'Edit', { file_path: path.join(dir, 'other', 'x.ts') });
    const { files } = chatEdits(db).get(chat)!;
    expect(placedFiles(root, files)).toEqual([
      expect.objectContaining({ rel: 'src/Main.ts', key: 'src/main.ts', n: 2 }),
    ]);
    expect(placedFiles(root, files)).toBe(placedFiles(root, files));
    expect(placedFiles(path.join(dir, 'other'), files).map((f) => f.rel)).toContain('x.ts');
  });
});
